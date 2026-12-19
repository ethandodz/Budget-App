// Optional shared sync through Supabase (free tier is plenty for a household).
// Without a Supabase project the app simply keeps data on this device.
//
// Sharing is by FAMILY CODE: each phone signs in anonymously (no email) and
// joins the family whose code it knows. Tables and rules: supabase/schema.sql
//   families (id, code_hash)        family_members (family_id, user_id, name)
//   family_records (family_id, id, type, data)   one row per app record
//
// Every change is saved on the phone first, queued in an "outbox", and
// uploaded as soon as there is a connection, so the app keeps working with
// no signal. Changes from the other phone arrive through Supabase Realtime,
// plus a full refresh whenever the app is reopened.
import { TYPES } from './store.js';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const CFG_KEY = 'budget-supabase-config';
const FAM_KEY = 'budget-family';
const CODE_KEY = 'budget-family-code';
const OUTBOX_KEY = 'budget-outbox';
const LIB_URL = new URL('../vendor/supabase.js', import.meta.url).href;

export const status = {
  configured: false,
  builtIn: !!(SUPABASE_URL && SUPABASE_KEY),
  ready: false,
  userId: null,
  familyId: null,
  members: [],
  error: null,
  pending: 0,
  live: false,
  busy: false,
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
  if (SUPABASE_URL && SUPABASE_KEY) return { url: SUPABASE_URL, key: SUPABASE_KEY };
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
  ls().removeItem(FAM_KEY);
  ls().removeItem(CODE_KEY);
  ls().removeItem(OUTBOX_KEY);
}

export const savedCode = () => ls().getItem(CODE_KEY) || '';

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

/* ---------- start-up ---------- */

