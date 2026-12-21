import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../js/dates.js';
import * as B from '../js/budget.js';
import { parseMoney, money } from '../js/util.js';
import { normalize } from '../js/store.js';

const base = (over = {}) =>
  normalize({
    settings: { members: ['A', 'B'], monthStartDay: 1, trendStart: '2026-01-01' },
    categories: [{ id: 'g', name: 'Groceries', budget: 60000, startPeriod: '2026-10' }],
    ...over,
  });

test('periods: calendar months and payday months', () => {
  assert.equal(D.periodKeyFor('2026-12-01', 1), '2026-12');
  assert.equal(D.periodKeyFor('2026-12-31', 1), '2026-12');
  assert.equal(D.periodKeyFor('2026-12-14', 15), '2026-11');
  assert.equal(D.periodKeyFor('2026-12-15', 15), '2026-12');
  assert.equal(D.periodKeyFor('2027-01-03', 15), '2026-12');
  assert.deepEqual(D.periodRange('2026-12', 15), { start: '2026-12-15', end: '2027-01-14' });
  assert.deepEqual(D.periodRange('2027-02', 1), { start: '2027-02-01', end: '2027-02-28' });
  assert.equal(D.shiftPeriod('2026-12', 1), '2027-01');
  assert.equal(D.shiftPeriod('2027-01', -1), '2026-12');
});

test('statement cycles handle short months and year ends', () => {
  assert.deepEqual(D.statementFor('2026-12-19', 5), { start: '2026-12-06', close: '2027-01-05' });
  assert.deepEqual(D.statementFor('2026-12-05', 5), { start: '2026-11-06', close: '2026-12-05' });
  // closing day 31 clamps to Feb 28
  assert.deepEqual(D.statementFor('2027-02-10', 31), { start: '2027-02-01', close: '2027-02-28' });
  assert.equal(D.dueAfter('2026-12-05', 28), '2026-12-28');
  assert.equal(D.dueAfter('2026-12-20', 15), '2027-01-15');
});

test('"month I buy" mode: card spending counts in the month it happened', () => {
  const s = base({
    settings: { members: ['A', 'B'], monthStartDay: 1, cardTiming: 'purchase' },
    accounts: [{ id: 'visa', name: 'Visa', type: 'credit', closingDay: 20, dueDay: 15 }],
    transactions: [
      { id: '1', date: '2026-12-02', amount: 10000, categoryId: 'g', accountId: 'visa' },
      { id: '2', date: '2026-12-25', amount: 5000, categoryId: 'g', accountId: 'visa' },
      { id: '3', date: '2027-01-02', amount: 7000, categoryId: 'g', accountId: 'visa' },
    ],
  });
  const dec = B.categorySummaries(s, '2026-12')[0];
  assert.equal(dec.spent, 15000);
  assert.equal(dec.remaining, 45000);

  // Card view on Dec 28: last statement closed Dec 20 (only tx 1), open cycle has tx 2.
  const info = B.cardInfo(s, s.accounts[0], '2026-12-28');
  assert.equal(info.last.close, '2026-12-20');
  assert.equal(info.last.amount, 10000);
  assert.equal(info.last.due, '2027-01-15');
  assert.equal(info.current.amount, 12000); // Dec 25 + Jan 2
  assert.equal(info.current.close, '2027-01-20');
});

test('refunds reduce spending', () => {
  const s = base({
    transactions: [
      { id: '1', date: '2026-12-02', amount: 10000, categoryId: 'g' },
      { id: '2', date: '2026-12-03', amount: -2500, categoryId: 'g' },
    ],
  });
  assert.equal(B.categorySummaries(s, '2026-12')[0].spent, 7500);
});

test('rollover carries leftovers and overspending forward', () => {
  const s = base({
    categories: [{ id: 'gift', name: 'Gifts', budget: 5000, rollover: true, startPeriod: '2026-10' }],
    transactions: [
      { id: '1', date: '2026-10-10', amount: 1000, categoryId: 'gift' }, // +40 left
      // nothing in Nov: +50
      { id: '2', date: '2026-12-10', amount: 20000, categoryId: 'gift' },
    ],
  });
  const dec = B.categorySummaries(s, '2026-12')[0];
  assert.equal(dec.carry, 9000);
  assert.equal(dec.available, 14000);
  assert.equal(dec.remaining, -6000);
  const jan = B.categorySummaries(s, '2027-01')[0];
  assert.equal(jan.carry, -6000);
  assert.equal(jan.available, -1000);
});

test('bills are set aside, and paying one does not touch categories', () => {
  const s = base({
    incomes: [{ id: 'i', name: 'Pay', amount: 600000 }],
    bills: [
      { id: 'm', name: 'Mortgage', amount: 200000, dueDay: 1 },
      { id: 'c', name: 'Car', amount: 45000, dueDay: 31 },
    ],
    transactions: [{ id: 't', billId: 'm', billPeriod: '2026-12', amount: 200000, date: '2026-12-01' }],
  });
  const ov = B.overview(s, '2026-12');
  assert.equal(ov.billsTotal, 245000);
  assert.equal(ov.billsPaid, 200000);
  assert.equal(ov.billsUnpaid, 45000);
  assert.equal(ov.budgetTotal, 60000);
  assert.equal(ov.unassigned, 600000 - 245000 - 60000);
  assert.equal(ov.catSpent, 0);
  assert.equal(ov.bills.find((b) => b.bill.id === 'c').due, '2026-12-31');
  // Feb: day 31 clamps to the 28th
  assert.equal(B.billDueInPeriod(s.bills[1], '2027-02', 1), '2027-02-28');
});

test('bills land in the right payday-to-payday period', () => {
  const bill = { id: 'm', dueDay: 1 };
  assert.equal(B.billDueInPeriod(bill, '2026-12', 15), '2027-01-01');
  assert.equal(B.billDueInPeriod({ dueDay: 20 }, '2026-12', 15), '2026-12-20');
});

test('upcoming lists unpaid bills and card payments in date order', () => {
  const s = base({
    bills: [{ id: 'm', name: 'Mortgage', amount: 200000, dueDay: 1 }],
    accounts: [{ id: 'visa', name: 'Visa', type: 'credit', closingDay: 10, dueDay: 5 }],
    transactions: [{ id: '1', date: '2026-12-01', amount: 3000, categoryId: 'g', accountId: 'visa' }],
  });
  const items = B.upcoming(s, '2026-12-19', 31);
  // only from today on: December's unticked mortgage is in soFar().pastDue
  assert.deepEqual(
    items.map((i) => [i.kind, i.date, i.amount]),
    [
      ['bill', '2027-01-01', 200000],
      ['card', '2027-01-05', 3000],
    ],
  );
  assert.deepEqual(B.soFar(s, '2026-12-19').pastDue.map((i) => [i.label, i.date]), [['Mortgage', '2026-12-01']]);
});

