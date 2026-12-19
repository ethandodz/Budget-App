// App state: kept in memory, saved to localStorage, and (when sync is on)
// mirrored to Firestore through `store.backend`.
import { uid } from './util.js';
import * as D from './dates.js';

const KEY = 'budget-app-data-v1';
export const TYPES = ['categories', 'bills', 'accounts', 'incomes', 'transactions', 'statements', 'billAmounts', 'transfers', 'payAmounts', 'deposits', 'plans'];

export function defaultSettings() {
  return { members: ['Me', 'Partner'], monthStartDay: 1, cardTiming: 'due' };
}

export function defaultState() {
  const period = D.periodKeyFor(D.today(), 1);
  const cat = (name, color, order, rollover = false) => ({ id: uid(), name, budget: 0, rollover, color, order, startPeriod: period });
  return {
    settings: defaultSettings(),
    categories: [
      cat('Groceries', '#16a34a', 1),
      cat('Dining out', '#ea580c', 2),
      cat('Gas', '#0891b2', 3),
      cat('Household', '#7c3aed', 4),
      cat('Fun', '#db2777', 5),
      cat('Personal', '#2563eb', 6),
      cat('Gifts', '#ca8a04', 7, true),
      cat('Misc', '#64748b', 8),
    ],
    bills: [],
    accounts: [{ id: uid(), name: 'Debit card', type: 'debit' }],
    incomes: [],
    transactions: [],
    statements: [],
    billAmounts: [],
    transfers: [],
    payAmounts: [],
    deposits: [],
    plans: [],
  };
}

export function normalize(raw) {
  const s = { settings: { ...defaultSettings(), ...(raw?.settings || {}) } };
  delete s.settings.id;
  for (const t of TYPES) s[t] = Array.isArray(raw?.[t]) ? raw[t] : [];
  // older versions stored paid card statements as `stmtPaid`
  if (Array.isArray(raw?.stmtPaid)) {
    for (const p of raw.stmtPaid) if (!s.statements.some((x) => x.id === p.id)) s.statements.push({ id: p.id, accountId: p.accountId, close: p.close, paid: true });
  }
  // older incomes were a plain monthly amount
  for (const i of s.incomes) if (!i.frequency) Object.assign(i, { frequency: 'monthly', day: i.day || 1 });
  return s;
}

const clean = (obj) => JSON.parse(JSON.stringify(obj)); // drops undefined (Firestore rejects it)

export class Store {
  constructor() {
    this.listeners = new Set();
    this.backend = null;
    this.whoami = () => ''; // set by the app: the name of the person using this phone
    this.state = this.load();
  }

  load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) return normalize(JSON.parse(raw));
    } catch (e) {
      console.warn('Could not read saved data', e);
    }
    return defaultState();
  }

  save() {
    localStorage.setItem(KEY, JSON.stringify(this.state));
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(source) {
    for (const fn of this.listeners) fn(source);
  }

  commit() {
    this.save();
    this.emit('local');
  }

  get(type, id) {
    return this.state[type].find((r) => r.id === id);
  }

  // Saves a record, stamping who added / last changed it and when.
  // { quiet: true } keeps the existing stamps (for bookkeeping edits such
  // as renaming a person).
  put(type, rec, { quiet = false } = {}) {
    const list = this.state[type];
    const id = rec.id || uid();
    const prev = list.find((r) => r.id === id);
    const now = Date.now();
    const by = this.whoami() || undefined;
    const stamps = quiet
      ? {}
      : { updatedAt: now, updatedBy: by, createdAt: rec.createdAt || prev?.createdAt || now, createdBy: rec.createdBy || prev?.createdBy || by };
    const full = clean({ ...rec, id, ...stamps });
    const i = list.findIndex((r) => r.id === full.id);
    if (i >= 0) list[i] = full;
    else list.push(full);
    this.commit();
    this.backend?.put(type, full);
    return full;
  }

  remove(type, id) {
    this.state[type] = this.state[type].filter((r) => r.id !== id);
    this.commit();
    this.backend?.remove(type, id);
  }

  setSettings(patch) {
    this.state.settings = clean({ ...this.state.settings, ...patch, updatedAt: Date.now() });
    this.commit();
    this.backend?.put('settings', { ...this.state.settings, id: 'main' });
  }

  replaceAll(state, source = 'local') {
    this.state = normalize(state);
    this.save();
    this.emit(source);
  }

  // Every record as [type, record], settings included.
  *records() {
    yield ['settings', { ...this.state.settings, id: 'main' }];
    for (const t of TYPES) for (const r of this.state[t]) yield [t, r];
  }
}
