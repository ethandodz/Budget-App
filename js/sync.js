// Optional shared sync through Firebase (free tier is plenty for a household).
// Without a Firebase config the app simply keeps data on this device.
//
// Layout in Firestore:
//   households/{code}            { members: [emails], createdBy, createdAt }
//   households/{code}/records/{type}__{id}   { type, data }
import { TYPES } from './store.js';

const FIREBASE_VERSION = '10.14.1';
const CFG_KEY = 'budget-sync-config';
const HH_KEY = 'budget-household';

export const status = { configured: false, ready: false, user: null, householdId: null, members: [], error: null };

let fb = null;
let store = null;
let onChange = () => {};
let unsub = null;

const changed = () => onChange();

export function getConfig() {
  try {
    return JSON.parse(localStorage.getItem(CFG_KEY));
  } catch {
    return null;
  }
}

// Accepts the JSON or the `const firebaseConfig = {...}` snippet from the
// Firebase console.
export function parseConfig(text) {
  const m = String(text).match(/\{[\s\S]*\}/);
  if (!m) throw new Error('Paste the firebaseConfig object from the Firebase console.');
  const json = m[0]
    .replace(/\/\/.*$/gm, '')
    .replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":')
    .replace(/'/g, '"')
    .replace(/,\s*}/g, '}');
  let cfg;
  try {
    cfg = JSON.parse(json);
  } catch {
    throw new Error("That doesn't look like a Firebase config.");
  }
  if (!cfg.apiKey || !cfg.projectId || !cfg.authDomain) throw new Error('The config needs apiKey, authDomain and projectId.');
  return cfg;
}

export function saveConfig(text) {
  localStorage.setItem(CFG_KEY, JSON.stringify(parseConfig(text)));
}

export function clearConfig() {
  localStorage.removeItem(CFG_KEY);
  localStorage.removeItem(HH_KEY);
}

async function loadFirebase() {
  if (fb) return fb;
  const base = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/`;
  const [app, auth, fs] = await Promise.all(
    ['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js'].map((f) => import(base + f)),
  );
  fb = { app, auth, fs };
  return fb;
}

export async function init(_store, _onChange) {
  store = _store;
  onChange = _onChange;
  const cfg = getConfig();
  status.configured = !!cfg;
  if (!cfg) return;
  try {
    const { app, auth, fs } = await loadFirebase();
    const a = app.initializeApp(cfg);
    fb.authInst = auth.getAuth(a);
    try {
      fb.db = fs.initializeFirestore(a, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) });
    } catch {
      fb.db = fs.getFirestore(a);
    }
    await auth.getRedirectResult(fb.authInst).catch(() => {});
    auth.onAuthStateChanged(fb.authInst, (user) => {
      status.user = user ? { email: (user.email || '').toLowerCase(), name: user.displayName } : null;
      status.ready = true;
      if (user) connectHousehold();
      else disconnect();
      changed();
    });
  } catch (e) {
    status.error = `Sync could not start: ${e.message}`;
    changed();
  }
}

export async function signIn() {
  const { auth } = fb;
  const provider = new auth.GoogleAuthProvider();
  try {
    await auth.signInWithPopup(fb.authInst, provider);
  } catch (e) {
    if (/popup|operation-not-supported/.test(e.code || '')) await auth.signInWithRedirect(fb.authInst, provider);
    else throw e;
  }
}

export async function signOut() {
  disconnect();
  await fb.auth.signOut(fb.authInst);
}

const recRef = (hid, type, id) => fb.fs.doc(fb.db, 'households', hid, 'records', `${type}__${id}`);

function makeCode() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

// Creates a household and uploads everything on this device into it.
export async function createHousehold() {
  const { fs } = fb;
  const id = makeCode();
  await fs.setDoc(fs.doc(fb.db, 'households', id), { members: [status.user.email], createdBy: status.user.email, createdAt: Date.now() });
  const recs = [...store.records()];
  for (let i = 0; i < recs.length; i += 400) {
    const batch = fs.writeBatch(fb.db);
    for (const [type, rec] of recs.slice(i, i + 400)) batch.set(recRef(id, type, rec.id), { type, data: rec });
    await batch.commit();
  }
  localStorage.setItem(HH_KEY, id);
  connectHousehold();
}

// Joins an existing household. Its data replaces what is on this device.
export async function joinHousehold(code) {
  const { fs } = fb;
  const id = code.trim().toUpperCase().replace(/\s+/g, '');
  try {
    const snap = await fs.getDoc(fs.doc(fb.db, 'households', id));
    if (!snap.exists()) throw Object.assign(new Error(), { code: 'permission-denied' });
  } catch (e) {
    if (e.code === 'permission-denied') {
      throw new Error(`Couldn't open household ${id}. Check the code, and make sure your partner added ${status.user.email} under Settings → Sync.`);
    }
    throw e;
  }
  localStorage.setItem(HH_KEY, id);
  connectHousehold();
}

export function leaveHousehold() {
  localStorage.removeItem(HH_KEY);
  disconnect();
  status.householdId = null;
  changed();
}

export async function addMember(email) {
  const e = email.trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(e)) throw new Error('Enter a valid email address.');
  await fb.fs.updateDoc(fb.fs.doc(fb.db, 'households', status.householdId), { members: fb.fs.arrayUnion(e) });
}

export async function removeMember(email) {
  await fb.fs.updateDoc(fb.fs.doc(fb.db, 'households', status.householdId), { members: fb.fs.arrayRemove(email) });
}

function report(e) {
  status.error = `Sync error: ${e.message}`;
  changed();
}

function disconnect() {
  unsub?.();
  unsub = null;
  if (store) store.backend = null;
  status.members = [];
}

function connectHousehold() {
  disconnect();
  const hid = localStorage.getItem(HH_KEY);
  status.householdId = hid;
  status.error = null;
  if (!hid || !status.user) return changed();
  const { fs } = fb;

  const u1 = fs.onSnapshot(
    fs.doc(fb.db, 'households', hid),
    (s) => {
      status.members = s.data()?.members || [];
      changed();
    },
    report,
  );

  const u2 = fs.onSnapshot(
    fs.collection(fb.db, 'households', hid, 'records'),
    (snap) => {
      if (snap.metadata.fromCache && snap.empty) return; // wait for the server
      const st = { settings: {} };
      for (const t of TYPES) st[t] = [];
      snap.forEach((d) => {
        const { type, data } = d.data();
        if (type === 'settings') st.settings = data;
        else if (st[type]) st[type].push(data);
      });
      store.replaceAll(st, 'remote');
    },
    report,
  );

  unsub = () => { u1(); u2(); };
  store.backend = {
    put: (type, rec) => fs.setDoc(recRef(hid, type, rec.id), { type, data: rec }).catch(report),
    remove: (type, id) => fs.deleteDoc(recRef(hid, type, id)).catch(report),
  };
  changed();
}
