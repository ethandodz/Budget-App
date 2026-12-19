import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../js/dates.js';
import * as B from '../js/budget.js';
import { parseMoney, money } from '../js/util.js';
import { normalize } from '../js/store.js';

const base = (over = {}) =>
  normalize({
    settings: { members: ['A', 'B'], monthStartDay: 1 },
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
  assert.deepEqual(
    items.map((i) => [i.kind, i.date, i.amount]),
    [
      ['bill', '2026-12-01', 200000], // this month's mortgage, not ticked off yet
      ['bill', '2027-01-01', 200000],
      ['card', '2027-01-05', 3000],
    ],
  );
  assert.equal(items[0].overdue, true);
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

test('an entered statement balance replaces the logged total and the difference hits the budget', () => {
  const s = dueState({
    transactions: [{ id: '1', date: '2026-12-01', amount: 10000, categoryId: 'g', accountId: 'visa' }],
    statements: [{ id: 'visa_2026-12-10', accountId: 'visa', close: '2026-12-10', balance: 180000 }],
  });
  const ov = B.overview(s, '2027-01');
  assert.equal(ov.cards[0].amount, 180000);
  assert.equal(ov.cards[0].tracked, 10000);
  assert.equal(ov.cardAdjust, 170000);
  assert.equal(ov.leftToSpend, 60000 - 10000 - 170000);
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
