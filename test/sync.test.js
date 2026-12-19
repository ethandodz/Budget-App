// Exercises js/sync.js against an in-memory fake of the Supabase client:
// uploads, live changes from "the other phone", offline queueing, deletes.
import { test } from 'node:test';
import assert from 'node:assert/strict';

// --- browser bits the modules expect ---
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

// --- fake Supabase ---
const db = { families: new Map(), family_members: new Map(), family_records: new Map() };
let currentUser = null;
let anonEnabled = true;
const norm = (c) => String(c).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
let offline = false;
const handlers = [];
const fail = { data: null, error: { message: 'Failed to fetch' } };

function emit(table, event, row) {
  for (const h of handlers) {
    if (h.filter.table !== table || h.filter.event !== event) continue;
    const f = h.filter.filter;
    if (f) {
      const [col, val] = f.split('=eq.');
      if ((event === 'DELETE' ? row : row)[col] !== val) continue;
    }
    h.cb(event === 'DELETE' ? { old: row } : { new: row });
  }
}

// What "the other phone" does: write straight to the database.
const otherPhone = {
  put(fid, type, data) {
    const row = { family_id: fid, id: `${type}__${data.id}`, type, data };
    const existed = db.family_records.has(`${fid}|${row.id}`);
    db.family_records.set(`${fid}|${row.id}`, row);
    emit('family_records', existed ? 'UPDATE' : 'INSERT', row);
  },
  del(fid, type, id) {
    db.family_records.delete(`${fid}|${type}__${id}`);
    emit('family_records', 'DELETE', { family_id: fid, id: `${type}__${id}` });
  },
};

function query(table) {
  const q = { op: 'select', eqs: [], range: null, single: false };
  const rowsOf = () => [...db[table].values()].filter((r) => q.eqs.every(([c, v]) => r[c] === v));
  const run = () => {
    if (offline) return fail;
    if (q.op === 'upsert') {
      for (const r of [].concat(q.row)) db.family_records.set(`${r.family_id}|${r.id}`, r);
      return { data: null, error: null };
    }
    if (q.op === 'delete') {
      for (const [k, r] of db[table]) if (q.eqs.every(([c, v]) => r[c] === v)) db[table].delete(k);
      return { data: null, error: null };
    }
    if (q.op === 'update') {
      const rows = rowsOf();
      for (const r of rows) Object.assign(r, q.patch);
      return { data: q.single ? rows[0] || null : rows, error: null };
    }
    let rows = rowsOf().sort((a, b) => String(a.id).localeCompare(String(b.id)));
    if (q.range) rows = rows.slice(q.range[0], q.range[1] + 1);
    return { data: q.single ? rows[0] || null : rows, error: null };
  };
  const b = {
    select() { return b; },
    eq(c, v) { q.eqs.push([c, v]); return b; },
    order() { return b; },
    range(a, z) { q.range = [a, z]; return b; },
    maybeSingle() { q.single = true; return b; },
    upsert(row) { q.op = 'upsert'; q.row = row; return b; },
    update(patch) { q.op = 'update'; q.patch = patch; return b; },
    delete() { q.op = 'delete'; return b; },
    then(res, rej) { return Promise.resolve(run()).then(res, rej); },
  };
  return b;
}

// Like supabase-js: query results can be awaited but have no .catch().
const thenable = (value) => ({ then: (res, rej) => Promise.resolve(value).then(res, rej) });

function rpc(fn, args) {
  return thenable(rpcResult(fn, args));
}

function rpcResult(fn, args) {
  if (offline) return fail;
  const me = currentUser;
  const hash = norm(args.code);
  let fid = [...db.families.values()].find((f) => f.code_hash === hash)?.id;
  let data;
  if (fn === 'start_family') {
    if (hash.replace(/-/g, '').length < 10) data = { error: 'too_short' };
    else if (fid) data = { error: 'taken' };
    else {
      fid = `fam-${db.families.size + 1}`;
      db.families.set(fid, { id: fid, code_hash: hash });
      db.family_members.set(`${fid}|${me}`, { family_id: fid, user_id: me, name: args.member_name, joined_at: '2026-12-19T00:00:00Z' });
      data = { family_id: fid };
    }
  } else if (fn === 'join_family') {
    if (!fid) data = { error: 'not_found' };
    else {
      db.family_members.set(`${fid}|${me}`, { family_id: fid, user_id: me, name: args.member_name, joined_at: '2026-12-19T00:00:00Z' });
      data = { family_id: fid };
    }
  } else if (fn === 'leave_family') {
    db.family_members.delete(`${args.fid}|${me}`);
  }
  return { data, error: null };
}

