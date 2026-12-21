// Pure budgeting math. Nothing in here touches the DOM or storage, so it is
// easy to test (see test/budget.test.js).
import * as D from './dates.js';
import { sum } from './util.js';

/* The budget period: calendar months starting on monthStartDay, or (with
 * periodMode 'paycheck') 4-week periods of 2 paychecks starting on the
 * periodAnchor payday. Passed to the date helpers as `sd`. */
export const periodSpec = (state) =>
  state.settings.periodMode === 'paycheck' && state.settings.periodAnchor ? { anchor: state.settings.periodAnchor } : state.settings.monthStartDay || 1;
const startDay = periodSpec;
export const payPeriods = (state) => typeof periodSpec(state) === 'object';

// A stored startPeriod as a key of the current kind of period (it may have
// been saved as a month "YYYY-MM" or a pay period "YYYY-MM-DD").
export function normKey(sp, sd) {
  if (!sp) return sp;
  if ((typeof sd === 'object') === (sp.length === 10)) return sp;
  return D.periodKeyFor(sp.length === 7 ? `${sp}-01` : sp, sd);
}

// 'due'      – a credit card purchase counts in the budget month its card
//              bill is due (pay-when-due / cash flow). Default.
// 'purchase' – it counts in the month you bought it.
export const cardMode = (state) => state.settings.cardTiming || 'due';

/* ---------- Paychecks ---------- */

function weekendEarly(d) {
  const w = d.getDay();
  return w === 6 ? D.addDays(d, -1) : w === 0 ? D.addDays(d, -2) : d;
}

/* Pay dates for one income source between start and end (inclusive).
 * frequency: monthly (day), semimonthly (day + day2), biweekly / weekly
 * (anchorDate = any real payday). Monthly-style paydays that land on a
 * weekend move to the Friday before unless weekendEarly === false. */
export function paydaysBetween(inc, start, end) {
  const freq = inc.frequency || 'monthly';
  const dates = new Set();
  if (freq === 'weekly' || freq === 'biweekly') {
    if (!inc.anchorDate) return [];
    const step = freq === 'weekly' ? 7 : 14;
    const k = Math.ceil(D.daysBetween(inc.anchorDate, start) / step);
    for (let d = D.addDaysIso(inc.anchorDate, k * step); d <= end; d = D.addDaysIso(d, step)) dates.add(d);
  } else {
    const days = freq === 'semimonthly' ? [inc.day || 1, inc.day2 || 15] : [inc.day || 1];
    const s = D.parse(start);
    for (let i = -1; i < 400; i++) {
      const base = new Date(s.getFullYear(), s.getMonth() + i, 1);
      if (D.iso(base) > D.addDaysIso(end, 3)) break;
      for (const day of days) {
        let d = D.dateOn(base.getFullYear(), base.getMonth(), day);
        if (inc.weekendEarly !== false) d = weekendEarly(d);
        const iso = D.iso(d);
        if (iso >= start && iso <= end) dates.add(iso);
      }
    }
  }
  return [...dates].sort().map((date) => ({ date, amount: inc.amount || 0, income: inc }));
}

export const payAmountId = (incomeId, date) => `${incomeId}_${date}`;

