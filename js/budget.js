// Pure budgeting math. Nothing in here touches the DOM or storage, so it is
// easy to test (see test/budget.test.js).
import * as D from './dates.js';
import { sum } from './util.js';

const startDay = (state) => state.settings.monthStartDay || 1;

/* Spending counts toward the budget month of the day you SPENT it, no matter
 * which card you used or when that card's bill is due. */
export function spentIndex(state) {
  const sd = startDay(state);
  const idx = new Map(); // categoryId -> Map(periodKey -> cents)
  for (const t of state.transactions) {
    if (t.billId || !t.categoryId) continue;
    const p = D.periodKeyFor(t.date, sd);
    let m = idx.get(t.categoryId);
    if (!m) idx.set(t.categoryId, (m = new Map()));
    m.set(p, (m.get(p) || 0) + t.amount);
  }
  return idx;
}

/* For each category: budget, carry-over from earlier months (if rollover is
 * on), what's been spent, and what's left. Rollover lets a lumpy category
 * (gifts, car repairs, clothes) save up in quiet months and absorb big ones;
 * overspending also carries forward as a smaller amount next month. */
export function categorySummaries(state, key) {
  const idx = spentIndex(state);
  return state.categories
    .slice()
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name))
    .map((cat) => {
      const m = idx.get(cat.id) || new Map();
      const spent = m.get(key) || 0;
      let carry = 0;
      if (cat.rollover && cat.startPeriod && cat.startPeriod < key) {
        let p = cat.startPeriod;
        for (let i = 0; p < key && i < 240; i++, p = D.shiftPeriod(p, 1)) {
          carry += (cat.budget || 0) - (m.get(p) || 0);
        }
      }
      const available = (cat.budget || 0) + carry;
      return { cat, budget: cat.budget || 0, carry, spent, available, remaining: available - spent };
    });
}

export function billDueInPeriod(bill, key, sd = 1) {
  for (const n of [-1, 0, 1]) {
    const [y, m] = D.shiftPeriod(key, n).split('-').map(Number);
    const d = D.iso(D.dateOn(y, m - 1, bill.dueDay || 1));
    if (D.periodKeyFor(d, sd) === key) return d;
  }
  return null;
}

/* Fixed bills (mortgage, car, insurance...) for a budget month, with the
 * payment transaction if it has been marked paid. */
export function billStatus(state, key) {
  const sd = startDay(state);
  return state.bills
    .filter((b) => !b.startPeriod || b.startPeriod <= key)
    .map((bill) => ({
      bill,
      due: billDueInPeriod(bill, key, sd),
      paid: state.transactions.find((t) => t.billId === bill.id && t.billPeriod === key) || null,
    }))
    .sort((a, b) => (a.due || '').localeCompare(b.due || ''));
}

export function overview(state, key) {
  const cats = categorySummaries(state, key);
  const bills = billStatus(state, key);
  const income = sum(state.incomes, (i) => i.amount);
  const billsTotal = sum(bills, (b) => (b.paid ? b.paid.amount : b.bill.amount));
  const budgetTotal = sum(cats, (c) => c.budget);
  const billsPaid = sum(bills.filter((b) => b.paid), (b) => b.paid.amount);
  const billsUnpaid = sum(bills.filter((b) => !b.paid), (b) => b.bill.amount);
  return {
    cats,
    bills,
    income,
    billsTotal,
    budgetTotal,
    unassigned: income - billsTotal - budgetTotal,
    catSpent: sum(cats, (c) => c.spent),
    leftToSpend: sum(cats, (c) => c.remaining),
    billsPaid,
    billsUnpaid,
  };
}

export const stmtPaidId = (accountId, close) => `${accountId}_${close}`;

/* Where a credit card stands right now: the open cycle (still collecting
 * purchases) and the last closed statement (the bill you actually owe). */
export function cardInfo(state, acct, todayStr) {
  const closingDay = acct.closingDay || 1;
  const dueDay = acct.dueDay || 1;
  const total = (r) =>
    sum(state.transactions.filter((t) => t.accountId === acct.id && t.date >= r.start && t.date <= r.close), (t) => t.amount);
  const curR = D.statementFor(todayStr, closingDay);
  const lastR = D.statementFor(D.addDaysIso(curR.start, -1), closingDay);
  const build = (r) => {
    const paid = state.stmtPaid.find((p) => p.id === stmtPaidId(acct.id, r.close)) || null;
    return { ...r, total: total(r), due: D.dueAfter(r.close, dueDay), paid };
  };
  return { current: build(curR), last: build(lastR) };
}

/* Everything that needs cash in the next `days` days: unpaid bills and card
 * statement payments. Card amounts for still-open cycles are "so far". */
export function upcoming(state, todayStr, days = 31) {
  const sd = startDay(state);
  const end = D.addDaysIso(todayStr, days);
  const cur = D.periodKeyFor(todayStr, sd);
  const items = [];
  for (const key of [cur, D.shiftPeriod(cur, 1), D.shiftPeriod(cur, 2)]) {
    for (const b of billStatus(state, key)) {
      if (b.paid || !b.due || b.due > end) continue;
      if (b.due < todayStr && key !== cur) continue;
      items.push({ kind: 'bill', date: b.due, label: b.bill.name, amount: b.bill.amount, overdue: b.due < todayStr, billId: b.bill.id, period: key });
    }
  }
  for (const acct of state.accounts.filter((a) => a.type === 'credit')) {
    const info = cardInfo(state, acct, todayStr);
    for (const [st, estimate] of [[info.last, false], [info.current, true]]) {
      if (st.paid || st.total <= 0 || st.due > end) continue;
      items.push({ kind: 'card', date: st.due, label: `${acct.name} statement`, amount: st.total, estimate, overdue: st.due < todayStr, accountId: acct.id });
    }
  }
  return items.sort((a, b) => a.date.localeCompare(b.date));
}