const fakeClient = {
  auth: {
    getSession: async () => ({ data: { session: null } }),
    signInAnonymously: async () => {
      if (!anonEnabled) return { data: null, error: { message: 'Anonymous sign-ins are disabled' } };
      currentUser = 'user-alex';
      return { data: { user: { id: currentUser } }, error: null };
    },
  },
  from: query,
  rpc,
  channel() {
    const ch = {
      on(_kind, filter, cb) { handlers.push({ filter, cb }); return ch; },
      subscribe(cb) { setTimeout(() => cb('SUBSCRIBED'), 0); return ch; },
    };
    return ch;
  },
  removeChannel() { handlers.length = 0; },
};

const wait = (ms = 120) => new Promise((r) => setTimeout(r, ms));

const { Store } = await import('../js/store.js');
const Sync = await import('../js/sync.js');
Sync._setClientFactory(() => fakeClient);
localStorage.setItem('budget-supabase-config', JSON.stringify({ url: 'https://x.supabase.co', key: 'k'.repeat(30) }));

const store = new Store();
await Sync.init(store, () => {});
let hid;

let fid;

test('starts with no sign-in and no family', () => {
  assert.equal(Sync.status.ready, true);
  assert.equal(Sync.status.userId, null);
  assert.equal(Sync.status.familyId, null);
});

test('explains how to fix anonymous sign-ins being off', async () => {
  anonEnabled = false;
  await assert.rejects(Sync.startFamily('otter-maple-lantern-river-27', 'Alex'), /Allow anonymous sign-ins/);
  anonEnabled = true;
});

test('family codes must be long enough; generated ones are', async () => {
  await assert.rejects(Sync.startFamily('smith', 'Alex'), /at least 10/);
  const c = Sync.suggestCode();
  assert.match(c, /^[a-z]+-[a-z]+-[a-z]+-[a-z]+-\d\d$/);
  assert.equal(Sync.normalizeCode('  Otter MAPLE__lantern river 27 '), 'otter-maple-lantern-river-27');
});

test('starting a family signs in anonymously and uploads everything on this device', async () => {
  store.put('incomes', { id: 'pay', name: 'Pay', amount: 100, frequency: 'monthly', day: 1 });
  await Sync.startFamily('Otter Maple Lantern River 27', 'Alex');
  await wait();
  fid = Sync.status.familyId;
  assert.equal(Sync.status.userId, 'user-alex');
  assert.ok(fid);
  assert.equal(Sync.savedCode(), 'otter-maple-lantern-river-27');
  const types = [...db.family_records.values()].map((r) => r.type);
  assert.ok(types.includes('settings'));
  assert.equal(types.filter((t) => t === 'categories').length, 8);
  assert.ok(db.family_records.has(`${fid}|incomes__pay`));
  assert.deepEqual(Sync.status.members.map((m) => m.name), ['Alex']);
});

test('a code already in use gives a clear message', async () => {
  await assert.rejects(Sync.startFamily('otter-maple-lantern-river-27', 'Alex'), /already used/);
});

test('local changes upload, and the other phone\'s changes arrive live', async () => {
  store.put('transactions', { id: 't1', date: '2026-12-01', amount: 500, categoryId: store.state.categories[0].id });
  await wait();
  assert.equal(db.family_records.get(`${fid}|transactions__t1`).data.amount, 500);
  assert.equal(Sync.status.pending, 0);

  otherPhone.put(fid, 'transactions', { id: 't2', date: '2026-12-02', amount: 900 });
  await wait();
  assert.ok(store.get('transactions', 't2'));

  otherPhone.put(fid, 'transactions', { id: 't2', date: '2026-12-02', amount: 950 });
  await wait();
  assert.equal(store.get('transactions', 't2').amount, 950);
});