// Paychecks between start and end. A paycheck whose real amount you entered
// (overtime, a smaller check) uses that amount instead of the usual one.
export function paychecks(state, start, end) {
  const fixed = new Map((state.payAmounts || []).map((a) => [a.id, a]));
  return state.incomes
    .flatMap((i) => paydaysBetween(i, start, end))
    .map((p) => {
      const o = fixed.get(payAmountId(p.income.id, p.date));
      return o ? { ...p, amount: o.amount, usual: p.amount, adjusted: true } : { ...p, usual: p.amount, adjusted: false };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

// One-off money in (bonus, refund, selling something) between two dates.
// Money moved from savings into checking (to cover a short month). It counts
// as money in for that month's budget, but it isn't earnings, so the
// money-over-time graph leaves it out.
export const isFromSavings = (d) => d.kind === 'From savings';

export const depositsBetween = (state, start, end) =>
  (state.deposits || []).filter((d) => d.date >= start && d.date <= end).sort((a, b) => a.date.localeCompare(b.date));

export function nextPayday(state, todayStr) {
  const list = paychecks(state, todayStr, D.addDaysIso(todayStr, 62));
  if (!list.length) return null;
  const date = list[0].date;
  const items = list.filter((p) => p.date === date);
  return { date, items, amount: sum(items, (p) => p.amount) };
}

/* ---------- Credit card statements ---------- */

export const stmtId = (accountId, close) => `${accountId}_${close}`;

export function statementDue(acct, dateStr) {
  const st = D.statementFor(dateStr, acct.closingDay || 1);
  return { ...st, due: D.dueAfter(st.close, acct.dueDay || 1) };
}

/* One statement: what we tracked on it, the real balance if you typed it in
 * from the card's statement, and whether it has been paid. */
export function statementInfo(state, acct, close) {
  const r = D.statementFor(close, acct.closingDay || 1);
  const logged = sum(
    state.transactions.filter((t) => t.accountId === acct.id && t.date >= r.start && t.date <= r.close),
    (t) => t.amount,
  );
  // recurring charges set to hit this card (not yet adjusted by hand)
  const charges = cardCharges(state, r.start, r.close).filter((c) => c.accountId === acct.id);
  const scheduled = sum(charges.filter((c) => !c.override), (c) => c.amount);
  const tracked = logged + scheduled;
  const rec = state.statements.find((x) => x.id === stmtId(acct.id, r.close)) || null;
  let balance = rec && Number.isFinite(rec.balance) ? rec.balance : null;
  // A balance typed in before the statement closed is the balance so far:
  // purchases logged after it, and automatic charges still to come, add on.
  if (balance !== null) {
    const at = rec.balanceAt || rec.updatedAt || 0;
    const on = at ? D.iso(new Date(at)) : null;
    if (on && on < r.close) {
      balance +=
        sum(state.transactions.filter((t) => t.accountId === acct.id && t.date >= r.start && t.date <= r.close && (t.createdAt || 0) > at), (t) => t.amount) +
        sum(charges.filter((c) => !c.override && c.date > on), (c) => c.amount);
    }
  }
  return {
    acct,
    start: r.start,
    close: r.close,
    due: D.dueAfter(r.close, acct.dueDay || 1),
    tracked,
    scheduled,
    charges,
    balance,
    amount: balance ?? tracked,
    paid: !!rec?.paid,
  };
}

// Statements of one card whose payment is due inside budget month `key`.
export function statementsDueIn(state, acct, key) {
  const sd = startDay(state);
  const s = D.parse(D.periodRange(key, sd).start);
  const out = [];
  for (let n = -2; n <= 1; n++) {
    const close = D.iso(D.dateOn(s.getFullYear(), s.getMonth() + n, acct.closingDay || 1));
    if (D.periodKeyFor(D.dueAfter(close, acct.dueDay || 1), sd) === key) out.push(statementInfo(state, acct, close));
  }
  return out;
}

/* Where a credit card stands right now: the open cycle (still collecting
 * purchases) and the last closed statement (the bill you actually owe). */
export function cardInfo(state, acct, todayStr) {
  const cur = D.statementFor(todayStr, acct.closingDay || 1);
  const lastClose = D.statementFor(D.addDaysIso(cur.start, -1), acct.closingDay || 1).close;
  return { current: statementInfo(state, acct, cur.close), last: statementInfo(state, acct, lastClose) };
}

/* ---------- Which budget month a transaction counts in ---------- */

export function makePeriodOf(state) {
  const sd = startDay(state);
  const byDue = cardMode(state) === 'due';
  const accts = new Map(state.accounts.map((a) => [a.id, a]));
  return (t) => {
    if (t.billId && !t.billOcc) return t.billPeriod;
    const a = byDue ? accts.get(t.accountId) : null;
    if (a && a.type === 'credit') return D.periodKeyFor(statementDue(a, t.date).due, sd);
    return D.periodKeyFor(t.date, sd);
  };
}

export const txPeriod = (state, t) => makePeriodOf(state)(t);

function spentIndex(state) {
  const periodOf = makePeriodOf(state);
  const credit = new Set(state.accounts.filter((a) => a.type === 'credit').map((a) => a.id));
  const idx = new Map(); // categoryId -> Map(periodKey -> {spent, card})
  for (const t of state.transactions) {
    if (t.billId || !t.categoryId) continue;
    const p = periodOf(t);
    let m = idx.get(t.categoryId);
    if (!m) idx.set(t.categoryId, (m = new Map()));
    const e = m.get(p) || { spent: 0, card: 0 };
    e.spent += t.amount;
    if (credit.has(t.accountId)) e.card += t.amount;
    m.set(p, e);
  }
  return idx;
}

/* For each category: budget, carry-over from earlier months (if rollover is
 * on), what's been spent, and what's left. Rollover lets a lumpy category
 * save up in quiet months and absorb big ones; overspending also carries
 * forward as a smaller amount next month. */
export function categorySummaries(state, key) {
  const idx = spentIndex(state);
  return state.categories
    .slice()
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name))
    .map((cat) => {
      const m = idx.get(cat.id) || new Map();
      const { spent, card } = m.get(key) || { spent: 0, card: 0 };
      let carry = 0;
      // roll over from when the category was added, but never from before the budget's start
      const sp = normKey(cat.startPeriod, startDay(state));
      const from = sp && sp > firstPeriod(state) ? sp : firstPeriod(state);
      if (cat.rollover && cat.startPeriod && from < key) {
        let p = from;
        for (let i = 0; p < key && i < 240; i++, p = D.shiftPeriod(p, 1)) {
          carry += (cat.budget || 0) - (m.get(p)?.spent || 0);
        }
      }
      const available = (cat.budget || 0) + carry;
      return { cat, budget: cat.budget || 0, carry, spent, fromCards: card, available, remaining: available - spent };
    });
}

/* ---------- Fixed bills ----------
 * A bill is either paid from the bank (you tick it off) or charged
 * automatically to a credit card (bill.cardId) on its day each month. Card
 * charges post by themselves, land on the statement covering the charge
 * date, and - in pay-when-due mode - count in the month that card bill is
 * due, just like a purchase.
 */

export const billCard = (state, bill) => (bill.cardId && state.accounts.find((a) => a.id === bill.cardId && a.type === 'credit')) || null;

// The date a monthly bill is due within a budget period, or null if it
// isn't due in it (a 4-week pay period sometimes misses a monthly bill).
export function billDueInPeriod(bill, key, sd = 1) {
  const { start, end } = D.periodRange(key, sd);
  const s = D.parse(start);
  for (let n = 0; n <= 2; n++) {
    const d = D.iso(D.dateOn(s.getFullYear(), s.getMonth() + n, bill.dueDay || 1));
    if (d >= start && d <= end) return d;
  }
  return null;
}

// Every automatic card charge with a charge date between start and end.
// `occ` ("YYYY-MM") names the month of that charge; a transaction with
// { billId, billOcc } replaces the usual amount for that one month.
export function cardCharges(state, start, end) {
  const out = [];
  const s = D.parse(start);
  for (const bill of state.bills) {
    const card = billCard(state, bill);
    if (!card) continue;
    // A recurring charge has usually been hitting the card for a while
    // before it's entered here, so count the two months before it was added:
    // those charges are on statements you still have to pay.
    const firstOcc = bill.startPeriod ? D.shiftPeriod(bill.startPeriod.slice(0, 7), -2) : null;
    for (let i = -1; i < 400; i++) {
      const y = s.getFullYear();
      const m = s.getMonth() + i;
      const first = new Date(y, m, 1);
      if (D.iso(first) > end) break;
      const date = D.iso(D.dateOn(y, m, bill.dueDay || 1));
      const occ = `${first.getFullYear()}-${D.pad(first.getMonth() + 1)}`;
      if (date < start || date > end || (firstOcc && occ < firstOcc)) continue;
      const override = state.transactions.find((t) => t.billId === bill.id && t.billOcc === occ) || null;
      const amount = override ? override.amount : billEstimate(state, bill, occ);
      out.push({ bill, date, occ, accountId: card.id, card, amount, override, estimated: !override && !!bill.varies });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/* For a payment whose amount changes month to month (bill.varies), the
 * planned amount is the average of its last 3 real amounts before `before`
 * ("YYYY-MM": a budget month for bank bills, a charge month for card
 * charges). Real amounts are payments, card-charge amounts you entered, and
 * bill amounts typed in before paying. Until there are any, it's the typical
 * amount you entered. */
export function billEstimate(state, bill, before) {
  const typical = bill.amount || 0;
  if (!bill.varies) return typical;
  const seen = new Map();
  for (const t of state.transactions) {
    const k = t.billId === bill.id ? t.billOcc || t.billPeriod : null;
    if (k && k < before) seen.set(k, t.amount);
  }
  for (const a of state.billAmounts || []) {
    if (a.billId === bill.id && a.period < before && !seen.has(a.period)) seen.set(a.period, a.amount);
  }
  if (!seen.size) return typical;
  const last = [...seen].sort((x, y) => y[0].localeCompare(x[0])).slice(0, 3);
  return Math.round(sum(last, (x) => x[1]) / last.length);
}

export const billAmountId = (billId, period) => `${billId}_${period}`;

// How often a fixed payment you pay yourself comes round. Card charges are
// always monthly.
export const billFreq = (bill) => (bill.cardId ? 'monthly' : bill.frequency || 'monthly');

/* Dates (and amounts) of a repeating payment between start and end:
 * 'payday'   – after each paycheck of bill.incomeId (or every paycheck if
 *              none), a fixed amount or bill.percent of that paycheck;
 * 'weekly' / 'biweekly' – every 7 / 14 days from bill.anchorDate. */
export function billOccurrences(state, bill, start, end) {
  const freq = bill.frequency || 'monthly';
  if (freq === 'payday') {
    const incs = state.incomes.filter((i) => !bill.incomeId || i.id === bill.incomeId);
    const byDate = new Map();
    for (const inc of incs) for (const p of paydaysBetween(inc, start, end)) byDate.set(p.date, (byDate.get(p.date) || 0) + p.amount);
    return [...byDate]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, pay]) => ({ date, amount: bill.percent ? Math.round((pay * bill.percent) / 100) : bill.amount || 0, pay }));
  }
  if (freq === 'weekly' || freq === 'biweekly') {
    return paydaysBetween({ frequency: freq, anchorDate: bill.anchorDate }, start, end).map((p) => ({ date: p.date, amount: bill.amount || 0 }));
  }
  return [];
}

/* Fixed bills for a budget month. Each entry: { bill, due, amount, paid,
 * card, charged, occ, estimated, entered }. `paid` is the payment
 * transaction for bank bills; card charges count as done once their charge
 * date has passed. `estimated` means the amount is a guess (it varies and
 * the real amount isn't known yet); `entered` is a bill amount typed in
 * before paying. */
export function billStatus(state, key, todayStr = D.today()) {
  const sd = startDay(state);
  const periodOf = makePeriodOf(state);
  const out = [];
  const { start } = D.periodRange(key, sd);
  // charges that could count in this month: from ~3 months before
  const charges = cardCharges(state, D.addDaysIso(start, -100), D.addDaysIso(start, 45));
  for (const bill of state.bills) {
    const card = billCard(state, bill);
    if (card) {
      for (const c of charges) {
        if (c.bill !== bill || periodOf({ accountId: card.id, date: c.date }) !== key) continue;
        out.push({ bill, due: c.date, amount: c.amount, paid: c.override, card, occ: c.occ, charged: c.date <= todayStr, adjusted: !!c.override, estimated: c.estimated, entered: null });
      }
      continue;
    }
    if (bill.startPeriod && normKey(bill.startPeriod, sd) > key) continue;
    if ((bill.frequency || 'monthly') !== 'monthly') {
      const { end } = D.periodRange(key, sd);
      for (const o of billOccurrences(state, bill, start, end)) {
        const paid = state.transactions.find((t) => t.billId === bill.id && t.billDate === o.date) || null;
        out.push({ bill, due: o.date, occ: o.date, amount: paid ? paid.amount : o.amount, paid, card: null, charged: false, estimated: false, entered: null, repeat: true });
      }
      continue;
    }
    const due = billDueInPeriod(bill, key, sd);
    if (!due) continue;
    const paid = state.transactions.find((t) => t.billId === bill.id && t.billPeriod === key && !t.billDate) || null;
    const entered = (state.billAmounts || []).find((a) => a.id === billAmountId(bill.id, key)) || null;
    const amount = paid ? paid.amount : entered ? entered.amount : billEstimate(state, bill, key);
    out.push({ bill, due, amount, paid, card: null, charged: false, estimated: !paid && !entered && !!bill.varies, entered });
  }
  return out.sort((a, b) => (a.due || '').localeCompare(b.due || ''));
}

/* ---------- The month at a glance ---------- */

export function overview(state, key, todayStr = D.today()) {
  const { start, end } = D.periodRange(key, startDay(state));
  const cats = categorySummaries(state, key);
  const bills = billStatus(state, key, todayStr);
  const pay = paychecks(state, start, end);
  const byDue = cardMode(state) === 'due';
  const cards = state.accounts
    .filter((a) => a.type === 'credit')
    .flatMap((a) => statementsDueIn(state, a, key))
    .sort((a, b) => a.due.localeCompare(b.due));
  // In pay-when-due mode the itemised card purchases are already in the
  // categories. The rest of a typed-in statement balance (purchases from
  // before you started tracking, interest, fees) is treated like a bill: it
  // comes out of income before the spending budget, not out of a category.
  const cardAdjust = byDue ? sum(cards, (c) => (c.balance === null ? 0 : c.balance - c.tracked)) : 0;
  const extra = depositsBetween(state, start, end);
  const income = sum(pay, (p) => p.amount) + sum(extra, (d) => d.amount);
  const fixedTotal = sum(bills, (b) => b.amount);
  const billsTotal = fixedTotal + cardAdjust;
  const done = (b) => (b.card ? b.charged : !!b.paid);
  const budgetTotal = sum(cats, (c) => c.budget);
  const unassigned = income - billsTotal - budgetTotal;
  return {
    cats,
    bills,
    pay,
    extra,
    cards,
    cardAdjust,
    income,
    fixedTotal,
    billsTotal,
    budgetTotal,
    unassigned,
    unplanned: unassigned,
    catSpent: sum(cats, (c) => c.spent),
    leftToSpend: sum(cats, (c) => c.remaining),
    billsPaid: sum(bills.filter(done), (b) => b.amount),
    billsUnpaid: sum(bills.filter((b) => !done(b)), (b) => b.amount),
  };
}

/* Money in and out over the next `days` days: paychecks, unpaid bills and
 * card payments. Card amounts for still-open cycles are "so far". */
export function upcoming(state, todayStr, days = 31) {
  const sd = startDay(state);
  const end = D.addDaysIso(todayStr, days);
  const cur = D.periodKeyFor(todayStr, sd);
  const items = [];
  for (const p of paychecks(state, todayStr, end)) {
    items.push({ kind: 'pay', date: p.date, label: p.income.name, amount: p.amount, incomeId: p.income.id });
  }
  for (const key of [cur, D.shiftPeriod(cur, 1), D.shiftPeriod(cur, 2)]) {
    for (const b of billStatus(state, key, todayStr)) {
      if (b.card || b.paid || !b.due || b.due > end || b.due < todayStr) continue;
      items.push({ kind: 'bill', date: b.due, label: b.bill.name, amount: b.amount, estimate: b.estimated });
    }
  }
  for (const acct of state.accounts.filter((a) => a.type === 'credit')) {
    const info = cardInfo(state, acct, todayStr);
    for (const [st, open] of [[info.last, false], [info.current, true]]) {
      if (st.paid || st.amount <= 0 || st.due > end || st.due < todayStr) continue;
      items.push({ kind: 'card', date: st.due, label: `${acct.name} payment`, amount: st.amount, estimate: open });
    }
  }
  // paychecks first on the same day
  return items.sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'pay' ? -1 : b.kind === 'pay' ? 1 : 0));
}