export async function init(_store, _onChange) {
  store = _store;
  onChange = _onChange;
  const cfg = getConfig();
  status.configured = !!cfg;
  status.pending = Object.keys(outbox()).length;
  if (!cfg) return;
  try {
    const createClient = await loadLibrary();
    sb = createClient(cfg.url, cfg.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
    const { data } = await sb.auth.getSession();
    status.userId = data?.session?.user?.id || null;
    status.ready = true;
    if (status.userId && ls().getItem(FAM_KEY)) connect();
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

// Each phone gets its own invisible (anonymous) sign-in the first time.
async function ensureSignedIn() {
  if (status.userId) return;
  const { data, error } = await sb.auth.signInAnonymously();
  if (error) {
    if (/anonymous/i.test(error.message)) {
      throw new Error('Turn on anonymous sign-ins in Supabase: Authentication → Sign In / Providers → "Allow anonymous sign-ins".');
    }
    throw new Error(error.message);
  }
  status.userId = data.user.id;
}

/* ---------- family code ---------- */

const WORDS = ('apple amber anchor arrow aspen autumn badge banjo basil beach bear berry birch bison blossom bluebird ' +
  'boat bolt brook bubble cabin cactus camel candle canoe canyon cedar cello cherry cider clover cobalt comet coral ' +
  'cotton cricket daisy delta denim desert dolphin dove dragon drum eagle ember falcon fern fiddle firefly flint fox ' +
  'garden garnet ginger glacier globe goose granite grape harbor hazel heron honey island ivy jasper jelly kayak kettle ' +
  'kiwi lagoon lantern lemon lilac lion lotus maple marble meadow melon mint moose moss nectar noodle oak ocean olive ' +
  'onyx orbit otter owl panda pepper pebble pine pickle planet plum pony poppy prairie quail quartz rabbit raven reef ' +
  'river robin rocket saddle sage salmon sparrow spruce star stone sunset swan taco thistle thunder tiger tulip turtle ' +
  'velvet violet walnut whale willow wolf zebra').split(' ');

// e.g. "otter-maple-lantern-river-27"
export function suggestCode() {
  const r = crypto.getRandomValues(new Uint32Array(5));
  return [0, 1, 2, 3].map((i) => WORDS[r[i] % WORDS.length]).join('-') + '-' + (10 + (r[4] % 90));
}

export const normalizeCode = (code) =>
  String(code || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

function codeProblem(code) {
  if (normalizeCode(code).replace(/-/g, '').length < 10) return 'The family code needs at least 10 letters or numbers. Tap "Make one for me" for an easy-to-say one.';
  return null;
}

const ERRORS = {
  too_short: 'The family code needs at least 10 letters or numbers.',
  taken: 'That code is already used by another family. Pick a different one — or, if it\'s yours, tap Join family instead.',
  not_found: "No family uses that code. Check the spelling (spaces and dashes don't matter), or tap Start a family on the first phone.",
  throttled: 'Too many wrong codes were tried recently, so joining is paused for up to an hour. Try again later.',
  not_signed_in: 'Could not sign in to Supabase. Try again.',
};

async function callFamily(fn, code, name) {
  const res = await sb.rpc(fn, { code: normalizeCode(code), member_name: name || null });
  if (res.error) {
    if (/function .* does not exist|Could not find the function/i.test(res.error.message)) {
      throw new Error('The database isn\'t set up yet. Run supabase/schema.sql in Supabase → SQL Editor.');
    }
    throw new Error(res.error.message);
  }
  if (res.data?.error) throw new Error(ERRORS[res.data.error] || res.data.error);
  return res.data.family_id;
}

// First phone: create the family and upload everything on this device.
export async function startFamily(code, name) {
  const problem = codeProblem(code);
  if (problem) throw new Error(problem);
  await ensureSignedIn();
  const fid = await callFamily('start_family', code, name);
  const rows = [...store.records()].map(([type, rec]) => toRow(fid, type, rec));
  for (let i = 0; i < rows.length; i += 500) check(await sb.from('family_records').upsert(rows.slice(i, i + 500)));
  ls().setItem(FAM_KEY, fid);
  ls().setItem(CODE_KEY, normalizeCode(code));
  ls().removeItem(OUTBOX_KEY);
  connect();
}

// Other phones: join with the same code. The family's data replaces this device's.
export async function joinFamily(code, name) {
  if (!normalizeCode(code)) throw new Error('Enter your family code.');
  await ensureSignedIn();
  const fid = await callFamily('join_family', code, name);
  ls().setItem(FAM_KEY, fid);
  ls().setItem(CODE_KEY, normalizeCode(code));
  ls().removeItem(OUTBOX_KEY);
  connect();
}

export async function leaveFamily() {
  const fid = status.familyId;
  if (fid && sb) {
    // Supabase queries are "thenables" without .catch(), so use try/await
    try {
      await sb.rpc('leave_family', { fid });
    } catch (e) {
      console.warn('leave_family failed', e);
    }
  }
  forgetFamily();
}

function forgetFamily() {
  ls().removeItem(FAM_KEY);
  ls().removeItem(CODE_KEY);
  ls().removeItem(OUTBOX_KEY);
  status.pending = 0;
  disconnect();
  status.familyId = null;
  changed();
}

// Update this phone's name in the family's list of phones.
export async function updateMyName(name) {
  const code = savedCode();
  if (!status.familyId || !code || !sb || !name) return;
  try {
    const fid = await callFamily('join_family', code, name);
    if (fid === status.familyId) await loadMembers();
  } catch (e) {
    console.warn('could not update name', e);
  }
}

// Disconnect another phone (e.g. a lost one). It can rejoin with the code.
export async function removeDevice(userId) {
  check(await sb.from('family_members').delete().eq('family_id', status.familyId).eq('user_id', userId));
  await loadMembers();
}

async function loadMembers() {
  const res = await sb.from('family_members').select('user_id,name,joined_at').eq('family_id', status.familyId).order('joined_at');
  if (!res.error) status.members = res.data;
  changed();
  return res;
}

const rowId = (type, id) => `${type}__${id}`;
const toRow = (fid, type, rec) => ({ family_id: fid, id: rowId(type, rec.id), type, data: rec, updated_at: new Date().toISOString() });

function check({ error }) {
  if (error) throw new Error(error.message);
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
  box[rowId(entry.type, entry.id)] = { ...entry, fid: status.familyId, at: Date.now() };
  saveOutbox(box);
  flush();
}

export async function flush() {
  const fid = status.familyId;
  if (flushing || !fid || !sb) return;
  flushing = true;
  try {
    for (const [rid, entry] of Object.entries(outbox())) {
      if (entry.fid !== fid) {
        const box = outbox();
        delete box[rid];
        saveOutbox(box);
        continue;
      }
      const res =
        entry.op === 'put'
          ? await sb.from('family_records').upsert(toRow(fid, entry.type, entry.data))
          : await sb.from('family_records').delete().eq('family_id', fid).eq('id', rid);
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
  const fid = status.familyId;
  if (!fid) return;
  // Still a member? (If this phone was removed, or its sign-in was lost,
  // don't wipe the local copy - ask for the code again.)
  const mem = await loadMembers();
  if (mem.error) throw new Error(mem.error.message);
  if (!mem.data.some((m) => m.user_id === status.userId)) {
    forgetFamily();
    status.error = 'This phone is no longer connected to your family. Enter your family code again to reconnect.';
    changed();
    return;
  }
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const res = await sb.from('family_records').select('id,type,data').eq('family_id', fid).order('id').range(from, from + 999);
    if (res.error) throw new Error(res.error.message);
    rows.push(...res.data);
    if (res.data.length < 1000) break;
  }
  if (fid !== status.familyId) return;
  remote = new Map(rows.map((r) => [r.id, { type: r.type, data: r.data }]));
  apply(true);
}

export async function refresh() {
  if (!status.familyId || !sb) return;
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
    if (e.fid !== status.familyId) continue;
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
  const fid = ls().getItem(FAM_KEY);
  status.familyId = fid;
  status.error = null;
  if (!fid || !status.userId || !sb) return changed();

  store.backend = {
    put: (type, rec) => enqueue({ op: 'put', type, id: rec.id, data: rec }),
    remove: (type, id) => enqueue({ op: 'del', type, id }),
  };

  const onRow = (row) => {
    if (!row || row.family_id !== fid) return;
    remote.set(row.id, { type: row.type, data: row.data });
    apply();
  };
  channel = sb
    .channel(`family-${fid}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'family_records', filter: `family_id=eq.${fid}` }, (p) => onRow(p.new))
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'family_records', filter: `family_id=eq.${fid}` }, (p) => onRow(p.new))
    // Supabase can't filter DELETE events; the key tells us which family
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'family_records' }, (p) => {
      if (p.old?.family_id !== fid) return;
      remote.delete(p.old.id);
      apply();
    })
    .subscribe((s) => {
      status.live = s === 'SUBSCRIBED';
      if (s === 'SUBSCRIBED') refresh();
      changed();
    });
  refresh();
  changed();
}