test('deletes from the other phone apply; other families are ignored', async () => {
  otherPhone.del('SOMEONEELSE', 'transactions', 't2');
  await wait();
  assert.ok(store.get('transactions', 't2'));
  otherPhone.del(fid, 'transactions', 't2');
  await wait();
  assert.equal(store.get('transactions', 't2'), undefined);
});

test('offline: changes are kept, queued, and uploaded later', async () => {
  offline = true;
  store.put('transactions', { id: 't3', date: '2026-12-03', amount: 42 });
  store.remove('transactions', 't1');
  await wait();
  assert.equal(Sync.status.pending, 2);
  assert.match(Sync.status.error, /Offline/);
  assert.ok(store.get('transactions', 't3'));

  offline = false;
  otherPhone.put(fid, 'transactions', { id: 't4', date: '2026-12-04', amount: 7 });
  offline = true;
  await wait();
  assert.ok(store.get('transactions', 't3'));
  assert.ok(store.get('transactions', 't4'));
  assert.equal(store.get('transactions', 't1'), undefined);

  offline = false;
  await Sync.refresh();
  await wait();
  assert.equal(Sync.status.pending, 0);
  assert.equal(Sync.status.error, null);
  assert.equal(db.family_records.get(`${fid}|transactions__t3`).data.amount, 42);
  assert.equal(db.family_records.has(`${fid}|transactions__t1`), false);
  assert.ok(store.get('transactions', 't3'));
  assert.ok(store.get('transactions', 't4'));
});

test('a full refresh picks up changes missed while the app was closed', async () => {
  db.family_records.set(`${fid}|transactions__t5`, { family_id: fid, id: 'transactions__t5', type: 'transactions', data: { id: 't5', date: '2026-12-05', amount: 1 } });
  await Sync.refresh();
  assert.ok(store.get('transactions', 't5'));
});

test('the other phone shows up in the list and can be disconnected', async () => {
  db.family_members.set(`${fid}|user-sam`, { family_id: fid, user_id: 'user-sam', name: 'Sam', joined_at: '2026-12-20T00:00:00Z' });
  await Sync.refresh();
  assert.deepEqual(Sync.status.members.map((m) => m.name), ['Alex', 'Sam']);
  await Sync.removeDevice('user-sam');
  assert.deepEqual(Sync.status.members.map((m) => m.name), ['Alex']);
});

test('if this phone is removed, local data is kept and it asks for the code again', async () => {
  const before = store.state.transactions.length;
  db.family_members.delete(`${fid}|user-alex`);
  await Sync.refresh();
  assert.equal(Sync.status.familyId, null);
  assert.match(Sync.status.error, /Enter your family code again/);
  assert.equal(store.state.transactions.length, before);
});

test('joining: wrong code is explained; right code (any spacing/case) replaces local data', async () => {
  await assert.rejects(Sync.joinFamily('otter maple lantern river 28', 'Alex'), /No family uses that code/);
  store.put('transactions', { id: 'local-only', date: '2026-12-06', amount: 3 });
  await Sync.joinFamily('OTTER maple  Lantern-river 27', 'Alex');
  await wait();
  assert.equal(Sync.status.familyId, fid);
  assert.equal(store.get('transactions', 'local-only'), undefined);
  assert.ok(store.get('transactions', 't5'));
});

test('leaving the family keeps the local copy', async () => {
  const n = store.state.transactions.length;
  await Sync.leaveFamily();
  assert.equal(Sync.status.familyId, null);
  assert.equal(db.family_members.has(`${fid}|user-alex`), false);
  assert.equal(store.state.transactions.length, n);
});

test('rejects the secret key', () => {
  assert.throws(() => Sync.saveConfig('https://x.supabase.co', 'sb_secret_abcdefghijklmnopqrstuvwxyz'), /secret/);
  assert.throws(() => Sync.saveConfig('x.supabase.co', 'k'.repeat(30)), /Project URL/);
});