/* ---------- Today: what's left until payday / month end ---------- */

export function todayPlan(state, todayStr = D.today()) {
  const sd = startDay(state);
  const key = D.periodKeyFor(todayStr, sd);
  const { end } = D.periodRange(key, sd);
  const ov = overview(state, key, todayStr);
  const daysLeft = D.daysBetween(todayStr, end) + 1; // including today
  const pay = nextPayday(state, todayStr);
  const untilPay = pay ? D.daysBetween(todayStr, pay.date) : null;
  // money that still has to go out before the next payday (or month end)
  const horizon = pay && pay.date <= end ? D.addDaysIso(pay.date, -1) : end;
  const dueSoon = upcoming(state, todayStr, D.daysBetween(todayStr, horizon)).filter((i) => i.kind !== 'pay' && i.date <= horizon);
  return {
    today: todayStr,
    key,
    end,
    daysLeft,
    payday: pay,
    untilPay,
    horizon,
    dueSoon,
    dueSoonTotal: sum(dueSoon, (i) => i.amount),
    leftToSpend: ov.leftToSpend,
    perDay: daysLeft > 0 ? Math.floor(Math.max(0, ov.leftToSpend) / daysLeft) : 0,
  };
}

/* ---------- Month wrap-up: how far under budget, what can go to savings ----
 * Left over = income − fixed payments − spending, where a rollover category
 * counts as its full budget (unspent money there is already saved up for
 * later), and card balances you typed in count too. Transfers to savings you
 * recorded for the month come off what's still free to move. */
