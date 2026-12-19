// Date helpers. All dates are stored as local "YYYY-MM-DD" strings so they
// compare correctly as plain strings and never shift with time zones.

export const pad = (n) => String(n).padStart(2, '0');

export function iso(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parse(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export const today = () => iso(new Date());

// month is 0-based, like Date
export const daysInMonth = (y, m) => new Date(y, m + 1, 0).getDate();

// The given day of a month, clamped to the month's length (31 -> Feb 28).
// `m` may overflow (-1, 12, ...) and is normalised.
export function dateOn(y, m, day) {
  const first = new Date(y, m, 1);
  const yy = first.getFullYear();
  const mm = first.getMonth();
  return new Date(yy, mm, Math.min(day, daysInMonth(yy, mm)));
}

export function addDays(d, n) {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

export const addDaysIso = (s, n) => iso(addDays(parse(s), n));

/* ---------- Budget periods ----------
 * A period key "YYYY-MM" is the budget month that STARTS on `startDay` of
 * that month. With startDay = 1 it is just the calendar month. With
 * startDay = 15, "2026-12" runs Dec 15 – Jan 14 (handy if you budget from
 * payday to payday).
 */
/* Pay periods: with startDay = { anchor: 'YYYY-MM-DD' } the budget runs in
 * 4-week periods (2 paychecks every 2 weeks) starting on the anchor payday.
 * Their key is the period's first day, "YYYY-MM-DD". */
export const PERIOD_DAYS = 28;
const isPayKey = (key) => key.length === 10;

export function periodKeyFor(dateStr, startDay = 1) {
  if (startDay && typeof startDay === 'object') {
    const n = Math.floor(daysBetween(startDay.anchor, dateStr) / PERIOD_DAYS);
    return addDaysIso(startDay.anchor, n * PERIOD_DAYS);
  }
  const d = parse(dateStr);
  let y = d.getFullYear();
  let m = d.getMonth();
  if (d < dateOn(y, m, startDay)) {
    m -= 1;
    if (m < 0) { m = 11; y -= 1; }
  }
  return `${y}-${pad(m + 1)}`;
}

export function shiftPeriod(key, n) {
  if (isPayKey(key)) return addDaysIso(key, n * PERIOD_DAYS);
  const [y, m] = key.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

export function periodRange(key, startDay = 1) {
  if (isPayKey(key)) return { start: key, end: addDaysIso(key, PERIOD_DAYS - 1) };
  const [y, m] = key.split('-').map(Number);
  const start = dateOn(y, m - 1, startDay);
  const end = addDays(dateOn(y, m, startDay), -1);
  return { start: iso(start), end: iso(end) };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function short(dateStr) {
  const d = parse(dateStr);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

export function periodLabel(key, startDay = 1) {
  if (isPayKey(key)) {
    const r = periodRange(key);
    return `${short(r.start)} – ${short(r.end)}`;
  }
  const [y, m] = key.split('-').map(Number);
  if (startDay === 1) return `${MONTHS_LONG[m - 1]} ${y}`;
  const r = periodRange(key, startDay);
  return `${short(r.start)} – ${short(r.end)}`;
}

export function weekday(dateStr) {
  return parse(dateStr).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

export function daysBetween(a, b) {
  return Math.round((parse(b) - parse(a)) / 86400000);
}

/* ---------- Credit card statement cycles ----------
 * A statement closes on `closingDay` each month. A purchase belongs to the
 * first statement that closes on or after its date.
 */
export function statementFor(dateStr, closingDay) {
  const d = parse(dateStr);
  let close = dateOn(d.getFullYear(), d.getMonth(), closingDay);
  if (d > close) close = dateOn(d.getFullYear(), d.getMonth() + 1, closingDay);
  const prev = dateOn(close.getFullYear(), close.getMonth() - 1, closingDay);
  return { start: iso(addDays(prev, 1)), close: iso(close) };
}

// The first `dueDay` strictly after the statement closes.
export function dueAfter(closeStr, dueDay) {
  const c = parse(closeStr);
  let due = dateOn(c.getFullYear(), c.getMonth(), dueDay);
  if (due <= c) due = dateOn(c.getFullYear(), c.getMonth() + 1, dueDay);
  return iso(due);
}