test('starting mid-month: paychecks received, unticked bills, card balance counted as a bill', () => {
  const s = base({
    incomes: [{ id: 'p', name: 'Pay', amount: 250000, frequency: 'biweekly', anchorDate: '2026-12-04' }],
    bills: [{ id: 'm', name: 'Mortgage', amount: 200000, dueDay: 1 }],
    accounts: [{ id: 'visa', name: 'Visa', type: 'credit', closingDay: 28, dueDay: 22 }],
    // statement closing Nov 28, due Dec 22: typed in, nothing itemised
    statements: [{ id: 'visa_2026-11-28', accountId: 'visa', close: '2026-11-28', balance: 250000, paid: false }],
    transactions: [{ id: 'g1', categoryId: 'g', amount: 10000, date: '2026-12-10' }],
  });
  const f = B.soFar(s, '2026-12-19');
  assert.deepEqual(f.received.map((p) => p.date), ['2026-12-04', '2026-12-18']);
  assert.equal(f.receivedTotal, 500000);
  assert.deepEqual(f.pastDue.map((i) => i.label), ['Mortgage']); // the Visa is due Dec 22, still ahead
  const ov = B.overview(s, '2026-12', '2026-12-19');
  // income 5000 − mortgage 2000 − Visa balance 2500 (a bill) − groceries 600 = −100
  assert.equal(ov.billsTotal, 200000 + 250000);
  assert.equal(ov.unassigned, -10000);
  assert.equal(ov.leftToSpend, 60000 - 10000); // categories untouched
  // the wrap-up still counts all of it
  assert.equal(B.monthWrap(s, '2026-12', '2026-12-19').leftOver, 500000 - 200000 - 10000 - 250000);
});

test('money parsing and formatting', () => {
  assert.equal(parseMoney('12.34'), 1234);
  assert.equal(parseMoney('$1,234.5'), 123450);
  assert.equal(parseMoney('0.1'), 10);
  assert.equal(parseMoney(''), null);
  assert.equal(parseMoney('abc'), null);
  assert.equal(money(123450), '$1,234.50');
  assert.equal(money(-500), '-$5.00');
});

/* ---------- pay-when-due mode (default) ---------- */

const dueState = (over = {}) =>
  base({
    accounts: [
      { id: 'visa', name: 'Visa', type: 'credit', closingDay: 10, dueDay: 5 },
      { id: 'deb', name: 'Debit', type: 'debit' },
    ],
    ...over,
  });

test('default mode counts card purchases in the month the bill is due', () => {
  const s = dueState({
    transactions: [
      { id: '1', date: '2026-11-20', amount: 10000, categoryId: 'g', accountId: 'visa' }, // closes Dec 10, due Jan 5
      { id: '2', date: '2026-12-08', amount: 5000, categoryId: 'g', accountId: 'visa' }, //  closes Dec 10, due Jan 5
      { id: '3', date: '2026-12-15', amount: 7000, categoryId: 'g', accountId: 'visa' }, //  closes Jan 10, due Feb 5
      { id: '4', date: '2026-12-15', amount: 2000, categoryId: 'g', accountId: 'deb' }, //   debit: now
    ],
  });
  assert.equal(B.cardMode(s), 'due');
  const dec = B.categorySummaries(s, '2026-12')[0];
  assert.equal(dec.spent, 2000);
  const jan = B.categorySummaries(s, '2027-01')[0];
  assert.equal(jan.spent, 15000);
  assert.equal(jan.fromCards, 15000);
  assert.equal(B.categorySummaries(s, '2027-02')[0].spent, 7000);

  // the January card bill is a fixed payment made of those purchases
  const ov = B.overview(s, '2027-01');
  assert.equal(ov.cards.length, 1);
  assert.deepEqual([ov.cards[0].due, ov.cards[0].amount, ov.cards[0].start, ov.cards[0].close], ['2027-01-05', 15000, '2026-11-11', '2026-12-10']);
  assert.equal(ov.cardAdjust, 0);
  assert.equal(ov.leftToSpend, 60000 - 15000);
});

test('an entered statement balance replaces the logged total and the difference counts as a bill', () => {
  const s = dueState({
    transactions: [{ id: '1', date: '2026-12-01', amount: 10000, categoryId: 'g', accountId: 'visa' }],
    statements: [{ id: 'visa_2026-12-10', accountId: 'visa', close: '2026-12-10', balance: 180000 }],
  });
  const ov = B.overview(s, '2027-01');
  assert.equal(ov.cards[0].amount, 180000);
  assert.equal(ov.cards[0].tracked, 10000);
  assert.equal(ov.cardAdjust, 170000);
  // not spending: the categories only see what was logged
  assert.equal(ov.leftToSpend, 60000 - 10000);
  assert.equal(ov.catSpent, 10000);
  assert.equal(ov.billsTotal, ov.fixedTotal + 170000);
  // In "month I buy" mode the statement is informational only
  const p = normalize({ ...s, settings: { ...s.settings, cardTiming: 'purchase' } });
  assert.equal(B.overview(p, '2027-01').cardAdjust, 0);
});

test('statements due in a period, including with a payday budget month', () => {
  const s = dueState({ settings: { members: ['A'], monthStartDay: 15 } });
  // period 2026-12 = Dec 15 – Jan 14 holds the Jan 5 due date (Dec 10 statement)
  assert.deepEqual(B.statementsDueIn(s, s.accounts[0], '2026-12').map((x) => x.close), ['2026-12-10']);
});

test('old paid-statement records are migrated', () => {
  const s = normalize({ stmtPaid: [{ id: 'visa_2026-12-10', accountId: 'visa', close: '2026-12-10' }], incomes: [{ id: 'i', name: 'Pay', amount: 5 }] });
  assert.equal(s.statements[0].paid, true);
  assert.equal(s.incomes[0].frequency, 'monthly');
});

/* ---------- paychecks ---------- */

test('biweekly paydays, including 3-paycheck months', () => {
  const inc = { frequency: 'biweekly', anchorDate: '2026-12-04', amount: 250000 };
  assert.deepEqual(B.paydaysBetween(inc, '2026-12-01', '2026-12-31').map((p) => p.date), ['2026-12-04', '2026-12-18']);
  // anchor in the future still works backwards
  assert.deepEqual(B.paydaysBetween({ ...inc, anchorDate: '2027-06-04' }, '2026-12-01', '2026-12-31').map((p) => p.date), ['2026-12-04', '2026-12-18']);
  assert.deepEqual(B.paydaysBetween(inc, '2027-01-01', '2027-01-31').map((p) => p.date), ['2027-01-01', '2027-01-15', '2027-01-29']);
  const s = base({ incomes: [{ id: 'i', name: 'Pay', ...inc }] });
  assert.equal(B.overview(s, '2027-01').income, 750000);
  assert.equal(B.overview(s, '2026-12').income, 500000);
});

