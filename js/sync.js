// Optional shared sync through Supabase (free tier is plenty for a household).
// Without a Supabase project the app simply keeps data on this device.
//
// Tables (see supabase/schema.sql):
//   households (id, members text[])          who may see a household
//   records    (household_id, id, type, data) one row per app record
//
// Every change is saved on the phone first, queued in an "outbox", and
// uploaded as soon as there is a connection, so the app keeps working with
// no signal. Changes from the other phone arrive through Supabase Realtime,
// plus a full refresh whenever the app is reopened.
import { TYPES } from './store.js';

const CFG_KEY = 'budget-supabase-config';
const HH_KEY = 'budget-household';
const OUTBOX_KEY = 'budget-outbox';
const LIB_URL = new URL('../vendor/supabase.js', import.meta.url).href;

export const status = {
  configured: false,
  ready: false,
  user: null,
  householdId: null,
  members: [],
  error: null,
  codeSentTo: null,
  pending: 0,
  live: false,
};

let sb = null;
let store = null;
let onChange = () => {};
let channel = null;
let remote = new Map(); // row id -> { type, data }
let applyTimer = null;
let flushing = false;
let clientFactory = null;

const changed = () => onChange();
const ls = () => globalThis.localStorage;

// for tests: supply a fake createClient
export function _setClientFactory(f) {
  clientFactory = f;
}

/* ---------- config ---------- */

export function getConfig() {
  try {
    return JSON.parse(ls().getItem(CFG_KEY));
  } catch {
    return null;
  }
}

export function saveConfig(url, key) {
  const u = String(url || '').trim().replace(/\/+$/, '');
  const k = String(key || '').trim();
  if (!/^https:\/\/[^/\s]+$/.test(u)) throw new Error('The Project URL looks like https://abcdefgh.supabase.co');
  if (k.length < 20) throw new Error('Paste the publishable (or "anon public") key from Project Settings → API Keys.');
  if (/^sb_secret_/.test(k) || /service_role/.test(atobSafe(k.split('.')[1]))) {
    throw new Error('That is the secret / service_role key — never put it in an app. Use the publishable (anon) key.');
  }
  ls().setItem(CFG_KEY, JSON.stringify({ url: u, key: k }));
}

function atobSafe(s) {
  try {
    return atob((s || '').replace(/-/g, '+').replace(/_/g, '/'));
  } catch {
    return '';
  }
}

export function clearConfig() {
  ls().removeItem(CFG_KEY);
  ls().removeItem(HH_KEY);
  ls().removeItem(OUTBOX_KEY);
}

async function loadLibrary() {
  if (clientFactory) return clientFactory;
  if (!globalThis.supabase?.createClient) {
    await new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = LIB_URL;
      s.onload = resolve;
      s.onerror = () => reject(new Error('could not load the Supabase library'));
      document.head.appendChild(s);
    });
  }
  return globalThis.supabase.createClient;
}

/* ---------- start-up & sign-in ---------- */

export async function init(_store, _onChange) {
  store = _store;
  onChange = _onChange;
  const cfg = getConfig();
  status.configured = !!cfg;
  status.pending = Object.keys(outbox()).length;
  if (!cfg) return;
  try {
    const createClient = await loadLibrary();
    sb = createClient(cfg.url, cfg.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
    sb.auth.onAuthStateChange((_event, session) => setUser(session?.user));
    const { data } = await sb.auth.getSession();
    status.ready = true;
    setUser(data?.session?.user);
    changed();
  } catch (e) {
    status.error = `Sync could not start: ${e.message}`;
    changed();
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && refresh());
  }
}

function setUser(user) {
  const email = user?.email ? user.email.toLowerCase() : null;
  if (email === (status.user?.email ?? null)) return;
  status.user = email ? { email } : null;
  if (email) connect();
  else disconnect();
  changed();
}