export function monthWrap(state, key, todayStr = D.today()) {
  const { start, end } = D.periodRange(key, startDay(state));
  const ov = overview(state, key, todayStr);
  const cats = ov.cats.map((c) => ({ ...c, under: c.budget - c.spent }));
  const plain = cats.filter((c) => !c.cat.rollover);
  const roll = cats.filter((c) => c.cat.rollover);
  const spending = sum(plain, (c) => c.spent);
  const setAside = sum(roll, (c) => c.budget);
  const leftOver = ov.income - ov.billsTotal - spending - setAside;
  const transfers = (state.transfers || []).filter((t) => t.period === key).sort((a, b) => a.date.localeCompare(b.date));
  const moved = sum(transfers, (t) => t.amount);
  return {
    key,
    start,
    end,
    finished: todayStr > end,
    income: ov.income,
    bills: ov.billsTotal,
    spending,
    setAside,
    leftOver,
    planned: ov.unassigned, // income nobody budgeted for
    underBudget: sum(plain, (c) => c.under), // categories: budget − spent
    cats: plain.filter((c) => c.budget || c.spent).sort((a, b) => b.under - a.under),
    rollover: roll.filter((c) => c.budget || c.spent),
    transfers,
    moved,
    canMove: Math.max(0, leftOver - moved),
  };
}

/* ---------- This month so far ----------
 * Paychecks already received this month, and bills / card payments whose
 * due date has passed but that aren't ticked off (usually: already paid
 * before you started using the app). */
export function soFar(state, todayStr = D.today()) {
  const sd = startDay(state);
  const key = D.periodKeyFor(todayStr, sd);
  const { start } = D.periodRange(key, sd);
  const yesterday = D.addDaysIso(todayStr, -1);
  const received = yesterday >= start ? paychecks(state, start, yesterday) : [];
  const due = [];
  for (const b of billStatus(state, key, todayStr)) {
    if (b.card || b.paid || !b.due || b.due >= todayStr) continue;
    due.push({ kind: 'bill', date: b.due, label: b.bill.name, amount: b.amount, bill: b.bill, occ: b.repeat ? b.occ : null });
  }
  for (const acct of state.accounts.filter((a) => a.type === 'credit')) {
    for (const st of statementsDueIn(state, acct, key)) {
      if (st.paid || st.amount <= 0 || st.due >= todayStr) continue;
      due.push({ kind: 'card', date: st.due, label: `${acct.name} payment`, amount: st.amount, acct, close: st.close });
    }
  }
  due.sort((a, b) => a.date.localeCompare(b.date));
  return { key, received, receivedTotal: sum(received, (p) => p.amount), pastDue: due, pastDueTotal: sum(due, (i) => i.amount) };
}