test('weekly, semimonthly and monthly paydays with the weekend rule', () => {
  assert.equal(B.paydaysBetween({ frequency: 'weekly', anchorDate: '2026-12-04' }, '2026-12-01', '2026-12-31').length, 4);
  // Jan 15 2027 is a Friday; Jan 31 2027 is a Sunday -> Fri Jan 29
  assert.deepEqual(
    B.paydaysBetween({ frequency: 'semimonthly', day: 15, day2: 31 }, '2027-01-01', '2027-01-31').map((p) => p.date),
    ['2027-01-15', '2027-01-29'],
  );
  // Feb has no 31st -> 28th (a Sunday in 2027) -> Fri Feb 26
  assert.deepEqual(B.paydaysBetween({ frequency: 'semimonthly', day: 15, day2: 31 }, '2027-02-01', '2027-02-28').map((p) => p.date), ['2027-02-15', '2027-02-26']);
  assert.deepEqual(B.paydaysBetween({ frequency: 'semimonthly', day: 15, day2: 31, weekendEarly: false }, '2027-01-01', '2027-01-31').map((p) => p.date), ['2027-01-15', '2027-01-31']);
  // Nov 1 2026 is a Sunday -> paid Fri Oct 30, which belongs to October
  assert.deepEqual(B.paydaysBetween({ frequency: 'monthly', day: 1 }, '2026-10-01', '2026-11-30').map((p) => p.date), ['2026-10-01', '2026-10-30']);
});

test('next payday and upcoming money in and out', () => {
  const s = dueState({
    incomes: [
      { id: 'a', name: 'Alex pay', frequency: 'biweekly', anchorDate: '2026-12-04', amount: 250000 },
      { id: 'b', name: 'Sam pay', frequency: 'semimonthly', day: 15, day2: 31, amount: 200000 },
    ],
    bills: [{ id: 'm', name: 'Mortgage', amount: 200000, dueDay: 1, startPeriod: '2027-01' }],
    transactions: [{ id: '1', date: '2026-12-01', amount: 3000, categoryId: 'g', accountId: 'visa' }],
  });
  const np = B.nextPayday(s, '2026-12-19');
  assert.equal(np.date, '2026-12-31');
  assert.equal(np.amount, 200000);
  const np2 = B.nextPayday(s, '2026-12-18');
  assert.equal(np2.date, '2026-12-18');
  const items = B.upcoming(s, '2026-12-19', 20).map((i) => [i.kind, i.date]);
  assert.deepEqual(items, [
    ['pay', '2026-12-31'],
    ['pay', '2027-01-01'],
    ['bill', '2027-01-01'],
    ['card', '2027-01-05'],
  ]);
});

/* ---------- fixed payments charged automatically to a card ---------- */

const chargeState = (over = {}) =>
  dueState({
    bills: [
      { id: 'net', name: 'Netflix', amount: 1549, dueDay: 12, cardId: 'visa', startPeriod: '2026-10' },
      { id: 'mort', name: 'Mortgage', amount: 200000, dueDay: 1, startPeriod: '2026-10' },
    ],
    ...over,
  });

test('a card charge lands on the statement covering its charge date', () => {
  const s = chargeState();
  // Visa closes the 10th: Dec 12 charge is on the Dec 11 – Jan 10 statement, due Feb 5
  const st = B.statementInfo(s, s.accounts[0], '2027-01-10');
  assert.equal(st.scheduled, 1549);
  assert.equal(st.tracked, 1549);
  assert.deepEqual(st.charges.map((c) => c.date), ['2026-12-12']);
  // the Nov 12 charge is on the statement that closed Dec 10
  assert.equal(B.statementInfo(s, s.accounts[0], '2026-12-10').scheduled, 1549);
});

test('pay-when-due: a card charge counts in the month that card bill is due', () => {
  const s = chargeState();
  const feb = B.billStatus(s, '2027-02', '2026-12-19');
  const net = feb.find((b) => b.bill.id === 'net');
  assert.equal(net.due, '2026-12-12'); // charged Dec 12…
  assert.equal(net.card.id, 'visa'); //  …to the Visa, paid Feb 5
  assert.equal(net.charged, true);
  // December holds the Oct 12 charge (statement closed Nov 10, due Dec 5)
  assert.deepEqual(B.billStatus(s, '2026-12', '2026-12-19').filter((b) => b.bill.id === 'net').map((b) => b.due), ['2026-10-12']);
  // bank bills are unaffected
  assert.equal(feb.find((b) => b.bill.id === 'mort').due, '2027-02-01');
  // card charges are not listed separately in "coming up" — they're inside the card payment
  const up = B.upcoming(s, '2026-12-19', 60);
  assert.equal(up.some((i) => i.label === 'Netflix'), false);
  const visaFeb = up.find((i) => i.kind === 'card' && i.date === '2027-02-05');
  assert.equal(visaFeb.amount, 1549);
});

test('"month I buy" mode: a card charge counts in the month it is charged', () => {
  const s = normalize({ ...chargeState(), settings: { members: ['A'], monthStartDay: 1, cardTiming: 'purchase' } });
  const dec = B.billStatus(s, '2026-12', '2026-12-05').find((b) => b.bill.id === 'net');
  assert.equal(dec.due, '2026-12-12');
  assert.equal(dec.charged, false);
  const ov = B.overview(s, '2026-12', '2026-12-05');
  assert.equal(ov.billsTotal, 201549);
  assert.equal(ov.billsUnpaid, 201549);
  assert.equal(B.overview(s, '2026-12', '2026-12-20').billsUnpaid, 200000); // mortgage not ticked; Netflix charged
});

test('changing one month\'s card charge amount replaces it, without double counting', () => {
  const s = chargeState({
    transactions: [{ id: 'o', billId: 'net', billOcc: '2026-12', amount: 1799, date: '2026-12-12', accountId: 'visa', categoryId: null }],
  });
  const st = B.statementInfo(s, s.accounts[0], '2027-01-10');
  assert.equal(st.tracked, 1799);
  assert.equal(st.scheduled, 0);
  const net = B.billStatus(s, '2027-02', '2026-12-19').find((b) => b.bill.id === 'net');
  assert.equal(net.amount, 1799);
  assert.equal(net.adjusted, true);
  // the override counts in the card-bill month, not as spending in a category
  assert.equal(B.txPeriod(s, s.transactions[0]), '2027-02');
  assert.equal(B.overview(s, '2027-02', '2026-12-19').catSpent, 0);
});

test('card charges include the two months before they were added, and handle short months', () => {
  const s = chargeState({ bills: [{ id: 'ins', name: 'Insurance', amount: 9000, dueDay: 31, cardId: 'visa', startPeriod: '2027-01' }] });
  assert.deepEqual(B.cardCharges(s, '2026-10-01', '2027-03-31').map((c) => c.date), ['2026-11-30', '2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31']);
});

test('a card charge added today shows up in every month, not just when its bill is due', () => {
  // added in December; Visa closes the 10th and is due the 5th
  const s = chargeState({ bills: [{ id: 'ins', name: 'Insurance', amount: 13200, dueDay: 22, cardId: 'visa', startPeriod: '2026-12' }] });
  for (const key of ['2026-12', '2027-01', '2027-02', '2027-03']) {
    assert.equal(B.billStatus(s, key, '2026-12-19').filter((b) => b.bill.id === 'ins').length, 1, key);
  }
  // December: the Oct 22 charge (statement closed Nov 10, due Dec 5)
  assert.equal(B.billStatus(s, '2026-12', '2026-12-19')[0].due, '2026-10-22');
});

