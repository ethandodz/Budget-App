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
const db = { households: new Map(), records: new Map() }; // records key: `${hid}|${id}`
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
  put(hid, type, data) {
    const row = { household_id: hid, id: `${type}__${data.id}`, type, data };
    const existed = db.records.has(`${hid}|${row.id}`);
    db.records.set(`${hid}|${row.id}`, row);
    emit('records', existed ? 'UPDATE' : 'INSERT', row);
  },
  del(hid, type, id) {
    db.records.delete(`${hid}|${type}__${id}`);
    emit('records', 'DELETE', { household_id: hid, id: `${type}__${id}` });
  },
};

function query(table) {
  const q = { op: 'select', eqs: [], range: null, single: false };
  const rowsOf = () => [...db[table].values()].filter((r) => q.eqs.every(([c, v]) => r[c] === v));
  const run = () => {
    if (offline) return fail;
    if (q.op === 'insert') {
      db[table].set(q.row.id, q.row);
      return { data: null, error: null };
    }
    if (q.op === 'upsert') {
      for (const r of [].concat(q.row)) db.records.set(`${r.household_id}|${r.id}`, r);
      return { data: null, error: null };
    }
    if (q.op === 'delete') {
      for (const r of rowsOf()) db.records.delete(`${r.household_id}|${r.id}`);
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
    insert(row) { q.op = 'insert'; q.row = row; return b; },
    upsert(row) { q.op = 'upsert'; q.row = row; return b; },
    update(patch) { q.op = 'update'; q.patch = patch; return b; },
    delete() { q.op = 'delete'; return b; },
    then(res, rej) { return Promise.resolve(run()).then(res, rej); },
  };
  return b;
}

const fakeClient = {
  auth: {
    getSession: async () => ({ data: { session: { user: { email: 'Alex@Example.com' } } } }),
    onAuthStateChange: () => {},
    signInWithOtp: async () => ({ error: null }),
    verifyOtp: async () => ({ error: null }),
    signOut: async () => ({ error: null }),
  },
  from: query,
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

test('signs in from the saved session and lowercases the email', () => {
  assert.equal(Sync.status.ready, true);
  assert.equal(Sync.status.user.email, 'alex@example.com');
  assert.equal(Sync.status.householdId, null);
});

test('creating a household uploads everything on this device', async () => {
  store.put('incomes', { id: 'pay', name: 'Pay', amount: 100, frequency: 'monthly', day: 1 });
  await Sync.createHousehold();
  await wait();
  hid = Sync.status.householdId;
  assert.match(hid, /^[A-Z2-9]{8}$/);
  assert.deepEqual(db.households.get(hid).members, ['alex@example.com']);
  const types = [...db.records.values()].map((r) => r.type);
  assert.ok(types.includes('settings'));
  assert.equal(types.filter((t) => t === 'categories').length, 8);
  assert.ok(db.records.has(`${hid}|incomes__pay`));
  assert.deepEqual(Sync.status.members, ['alex@example.com']);
});

test('local changes upload, and the other phone\'s changes arrive live', async () => {
  store.put('transactions', { id: 't1', date: '2026-12-01', amount: 500, categoryId: store.state.categories[0].id });
  await wait();
  assert.equal(db.records.get(`${hid}|transactions__t1`).data.amount, 500);
  assert.equal(Sync.status.pending, 0);

  otherPhone.put(hid, 'transactions', { id: 't2', date: '2026-12-02', amount: 900 });
  await wait();
  assert.ok(store.get('transactions', 't2'));

  otherPhone.put(hid, 'transactions', { id: 't2', date: '2026-12-02', amount: 950 });
  await wait();
  assert.equal(store.get('transactions', 't2').amount, 950);
});

test('deletes from the other phone apply; other households are ignored', async () => {
  otherPhone.del('SOMEONEELSE', 'transactions', 't2');
  await wait();
  assert.ok(store.get('transactions', 't2'));
  otherPhone.del(hid, 'transactions', 't2');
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

  // a refresh while offline-queue is pending must not lose local edits
  offline = false;
  otherPhone.put(hid, 'transactions', { id: 't4', date: '2026-12-04', amount: 7 });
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
  assert.equal(db.records.get(`${hid}|transactions__t3`).data.amount, 42);
  assert.equal(db.records.has(`${hid}|transactions__t1`), false);
  assert.ok(store.get('transactions', 't3'));
  assert.ok(store.get('transactions', 't4'));
});

test('a full refresh picks up changes missed while the app was closed', async () => {
  // written without any live event, e.g. while this phone was asleep
  db.records.set(`${hid}|transactions__t5`, { household_id: hid, id: 'transactions__t5', type: 'transactions', data: { id: 't5', date: '2026-12-05', amount: 1 } });
  await Sync.refresh();
  assert.ok(store.get('transactions', 't5'));
});

test('members can be added and removed', async () => {
  await Sync.addMember(' Sam@Example.com ');
  assert.deepEqual(db.households.get(hid).members, ['alex@example.com', 'sam@example.com']);
  await Sync.removeMember('sam@example.com');
  assert.deepEqual(db.households.get(hid).members, ['alex@example.com']);
  await assert.rejects(Sync.addMember('not-an-email'), /valid email/);
});

test('joining an unknown household gives a helpful error', async () => {
  await assert.rejects(Sync.joinHousehold('nope1234'), /Couldn't open household NOPE1234/);
});

test('rejects the secret key', () => {
  assert.throws(() => Sync.saveConfig('https://x.supabase.co', 'sb_secret_abcdefghijklmnopqrstuvwxyz'), /secret/);
  assert.throws(() => Sync.saveConfig('x.supabase.co', 'k'.repeat(30)), /Project URL/);
});