/* ---------- Money over time (checking cash flow) ----------
 * A running total that starts at $0 on `start` (default Jan 1, 2027). It
 * goes up with paychecks and extra income, and down with money that leaves
 * checking: debit / cash purchases, bills you ticked off as paid (unless
 * paid with a credit card), and credit card bills marked paid. Card
 * purchases themselves don't count until the card is paid. Transfers to
 * savings don't count (it's still your money); they're returned as markers.
 * `projection` runs from today to the end of the budget month: scheduled
 * paychecks, unpaid bills and card payments, and the rest of the spending
 * budget spread evenly over the remaining days. */
export const trendStart = (state) => state.settings.trendStart || '2027-01-01';
// The budget month the app starts in; earlier months are ignored.
export const firstPeriod = (state) => D.periodKeyFor(trendStart(state), startDay(state));

/* Everything coming into and going out of checking in one budget month, by
 * date: paychecks and extra income in; bills you pay and card bills out.
 * (Automatic card charges are inside their card bills.) */
export function monthInOut(state, key, todayStr = D.today()) {
  const sd = startDay(state);
  const { start, end } = D.periodRange(key, sd);
  const items = [];
  for (const p of paychecks(state, start, end)) items.push({ kind: 'pay', date: p.date, label: p.income.name, amount: p.amount, incomeId: p.income.id, done: p.date <= todayStr });
  for (const d of depositsBetween(state, start, end)) items.push({ kind: isFromSavings(d) ? 'savings' : 'extra', date: d.date, label: d.note || 'Extra income', amount: d.amount, id: d.id, done: d.date <= todayStr });
  for (const b of billStatus(state, key, todayStr)) {
    if (b.card || !b.due) continue;
    items.push({ kind: 'bill', date: b.due, label: b.bill.name, amount: -b.amount, done: !!b.paid, estimate: b.estimated, billId: b.bill.id, occ: b.repeat ? b.occ : null, period: key });
  }
  for (const acct of state.accounts.filter((a) => a.type === 'credit')) {
    for (const st of statementsDueIn(state, acct, key)) {
      if (st.amount <= 0) continue;
      items.push({ kind: 'card', date: st.due, label: `${acct.name} bill`, amount: -st.amount, done: st.paid, estimate: st.close >= todayStr, acct, close: st.close });
    }
  }
  items.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
  const into = sum(items.filter((i) => i.amount > 0), (i) => i.amount);
  const out = -sum(items.filter((i) => i.amount < 0), (i) => i.amount);
  return { key, items, in: into, out, net: into - out };
}