// Emails a one-time code (and a sign-in link) to `email`.
export async function sendCode(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(e)) throw new Error('Enter a valid email address.');
  const redirect = typeof location !== 'undefined' ? location.href.split('#')[0] : undefined;
  const { error } = await sb.auth.signInWithOtp({ email: e, options: { shouldCreateUser: true, emailRedirectTo: redirect } });
  if (error) throw new Error(error.message);
  status.codeSentTo = e;
  changed();
}

export async function verifyCode(code) {
  const token = String(code || '').replace(/\s+/g, '');
  if (!token) throw new Error('Enter the code from the email.');
  const { error } = await sb.auth.verifyOtp({ email: status.codeSentTo, token, type: 'email' });
  if (error) throw new Error(error.message);
  status.codeSentTo = null;
}

export function cancelCode() {
  status.codeSentTo = null;
  changed();
}

export async function signOut() {
  disconnect();
  await sb.auth.signOut();
  status.user = null;
  changed();
}

/* ---------- households ---------- */

function makeCode() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

const rowId = (type, id) => `${type}__${id}`;
const toRow = (hid, type, rec) => ({ household_id: hid, id: rowId(type, rec.id), type, data: rec, updated_at: new Date().toISOString() });

function check({ error }) {
  if (error) throw new Error(error.message);
}

// Creates a household and uploads everything on this device into it.
export async function createHousehold() {
  const id = makeCode();
  check(await sb.from('households').insert({ id, members: [status.user.email], created_by: status.user.email }));
  const rows = [...store.records()].map(([type, rec]) => toRow(id, type, rec));
  for (let i = 0; i < rows.length; i += 500) check(await sb.from('records').upsert(rows.slice(i, i + 500)));
  ls().setItem(HH_KEY, id);
  ls().removeItem(OUTBOX_KEY);
  connect();
}

// Joins an existing household. Its data replaces what is on this device.
export async function joinHousehold(code) {
  const id = String(code || '').trim().toUpperCase().replace(/\s+/g, '');
  const res = await sb.from('households').select('id').eq('id', id).maybeSingle();
  check(res);
  if (!res.data) {
    throw new Error(`Couldn't open household ${id}. Check the code, and make sure your partner added ${status.user.email} under Setup → Sync.`);
  }
  ls().setItem(HH_KEY, id);
  ls().removeItem(OUTBOX_KEY);
  connect();
}

export function leaveHousehold() {
  ls().removeItem(HH_KEY);
  disconnect();
  status.householdId = null;
  changed();
}

async function setMembers(list) {
  const res = await sb.from('households').update({ members: list }).eq('id', status.householdId).select('members').maybeSingle();
  check(res);
  if (res.data) status.members = res.data.members;
  changed();
}

export async function addMember(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(e)) throw new Error('Enter a valid email address.');
  if (!status.members.includes(e)) await setMembers([...status.members, e]);
}

export async function removeMember(email) {
  await setMembers(status.members.filter((m) => m !== email));
}

/* ---------- outbox: local changes waiting to upload ---------- */

function outbox() {
  try {
    return JSON.parse(ls().getItem(OUTBOX_KEY)) || {};
  } catch {
    return {};
  }
}

function saveOutbox(box) {
  ls().setItem(OUTBOX_KEY, JSON.stringify(box));
  status.pending = Object.keys(box).length;
}

function enqueue(entry) {
  const box = outbox();
  box[rowId(entry.type, entry.id)] = { ...entry, hid: status.householdId, at: Date.now() };
  saveOutbox(box);
  flush();
}