test('the store stamps who added and who last changed each entry', async () => {
  const mem = new Map();
  globalThis.localStorage ??= { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const { Store } = await import('../js/store.js');
  const st = new Store();
  st.whoami = () => 'Alex';
  const t = st.put('transactions', { date: '2026-12-01', amount: 100, who: 'Alex' });
  assert.equal(t.createdBy, 'Alex');
  assert.equal(t.updatedBy, 'Alex');
  st.whoami = () => 'Sam';
  const t2 = st.put('transactions', { ...t, amount: 200 });
  assert.equal(t2.createdBy, 'Alex');
  assert.equal(t2.updatedBy, 'Sam');
  assert.equal(t2.createdAt, t.createdAt);
  const t3 = st.put('transactions', { ...t2, who: 'Samantha' }, { quiet: true });
  assert.equal(t3.updatedBy, 'Sam');
  assert.equal(t3.updatedAt, t2.updatedAt);
});

/* ---------- payments whose amount changes (electric, water…) ---------- */

const electric = (over = {}) =>
  base({
    bills: [{ id: 'elec', name: 'Electric', amount: 15000, dueDay: 20, varies: true, startPeriod: '2026-08' }],
    ...over,
  });
const paidElec = (period, amount) => ({ id: `p${period}`, billId: 'elec', billPeriod: period, amount, date: `${period}-20` });

test('a varying bill starts at its typical amount, marked as an estimate', () => {
  const b = B.billStatus(electric(), '2026-12')[0];
  assert.equal(b.amount, 15000);
  assert.equal(b.estimated, true);
});

test('its estimate is the average of the last 3 real amounts', () => {
  const s = electric({ transactions: [paidElec('2026-08', 90000), paidElec('2026-09', 12000), paidElec('2026-10', 18000), paidElec('2026-11', 21000)] });
  const b = B.billStatus(s, '2026-12')[0];
  assert.equal(b.amount, 17000); // (12000 + 18000 + 21000) / 3 — August is too old
  assert.equal(b.estimated, true);
  assert.equal(B.overview(s, '2026-12').billsTotal, 17000);
  // a fixed (non-varying) bill ignores history
  const fixed = normalize({ ...s, bills: [{ ...s.bills[0], varies: false }] });
  assert.equal(B.billStatus(fixed, '2026-12')[0].amount, 15000);
});

test('typing in this month\'s bill replaces the estimate; paying replaces both', () => {
  const s = electric({
    transactions: [paidElec('2026-11', 21000)],
    billAmounts: [{ id: B.billAmountId('elec', '2026-12'), billId: 'elec', period: '2026-12', amount: 18342 }],
  });
  let b = B.billStatus(s, '2026-12')[0];
  assert.deepEqual([b.amount, b.estimated, !!b.entered], [18342, false, true]);
  // entered amounts feed future estimates too
  assert.equal(B.billStatus(s, '2027-01')[0].amount, Math.round((21000 + 18342) / 2));
  s.transactions.push(paidElec('2026-12', 18500));
  b = B.billStatus(s, '2026-12')[0];
  assert.deepEqual([b.amount, b.estimated], [18500, false]);
  // upcoming shows the real/entered amount
  const s2 = electric({ billAmounts: [{ id: 'elec_2026-12', billId: 'elec', period: '2026-12', amount: 18342 }] });
  assert.equal(B.upcoming(s2, '2026-12-10', 20).find((i) => i.label === 'Electric').amount, 18342);
});

test('a varying card charge estimates from its past charged amounts', () => {
  const s = dueState({
    bills: [{ id: 'gas', name: 'Gas utility', amount: 6000, dueDay: 15, cardId: 'visa', varies: true, startPeriod: '2026-12' }],
    transactions: [
      { id: 'o1', billId: 'gas', billOcc: '2026-10', amount: 4000, date: '2026-10-15', accountId: 'visa', categoryId: null },
      { id: 'o2', billId: 'gas', billOcc: '2026-11', amount: 8000, date: '2026-11-15', accountId: 'visa', categoryId: null },
    ],
  });
  const dec = B.cardCharges(s, '2026-12-01', '2026-12-31')[0];
  assert.deepEqual([dec.amount, dec.estimated], [6000, true]); // (4000 + 8000) / 2
  assert.equal(B.statementInfo(s, s.accounts[0], '2027-01-10').tracked, 6000);
});

/* ---------- repeating payments: every paycheck, every 2 weeks ---------- */

const tithe = (bill, over = {}) =>
  base({
    incomes: [
      { id: 'p1', name: 'Pay', amount: 200000, frequency: 'biweekly', anchorDate: '2026-12-04' },
      { id: 'p2', name: 'Wife', amount: 100000, frequency: 'monthly', day: 15, weekendEarly: false },
    ],
    bills: [{ id: 't', name: 'Tithe', startPeriod: '2026-10', ...bill }],
    ...over,
  });

test('a tithe after each of one paycheck: one per payday, 10% of it', () => {
  const s = tithe({ frequency: 'payday', incomeId: 'p1', percent: 10 });
  // Dec paydays of p1: 4, 18 — Jan: 1, 15, 29 (three paychecks)
  assert.deepEqual(B.billStatus(s, '2026-12', '2026-12-19').map((b) => [b.due, b.amount]), [['2026-12-04', 20000], ['2026-12-18', 20000]]);
  assert.equal(B.billStatus(s, '2027-01').length, 3);
  assert.equal(B.overview(s, '2027-01', '2026-12-19').billsTotal, 60000);
});

test('every paycheck (any income), fixed amount, same-day paychecks combine', () => {
  const s = tithe({ frequency: 'payday', amount: 5000 });
  // Jan: p1 on 1, 15, 29; p2 on 15 → three dates
  assert.deepEqual(B.billStatus(s, '2027-01').map((b) => b.due), ['2027-01-01', '2027-01-15', '2027-01-29']);
  const pct = tithe({ frequency: 'payday', percent: 10 });
  assert.deepEqual(B.billStatus(pct, '2027-01').map((b) => b.amount), [20000, 30000, 20000]);
});

test('each occurrence is ticked off on its own', () => {
  const s = tithe({ frequency: 'payday', incomeId: 'p1', percent: 10 }, {
    transactions: [{ id: 'x', billId: 't', billPeriod: '2026-12', billDate: '2026-12-04', amount: 21000, date: '2026-12-04' }],
  });
  const st = B.billStatus(s, '2026-12', '2026-12-19');
  assert.deepEqual(st.map((b) => [b.amount, !!b.paid]), [[21000, true], [20000, false]]);
  assert.equal(B.overview(s, '2026-12', '2026-12-19').billsUnpaid, 20000);
  // shows in Coming up only while unpaid
  assert.deepEqual(B.upcoming(s, '2026-12-10', 10).filter((i) => i.kind === 'bill').map((i) => i.date), ['2026-12-18']);
});

test('every 2 weeks / every week from a start date', () => {
  const s = tithe({ frequency: 'biweekly', anchorDate: '2026-12-06', amount: 3000 });
  assert.deepEqual(B.billStatus(s, '2026-12').map((b) => b.due), ['2026-12-06', '2026-12-20']);
  const w = tithe({ frequency: 'weekly', anchorDate: '2026-12-06', amount: 1000 });
  assert.equal(B.billStatus(w, '2026-12').length, 4);
});

/* ---------- month wrap-up ---------- */

test('month wrap-up: left over, rollover set aside, transfers to savings', () => {
  const s = base({
    categories: [
      { id: 'g', name: 'Groceries', budget: 60000, startPeriod: '2026-10' },
      { id: 'd', name: 'Dining', budget: 20000, startPeriod: '2026-10' },
      { id: 'gift', name: 'Gifts', budget: 10000, rollover: true, startPeriod: '2026-10' },
    ],
    incomes: [{ id: 'p', name: 'Pay', amount: 300000, frequency: 'monthly', day: 1, weekendEarly: false }],
    bills: [{ id: 'm', name: 'Mortgage', amount: 150000, dueDay: 1, startPeriod: '2026-10' }],
    transactions: [
      { id: 'a', categoryId: 'g', amount: 50000, date: '2026-11-03' },
      { id: 'b', categoryId: 'd', amount: 25000, date: '2026-11-05' },
      { id: 'c', categoryId: 'gift', amount: 2000, date: '2026-11-06' },
    ],
    transfers: [{ id: 's1', period: '2026-11', amount: 20000, date: '2026-12-01' }],
  });
  const w = B.monthWrap(s, '2026-11', '2026-12-19');
  assert.equal(w.finished, true);
  // 3000 − 1500 bills − (500 + 250) spent − 100 gifts set aside = 650
  assert.equal(w.leftOver, 65000);
  assert.equal(w.planned, 60000); // 3000 − 1500 − 900 budgeted
  assert.equal(w.underBudget, 5000); // groceries +100, dining −50
  assert.equal(w.planned + w.underBudget, w.leftOver);
  assert.equal(w.canMove, 45000);
  assert.deepEqual(w.cats.map((c) => [c.cat.id, c.under]), [['g', 10000], ['d', -5000]]);
  assert.equal(B.monthWrap(s, '2026-12', '2026-12-19').finished, false);
});

test('today plan: days left, next payday, bills before it, per day', () => {
  const s = base({
    incomes: [{ id: 'p', name: 'Pay', amount: 300000, frequency: 'biweekly', anchorDate: '2026-12-04' }],
    bills: [
      { id: 'e', name: 'Electric', amount: 15000, dueDay: 20, startPeriod: '2026-10' },
      { id: 'c', name: 'Car', amount: 40000, dueDay: 28, startPeriod: '2026-10' },
    ],
    transactions: [{ id: 'g1', categoryId: 'g', amount: 10000, date: '2026-12-02' }],
  });
  const t = B.todayPlan(s, '2026-12-19');
  assert.equal(t.daysLeft, 13);
  assert.equal(t.payday.date, '2027-01-01');
  assert.equal(t.untilPay, 13);
  assert.equal(t.horizon, '2026-12-31');
  assert.deepEqual(t.dueSoon.map((i) => i.label), ['Electric', 'Car']);
  assert.equal(t.leftToSpend, 50000);
  assert.equal(t.perDay, Math.floor(50000 / 13));
});

/* ---------- money over time (checking cash flow) ---------- */

const flowState = (over = {}) =>
  base({
    incomes: [{ id: 'p', name: 'Pay', amount: 250000, frequency: 'biweekly', anchorDate: '2027-01-08' }],
    accounts: [
      { id: 'chk', name: 'Checking', type: 'debit' },
      { id: 'visa', name: 'Visa', type: 'credit', closingDay: 10, dueDay: 5 },
    ],
    bills: [{ id: 'm', name: 'Mortgage', amount: 200000, dueDay: 1, startPeriod: '2027-01' }],
    settings: { members: ['A', 'B'], monthStartDay: 1, trendStart: '2027-01-01' },
    ...over,
  });

test('cash flow: paychecks in, checking out, card purchases only when the card is paid', () => {
  const s = flowState({
    transactions: [
      { id: '1', categoryId: 'g', amount: 5000, date: '2027-01-03', accountId: 'chk' }, // debit
      { id: '2', categoryId: 'g', amount: 7000, date: '2027-01-04', accountId: 'visa' }, // card: not yet
      { id: '3', categoryId: 'g', amount: -1000, date: '2027-01-06', accountId: 'chk' }, // refund to checking
      { id: '4', billId: 'm', billPeriod: '2027-01', amount: 200000, date: '2027-01-02', accountId: 'chk' },
      { id: 'old', categoryId: 'g', amount: 9999, date: '2026-12-30', accountId: 'chk' }, // before the start
    ],
    statements: [{ id: 'visa_2026-12-10', accountId: 'visa', close: '2026-12-10', balance: 30000, paid: true, paidDate: '2027-01-05' }],
    transfers: [{ id: 'sv', period: '2027-01', amount: 50000, date: '2027-01-09' }],
  });
  const f = B.cashFlow(s, '2027-01-10');
  assert.deepEqual(f.events.map((e) => [e.date, e.amount, e.kind]), [
    ['2027-01-02', -200000, 'bill'],
    ['2027-01-03', -5000, 'spend'],
    ['2027-01-05', -30000, 'card'],
    ['2027-01-06', 1000, 'spend'],
    ['2027-01-08', 250000, 'pay'],
  ]);
  assert.equal(f.total, 250000 - 200000 - 5000 - 30000 + 1000);
  assert.equal(f.days.length, 10);
  assert.equal(f.days[0].total, 0);
  assert.equal(f.days[1].total, -200000);
  assert.deepEqual(f.markers.map((m) => m.amount), [50000]); // savings: a marker, not money out
  assert.deepEqual(f.months.map((m) => [m.key, m.in, m.out, m.total]), [['2027-01', 251000, 235000, 16000]]);
});

test('cash flow: real paycheck amounts and extra income', () => {
  const s = flowState({
    payAmounts: [{ id: 'p_2027-01-08', incomeId: 'p', date: '2027-01-08', amount: 275000 }],
    deposits: [{ id: 'd', date: '2027-01-09', amount: 12000, note: 'Sold bike' }],
  });
  const f = B.cashFlow(s, '2027-01-10');
  assert.deepEqual(f.events.map((e) => [e.label, e.amount]), [['Pay', 275000], ['Sold bike', 12000]]);
  // the budget month's income uses them too
  assert.equal(B.overview(s, '2027-01', '2027-01-10').income, 275000 + 250000 + 12000);
});

test('cash flow: projection to the end of the month', () => {
  const s = flowState({ categories: [{ id: 'g', name: 'Groceries', budget: 60000, startPeriod: '2027-01' }] });
  const f = B.cashFlow(s, '2027-01-10');
  assert.equal(f.projection[0].date, '2027-01-11');
  assert.equal(f.projection.at(-1).date, '2027-01-31');
  // today: +2500 paycheck. Ahead: mortgage (unticked, counted tomorrow), paycheck Jan 22, groceries 600 spread out
  assert.equal(f.projectedEnd, 250000 - 200000 + 250000 - 60000);
  assert.equal(sum0(f.projection.map((d) => d.spending)), 60000);
  // nothing before the start date
  assert.equal(B.cashFlow(s, '2026-12-19').days.length, 0);
});
const sum0 = (a) => a.reduce((x, y) => x + y, 0);

test('splitting a typed-in card balance into categories uses up their budgets', () => {
  const s = dueState({
    categories: [
      { id: 'g', name: 'Groceries', budget: 60000, startPeriod: '2026-10' },
      { id: 'd', name: 'Dining', budget: 20000, startPeriod: '2026-10' },
    ],
    transactions: [{ id: '1', date: '2026-12-01', amount: 10000, categoryId: 'g', accountId: 'visa' }],
    statements: [{ id: 'visa_2026-12-10', accountId: 'visa', close: '2026-12-10', balance: 90000 }],
  });
  const acct = s.accounts.find((a) => a.id === 'visa');
  const g0 = B.statementGap(s, acct, '2026-12-10');
  assert.equal(g0.gap, 80000);
  const parts = B.splitByBudget(s, g0.gap);
  assert.deepEqual(parts, { g: 60000, d: 20000 });
  // save the parts the way the app does
  for (const [cat, amount] of Object.entries(parts)) {
    s.transactions.push({ id: `lump_${g0.id}_${cat}`, lumpOf: g0.id, categoryId: cat, amount, date: '2026-12-10', accountId: 'visa' });
  }
  const ov = B.overview(s, '2027-01');
  assert.equal(ov.cardAdjust, 0); // nothing unexplained any more
  assert.equal(ov.cards[0].amount, 90000); // bill unchanged
  assert.deepEqual(ov.cats.map((c) => [c.cat.id, c.spent]), [['d', 20000], ['g', 70000]]);
  assert.equal(B.statementGap(s, acct, '2026-12-10').gap, 80000); // gap is measured against what you logged yourself
  assert.equal(B.statementGap(s, acct, '2026-12-10').lumped, 80000);
});

test('budget start: rollover from the start month; January in & out', () => {
  const s = normalize({
    settings: { members: ['A', 'B'], monthStartDay: 1, trendStart: '2027-01-01' },
    categories: [{ id: 'gift', name: 'Gifts', budget: 10000, rollover: true, startPeriod: '2026-11' }],
    incomes: [{ id: 'p', name: 'Pay', amount: 250000, frequency: 'biweekly', anchorDate: '2027-01-01' }],
    accounts: [{ id: 'visa', name: 'Visa', type: 'credit', closingDay: 28, dueDay: 22 }],
    bills: [
      { id: 'm', name: 'Mortgage', amount: 200000, dueDay: 1, startPeriod: '2026-12' },
      { id: 'n', name: 'Netflix', amount: 1500, dueDay: 12, cardId: 'visa', startPeriod: '2026-12' },
    ],
    transactions: [{ id: 'd1', categoryId: 'gift', amount: 4000, date: '2026-12-05', accountId: 'visa' }],
  });
  assert.equal(B.firstPeriod(s), '2027-01');
  // Nov/Dec are before the start: no carry into January
  assert.equal(B.categorySummaries(s, '2027-01')[0].carry, 0);
  assert.equal(B.categorySummaries(s, '2027-02')[0].carry, 10000 - 4000); // Dec card purchase counts in Jan (bill due Jan 22)
  const io = B.monthInOut(s, '2027-01', '2026-12-19');
  assert.deepEqual(io.items.map((i) => [i.date, i.label, i.amount]), [
    ['2027-01-01', 'Pay', 250000],
    ['2027-01-01', 'Mortgage', -200000],
    ['2027-01-15', 'Pay', 250000],
    ['2027-01-22', 'Visa bill', -(4000 + 1500)],
    ['2027-01-29', 'Pay', 250000],
  ]);
  assert.equal(io.net, 750000 - 205500);
});

test('category pace: over, spending fast, doing well', () => {
  const s = base({
    categories: [
      { id: 'g', name: 'Groceries', budget: 80000, startPeriod: '2026-10' },
      { id: 'd', name: 'Dining', budget: 20000, startPeriod: '2026-10' },
      { id: 'f', name: 'Fun', budget: 30000, startPeriod: '2026-10' },
      { id: 'x', name: 'Gas', budget: 10000, startPeriod: '2026-10' },
    ],
    transactions: [
      { id: '1', categoryId: 'g', amount: 10000, date: '2027-01-05' }, // 100 of 800 by the 15th: well under
      { id: '2', categoryId: 'd', amount: 25000, date: '2027-01-05' }, // over budget
      { id: '3', categoryId: 'f', amount: 25000, date: '2027-01-05' }, // 250 of 300 by mid-month: fast
      { id: '4', categoryId: 'x', amount: 5000, date: '2027-01-05' }, // half by half-way: ok
    ],
  });
  const p = B.categoryPace(s, '2027-01', '2027-01-15');
  assert.ok(Math.abs(p.frac - 15 / 31) < 1e-9);
  assert.deepEqual([p.over.map((c) => c.cat.id), p.fast.map((c) => c.cat.id), p.good.map((c) => c.cat.id)], [['d'], ['f'], ['g']]);
  assert.equal(p.cats.find((c) => c.cat.id === 'x').status, 'ok');
  // a finished month: only over / ok (no pace)
  const done = B.categoryPace(s, '2027-01', '2027-02-10');
  assert.deepEqual(done.fast, []);
  assert.deepEqual(done.over.map((c) => c.cat.id), ['d']);
  // future month: nothing spent, no judgement
  assert.deepEqual(B.categoryPace(s, '2027-03', '2027-01-15').good, []);
});

test('money from savings covers the month but is not earnings on the graph', () => {
  const s = flowState({
    deposits: [{ id: 'sv', date: '2027-01-09', amount: 50000, kind: 'From savings', note: 'From savings' }],
  });
  assert.equal(B.overview(s, '2027-01', '2027-01-10').income, 250000 + 250000 + 50000);
  assert.ok(!B.cashFlow(s, '2027-01-10').events.some((e) => e.label === 'From savings'));
  const io = B.monthInOut(s, '2027-01', '2027-01-10');
  assert.equal(io.items.find((i) => i.id === 'sv').kind, 'savings');
  assert.equal(io.in, 250000 + 250000 + 50000);
});

/* ---------- calendar: planned spending ---------- */

test('plan occurrences: weekly, every 2 weeks, monthly, skips and end date', () => {
  const wk = { date: '2027-01-04', repeat: 'weekly' };
  assert.deepEqual(B.planOccurrences(wk, '2027-01-01', '2027-01-31'), ['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25']);
  assert.deepEqual(B.planOccurrences({ ...wk, skips: ['2027-01-11'], until: '2027-01-20' }, '2027-01-01', '2027-01-31'), ['2027-01-04', '2027-01-18']);
  assert.deepEqual(B.planOccurrences({ date: '2027-01-04', repeat: 'biweekly' }, '2027-02-01', '2027-02-28'), ['2027-02-01', '2027-02-15']);
  assert.deepEqual(B.planOccurrences({ date: '2027-01-31', repeat: 'monthly' }, '2027-01-01', '2027-03-31'), ['2027-01-31', '2027-02-28', '2027-03-31']);
  assert.deepEqual(B.planOccurrences({ date: '2027-01-09' }, '2027-01-01', '2027-01-31'), ['2027-01-09']);
  assert.deepEqual(B.planOccurrences({ date: '2027-02-09' }, '2027-01-01', '2027-01-31'), []);
});

test('planned spending vs what was logged that day', () => {
  const s = base({
    categories: [{ id: 'g', name: 'Groceries', budget: 60000 }, { id: 'd', name: 'Dining', budget: 10000 }],
    plans: [{ id: 'pl', name: 'Grocery run', categoryId: 'g', amount: 15000, date: '2027-01-04', repeat: 'weekly' }],
    transactions: [
      { id: 't1', categoryId: 'g', amount: 13200, date: '2027-01-04' },
      { id: 't2', categoryId: 'g', amount: 9000, date: '2027-01-11' },
      { id: 't3', categoryId: 'g', amount: 9000, date: '2027-01-11' },
      { id: 't4', categoryId: 'd', amount: 5000, date: '2027-01-18' },
    ],
  });
  const p = B.plannedSpending(s, '2027-01-01', '2027-01-31', '2027-01-20');
  assert.deepEqual(p.map((o) => [o.date, o.actual, o.status]), [
    ['2027-01-04', 13200, 'under'],
    ['2027-01-11', 18000, 'over'],
    ['2027-01-18', 0, 'none'], // dining that day doesn't count
    ['2027-01-25', 0, 'planned'],
  ]);
  const m = B.meeting(s, '2027-01', '2027-01-20');
  assert.equal(m.plansSummary.budget, 30000);
  assert.equal(m.plansSummary.actual, 31200);
  assert.equal(m.plansSummary.missing, 1);
  assert.equal(m.ahead.planned, 15000);
  assert.equal(m.week.total, 5000); // Jan 14–20
  const days = B.calendarDays(s, '2027-01-01', '2027-01-31', '2027-01-20');
  assert.equal(days.get('2027-01-11').spent, 18000);
  assert.equal(days.get('2027-01-25').plans.length, 1);
});

/* ---------- 4-week pay periods ---------- */

const payState = (over = {}) =>
  normalize({
    settings: { members: ['A', 'B'], monthStartDay: 1, periodMode: 'paycheck', periodAnchor: '2026-12-24', trendStart: '2026-12-24' },
    incomes: [{ id: 'p', name: 'Pay', amount: 250000, frequency: 'biweekly', anchorDate: '2026-12-24' }],
    categories: [{ id: 'g', name: 'Groceries', budget: 74000, startPeriod: '2027-01' }],
    accounts: [{ id: 'visa', name: 'Visa', type: 'credit', closingDay: 28, dueDay: 22 }],
    bills: [{ id: 'm', name: 'Mortgage', amount: 180000, dueDay: 1, startPeriod: '2027-01' }],
    ...over,
  });

test('pay periods: 4 weeks from payday, always 2 paychecks', () => {
  const s = payState();
  const sd = B.periodSpec(s);
  assert.equal(D.periodKeyFor('2027-01-05', sd), '2026-12-24');
  assert.equal(D.periodKeyFor('2027-01-21', sd), '2027-01-21');
  assert.deepEqual(D.periodRange('2026-12-24', sd), { start: '2026-12-24', end: '2027-01-20' });
  assert.equal(D.periodLabel('2026-12-24', sd), 'Dec 24 – Jan 20');
  assert.equal(D.shiftPeriod('2026-12-24', 1), '2027-01-21');
  assert.equal(B.firstPeriod(s), '2026-12-24');
  for (let k = '2026-12-24', i = 0; i < 13; i++, k = D.shiftPeriod(k, 1)) {
    assert.equal(B.overview(s, k, '2026-12-20').pay.length, 2, k);
  }
  const ov = B.overview(s, '2026-12-24', '2026-12-20');
  assert.equal(ov.income, 500000);
  assert.deepEqual(ov.bills.map((b) => b.due), ['2027-01-01']);
  // Sep 2 – 29 has no 1st of the month: no mortgage that period
  assert.deepEqual(B.overview(s, '2027-09-02', '2026-12-20').bills, []);
  // groceries budget counted from the period holding Jan 1
  assert.equal(B.categorySummaries(s, '2026-12-24')[0].budget, 74000);
});

test('pay periods: card purchases count in the period the card bill is due', () => {
  const s = payState({ transactions: [{ id: 't', categoryId: 'g', amount: 5000, date: '2027-01-10', accountId: 'visa' }] });
  // statement closes Jan 28, due Feb 22 -> period Feb 18 – Mar 17
  assert.equal(B.txPeriod(s, s.transactions[0]), '2027-02-18');
  assert.equal(B.categorySummaries(s, '2027-02-18')[0].spent, 5000);
});

test('switching to pay periods scales budgets and moves bill payments', () => {
  const s = base({
    categories: [{ id: 'g', name: 'Groceries', budget: 80000 }],
    bills: [{ id: 'm', name: 'Mortgage', amount: 180000, dueDay: 1 }],
    transactions: [{ id: 'pm', billId: 'm', billPeriod: '2027-02', amount: 180000, date: '2027-01-30' }],
    transfers: [{ id: 'x', period: '2027-01', amount: 10000, date: '2027-02-02' }],
  });
  const sw = B.periodSwitch(s, true, '2026-12-24');
  assert.deepEqual(sw.settings, { periodMode: 'paycheck', periodAnchor: '2026-12-24', trendStart: '2026-12-24' });
  const put = (type, id) => sw.puts.find(([t, r]) => t === type && r.id === id)?.[1];
  assert.equal(put('categories', 'g').budget, 73800); // $800 × 12 ÷ 13, to the dollar
  assert.equal(put('transactions', 'pm').billPeriod, '2027-01-21'); // Feb 1 is in Jan 21 – Feb 17
  assert.equal(put('transfers', 'x').period, '2027-01-21'); // January ended Jan 31
});

test('checking balance: running total, lowest point, carry-over to the next period', () => {
  const s = payState({
    settings: { members: ['A', 'B'], monthStartDay: 1, periodMode: 'paycheck', periodAnchor: '2026-12-24', trendStart: '2026-12-24', startBalance: 30000 },
    accounts: [{ id: 'chk', name: 'Checking', type: 'debit' }, { id: 'visa', name: 'Visa', type: 'credit', closingDay: 20, dueDay: 1 }],
    bills: [{ id: 'm', name: 'Mortgage', amount: 222478, dueDay: 1, startPeriod: '2027-01' }],
    statements: [{ id: 'visa_2026-12-20', accountId: 'visa', close: '2026-12-20', balance: 55469 }],
    transactions: [{ id: 'd', categoryId: 'g', amount: 4000, date: '2026-12-26', accountId: 'chk' }],
    transfers: [{ id: 'x', period: '2026-12-24', amount: 10000, date: '2027-01-15' }],
  });
  const t = B.checkingTimeline(s, '2026-12-24', '2026-12-20');
  assert.equal(t.open, 30000);
  assert.deepEqual(t.rows.map((r) => [r.date, r.amount, r.balance]), [
    ['2026-12-24', 250000, 280000],
    ['2026-12-26', -4000, 276000],
    ['2027-01-01', -55469, 220531],
    ['2027-01-01', -222478, -1947], // mortgage + Visa on Jan 1: short before payday
    ['2027-01-07', 250000, 248053],
    ['2027-01-15', -10000, 238053],
  ]);
  assert.equal(t.short, 1947);
  assert.equal(t.low.date, '2027-01-01');
  assert.equal(t.below, '2027-01-01');
  assert.equal(t.nextPay.date, '2027-01-07');
  assert.equal(B.checkingTimeline(s, '2027-01-21', '2026-12-20').open, 238053);
});

test('savings suggestion: everything under budget, but keep enough for bills before payday', () => {
  const s = payState({
    settings: { members: ['A', 'B'], monthStartDay: 1, periodMode: 'paycheck', periodAnchor: '2026-12-24', trendStart: '2026-12-24', startBalance: 0 },
    categories: [{ id: 'g', name: 'Groceries', budget: 74000 }],
    bills: [{ id: 'm', name: 'Mortgage', amount: 180000, dueDay: 25 }],
    transactions: [{ id: 't', categoryId: 'g', amount: 50000, date: '2027-01-02' }],
  });
  // period 1 (Dec 24 – Jan 20): pay 500000, mortgage Dec 25, groceries 500 of 740
  const w = B.monthWrap(s, '2026-12-24', '2027-01-21');
  assert.equal(w.leftOver, 500000 - 180000 - 50000);
  const sg = B.savingsSuggestion(s, '2026-12-24', '2027-01-21');
  // next period: Jan 21 +2500 then mortgage Jan 25 −1800; checking starts at 2700
  assert.equal(sg.suggest, w.canMove);
  // a big bill before the next paycheck limits it
  const s2 = payState({
    settings: { ...s.settings },
    categories: s.categories,
    bills: [...s.bills, { id: 'car', name: 'Car', amount: 400000, dueDay: 22 }],
    transactions: s.transactions,
  });
  const sg2 = B.savingsSuggestion(s2, '2026-12-24', '2027-01-21');
  const t2 = B.checkingTimeline(s2, '2027-01-21', '2027-01-21');
  assert.ok(sg2.suggest < sg2.wrap.canMove);
  assert.equal(sg2.suggest, Math.max(0, Math.min(...t2.rows.map((r) => r.balance))));
  assert.equal(sg2.nextPay.date, '2027-02-04');
});

test('minimum in checking: warns below it and keeps savings suggestions above it', () => {
  const s = payState({
    settings: { members: ['A', 'B'], monthStartDay: 1, periodMode: 'paycheck', periodAnchor: '2026-12-24', trendStart: '2026-12-24', startBalance: 0, minChecking: 50000 },
    bills: [{ id: 'm', name: 'Mortgage', amount: 222478, dueDay: 1 }],
  });
  // Dec 24 +2500 -> 2500; Jan 1 −2224.78 -> 275.22: above $0 but below the $500 minimum
  const t = B.checkingTimeline(s, '2026-12-24', '2026-12-20');
  assert.equal(t.low.balance, 27522);
  assert.equal(t.negative, false);
  assert.equal(t.below, '2027-01-01');
  assert.equal(t.short, 50000 - 27522);
  // savings suggestion leaves the minimum
  const sg = B.savingsSuggestion(s, '2026-12-24', '2027-01-21');
  const next = B.checkingTimeline(s, '2027-01-21', '2027-01-21');
  assert.equal(sg.suggest, Math.min(sg.wrap.canMove, Math.max(0, Math.min(...next.rows.map((r) => r.balance)) - 50000)));
});

test('money moved from savings before the budget starts counts on the first day', async () => {
  const s = normalize({ settings: { periodMode: 'paycheck', periodAnchor: '2026-12-24', trendStart: '2026-12-24', startBalance: 0, minChecking: 0 },
    incomes: [{ id: 'p', name: 'Pay', amount: 272159, frequency: 'biweekly', anchorDate: '2026-12-24' }],
    categories: [], accounts: [], bills: [{ id: 'm', name: 'Mortgage', amount: 400000, dueDay: 1, startPeriod: '2027-01' }] });
  const before = B.checkingTimeline(s, '2026-12-24', '2026-12-19');
  assert.ok(before.short > 0);
  s.deposits.push({ id: 'x', amount: before.short, date: '2026-12-22', kind: 'From savings', note: 'From savings' });
  const after = B.checkingTimeline(s, '2026-12-24', '2026-12-19');
  assert.equal(after.short, 0);
  assert.ok(after.rows.some((r) => r.kind === 'savings' && r.date === '2026-12-24'));
});

test('purchases logged after a mid-cycle balance add to that card bill', () => {
  const at = new Date('2026-12-20T12:00:00').getTime();
  const s = normalize({ settings: {}, categories: [{ id: 'g', name: 'G', budget: 1000 }], bills: [],
    accounts: [{ id: 'c', name: 'Chase', type: 'credit', closingDay: 5, dueDay: 1 }],
    statements: [{ id: B.stmtId('c', '2027-01-05'), accountId: 'c', close: '2027-01-05', balance: 50000, balanceAt: at },
                 { id: B.stmtId('c', '2026-12-05'), accountId: 'c', close: '2026-12-05', balance: 55469, balanceAt: at }],
    transactions: [
      { id: 'old', accountId: 'c', categoryId: 'g', amount: 3000, date: '2026-12-10', createdAt: at - 1000 },
      { id: 'new', accountId: 'c', categoryId: 'g', amount: 4500, date: '2026-12-21', createdAt: at + 1000 },
      { id: 'late', accountId: 'c', categoryId: 'g', amount: 999, date: '2026-12-01', createdAt: at + 1000 },
    ] });
  const acct = s.accounts[0];
  assert.equal(B.statementInfo(s, acct, '2027-01-05').amount, 54500); // 500 + 45 logged after
  assert.equal(B.statementInfo(s, acct, '2026-12-05').amount, 55469); // closed statement: typed balance stands
});