export function cashFlow(state, todayStr = D.today(), start = trendStart(state)) {
  const credit = new Set(state.accounts.filter((a) => a.type === 'credit').map((a) => a.id));
  const fromChecking = (t) => !t.accountId || !credit.has(t.accountId);
  const events = [];
  const add = (date, amount, label, kind) => {
    if (date >= start && date <= todayStr && amount) events.push({ date, amount, label, kind });
  };
  for (const p of paychecks(state, start, todayStr)) add(p.date, p.amount, p.income.name, 'pay');
  for (const d of depositsBetween(state, start, todayStr)) if (!isFromSavings(d)) add(d.date, d.amount, d.note || 'Extra income', 'extra');
  const catName = new Map(state.categories.map((c) => [c.id, c.name]));
  const billName = new Map(state.bills.map((b) => [b.id, b.name]));
  for (const t of state.transactions) {
    if (t.billOcc || !fromChecking(t)) continue; // automatic card charges / card purchases
    if (t.billId) add(t.date, -t.amount, billName.get(t.billId) || 'Bill', 'bill');
    else if (t.categoryId) add(t.date, -t.amount, t.note || catName.get(t.categoryId) || 'Spending', 'spend');
  }
  for (const rec of state.statements) {
    const acct = state.accounts.find((a) => a.id === rec.accountId);
    if (!rec.paid || !acct) continue;
    const st = statementInfo(state, acct, rec.close);
    add(rec.paidDate || st.due, -st.amount, `${acct.name} payment`, 'card');
  }
  events.sort((a, b) => a.date.localeCompare(b.date));

  // one point per day: the total at the end of that day
  const days = [];
  let total = 0;
  let i = 0;
  if (start <= todayStr) {
    for (let d = start; d <= todayStr; d = D.addDaysIso(d, 1)) {
      const today = [];
      while (i < events.length && events[i].date === d) today.push(events[i++]);
      total += sum(today, (e) => e.amount);
      days.push({ date: d, total, events: today });
    }
  }

  // where the rest of the budget month is likely to end up
  const sd = startDay(state);
  const key = D.periodKeyFor(todayStr, sd);
  const { end } = D.periodRange(key, sd);
  const projection = [];
  if (start <= todayStr && todayStr < end) {
    const tomorrow = D.addDaysIso(todayStr, 1);
    const ahead = [];
    for (const p of paychecks(state, tomorrow, end)) ahead.push({ date: p.date, amount: p.amount, label: p.income.name, kind: 'pay' });
    for (const b of billStatus(state, key, todayStr)) {
      if (b.card || b.paid || !b.due) continue;
      ahead.push({ date: b.due < tomorrow ? tomorrow : b.due, amount: -b.amount, label: b.bill.name, kind: 'bill' });
    }
    for (const acct of state.accounts.filter((a) => a.type === 'credit')) {
      for (const st of statementsDueIn(state, acct, key)) {
        if (st.paid || st.amount <= 0) continue;
        ahead.push({ date: st.due < tomorrow ? tomorrow : st.due, amount: -st.amount, label: `${acct.name} payment`, kind: 'card' });
      }
    }
    const left = Math.max(0, overview(state, key, todayStr).leftToSpend);
    const nDays = D.daysBetween(todayStr, end);
    let t = total;
    let spread = 0;
    for (let n = 1, d = tomorrow; d <= end; n++, d = D.addDaysIso(d, 1)) {
      const share = Math.round((left * n) / nDays) - spread; // even, and adds up exactly
      spread += share;
      const list = ahead.filter((e) => e.date === d);
      t += sum(list, (e) => e.amount) - share;
      projection.push({ date: d, total: t, events: list, spending: share });
    }
  }

  const markers = (state.transfers || []).filter((x) => x.date >= start && x.date <= todayStr).map((x) => ({ date: x.date, amount: x.amount, note: x.note }));

  // month by month (the table under the graph)
  const months = new Map();
  for (const e of events) {
    const k = D.periodKeyFor(e.date, sd);
    const m = months.get(k) || { key: k, in: 0, out: 0 };
    if (e.amount > 0) m.in += e.amount;
    else m.out -= e.amount;
    months.set(k, m);
  }
  let run = 0;
  const monthList = [...months.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((m) => ((run += m.in - m.out), { ...m, net: m.in - m.out, total: run }));

  return { start, today: todayStr, total, days, events, projection, projectedEnd: projection.length ? projection[projection.length - 1].total : total, end, markers, months: monthList };
}

/* ---------- Splitting a typed-in card balance into categories ----------
 * When you type in a statement balance that's bigger than what you logged
 * (purchases from before you started), you can say roughly which
 * categories it was. Each part is saved as one card purchase dated on the
 * statement's closing day ({ lumpOf: statement id }), so it uses up that
 * category's budget and the "not itemized" gap shrinks by the same amount.
 * The card bill stays exactly the balance you typed. */
export function statementGap(state, acct, close) {
  const st = statementInfo(state, acct, close);
  const id = stmtId(acct.id, close);
  const lumps = state.transactions.filter((t) => t.lumpOf === id);
  const lumped = sum(lumps, (t) => t.amount);
  const base = st.tracked - lumped; // what you logged yourself
  return { st, id, lumps, lumped, gap: st.balance === null ? 0 : Math.max(0, st.balance - base) };
}

// Split `total` across categories in proportion to their monthly budgets
// (whole cents, adds up exactly).
export function splitByBudget(state, total) {
  const cats = state.categories.filter((c) => (c.budget || 0) > 0);
  const all = sum(cats, (c) => c.budget);
  const out = {};
  if (!all || total <= 0) return out;
  let given = 0;
  cats.forEach((c, i) => {
    const share = i === cats.length - 1 ? total - given : Math.round((total * c.budget) / all);
    given += share;
    out[c.id] = share;
  });
  return out;
}

/* ---------- How each category is doing ----------
 * "pace" compares spending with how far through the month you are: with
 * 40% of the month gone, spending 40% of a category's money is on track.
 * status: over (past its budget), fast (well ahead of pace), good (well
 * under pace), ok. Past months use the whole month; future months have no
 * pace yet. */
export function categoryPace(state, key, todayStr = D.today()) {
  const { start, end } = D.periodRange(key, startDay(state));
  const total = D.daysBetween(start, end) + 1;
  const frac = todayStr < start ? 0 : todayStr > end ? 1 : (D.daysBetween(start, todayStr) + 1) / total;
  const cats = categorySummaries(state, key).map((c) => {
    const expected = Math.round(c.available * frac);
    const slack = Math.max(1000, Math.round(c.available * 0.1)); // $10 or 10% either way is "on track"
    const ahead = c.spent - expected; // > 0: spending faster than the month
    const status = c.remaining < 0 ? 'over' : frac > 0 && frac < 1 && ahead > slack ? 'fast' : frac > 0 && c.available > 0 && -ahead > slack ? 'good' : 'ok';
    return { ...c, expected, ahead, status };
  });
  const by = (s) => cats.filter((c) => c.status === s);
  return {
    frac,
    cats,
    over: by('over').sort((a, b) => a.remaining - b.remaining),
    fast: by('fast').sort((a, b) => b.ahead - a.ahead),
    good: by('good').sort((a, b) => a.ahead - b.ahead),
  };
}

/* ---------- Planned spending (calendar) ----------
 * A plan is spending you intend to do on a day, with a budget: "Groceries
 * every Monday, $150". It doesn't add to the budget (it's part of that
 * category's money); it lets you compare what you meant to spend with
 * what you logged in that category on that day.
 * plan: { name, categoryId, amount, date, repeat: once|weekly|biweekly|monthly, until?, skips? } */
export const PLAN_REPEAT = { once: 'Just once', weekly: 'Every week', biweekly: 'Every 2 weeks', monthly: 'Every month' };

export function planOccurrences(plan, start, end) {
  const out = [];
  if (!plan.date) return out;
  const skip = new Set(plan.skips || []);
  const until = plan.until || '9999-12-31';
  const last = end < until ? end : until;
  const push = (d) => { if (d >= start && d <= last && d >= plan.date && !skip.has(d)) out.push(d); };
  const rep = plan.repeat || 'once';
  if (rep === 'weekly' || rep === 'biweekly') {
    const step = rep === 'weekly' ? 7 : 14;
    let d = plan.date;
    if (d < start) d = D.addDaysIso(d, Math.floor(D.daysBetween(d, start) / step) * step);
    for (; d <= last; d = D.addDaysIso(d, step)) push(d);
  } else if (rep === 'monthly') {
    const day = Number(plan.date.slice(8));
    const s = D.parse(start < plan.date ? plan.date : start);
    for (let i = 0; i < 400; i++) {
      const first = new Date(s.getFullYear(), s.getMonth() + i, 1);
      if (D.iso(first) > last) break;
      push(D.iso(D.dateOn(first.getFullYear(), first.getMonth(), day)));
    }
  } else push(plan.date);
  return out;
}

// Each planned day in [start, end] with what was actually logged in that
// category that day. Plans sharing a category and day split the spending
// in proportion to their budgets.
export function plannedSpending(state, start, end, todayStr = D.today()) {
  const spent = new Map();
  for (const t of state.transactions) {
    if (t.billId || !t.categoryId || t.date < start || t.date > end) continue;
    const k = `${t.categoryId}|${t.date}`;
    const e = spent.get(k) || { amount: 0, n: 0 };
    e.amount += t.amount;
    e.n += 1;
    spent.set(k, e);
  }
  const occ = [];
  for (const plan of state.plans || []) for (const date of planOccurrences(plan, start, end)) occ.push({ plan, date, budget: plan.amount || 0 });
  const groups = new Map();
  for (const o of occ) {
    const k = `${o.plan.categoryId}|${o.date}`;
    groups.set(k, (groups.get(k) || 0) + o.budget);
  }
  const catName = new Map(state.categories.map((c) => [c.id, c]));
  return occ
    .map((o) => {
      const k = `${o.plan.categoryId}|${o.date}`;
      const s = spent.get(k);
      const groupBudget = groups.get(k);
      const actual = !s ? 0 : groupBudget ? Math.round((s.amount * o.budget) / groupBudget) : s.amount;
      const logged = !!s;
      const status = logged ? (actual > o.budget ? 'over' : 'under') : o.date < todayStr ? 'none' : o.date === todayStr ? 'today' : 'planned';
      return { ...o, cat: catName.get(o.plan.categoryId) || null, actual, logged, count: s ? s.n : 0, diff: o.budget - actual, status };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || (a.plan.name || '').localeCompare(b.plan.name || ''));
}

// Everything on each day from start to end: paychecks, extra income, bills,
// card bills, automatic card charges, planned spending and what was spent.
export function calendarDays(state, start, end, todayStr = D.today()) {
  const sd = startDay(state);
  const days = new Map();
  const day = (d) => {
    if (!days.has(d)) days.set(d, { date: d, items: [], plans: [], spent: 0, txs: [] });
    return days.get(d);
  };
  const inRange = (d) => d && d >= start && d <= end;
  for (let k = D.periodKeyFor(start, sd); k <= D.periodKeyFor(end, sd); k = D.shiftPeriod(k, 1)) {
    for (const i of monthInOut(state, k, todayStr).items) if (inRange(i.date)) day(i.date).items.push(i);
  }
  for (const c of cardCharges(state, start, end)) {
    day(c.date).items.push({ kind: 'charge', date: c.date, label: c.bill.name, amount: -c.amount, card: c.card, billId: c.bill.id, occ: c.occ, estimate: c.estimated, done: c.date <= todayStr });
  }
  for (const p of plannedSpending(state, start, end, todayStr)) day(p.date).plans.push(p);
  for (const t of state.transactions) {
    if (t.billId || !t.categoryId || !inRange(t.date)) continue;
    const d = day(t.date);
    d.spent += t.amount;
    d.txs.push(t);
  }
  return days;
}

/* ---------- Weekly money meeting ----------
 * What has happened so far in the budget month and what's still to come. */
export function meeting(state, key, todayStr = D.today()) {
  const { start, end } = D.periodRange(key, startDay(state));
  const started = todayStr >= start;
  const cutoff = todayStr > end ? end : todayStr;
  const io = monthInOut(state, key, todayStr);
  const past = io.items.filter((i) => started && i.date <= cutoff);
  const ahead = io.items.filter((i) => !started || i.date > cutoff);
  const plans = plannedSpending(state, start, end, todayStr);
  const plansDone = plans.filter((p) => p.date < todayStr || (p.date === todayStr && p.logged));
  const plansAhead = plans.filter((p) => !plansDone.includes(p));
  const logged = plansDone.filter((p) => p.logged);
  const weekFrom = D.addDaysIso(cutoff, -6);
  const week = state.transactions.filter((t) => !t.billId && t.categoryId && t.date >= (weekFrom > start ? weekFrom : start) && t.date <= cutoff && started);
  const byCat = new Map();
  for (const t of week) byCat.set(t.categoryId, (byCat.get(t.categoryId) || 0) + t.amount);
  const catName = new Map(state.categories.map((c) => [c.id, c]));
  const ov = overview(state, key, todayStr);
  const pace = categoryPace(state, key, todayStr);
  const pastDue = past.filter((i) => (i.kind === 'bill' || i.kind === 'card') && !i.done && i.date < todayStr);
  return {
    key,
    start,
    end,
    started,
    daysLeft: Math.max(0, D.daysBetween(cutoff, end) + (started ? 0 : 1)),
    soFar: {
      received: sum(past.filter((i) => i.amount > 0), (i) => i.amount),
      paid: -sum(past.filter((i) => i.amount < 0 && i.done), (i) => i.amount),
      items: past,
    },
    week: {
      from: weekFrom > start ? weekFrom : start,
      total: sum(week, (t) => t.amount),
      count: week.length,
      cats: [...byCat].map(([id, amount]) => ({ cat: catName.get(id) || null, amount })).sort((a, b) => b.amount - a.amount),
    },
    plansDone,
    plansSummary: { budget: sum(logged, (p) => p.budget), actual: sum(logged, (p) => p.actual), missing: plansDone.filter((p) => !p.logged).length },
    ahead: {
      items: ahead,
      in: sum(ahead.filter((i) => i.amount > 0), (i) => i.amount),
      out: -sum(ahead.filter((i) => i.amount < 0), (i) => i.amount),
      plans: plansAhead,
      planned: sum(plansAhead, (p) => p.budget),
    },
    leftToSpend: ov.leftToSpend,
    budgetTotal: ov.budgetTotal,
    catSpent: ov.catSpent,
    net: io.net,
    over: pace.over,
    fast: pace.fast,
    good: pace.good,
    pastDue,
  };
}

/* ---------- Switching between months and pay periods ----------
 * What has to change when the kind of budget period changes: category
 * amounts are scaled (12 months = 13 four-week periods), and records tied to
 * a period (bill payments, bill amounts entered, savings transfers) move to
 * the new period holding the same date. Returns the settings and the records
 * to save / remove. */
export function periodSwitch(state, toPay, anchor) {
  const oldSd = periodSpec(state);
  const settings = toPay
    ? { periodMode: 'paycheck', periodAnchor: anchor, trendStart: anchor }
    : { periodMode: 'month' };
  const newSd = toPay ? { anchor } : state.settings.monthStartDay || 1;
  // only rescale when the kind of period changes (not when the start payday moves)
  const [num, den] = toPay === payPeriods(state) ? [1, 1] : toPay ? [12, 13] : [13, 12];
  const factor = num / den;
  const puts = [];
  const removes = [];
  for (const c of state.categories) {
    if (c.budget && factor !== 1) puts.push(['categories', { ...c, budget: Math.round((c.budget * num) / den / 100) * 100 }]);
  }
  const bills = new Map(state.bills.map((b) => [b.id, b]));
  const moveKey = (oldKey, bill) => {
    const due = bill && (bill.frequency || 'monthly') === 'monthly' && !bill.cardId ? billDueInPeriod(bill, oldKey, oldSd) : null;
    return D.periodKeyFor(due || D.periodRange(oldKey, oldSd).start, newSd);
  };
  for (const t of state.transactions) {
    if (t.billId && t.billPeriod && !t.billDate && !t.billOcc) {
      const k = moveKey(t.billPeriod, bills.get(t.billId));
      if (k !== t.billPeriod) puts.push(['transactions', { ...t, billPeriod: k }]);
    }
  }
  for (const a of state.billAmounts || []) {
    const k = moveKey(a.period, bills.get(a.billId));
    if (k === a.period) continue;
    removes.push(['billAmounts', a.id]);
    puts.push(['billAmounts', { ...a, id: billAmountId(a.billId, k), period: k }]);
  }
  for (const x of state.transfers || []) {
    const k = D.periodKeyFor(D.periodRange(x.period, oldSd).end, newSd);
    if (k !== x.period) puts.push(['transfers', { ...x, period: k }]);
  }
  return { settings, puts, removes };
}

/* ---------- Checking balance through a budget period ----------
 * Starts from what was in checking when the budget started
 * (settings.startBalance), carries over from period to period, and goes up
 * with paychecks and down with bills, card bills, debit-card spending and
 * transfers to savings, each on its date. Shows the lowest point, so you
 * know ahead of time if bills will come out before the next paycheck. */
export const startBalance = (state) => state.settings.startBalance || 0;
// The least you always want in checking (a cushion). Warnings and savings
// suggestions keep checking at or above it.
export const minChecking = (state) => Math.max(0, state.settings.minChecking || 0);
export const hasStartBalance = (state) => state.settings.startBalance !== undefined && state.settings.startBalance !== null;

function checkingRows(state, key, todayStr) {
  const { start, end } = D.periodRange(key, startDay(state));
  const notChecking = new Set(state.accounts.filter((a) => a.type === 'credit' || a.type === 'cash').map((a) => a.id));
  const rows = monthInOut(state, key, todayStr).items.map((i) => ({ ...i }));
  const spend = new Map();
  for (const t of state.transactions) {
    if (t.billId || !t.categoryId || t.date < start || t.date > end || (t.accountId && notChecking.has(t.accountId))) continue;
    spend.set(t.date, (spend.get(t.date) || 0) + t.amount);
  }
  for (const [date, amount] of spend) rows.push({ kind: 'spend', date, label: 'Debit card spending', amount: -amount, done: true });
  // Money moved to or from savings before the budget starts still changes
  // what's in checking, so it counts on the first day
  if (key === firstPeriod(state)) {
    for (const d of state.deposits || []) if (isFromSavings(d) && d.date < start) rows.push({ kind: 'savings', date: start, label: `${d.note || 'From savings'} (moved ${D.short(d.date)})`, amount: d.amount, id: d.id, done: true });
    for (const x of state.transfers || []) if (x.date < start) rows.push({ kind: 'transfer', date: start, label: `${x.note ? `To savings · ${x.note}` : 'Moved to savings'} (moved ${D.short(x.date)})`, amount: -x.amount, id: x.id, done: true });
  }
  for (const x of state.transfers || []) {
    if (x.date >= start && x.date <= end) rows.push({ kind: 'transfer', date: x.date, label: x.note ? `To savings · ${x.note}` : 'Moved to savings', amount: -x.amount, id: x.id, done: x.date <= todayStr });
  }
  // same day: money in first, then payments
  return rows.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
}

export function checkingTimeline(state, key, todayStr = D.today()) {
  const first = firstPeriod(state);
  let open = startBalance(state);
  for (let k = first, i = 0; k < key && i < 400; k = D.shiftPeriod(k, 1), i++) open += sum(checkingRows(state, k, todayStr), (r) => r.amount);
  let bal = open;
  const min = minChecking(state);
  // the low point counts the balance after each line (a period opens with
  // a paycheck the same morning, so the opening balance alone isn't a low)
  let low = null;
  let below = null; // first day it's under the minimum
  const rows = checkingRows(state, key, todayStr).map((r) => {
    bal += r.amount;
    if (bal < min && !below) below = r.date;
    if (!low || bal < low.balance) low = { date: r.date, balance: bal, label: r.label };
    return { ...r, balance: bal };
  });
  if (!low) {
    low = { date: null, balance: open };
    if (open < min) below = D.periodRange(key, startDay(state)).start;
  }
  const short = low.balance < min ? min - low.balance : 0; // what it takes to stay at the minimum
  // the paycheck that brings it back up
  const nextPay = short ? rows.find((r) => r.kind === 'pay' && r.date > low.date) || null : null;
  return { key, open, rows, end: bal, low, short, below: short ? below : null, nextPay, isFirst: key === first, min, negative: low.balance < 0 };
}

/* ---------- What to move to savings ----------
 * Everything left over from a finished period (under budget + income you
 * never budgeted), minus what's already moved, but never so much that
 * checking would go below $0 before the next paycheck: if it would, the
 * rest can move after that paycheck. */
export function savingsSuggestion(state, key, todayStr = D.today()) {
  const w = monthWrap(state, key, todayStr);
  const next = D.shiftPeriod(key, 1);
  const t = checkingTimeline(state, next, todayStr);
  const { start, end } = D.periodRange(next, startDay(state));
  const from = todayStr > start ? todayStr : start;
  // mid-period, today's balance counts; on the first day the paycheck lands
  // that morning, so only balances after each line count
  let balance = t.open;
  let low = null;
  for (const r of t.rows) {
    if (r.date < from) { balance = r.balance; continue; }
    if (!low) low = from > start ? { date: from, balance } : { date: r.date, balance: r.balance };
    if (r.balance < low.balance) low = { date: r.date, balance: r.balance };
  }
  if (!low) low = { date: from, balance: t.end };
  const safe = Math.max(0, low.balance - minChecking(state));
  const suggest = from > end ? w.canMove : Math.min(w.canMove, safe);
  const nextPay = suggest < w.canMove ? t.rows.find((r) => r.kind === 'pay' && r.date > low.date) || null : null;
  return { wrap: w, suggest, rest: w.canMove - suggest, low, nextPay };
}