export async function flush() {
  const hid = status.householdId;
  if (flushing || !hid || !sb) return;
  flushing = true;
  try {
    for (const [rid, entry] of Object.entries(outbox())) {
      if (entry.hid !== hid) {
        const box = outbox();
        delete box[rid];
        saveOutbox(box);
        continue;
      }
      const res =
        entry.op === 'put'
          ? await sb.from('records').upsert(toRow(hid, entry.type, entry.data))
          : await sb.from('records').delete().eq('household_id', hid).eq('id', rid);
      if (res.error) throw new Error(res.error.message);
      const box = outbox();
      if (box[rid]?.at === entry.at) {
        delete box[rid]; // unless it changed again meanwhile
        saveOutbox(box);
      }
      if (entry.op === 'put') remote.set(rid, { type: entry.type, data: entry.data });
      else remote.delete(rid);
    }
    if (status.error?.startsWith('Offline')) status.error = null;
  } catch (e) {
    status.error = `Offline — ${status.pending} change${status.pending === 1 ? '' : 's'} will upload when you're back online.`;
    console.warn('sync flush failed', e);
  } finally {
    flushing = false;
    changed();
  }
}

/* ---------- pulling the shared data ---------- */

async function fetchAll() {
  const hid = status.householdId;
  if (!hid) return;
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const res = await sb.from('records').select('id,type,data').eq('household_id', hid).order('id').range(from, from + 999);
    if (res.error) throw new Error(res.error.message);
    rows.push(...res.data);
    if (res.data.length < 1000) break;
  }
  if (hid !== status.householdId) return;
  remote = new Map(rows.map((r) => [r.id, { type: r.type, data: r.data }]));
  const hh = await sb.from('households').select('members').eq('id', hid).maybeSingle();
  if (hh.data) status.members = hh.data.members;
  apply(true);
}

export async function refresh() {
  if (!status.householdId || !sb) return;
  await flush();
  try {
    await fetchAll();
  } catch (e) {
    console.warn('sync refresh failed', e);
  }
}

// Rebuild app state from the shared rows, with unsent local changes on top.
function apply(now = false) {
  clearTimeout(applyTimer);
  if (!now) {
    applyTimer = setTimeout(() => apply(true), 60);
    return;
  }
  const box = outbox();
  const merged = new Map(remote);
  for (const [rid, e] of Object.entries(box)) {
    if (e.hid !== status.householdId) continue;
    if (e.op === 'put') merged.set(rid, { type: e.type, data: e.data });
    else merged.delete(rid);
  }
  const st = { settings: {} };
  for (const t of TYPES) st[t] = [];
  for (const { type, data } of merged.values()) {
    if (type === 'settings') st.settings = data;
    else (st[type] ||= []).push(data);
  }
  store.replaceAll(st, 'remote');
}

function disconnect() {
  if (channel && sb) sb.removeChannel(channel);
  channel = null;
  status.live = false;
  if (store) store.backend = null;
  status.members = [];
  remote = new Map();
}

function connect() {
  disconnect();
  const hid = ls().getItem(HH_KEY);
  status.householdId = hid;
  status.error = null;
  if (!hid || !status.user || !sb) return changed();

  store.backend = {
    put: (type, rec) => enqueue({ op: 'put', type, id: rec.id, data: rec }),
    remove: (type, id) => enqueue({ op: 'del', type, id }),
  };

  const onRow = (row) => {
    if (!row || row.household_id !== hid) return;
    remote.set(row.id, { type: row.type, data: row.data });
    apply();
  };
  channel = sb
    .channel(`household-${hid}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'records', filter: `household_id=eq.${hid}` }, (p) => onRow(p.new))
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'records', filter: `household_id=eq.${hid}` }, (p) => onRow(p.new))
    // Supabase can't filter DELETE events; the key tells us which household
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'records' }, (p) => {
      if (p.old?.household_id !== hid) return;
      remote.delete(p.old.id);
      apply();
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'households', filter: `id=eq.${hid}` }, (p) => {
      status.members = p.new?.members || [];
      changed();
    })
    .subscribe((s) => {
      status.live = s === 'SUBSCRIBED';
      if (s === 'SUBSCRIBED') refresh();
      changed();
    });
  refresh();
  changed();
}
