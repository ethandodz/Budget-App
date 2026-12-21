import { Store, defaultState, normalize } from './store.js';
import * as D from './dates.js';
import * as B from './budget.js';
import * as Sync from './sync.js';
import { money, parseMoney, centsToInput, esc, uid, sum } from './util.js';
import { drawTrend, sparkline } from './trend.js';

const store = new Store();
const view = document.getElementById('view');
const dlg = document.getElementById('dlg');

const ui = {
  period: null, // null = current budget month
  filter: { cat: '', acct: '', who: '' },
  pendingRender: false,
  folds: {}, // which fold-open cards are open on Home
};

/* ---------- small helpers ---------- */
const S = () => store.state;
const sd = () => B.periodSpec(S());
// 4-week pay periods instead of months?
const payMode = () => typeof sd() === 'object';
const pu = () => (payMode() ? 'period' : 'month');
// A budget period's name for sentences: "January", or the pay period's dates
const pName = (key) => (payMode() ? D.periodLabel(key, sd()) : D.periodLabel(key, sd()).split(' ')[0]);
const currentPeriod = () => D.periodKeyFor(D.today(), sd());
// The month Home opens on: this month, or the budget's first month if it hasn't started yet.
const homePeriod = () => (currentPeriod() < B.firstPeriod(S()) ? B.firstPeriod(S()) : currentPeriod());
const period = () => ui.period || homePeriod();
const catName = (id) => store.get('categories', id)?.name || 'Uncategorized';
const acctName = (id) => store.get('accounts', id)?.name || '';
const members = () => S().settings.members.filter(Boolean);
/* Which person uses this phone: remembered as a position (person 1 or 2),
 * not a name, so renaming on either phone carries over. */
const SLOT_KEY = 'budget-me-slot';
function mySlot() {
  const raw = localStorage.getItem(SLOT_KEY);
  if (raw === '0' || raw === '1') return Number(raw);
  const legacy = localStorage.getItem('budget-me'); // older versions stored the name
  const i = legacy ? S().settings.members.indexOf(legacy) : -1;
  if (i >= 0) {
    localStorage.setItem(SLOT_KEY, String(i));
    return i;
  }
  return null;
}
const me = () => (mySlot() === null ? '' : S().settings.members[mySlot()] || '');
const DEFAULT_NAMES = ['Me', 'Partner'];
const needsWho = () => mySlot() === null || !me() || DEFAULT_NAMES.includes(me());
store.whoami = me;

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), 3200);
}

const go = (hash) => { location.hash = hash; };
const APP_VERSION = 'v33'; // keep in step with VERSION in sw.js

function periodNav() {
  const key = period();
  const atHome = key === homePeriod();
  const atFirst = key <= B.firstPeriod(S());
  return `<div class="period-nav">
    <button class="icon-btn" data-act="period" data-n="-1" aria-label="Previous ${pu()}" ${atFirst ? 'disabled' : ''}>‹</button>
    <div class="period-label">${esc(D.periodLabel(key, sd()))}${atHome ? '' : ' <button class="link" data-act="period" data-n="0">today</button>'}</div>
    <button class="icon-btn" data-act="period" data-n="1" aria-label="Next ${pu()}">›</button>
  </div>`;
}

function bar(spent, available, color) {
  const pct = available > 0 ? Math.min(100, (spent / available) * 100) : spent > 0 ? 100 : 0;
  const cls = spent > available ? 'over' : pct >= 85 ? 'warn' : '';
  return `<div class="bar ${cls}"><span style="width:${pct.toFixed(1)}%;${cls ? '' : `background:${esc(color || 'var(--accent)')}`}"></span></div>`;
}

/* ---------- Home ---------- */
function renderHome() {
  const key = period();
  const ov = B.overview(S(), key);
  const isCur = key === currentPeriod();
  const { end } = D.periodRange(key, sd());
  const daysLeft = isCur ? D.daysBetween(D.today(), end) + 1 : 0;
  const byDue = B.cardMode(S()) === 'due';
  const needsSetup = !S().incomes.length || !S().categories.some((c) => c.budget);
  const np = B.nextPayday(S(), D.today());
  const tp = isCur ? B.todayPlan(S()) : null;
  const first = B.firstPeriod(S());
  const preStart = currentPeriod() < first;
  const startsIn = D.daysBetween(D.today(), B.trendStart(S()));
  const monthWord = payMode() ? 'this pay period' : sd() === 1 ? D.periodLabel(key, 1).split(' ')[0] : 'this budget month';
  const isPast = key < currentPeriod();
  const pace = B.categoryPace(S(), key);

  const setup = needsSetup
    ? `<section class="card setup">
        <h2>Let's set up your budget</h2>
        <ol>
          <li class="${S().incomes.length ? 'done' : ''}">Add your paychecks and when you get paid</li>
          <li class="${S().bills.length ? 'done' : ''}">Add fixed bills (mortgage, car payment, insurance…)</li>
          <li class="${S().categories.some((c) => c.budget) ? 'done' : ''}">Give each spending category an amount per ${pu()}</li>
          <li class="${S().accounts.some((a) => a.type === 'credit') ? 'done' : ''}">Add your credit cards with statement &amp; due days</li>
        </ol>
        <a class="btn primary" href="#/settings">Go to Setup</a>
      </section>`
    : '';

  const up = isCur ? B.upcoming(S(), D.today(), 31) : [];
  const upIn = sum(up.filter((i) => i.kind === 'pay'), (i) => i.amount);
  const upOut = sum(up.filter((i) => i.kind !== 'pay'), (i) => i.amount);
  const upSub = (i) =>
    i.kind === 'pay' ? (i.date === D.today() ? 'Payday — today!' : 'Payday') : i.kind === 'card' ? (i.estimate ? 'Card bill — still adding up' : 'Card bill — statement balance') : i.estimate ? 'Bill — estimate' : 'Bill';
  const sf = isCur && !preStart ? B.soFar(S()) : null;
  const receivedLine = sf && sf.received.length
    ? `<div class="sub flow">✓ Already received this ${pu()}: <b class="pos">+${money(sf.receivedTotal)}</b> · ${sf.received.map((p) => `<button class="link" data-act="edit-paycheck" data-id="${p.income.id}" data-date="${p.date}">${esc(p.income.name)} ${esc(D.short(p.date))}${p.adjusted ? ' ✎' : ''}</button>`).join(', ')}</div>`
    : '';
  const pastDue = sf && sf.pastDue.length
    ? `<section class="card">
        <h2>Already due — paid? <small>${money(sf.pastDueTotal)}</small></h2>
        <p class="hint">The due date for these has passed but they aren't ticked off. If they were paid before you started using the app, tap <b>All of these are paid</b>.</p>
        <ul class="rows">${sf.pastDue
          .map((i) => `<li class="row">
            ${i.kind === 'bill'
              ? `<button class="check" data-act="toggle-bill" data-id="${i.bill.id}"${i.occ ? ` data-occ="${i.occ}"` : ''} aria-label="Mark paid"></button>`
              : `<button class="check" data-act="toggle-stmt" data-id="${i.acct.id}" data-close="${i.close}" aria-label="Mark paid"></button>`}
            <div class="grow"><div>${esc(i.label)}</div><div class="sub">Was due ${esc(D.short(i.date))}</div></div>
            <div class="amt">${money(i.amount)}</div></li>`)
          .join('')}</ul>
        <button class="btn wide" data-act="mark-past-paid">All of these are paid</button>
      </section>`
    : '';
  const upcoming = up.length || receivedLine
    ? `<section class="card">
        <h2>Coming up <small>next 31 days</small></h2>
        ${receivedLine}
        <a class="see-all" href="#/add/income">+ Add extra income (bonus, tax refund, gift)</a>
        ${up.length ? `<div class="sub flow">Still coming in <b class="pos">+${money(upIn)}</b> · going out <b>−${money(upOut)}</b></div>` : ''}
        ${(() => {
          const li = (i) => `<li class="row ${i.kind === 'pay' ? 'payday tap' : ''}"${i.kind === 'pay' ? ` data-act="edit-paycheck" data-id="${i.incomeId}" data-date="${i.date}"` : ''}>
              <div class="date-chip">${esc(D.short(i.date))}</div>
              <div class="grow"><div>${esc(i.label)}</div><div class="sub">${upSub(i)}</div></div>
              <div class="amt ${i.kind === 'pay' ? 'pos' : ''}">${i.kind === 'pay' ? money(i.amount, { sign: true }) : money(i.amount)}</div>
            </li>`;
          const rest = up.slice(5);
          return `<ul class="rows">${up.slice(0, 5).map(li).join('')}</ul>${rest.length ? `<details class="more"><summary>Show ${rest.length} more</summary><ul class="rows">${rest.map(li).join('')}</ul></details>` : ''}`;
        })()}
      </section>`
    : '';


  // Fixed payments: bills + (in pay-when-due mode) the card bills due this month
  const billRows = ov.bills.map((b) => {
    if (b.card) {
      const st = B.statementDue(b.card, b.due);
      return `<li class="row tap ${b.charged ? 'paid' : ''}" data-act="adjust-charge" data-id="${b.bill.id}" data-occ="${b.occ}">
        <span class="check auto ${b.charged ? 'on' : ''}" title="Charged automatically">${b.charged ? '✓' : '💳'}</span>
        <div class="grow"><div>${esc(b.bill.name)}</div>
          <div class="sub">${b.charged ? 'Charged' : 'Charges'} ${esc(D.short(b.due))} to ${esc(b.card.name)}${byDue ? ` · on the bill due ${esc(D.short(st.due))}` : ''}${b.estimated ? ' · <b>estimate</b>, tap to enter' : b.adjusted ? (b.bill.varies ? ' · amount entered' : ' · amount changed') : ''}</div></div>
        <div class="amt">${b.estimated ? '≈ ' : ''}${money(b.amount)}</div>
      </li>`;
    }
    return `<li class="row ${b.paid ? 'paid' : ''}">
      <button class="check ${b.paid ? 'on' : ''}" data-act="toggle-bill" data-id="${b.bill.id}"${b.repeat ? ` data-occ="${b.occ}"` : ''} aria-label="${b.paid ? 'Mark unpaid' : 'Mark paid'}">${b.paid ? '✓' : ''}</button>
      <div class="grow tap" ${b.bill.varies ? `data-act="bill-month" data-id="${b.bill.id}" data-period="${key}"` : `data-act="edit-bill" data-id="${b.bill.id}"`}><div>${esc(b.bill.name)}</div>
        <div class="sub">${b.paid ? `Paid ${esc(D.short(b.paid.date))}${b.paid.accountId ? ` · ${esc(acctName(b.paid.accountId))}` : ''}` : b.repeat ? `${esc(billWhen(b.bill, true))} · ${esc(D.short(b.due))}` : `Due ${esc(D.short(b.due))}`}${b.estimated ? ' · <b>estimate</b>, tap to enter this month\'s bill' : b.entered && !b.paid ? ' · bill entered' : ''}</div></div>
      <div class="amt">${b.estimated ? '≈ ' : ''}${money(b.amount)}</div>
    </li>`;
  });
  const cardRows = byDue
    ? ov.cards.map((c) => {
        const open = c.close >= D.today();
        return {
          due: c.due,
          html: `<li class="row ${c.paid ? 'paid' : ''}">
          <button class="check ${c.paid ? 'on' : ''}" data-act="toggle-stmt" data-id="${c.acct.id}" data-close="${c.close}" aria-label="${c.paid ? 'Mark unpaid' : 'Mark paid'}">${c.paid ? '✓' : ''}</button>
          <div class="grow tap" data-act="edit-stmt" data-id="${c.acct.id}" data-close="${c.close}"><div>${esc(c.acct.name)} <span class="pill">card</span></div>
            <div class="sub">${c.paid ? 'Paid' : `Due ${esc(D.short(c.due))}`} · ${open ? `still adding up, closes ${esc(D.short(c.close))}` : `purchases ${esc(D.short(c.start))} – ${esc(D.short(c.close))}`}${c.balance !== null ? ' · statement entered' : !c.tracked && !c.paid ? ' · <b>nothing logged — tap to enter the statement balance</b>' : ''}</div></div>
          <div class="amt">${money(c.amount)}</div>
        </li>`,
        };
      })
    : [];

  const fixedRows = [...ov.bills.map((b, i) => ({ due: b.due || '', html: billRows[i] })), ...cardRows].sort((a, b) => a.due.localeCompare(b.due));
  const cardTotal = sum(cardRows.length ? ov.cards : [], (c) => c.amount);
  const fixedTotal = byDue ? sum(ov.bills.filter((b) => !b.card), (b) => b.amount) + cardTotal : ov.billsTotal;
  const toPay = ov.bills.filter((b) => !b.card && !b.paid).length + (byDue ? ov.cards.filter((c) => !c.paid).length : 0);
  const nextDue = [...ov.bills.filter((b) => !b.card && !b.paid && b.due).map((b) => ({ d: b.due, n: b.bill.name })), ...(byDue ? ov.cards.filter((c) => !c.paid).map((c) => ({ d: c.due, n: c.acct.name })) : [])].sort((a, b) => a.d.localeCompare(b.d))[0];
  const fixedSub = `${money(fixedTotal)}${toPay ? ` · ${toPay} to pay${nextDue ? `, next ${esc(nextDue.n)} ${esc(D.short(nextDue.d))}` : ''}` : ' · all paid ✓'}`;
  const fixedBody = fixedRows.length || S().bills.length
    ? (`
        <a class="see-all" href="#/bills">See all ${S().bills.length} fixed payments · edit ›</a>
        ${cardRows.length ? '<p class="hint">A card bill is everything on that card last cycle: your logged purchases plus automatic charges (💳). Those are already counted in your categories, so the card bill isn\'t counted twice.</p>' : ''}
        <ul class="rows">${fixedRows.map((r) => r.html).join('')}</ul>`)
    : '';

  view.innerHTML = `
    ${periodNav()}
    ${isPast ? wrapCard(key) : ''}
    ${isCur && D.shiftPeriod(key, -1) >= first ? wrapBanner(key) : ''}
    ${bigPicture(key, ov, { isCur, isPast, preStart: preStart && key === first })}
    ${(() => {
      if (isPast) return '';
      const tl = B.checkingTimeline(S(), key);
      return tl.short ? `<a class="alert alert-link" href="#/" data-act="scroll-inout">⚠️ Checking goes below ${tl.min ? `your ${money(tl.min)} minimum` : '$0'} on ${esc(D.short(tl.below))} (down to <b>${tl.low.balance < 0 ? '−' : ''}${money(Math.abs(tl.low.balance))}</b>)${tl.nextPay ? ` before your ${esc(D.short(tl.nextPay.date))} paycheck` : ''}. <u>See why</u></a>` : '';
    })()}
    ${setup}
    ${pastDue}
    ${categoryList(ov, pace)}
    ${homeMenu(key, { fixedSub, fixedBody, isPast })}
  `;
  view.querySelectorAll('details[data-fold]').forEach((d) => d.addEventListener('toggle', () => (ui.folds[d.dataset.fold] = d.open)));
}


// A card that folds open: the summary line shows the gist.
function fold(id, summary, body, openByDefault = false) {
  const open = ui.folds[id] ?? openByDefault;
  return `<details class="card fold" data-fold="${id}" ${open ? 'open' : ''}><summary>${summary}<span class="chev">›</span></summary>${body}</details>`;
}

// "Left to spend" and, right under it, why.
// The green box: what's left to spend, and the big picture in three squares
function bigPicture(key, ov, { isCur, isPast, preStart }) {
  const left = ov.leftToSpend;
  const { start, end } = D.periodRange(key, sd());
  const total = D.daysBetween(start, end) + 1;
  const day = D.daysBetween(start, D.today()) + 1;
  const label = isPast ? `Left at the end` : preStart ? `Left to spend · starts ${D.short(start)}` : isCur ? `Left to spend · day ${day} of ${total}` : `Left to spend · ${pName(key)}`;
  // what goes to savings if the rest of the budget is spent as planned
  const overs = sum(ov.cats.filter((c) => c.remaining < 0), (c) => c.remaining);
  const save = isPast ? B.monthWrap(S(), key).leftOver : ov.unassigned + overs;
  const f = B.cashFlow(S());
  const sq = (big, small, act = '', cls = '') => `<${act ? 'button' : 'div'} class="pill ${cls}" ${act}><b>${big}</b><span>${small}</span></${act ? 'button' : 'div'}>`;
  return `<section class="card hero bp">
    <div class="hero-label">${esc(label)}</div>
    <div class="hero-amt ${left < 0 ? 'neg' : ''}">${left < 0 ? '−' : ''}${dollars(Math.abs(left))}</div>
    <div class="pillrow">
      ${sq(dollars(Math.max(0, ov.catSpent)), `of ${dollars(ov.budgetTotal)} spent`)}
      ${sq(save < 0 ? `−${dollars(-save)}` : dollars(save), isPast ? (save < 0 ? 'over' : 'left over') : save < 0 ? 'over plan' : 'on track to save', isPast ? '' : 'data-act="save-info"', save < 0 ? 'bad' : '')}
      ${sq(signed0(f.total), `since ${esc(D.short(f.start))}`, 'data-act="go" data-href="#/trend"')}
    </div>
  </section>`;
}
const signed0 = (c) => (c > 0 ? `+${dollars(c)}` : c < 0 ? `−${dollars(-c)}` : '$0');

// Categories: name, a bar and what's left. Tap for its purchases, + to add.
function categoryList(ov, pace) {
  const cats = pace.cats.filter((c) => c.available || c.spent);
  if (!cats.length) return '';
  const rows = cats.map((c) => {
    const pct = c.available > 0 ? Math.min(100, Math.round((c.spent / c.available) * 100)) : c.spent ? 100 : 0;
    const over = c.remaining < 0;
    const tag = over ? '<span class="cl-tag neg">over</span>' : c.status === 'fast' ? '<span class="cl-tag warn">going fast</span>' : '';
    return `<li class="row cl tap" data-act="cat-activity" data-id="${c.cat.id}">
      <div class="grow"><div class="cl-top"><b>${esc(c.cat.name)}</b>${tag}</div><div class="bar"><span style="width:${pct}%;background:${over ? `var(--neg)` : esc(c.cat.color || `var(--accent)`)}"></span></div></div>
      <div class="amt ${over ? 'neg' : ''}">${over ? `${dollars(-c.remaining)} over` : `${dollars(c.remaining)} left`}</div>
      <button class="cl-add" data-act="go" data-href="#/add/c:${encodeURIComponent(c.cat.id)}" aria-label="Add to ${esc(c.cat.name)}">+</button>
    </li>`;
  });
  return `<section class="card"><h2>Categories <button class="link" data-act="edit-cats">Edit ›</button></h2><ul class="rows">${rows.join('')}</ul></section>`;
}

// Everything else, one row each: Bills and Checking open in place, the rest open a page
function homeMenu(key, { fixedSub, fixedBody, isPast }) {
  const mfold = (id, icon, bg, title, sub, body, open = false) => {
    const isOpen = ui.folds[id] ?? open;
    return `<details class="mrow" data-fold="${id}" ${isOpen ? 'open' : ''}><summary><span class="ic" style="background:${bg}">${icon}</span><div class="grow"><b>${title}</b><div class="sub">${sub}</div></div><span class="chev">›</span></summary><div class="mbody">${body}</div></details>`;
  };
  const link = (href, icon, bg, title, sub) => `<div class="mrow"><a class="msum" href="${href}"><span class="ic" style="background:${bg}">${icon}</span><div class="grow"><b>${title}</b><div class="sub">${sub}</div></div><span class="chev">›</span></a></div>`;
  const parts = [];
  if (fixedBody) parts.push(mfold('fixed', '🧾', '#fee2e2', 'Bills', fixedSub, fixedBody));
  if (!isPast) {
    const ck = inOutCard(key, true);
    if (ck) parts.push(mfold('checking', '🏦', '#e0f2fe', 'Checking', ck.sub, ck.body, ck.open));
  }
  const t = D.today();
  const credit = S().accounts.filter((a) => a.type === 'credit');
  if (credit.length) {
    const due = credit
      .map((a) => ({ a, st: B.cardInfo(S(), a, t).last }))
      .filter((x) => x.st && !x.st.paid && x.st.amount > 0)
      .sort((x, y) => x.st.due.localeCompare(y.st.due))[0];
    parts.push(link('#/cards', '💳', '#ede9fe', 'Cards', due ? `${esc(due.a.name)} ${dollars(due.st.amount)} ${due.st.due < t ? `<b class="warn">was due ${esc(D.short(due.st.due))} · paid?</b>` : `due ${esc(D.short(due.st.due))}`}` : `${credit.length} card${credit.length === 1 ? '' : 's'} · no bill due`));
  }
  parts.push(link('#/calendar/meeting', '🗓️', '#dcfce7', 'Weekly meeting', 'So far, what\'s coming, savings · calendar'));
  const last = [...S().transactions.filter((x) => !x.billOcc), ...S().deposits.map((d) => ({ ...d, deposit: true }))].sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))[0];
  parts.push(link('#/activity', '📋', '#f1f5f9', 'Activity', last ? `${esc(last.createdBy || last.who || 'Someone')} added ${money(last.amount)}${last.deposit ? ' income' : last.billId ? ` · ${esc(store.get('bills', last.billId)?.name || 'bill')}` : ` · ${esc(catName(last.categoryId))}`}${last.updatedAt || last.createdAt ? ` · ${esc(ago(last.updatedAt || last.createdAt))}` : ''}` : 'Every purchase, payment and paycheck'));
  return `<section class="card menu">${parts.join('')}</section>`;
}

function heroCard(key, ov, { isCur, isPast, daysLeft, np, tp }) {
  const spent = ov.catSpent;
  const left = ov.leftToSpend;
  const parts = [
    ['bills', 'Bills', ov.billsTotal],
    ['spent', 'Spent', Math.max(0, spent)],
    ['left', 'Left to spend', Math.max(0, left)],
    ['free', 'Not planned', Math.max(0, ov.unplanned)],
  ].filter((p) => p[2] > 0);
  const whole = sum(parts, (p) => p[2]);
  const bar = whole
    ? `<div class="money-bar" role="img" aria-label="${esc(parts.map((p) => `${p[1]} ${money(p[2])}`).join(', '))}">${parts.map((p) => `<span class="mb-${p[0]}" style="flex:${p[2]}"></span>`).join('')}</div>
       <div class="mb-legend">${parts.map((p) => `<span><i class="mb-${p[0]}"></i>${p[1]} <b>${money(p[2])}</b></span>`).join('')}</div>`
    : '';
  const pays = ov.pay.length;
  const why = ov.income
    ? `${pays ? `${pays} paycheck${pays === 1 ? '' : 's'}` : 'Income'}${ov.extra.length ? ' + extra income' : ''} bring <b>${money(ov.income)}</b>. Bills take ${money(ov.billsTotal)}${ov.cardAdjust > 0 ? ` (including ${money(ov.cardAdjust)} of card balances from before)` : ''}, your spending budget is ${money(ov.budgetTotal)}, and you've spent ${money(spent)} of it.${ov.unplanned > 0 ? ` ${money(ov.unplanned)} isn't planned yet, so it goes to savings at the end, along with anything you don't spend.` : ov.unplanned < 0 ? ` <b>You've planned ${money(-ov.unplanned)} more than comes in.</b>` : ''}`
    : 'Add your paychecks in Setup to see where your money goes.';
  const label = isPast ? `Left at the end of ${pName(key)}` : `Left to spend${isCur ? ` this ${pu()}` : ` in ${pName(key)}`}`;
  return `<section class="card hero">
    <div class="hero-label">${esc(label)}</div>
    <div class="hero-amt ${left < 0 ? 'neg' : ''}">${left < 0 ? '−' : ''}${money(Math.abs(left))}</div>
    <div class="hero-sub">${[
      isCur && daysLeft > 0 ? `≈ <b>${money(Math.max(0, Math.floor(left / daysLeft)))}</b> a day for ${daysLeft} day${daysLeft === 1 ? '' : 's'}` : '',
      isCur && np ? `💵 Payday ${np.date === D.today() ? '<b>today!</b>' : `<b>${esc(D.weekday(np.date))}</b>`} +${money(np.amount)}` : '',
    ].filter(Boolean).join(' · ')}</div>
    ${bar}
    <p class="hero-why">${why}${tp && tp.dueSoon.length ? ` Still to pay before ${tp.payday && tp.payday.date <= tp.end ? 'payday' : `the ${pu()} ends`}: <b>${money(tp.dueSoonTotal)}</b> (${soonNames(tp.dueSoon)}).` : ''}</p>
  </section>`;
}

// Where you're doing well or badly, in plain words.
function howDoing(pace, { isCur, isPast }) {
  if (!pace.frac || !pace.cats.some((c) => c.available)) return '';
  const row = (c, kind) => {
    const text =
      kind === 'over' ? `<b>${money(-c.remaining)} over</b> budget`
      : kind === 'fast' ? `spending fast — <b>${money(c.ahead)}</b> ahead of pace`
      : isPast ? `came in <b>${money(c.remaining)} under</b>`
      : `doing well — <b>${money(-c.ahead)}</b> under pace`;
    const icon = kind === 'over' ? '!' : kind === 'fast' ? '↗' : '✓';
    return `<li class="how how-${kind}" data-act="cat-activity" data-id="${c.cat.id}"><span class="how-ic" aria-hidden="true">${icon}</span><span class="grow"><b>${esc(c.cat.name)}</b> ${text}</span><span class="chev">›</span></li>`;
  };
  const bad = [...pace.over.map((c) => row(c, 'over')), ...pace.fast.map((c) => row(c, 'fast'))];
  const good = pace.good.map((c) => row(c, 'good'));
  const list = [...bad.slice(0, 3), ...good.slice(0, Math.max(1, 4 - Math.min(bad.length, 3)))];
  const day = Math.round(pace.frac * 100);
  return `<section class="card">
    <h2>How you're doing <small>${isCur ? `${day}% of the ${pu()} gone` : `whole ${pu()}`}</small></h2>
    ${list.length ? `<ul class="hows">${list.join('')}</ul>` : '<p class="hint">Everything is on track 👍</p>'}
  </section>`;
}

// Categories as tiles: how much is left, with a "+" to add spending to it.
function categoryTiles(ov, pace, { isCur, byDue }) {
  if (!ov.cats.length) return `<section class="card"><h2>Spending</h2><p class="empty">No categories yet. <a class="link" href="#/settings">Add some in Setup</a></p></section>`;
  const tiles = pace.cats
    .slice()
    .sort((a, b) => (b.status === 'over') - (a.status === 'over') || b.available - a.available)
    .map((c) => {
      const pct = c.available > 0 ? Math.min(100, (c.spent / c.available) * 100) : c.spent > 0 ? 100 : 0;
      const tick = isCur && c.available > 0 && pace.frac > 0 && pace.frac < 1 ? `<i class="tick" style="left:${(pace.frac * 100).toFixed(1)}%" title="Where you'd be today"></i>` : '';
      return `<div class="tile ${c.status}">
        <button class="tile-main" data-act="cat-activity" data-id="${c.cat.id}">
          <span class="tile-name" title="${esc(c.cat.name)}"><i class="dot" style="background:${esc(c.cat.color || '#888')}"></i><span class="tile-nm">${esc(c.cat.name)}</span></span>
          <span class="tile-left ${c.remaining < 0 ? 'neg' : ''}">${c.remaining < 0 ? `${money(-c.remaining)} over` : `${money(c.remaining)} left`}</span>
          <span class="tile-bar"><i style="width:${pct.toFixed(1)}%;background:${c.remaining < 0 ? 'var(--neg)' : esc(c.cat.color || 'var(--accent)')}"></i>${tick}</span>
          <span class="tile-sub">${money(c.spent)} of ${money(c.available)}${c.carry ? ' · incl. rollover' : ''}</span>
        </button>
        <a class="tile-add" href="#/add/c:${encodeURIComponent(c.cat.id)}" aria-label="Add spending to ${esc(c.cat.name)}">+</a>
      </div>`;
    });
  const shown = tiles.slice(0, 6).join('');
  const rest = tiles.slice(6);
  return `<section class="card">
    <h2>Spending <small>${money(ov.catSpent)} of ${money(ov.budgetTotal)} spent</small></h2>
    <div class="tiles">${shown}</div>
    ${rest.length ? `<details class="more"><summary>Show ${rest.length} more categor${rest.length === 1 ? 'y' : 'ies'}</summary><div class="tiles">${rest.join('')}</div></details>` : ''}
    ${isCur ? `<p class="hint tiles-key"><i class="tick-key"></i> where you'd be if you spent evenly through the ${pu()}</p>` : ''}
  </section>`;
}

function ago(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  if (h < 48) return 'yesterday';
  return D.short(D.iso(new Date(ms)));
}

// The latest things either of you added or changed.
function recentActivity() {
  const since = Date.now() - 7 * 86400000;
  const items = [...S().transactions, ...S().deposits.map((d) => ({ ...d, deposit: true }))]
    .filter((t) => (t.updatedAt || t.createdAt || 0) > since)
    .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
    .slice(0, 3);
  if (!items.length) return '';
  const rows = items.map((t) => {
    const edited = t.updatedBy && t.updatedAt - (t.createdAt || 0) > 60000;
    const person = (edited ? t.updatedBy : t.createdBy || t.who) || 'Someone';
    const bill = t.billId ? store.get('bills', t.billId) : null;
    const what = t.deposit
      ? `${edited ? 'edited' : 'added'} income +${money(t.amount)}${t.note ? ` · ${t.note}` : ''}`
      : bill
      ? t.billOcc
        ? `changed ${bill.name} to ${money(t.amount)}`
        : `paid ${bill.name} · ${money(t.amount)}`
      : `${edited ? 'edited' : 'added'} ${money(t.amount)} · ${catName(t.categoryId)}${t.note ? ` · ${t.note}` : ''}`;
    const isMe = person === me();
    const act = t.deposit ? `data-act="edit-deposit" data-id="${t.id}"` : t.billOcc ? `data-act="adjust-charge" data-id="${t.billId}" data-occ="${t.billOcc}"` : `data-act="edit-tx" data-id="${t.id}"`;
    return `<li class="row tap" ${act}>
      <span class="avatar ${isMe ? 'me' : ''}">${esc((person[0] || '?').toUpperCase())}</span>
      <div class="grow"><div><b>${esc(isMe ? 'You' : person)}</b> ${esc(what)}</div><div class="sub">${esc(ago(t.updatedAt || t.createdAt))}</div></div>
    </li>`;
  });
  return `<section class="card"><h2>Recent activity <a class="link" href="#/activity">See all ›</a></h2><ul class="rows">${rows.join('')}</ul></section>`;
}

/* ---------- Add / edit a transaction ---------- */
// Which budget month a purchase on this account and date counts in.
function landing(accountId, date) {
  const acct = store.get('accounts', accountId);
  const key = B.txPeriod(S(), { accountId, date });
  const label = esc(D.periodLabel(key, sd()));
  if (acct?.type === 'credit' && B.cardMode(S()) === 'due') {
    const st = B.statementDue(acct, date);
    return { key, hint: `💳 Goes on the ${esc(acct.name)} bill due <b>${esc(D.short(st.due))}</b>, so it counts toward <b>${label}</b>.` };
  }
  return { key, hint: key === currentPeriod() ? '' : `Counts toward <b>${label}</b>.` };
}

function renderAdd(id, presetCat = null) {
  const tx = id ? store.get('transactions', id) : null;
  if (id && !tx) return go('#/activity');
  if (tx?.billOcc) {
    go('#/activity');
    return setTimeout(() => adjustCharge(tx.billId, tx.billOcc));
  }
  const bill = tx?.billId ? store.get('bills', tx.billId) : null;
  const lastAcct = localStorage.getItem('budget-last-acct');
  const presetDate = ui.presetDate;
  ui.presetDate = null;
  const v = tx || { date: presetDate || D.today(), accountId: S().accounts.some((a) => a.id === lastAcct) ? lastAcct : S().accounts[0]?.id, who: me(), categoryId: presetCat };
  const refund = tx && tx.amount < 0;
  const land = landing(v.accountId, v.date);
  // most-used categories first (last 60 days), so the usual one is right there
  const since = D.addDaysIso(D.today(), -60);
  const uses = new Map();
  for (const t of S().transactions) if (t.categoryId && t.date >= since) uses.set(t.categoryId, (uses.get(t.categoryId) || 0) + 1);
  const cats = B.categorySummaries(S(), land.key).sort((a, b) => (uses.get(b.cat.id) || 0) - (uses.get(a.cat.id) || 0));
  const isToday = v.date === D.today();
  const moreSummary = [isToday ? 'Today' : D.short(v.date), members().length > 1 ? v.who : '', v.note ? `“${v.note}”` : ''].filter(Boolean).join(' · ');

  view.innerHTML = `
    ${tx ? '' : addSwitch('spending')}
    <form class="card add-form" id="txform" autocomplete="off">
      <h2>${tx ? 'Edit' : 'Add'} ${bill ? 'bill payment' : 'spending'}</h2>
      <label class="amount-field"><span>$</span>
        <input name="amount" inputmode="decimal" placeholder="0.00" required value="${tx ? centsToInput(Math.abs(tx.amount)) : ''}" ${tx ? '' : 'autofocus'}>
      </label>
      ${
        bill
          ? `<p class="sub">For bill: <b>${esc(bill.name)}</b> (${esc(D.periodLabel(tx.billPeriod, sd()))})</p>`
          : `<fieldset class="chips"><legend>Category</legend>
          ${cats
            .map(
              (c) => `<label class="chip"><input type="radio" name="categoryId" value="${c.cat.id}" ${v.categoryId === c.cat.id ? 'checked' : ''} required>
                <span><i class="dot" style="background:${esc(c.cat.color || '#888')}"></i>${esc(c.cat.name)}<small data-left="${c.cat.id}" class="${c.remaining < 0 ? 'neg' : ''}">${money(c.remaining)}</small></span></label>`,
            )
            .join('')}
        </fieldset>`
      }
      <fieldset class="paywith"><legend>Paid with</legend>
        ${[...S().accounts.map((a) => [a.id, a.name, a.type === 'credit' ? '💳' : '🏦']), ['', 'Cash / other', '💵']]
          .map(([id, name, ic]) => `<label><input type="radio" name="accountId" value="${esc(id)}" ${(v.accountId || '') === id ? 'checked' : ''}><span>${ic} ${esc(name)}</span></label>`)
          .join('')}
      </fieldset>
      ${bill ? '' : `<p class="hint land-hint" id="landhint">${land.hint}</p>`}
      <details class="more-opts" ${tx && (!isToday || v.note || refund) ? 'open' : ''}>
      <summary>Date, who, note <span class="sub" id="moresum">${esc(moreSummary)}</span></summary>
      <label>Date <input type="date" name="date" value="${esc(v.date)}" required></label>
      ${
        members().length > 1
          ? `<fieldset class="seg"><legend>Who</legend>${members()
              .map((m) => `<label><input type="radio" name="who" value="${esc(m)}" ${v.who === m ? 'checked' : ''}><span>${esc(m)}</span></label>`)
              .join('')}</fieldset>`
          : ''
      }
      <label>Note <input name="note" placeholder="Where / what (optional)" value="${esc(v.note || '')}"></label>
      ${bill ? '' : `<label class="checkbox"><input type="checkbox" name="refund" ${refund ? 'checked' : ''}> This is a refund / return</label>`}
      </details>
      <div class="actions sticky-save">
        ${tx ? '<button type="button" class="btn danger" data-act="delete-tx">Delete</button>' : ''}
        <span class="grow"></span>
        <button type="button" class="btn" data-act="back">Cancel</button>
        <button type="submit" class="btn primary">Save</button>
      </div>
    </form>`;

  const form = document.getElementById('txform');
  // Card purchases may land in a later budget month: keep the hint and the
  // "left" amounts on the category chips in step with card + date.
  const refreshLanding = () => {
    if (bill) return;
    const l = landing(form.accountId.value, form.date.value || D.today());
    document.getElementById('landhint').innerHTML = l.hint;
    for (const c of B.categorySummaries(S(), l.key)) {
      const el = form.querySelector(`[data-left="${c.cat.id}"]`);
      if (el) { el.textContent = money(c.remaining); el.classList.toggle('neg', c.remaining < 0); }
    }
  };
  const refreshMore = () => {
    const d = form.date.value;
    const who = form.querySelector('[name=who]:checked')?.value;
    const note = form.note.value.trim();
    document.getElementById('moresum').textContent = [d === D.today() ? 'Today' : d ? D.short(d) : '', members().length > 1 ? who : '', note ? `“${note}”` : ''].filter(Boolean).join(' · ');
  };
  form.addEventListener('change', (e) => {
    if (e.target.name === 'accountId' || e.target.name === 'date') refreshLanding();
    refreshMore();
  });
  form.note.addEventListener('input', refreshMore);
  form.onsubmit = (e) => {
    e.preventDefault();
    const f = new FormData(form);
    let amount = parseMoney(f.get('amount'));
    if (!amount || amount <= 0) return toast('Enter an amount');
    if (f.get('refund')) amount = -amount;
    if (bill) amount = Math.abs(amount);
    const rec = {
      ...(tx || {}),
      amount,
      categoryId: bill ? null : f.get('categoryId'),
      accountId: f.get('accountId') || null,
      date: f.get('date'),
      who: f.get('who') || members()[0] || '',
      note: (f.get('note') || '').trim(),
      createdAt: tx?.createdAt || Date.now(),
    };
    if (!bill && !rec.categoryId) return toast('Pick a category');
    store.put('transactions', rec);
    if (rec.accountId) localStorage.setItem('budget-last-acct', rec.accountId);
    if (!bill) {
      const key = B.txPeriod(S(), rec);
      const c = B.categorySummaries(S(), key).find((x) => x.cat.id === rec.categoryId);
      const when = key === currentPeriod() ? '' : ` in ${D.periodLabel(key, sd())}`;
      toast(`Saved ${money(amount)} · ${c.cat.name}: ${c.remaining < 0 ? `${money(-c.remaining)} over` : `${money(c.remaining)} left`}${when}`);
    } else toast('Saved');
    const back = ui.addReturn;
    ui.addReturn = null;
    history.length > 1 && tx ? history.back() : go(back || '#/');
  };
  form.querySelector('[data-act="delete-tx"]')?.addEventListener('click', () => {
    if (!confirm('Delete this transaction?')) return;
    store.remove('transactions', tx.id);
    toast('Deleted');
    go('#/activity');
  });
  if (!tx) form.amount.focus();
}

/* ---------- Activity ---------- */
function renderActivity() {
  const key = period();
  const f = ui.filter;
  const periodOf = B.makePeriodOf(S());
  const byDue = B.cardMode(S()) === 'due';
  // automatic card charges that haven't been changed by hand aren't stored
  // as transactions; show them here too
  const auto = B.billStatus(S(), key)
    .filter((b) => b.card && !b.paid)
    .map((b) => ({ id: `auto-${b.bill.id}-${b.occ}`, auto: true, billId: b.bill.id, billOcc: b.occ, date: b.due, amount: b.amount, accountId: b.card.id, who: '' }));
  const sdk = sd();
  const deps = S().deposits.filter((d) => D.periodKeyFor(d.date, sdk) === key).map((d) => ({ ...d, deposit: true }));
  const list = [...S().transactions.filter((t) => periodOf(t) === key), ...auto, ...deps]
    .filter((t) => (t.deposit ? (!f.cat || f.cat === 'income') && !f.acct : !f.cat || (f.cat === 'bills' ? t.billId : t.categoryId === f.cat)) && (t.deposit || !f.acct || (t.accountId || 'none') === f.acct) && (!f.who || t.who === f.who))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));

  const groups = new Map();
  for (const t of list) {
    if (!groups.has(t.date)) groups.set(t.date, []);
    groups.get(t.date).push(t);
  }
  const opt = (val, label, cur) => `<option value="${esc(val)}" ${cur === val ? 'selected' : ''}>${esc(label)}</option>`;

  view.innerHTML = `
    ${periodNav()}
    <div class="filters">
      <select data-filter="cat">${opt('', 'All categories', f.cat)}${opt('bills', 'Fixed bills', f.cat)}${opt('income', 'Extra income', f.cat)}${S().categories.map((c) => opt(c.id, c.name, f.cat)).join('')}</select>
      <select data-filter="acct">${opt('', 'All cards', f.acct)}${S().accounts.map((a) => opt(a.id, a.name, f.acct)).join('')}${opt('none', 'Other / cash', f.acct)}</select>
      ${members().length > 1 ? `<select data-filter="who">${opt('', 'Everyone', f.who)}${members().map((m) => opt(m, m, f.who)).join('')}</select>` : ''}
    </div>
    <section class="card">
      <h2>${list.length} transaction${list.length === 1 ? '' : 's'} <small>${money(sum(list.filter((t) => !t.deposit), (t) => t.amount))} spent${deps.length ? ` · +${money(sum(list.filter((t) => t.deposit), (t) => t.amount))} in` : ''}</small></h2>
      ${byDue && S().accounts.some((a) => a.type === 'credit') ? `<p class="hint">Credit card purchases are listed in the ${pu()} their card bill is due.</p>` : ''}
      ${
        list.length
          ? [...groups]
              .map(
                ([date, txs]) => `<div class="day-head">${esc(D.weekday(date))}</div><ul class="rows">${txs
                  .map((t) => {
                    if (t.deposit) {
                      return `<li class="row tap" data-act="edit-deposit" data-id="${t.id}">
                      <span class="dot" style="background:var(--pos)"></span>
                      <div class="grow"><div>${esc(t.note || 'Extra income')}</div><div class="sub">${esc(['Extra income', members().length > 1 ? t.who : ''].filter(Boolean).join(' · '))}</div></div>
                      <div class="amt pos">+${money(t.amount)}</div></li>`;
                    }
                    const cat = t.billId ? null : store.get('categories', t.categoryId);
                    const title = t.billId ? store.get('bills', t.billId)?.name || 'Bill' : t.note || cat?.name || 'Spending';
                    const kind = t.billOcc ? (t.date > D.today() ? 'Automatic charge (scheduled)' : 'Automatic charge') : t.billId ? 'Fixed bill' : t.note ? cat?.name || '' : '';
                    const addedBy = t.createdBy && t.createdBy !== t.who ? `added by ${t.createdBy}` : '';
                    const subParts = [kind, acctName(t.accountId), members().length > 1 ? t.who : '', addedBy].filter(Boolean);
                    const act = t.billOcc ? `data-act="adjust-charge" data-id="${t.billId}" data-occ="${t.billOcc}"` : `data-act="edit-tx" data-id="${t.id}"`;
                    return `<li class="row tap" ${act}>
                      <span class="dot" style="background:${esc(cat?.color || '#94a3b8')}"></span>
                      <div class="grow"><div>${esc(title)}</div><div class="sub">${esc(subParts.join(' · '))}</div></div>
                      <div class="amt ${t.amount < 0 ? 'pos' : ''}">${t.amount < 0 ? money(-t.amount, { sign: true }) : money(t.amount)}</div>
                    </li>`;
                  })
                  .join('')}</ul>`,
              )
              .join('')
          : '<p class="empty">Nothing here yet. Tap <b>+</b> to add spending.</p>'
      }
    </section>`;
}

/* ---------- Fixed payments: every one you've entered ---------- */
function renderBills() {
  const bills = S().bills.slice().sort((a, b) => (a.dueDay || 0) - (b.dueDay || 0) || a.name.localeCompare(b.name));
  const bank = bills.filter((b) => !B.billCard(S(), b));
  const byCard = new Map();
  for (const b of bills) {
    const card = B.billCard(S(), b);
    if (card) (byCard.get(card) || byCard.set(card, []).get(card)).push(b);
  }
  const cur = homePeriod();
  // Recent average, counting everything up to and including this month.
  const est = (b) => B.billEstimate(S(), b, B.billCard(S(), b) ? D.shiftPeriod(D.today().slice(0, 7), 1) : D.shiftPeriod(cur, 1));
  const varies = (b) => (b.varies ? ' · <b>amount varies</b>, average of recent months' : '');
  // what it comes to in a month (repeating payments: this month's dates)
  const perMonth = (b) => (repeats(b) ? billMonthTotal(b, cur) : b.varies ? est(b) : b.amount);
  const row = (b, sub) => `<li class="row tap" data-act="edit-bill" data-id="${b.id}">
      <div class="date-chip">${repeats(b) ? '↻' : esc(ordinal(b.dueDay))}</div>
      <div class="grow"><div>${esc(b.name)}</div><div class="sub">${sub}</div></div>
      <div class="amt">${b.varies ? `≈ ${money(est(b))}` : billAmt(b)}</div><span class="chev">›</span>
    </li>`;
  const bankSub = (b) => {
    if (!repeats(b)) return `Due on the ${ordinal(b.dueDay)}${b.accountId ? ` · ${esc(acctName(b.accountId))}` : ''}${varies(b)} · tick off on Home when paid`;
    const n = B.billStatus(S(), cur).filter((x) => x.bill.id === b.id).length;
    return `${billWhen(b)} · ${n}× in ${esc(D.periodLabel(cur, sd()))} = <b>${money(perMonth(b))}</b> · tick each off on Home`;
  };
  const bankHtml = bank.length
    ? `<section class="card"><h2>Paid from the bank <small>${money(sum(bank, perMonth))} this ${pu()}</small></h2>
        <ul class="rows">${bank.map((b) => row(b, bankSub(b))).join('')}</ul></section>`
    : '';
  const cardHtml = [...byCard]
    .map(
      ([card, list]) => `<section class="card"><h2>💳 Charged to ${esc(card.name)} <small>${money(sum(list, perMonth))}/mo</small></h2>
        <ul class="rows">${list.map((b) => row(b, `Charged on the ${ordinal(b.dueDay)}${varies(b)} · goes on the ${esc(card.name)} statement automatically`)).join('')}</ul>
        <button class="link" data-act="add-card-charge" data-id="${card.id}">+ Add another charge to ${esc(card.name)}</button></section>`,
    )
    .join('');
  view.innerHTML = `
    <p class="intro"><a class="link" href="#/">‹ Home</a></p>
    <section class="card plan">
      <div class="plan-row total"><span>${bills.length} fixed payment${bills.length === 1 ? '' : 's'} · ${esc(D.periodLabel(cur, sd()))}</span><b>${money(sum(bills, perMonth))}</b></div>
      <p class="hint">Tap any payment to change its amount, day or how it's paid, or to delete it.</p>
    </section>
    ${bankHtml}${cardHtml}
    ${bills.length ? '' : '<section class="card"><p class="empty">No fixed payments yet.</p></section>'}
    <button class="btn primary wide" data-act="add-bill">+ Add fixed payment</button>`;
}

/* ---------- Cards ---------- */
function stmtBlock(st, label, t, isLast) {
  const late = !st.paid && st.due < t && st.amount > 0;
  return `<div class="stmt ${st.paid ? 'paid' : ''}">
    <div class="grow">
      <div class="sub">${label} · purchases ${esc(D.short(st.start))} – ${esc(D.short(st.close))}${isLast ? '' : ` (closes in ${D.daysBetween(t, st.close)} days)`}</div>
      <div class="big">${money(st.amount)}${isLast ? '' : ' <small>so far</small>'}</div>
      ${st.balance !== null ? `<div class="sub">Statement balance you entered · ${money(st.tracked)} logged here</div>` : ''}
      ${st.scheduled ? `<div class="sub">Includes ${money(st.scheduled)} of automatic charges (${st.charges.filter((c) => !c.override).map((c) => esc(c.bill.name)).join(', ')})</div>` : ''}
      <div class="sub ${late ? 'neg' : ''}">${st.paid ? 'Paid ✓' : `Due ${esc(D.short(st.due))}${late ? ' — past due?' : ` · in ${D.daysBetween(t, st.due)} days`}`}</div>
      <button class="link" data-act="edit-stmt" data-id="${st.acct.id}" data-close="${st.close}">${st.balance !== null ? 'Change statement balance' : 'Enter statement balance'}</button>
      ${(() => {
        const g = st.balance !== null ? B.statementGap(S(), st.acct, st.close) : null;
        return g && g.gap > 0 ? ` · <button class="link" data-act="split-stmt" data-id="${st.acct.id}" data-close="${st.close}">${g.lumps.length ? `Split into categories (${money(g.lumped)} of ${money(g.gap)})` : 'Split into categories'}</button>` : '';
      })()}
    </div>
    <button class="btn ${st.paid || !isLast ? '' : 'primary'}" data-act="toggle-stmt" data-id="${st.acct.id}" data-close="${st.close}">${st.paid ? 'Undo' : 'Mark paid'}</button>
  </div>`;
}

function recurringBlock(card) {
  const list = S().bills.filter((b) => b.cardId === card.id).sort((a, b) => a.dueDay - b.dueDay);
  return `<div class="recurring">
    <div class="sub"><b>Automatic charges each month</b></div>
    <ul class="rows">${list
      .map((b) => `<li class="row tap" data-act="edit-bill" data-id="${b.id}"><div class="grow"><div>${esc(b.name)}</div><div class="sub">On the ${ordinal(b.dueDay)}</div></div><div class="amt">${money(b.amount)}</div></li>`)
      .join('')}</ul>
    <button class="link" data-act="add-card-charge" data-id="${card.id}">+ Add an automatic charge</button>
  </div>`;
}

function renderCards() {
  const t = D.today();
  const credit = S().accounts.filter((a) => a.type === 'credit');
  const other = S().accounts.filter((a) => a.type !== 'credit');
  const key = homePeriod();
  const periodOf = B.makePeriodOf(S());
  const byDue = B.cardMode(S()) === 'due';

  const creditHtml = credit
    .map((a) => {
      const info = B.cardInfo(S(), a, t);
      return `<section class="card">
        <h2>${esc(a.name)} <button class="link" data-act="edit-account" data-id="${a.id}">edit</button></h2>
        ${stmtBlock(info.last, 'Last statement', t, true)}
        ${stmtBlock(info.current, 'Current cycle', t, false)}
        ${recurringBlock(a)}
      </section>`;
    })
    .join('');

  const otherHtml = other.length
    ? `<section class="card"><h2>Other accounts <small>this budget ${pu()}</small></h2><ul class="rows">${other
        .map(
          (a) => `<li class="row tap" data-act="edit-account" data-id="${a.id}"><div class="grow"><div>${esc(a.name)}</div><div class="sub">${a.type === 'cash' ? 'Cash' : 'Debit / checking'}</div></div>
          <div class="amt">${money(sum(S().transactions.filter((x) => x.accountId === a.id && periodOf(x) === key), (x) => x.amount))}</div></li>`,
        )
        .join('')}</ul></section>`
    : '';

  view.innerHTML = `
    <p class="intro">${
      byDue
        ? `Card purchases count toward the budget ${pu()} their <b>bill is due</b>, so each bill is already planned for when it arrives.`
        : `Your budget counts card purchases in the ${pu()} you <b>buy</b>. This page shows what each bill will be.`
    } If a statement doesn't match what you logged (interest, fees, purchases from before you started), tap <b>Enter statement balance</b>.</p>
    ${creditHtml || '<section class="card"><p class="empty">No credit cards yet.</p></section>'}
    ${otherHtml}
    <button class="btn wide" data-act="add-account">+ Add a card or account</button>`;
}

function editStatement(accountId, close) {
  const acct = store.get('accounts', accountId);
  const st = B.statementInfo(S(), acct, close);
  const id = B.stmtId(accountId, close);
  const rec = store.get('statements', id);
  openForm({
    title: `${acct.name} statement`,
    values: { balance: st.balance ?? st.tracked },
    fields: [
      {
        name: 'balance',
        label: `Balance for ${D.short(st.start)} – ${D.short(st.close)}, due ${D.short(st.due)}`,
        type: 'money',
        hint: `You logged ${money(st.tracked)} of purchases on this card for these dates. Type the balance from the card's statement; anything you didn't log counts as a bill in ${D.periodLabel(D.periodKeyFor(st.due, sd()), sd())} (not as category spending). Leave it empty to use what you logged.`,
      },
    ],
    onSave: (v) => {
      if (v.balance !== null && v.balance < 0) return 'Balance cannot be negative.';
      const next = { ...(rec || { id, accountId, close }), balance: v.balance, balanceAt: Date.now() };
      if (next.balance === null) { delete next.balance; delete next.balanceAt; }
      store.put('statements', next);
    },
  });
}

/* A typed-in balance bigger than what you logged: say roughly which
 * categories it was, without entering every purchase. */
function splitStatement(accountId, close, then) {
  const acct = store.get('accounts', accountId);
  if (!acct) return;
  const g = B.statementGap(S(), acct, close);
  const { st } = g;
  const cats = S().categories.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name));
  const have = new Map(g.lumps.map((t) => [t.categoryId, t.amount]));
  const month = D.periodLabel(B.txPeriod(S(), { accountId, date: st.close }), sd());
  dlg.innerHTML = `<form class="dform split" novalidate>
    <h2>What was on the ${esc(acct.name)} bill?</h2>
    <p class="hint">The balance you entered is <b>${money(st.balance)}</b>, and <b>${money(g.gap)}</b> of it isn't logged as purchases. Roughly how much was each category? It counts toward ${esc(month)}'s budget. You don't have to be exact, and anything you leave out stays as "not itemized".</p>
    <div class="split-left">Left to assign: <b id="split-left"></b></div>
    ${cats
      .map((c) => `<label class="split-row"><span class="dot" style="background:${esc(c.color || '#888')}"></span><span class="grow">${esc(c.name)}<small>${c.budget ? ` · ${money(c.budget)}/mo` : ''}</small></span>
        <input name="c_${esc(c.id)}" inputmode="decimal" placeholder="0.00" value="${have.has(c.id) ? esc(centsToInput(have.get(c.id))) : ''}"></label>`)
      .join('')}
    <p class="neg form-err"></p>
    <div class="actions">
      <button type="button" class="btn" data-dlg="bybudget">Split by budget</button>
      <span class="grow"></span>
      <button type="button" class="btn" data-dlg="cancel">${g.lumps.length ? 'Cancel' : 'Skip'}</button>
      <button type="submit" class="btn primary">Save</button>
    </div>
  </form>`;
  const form = dlg.querySelector('form');
  const inputs = [...form.querySelectorAll('input[name^="c_"]')];
  const total = () => sum(inputs, (i) => parseMoney(i.value) || 0);
  const upd = () => {
    const left = g.gap - total();
    const el = form.querySelector('#split-left');
    el.textContent = left < 0 ? `${money(-left)} too much` : money(left);
    el.className = left < 0 ? 'neg' : left === 0 ? 'pos' : '';
  };
  form.addEventListener('input', upd);
  upd();
  form.querySelector('[data-dlg="bybudget"]').onclick = () => {
    const parts = B.splitByBudget(S(), g.gap);
    for (const i of inputs) i.value = parts[i.name.slice(2)] ? centsToInput(parts[i.name.slice(2)]) : '';
    upd();
  };
  const close_ = () => { dlg.close(); flushRender(); };
  form.querySelector('[data-dlg="cancel"]').onclick = close_;
  form.onsubmit = (e) => {
    e.preventDefault();
    if (total() > g.gap) return void (form.querySelector('.form-err').textContent = `That's more than the ${money(g.gap)} that isn't logged.`);
    const t = D.today();
    const date = st.close < t ? st.close : t < st.start ? st.start : t; // inside the statement's dates
    for (const i of inputs) {
      const catId = i.name.slice(2);
      const amount = parseMoney(i.value) || 0;
      const lid = `lump_${g.id}_${catId}`;
      if (amount > 0) store.put('transactions', { id: lid, lumpOf: g.id, categoryId: catId, amount, date, accountId, who: me(), note: `From the ${acct.name} statement (before the app)` });
      else if (store.get('transactions', lid)) store.remove('transactions', lid);
    }
    close_();
    toast('Card balance split into categories');
    render();
    if (then) setTimeout(then, 50);
  };
  dlg.showModal();
}

// Home's "not itemized" row: split each card balance in turn.
function splitAllCards() {
  const key = period();
  const ov = B.overview(S(), key);
  const todo = ov.cards.filter((c) => { const g = B.statementGap(S(), c.acct, c.close); return g.gap > g.lumped; });
  const next = (i) => i < todo.length && splitStatement(todo[i].acct.id, todo[i].close, () => next(i + 1));
  if (todo.length) next(0);
  else go('#/cards');
}

function toggleStatement(accountId, close) {
  const id = B.stmtId(accountId, close);
  const rec = store.get('statements', id);
  store.put('statements', { ...(rec || { id, accountId, close }), paid: !rec?.paid, paidDate: rec?.paid ? null : D.today() });
}

/* ---------- Settings ---------- */
function listSection(title, hint, items, addAct, addLabel, id = '') {
  return `<section class="card"${id ? ` id="${id}"` : ''}>
    <h2>${title}</h2>
    ${hint ? `<p class="hint">${hint}</p>` : ''}
    <ul class="rows">${items || '<li class="empty">None yet.</li>'}</ul>
    <button class="btn wide" data-act="${addAct}">+ ${addLabel}</button>
  </section>`;
}

function renderSettings() {
  const s = S();
  const st = Sync.status;
  const income = s.incomes
    .map((i) => {
      const np = B.nextPayday({ ...s, incomes: [i] }, D.today());
      return `<li class="row tap" data-act="edit-income" data-id="${i.id}"><div class="grow"><div>${esc(i.name)}</div>
        <div class="sub">${esc(scheduleText(i))}${np ? ` · next ${esc(D.weekday(np.date))}` : ''}</div></div><div class="amt">${money(i.amount)}</div></li>`;
    })
    .join('');
  const bills = s.bills
    .slice()
    .sort((a, b) => a.dueDay - b.dueDay)
    .map((b) => {
      const card = B.billCard(s, b);
      const sub = card ? `💳 Charged to ${esc(card.name)} on the ${ordinal(b.dueDay)}` : `${repeats(b) ? billWhen(b) : `Due on the ${ordinal(b.dueDay)}`}${b.accountId ? ` · ${esc(acctName(b.accountId))}` : ''}`;
      return `<li class="row tap" data-act="edit-bill" data-id="${b.id}"><div class="grow"><div>${esc(b.name)}</div><div class="sub">${sub}${b.varies ? ' · amount varies' : ''}</div></div><div class="amt">${b.varies ? '≈ ' : ''}${billAmt(b)}</div></li>`;
    })
    .join('');
  const cats = B.categorySummaries(s, homePeriod())
    .map(
      ({ cat }) => `<li class="row tap" data-act="edit-category" data-id="${cat.id}"><span class="dot" style="background:${esc(cat.color || '#888')}"></span><div class="grow"><div>${esc(cat.name)}</div><div class="sub">${cat.rollover ? 'Unspent money rolls over' : `Resets every ${pu()}`} · tap to change</div></div><div class="amt">${money(cat.budget)}</div></li>`,
    )
    .join('');
  const accts = s.accounts
    .map(
      (a) => `<li class="row tap" data-act="edit-account" data-id="${a.id}"><div class="grow"><div>${esc(a.name)}</div><div class="sub">${a.type === 'credit' ? `Credit · closes on the ${ordinal(a.closingDay)}, due the ${ordinal(a.dueDay)}` : a.type === 'cash' ? 'Cash' : 'Debit / checking'}</div></div></li>`,
    )
    .join('');
  const totals = B.overview(s, homePeriod());

  let sync;
  if (!st.configured) {
    sync = `<p class="hint">Right now your data lives only on this device. To share one budget between two phones, create a free Supabase project (one-time, about 10 minutes; the steps are in the README), then paste its details here.</p>
      <label>Project URL <input id="sburl" placeholder="https://abcdefgh.supabase.co" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
      <label>Publishable (anon) key <input id="sbkey" placeholder="sb_publishable_… or eyJ…" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
      <button class="btn primary wide" data-act="save-config">Connect Supabase</button>`;
  } else if (st.error && !st.ready) {
    sync = `<p class="neg">${esc(st.error)}</p>${st.builtIn ? '' : '<button class="btn wide" data-act="clear-config">Remove Supabase settings</button>'}`;
  } else if (!st.ready) {
    sync = '<p class="hint">Connecting…</p>';
  } else if (!st.familyId) {
    sync = `${st.error ? `<p class="neg">${esc(st.error)}</p>` : ''}
      <p class="hint">Pick a <b>family code</b> that only the two of you know: it's the password to your shared budget. Spaces, dashes and capitals don't matter.</p>
      <div class="inline"><input id="famcode" placeholder="e.g. otter-maple-lantern-river-27" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off"></div>
      <button class="link" data-act="suggest-code">Make one for me</button>
      <p class="hint"><b>First phone:</b> Start a family. Everything on this phone gets uploaded.</p>
      <button class="btn primary wide" data-act="start-family">Start a family</button>
      <p class="hint"><b>Second phone:</b> enter the same code and join. The family's budget replaces what's on this phone.</p>
      <button class="btn wide" data-act="join-family">Join family</button>
      ${st.builtIn ? '' : '<button class="btn wide" data-act="clear-config">Remove Supabase settings</button>'}`;
  } else {
    const code = Sync.savedCode();
    sync = `<p class="ok">✓ Synced with your family${st.pending ? ` · ${st.pending} change${st.pending === 1 ? '' : 's'} waiting to upload` : ''}</p>
      ${st.error ? `<p class="neg">${esc(st.error)}</p>` : ''}
      ${code ? `<p class="hint">Family code: <b class="code reveal" data-act="reveal-code" data-code="${esc(code)}">tap to show</b></p>` : ''}
      <div class="sub">Phones in this family:</div>
      <ul class="rows">${st.members
        .map(
          (m) => `<li class="row"><div class="grow"><div>${esc(m.name || 'Phone')}${m.user_id === st.userId ? ' <span class="pill">this phone</span>' : ''}</div><div class="sub">joined ${esc(D.short(String(m.joined_at).slice(0, 10)))}</div></div>
          ${m.user_id !== st.userId ? `<button class="link" data-act="remove-device" data-id="${esc(m.user_id)}" data-name="${esc(m.name || 'this phone')}">disconnect</button>` : ''}</li>`,
        )
        .join('')}</ul>
      <div class="inline"><button class="btn" data-act="sync-now">Sync now</button><button class="btn" data-act="leave-family">Leave family on this phone</button></div>`;
  }

  view.innerHTML = `
    <section class="card">
      <h2>Household</h2>
      <div class="grid2">
        <label>Person 1 <input data-setting="member0" value="${esc(s.settings.members[0] || '')}"></label>
        <label>Person 2 <input data-setting="member1" value="${esc(s.settings.members[1] || '')}"></label>
      </div>
      <label>On this phone, I am
        <select data-setting="me">${mySlot() === null ? '<option value="" selected>Choose…</option>' : ''}${S().settings.members.map((m, i) => `<option value="${i}" ${mySlot() === i ? 'selected' : ''}>${esc(m || `Person ${i + 1}`)}</option>`).join('')}</select>
      </label>
      <button class="link" data-act="ask-who">Change who's who</button>
      <label>Budget period
        <select data-setting="periodMode">
          <option value="paycheck" ${payMode() ? 'selected' : ''}>Every 2 paychecks (4 weeks)</option>
          <option value="month" ${payMode() ? '' : 'selected'}>Calendar month</option>
        </select>
      </label>
      ${payMode()
        ? `<p class="hint">Each period is 4 weeks, starts on payday and has exactly 2 paychecks. Now: <b>${esc(D.periodLabel(homePeriod(), sd()))}</b>. <button class="link" data-act="period-anchor">Change the start payday</button></p>`
        : `<label>Month starts on day
        <input type="number" min="1" max="28" data-setting="monthStartDay" value="${s.settings.monthStartDay || 1}">
      </label>
      <p class="hint">Use 1 for calendar months. Paid every 2 weeks? Choose <b>Every 2 paychecks</b> above so every budget starts on payday.</p>`}
      <label>Credit card purchases count toward
        <select data-setting="cardTiming">
          <option value="due" ${B.cardMode(s) === 'due' ? 'selected' : ''}>The ${pu()} the card bill is due</option>
          <option value="purchase" ${B.cardMode(s) === 'purchase' ? 'selected' : ''}>The ${pu()} I buy</option>
        </select>
      </label>
      <p class="hint"><b>Bill is due</b>: what you put on a card becomes a fixed payment in the ${pu()} you pay it, so you plan with money you've actually been paid. <b>I buy</b>: spending counts right away.</p>
    </section>
    <section class="card">
      <h2>Checking account</h2>
      <p class="hint">Used for the checking balance on Home, so you know ahead of time if bills would leave you short.</p>
      <button class="btn wide" data-act="start-balance">In checking on ${esc(D.short(B.trendStart(S())))}: ${B.hasStartBalance(S()) ? money(B.startBalance(S())) : 'not entered'} · change</button>
      <button class="btn wide" data-act="min-checking">Always keep at least: ${B.minChecking(S()) ? money(B.minChecking(S())) : 'no minimum'} · change</button>
    </section>
    <section class="card">
      <h2>Budget starts</h2>
      <p class="hint">Anything before this is ignored, and the money-over-time graph starts at $0 on this day.</p>
      <button class="btn wide" data-act="trend-start">${esc(D.parse(B.trendStart(S())).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }))} · change</button>
    </section>
    <section class="card plan">
      <h2>Plan for ${esc(D.periodLabel(homePeriod(), sd()))}</h2>
      <div class="plan-row"><span>Paychecks this ${pu()} (${totals.pay.length})</span><b>${money(totals.income)}</b></div>
      <div class="plan-row"><span>− Fixed bills</span><b>${money(totals.billsTotal)}</b></div>
      <div class="plan-row"><span>− Spending categories</span><b>${money(totals.budgetTotal)}</b></div>
      <div class="plan-row total"><span>= Not planned yet</span><b class="${totals.unassigned < 0 ? 'neg' : ''}">${money(totals.unassigned)}</b></div>
      <p class="hint">Aim for $0 here: give every dollar a job — even if that job is a "Savings" category. ${payMode() ? 'Each pay period has exactly 2 paychecks.' : 'Paid every two weeks? Two months a year have a third paycheck, which shows up here as extra.'}</p>
    </section>
    ${listSection('Paychecks', 'Each paycheck (take-home, after taxes) and how often it comes. The budget counts each check in the ' + pu() + ' it lands.', income, 'add-income', 'Add paycheck')}
    ${listSection('Fixed payments <a class="link" href="#/bills">open full list ›</a>', 'Same-every-month payments: mortgage, car, insurance, phone, subscriptions. They are set aside before anything else. Ones you pay from the bank get ticked off on the Home screen; ones <b>charged automatically to a card</b> go on that card\'s statement by themselves.', bills, 'add-bill', 'Add fixed payment')}
    ${listSection('Spending categories', 'Money you spend a little at a time. Turn on <b>rollover</b> for things that are lumpy (gifts, clothes, car repairs) so quiet ' + pu() + 's save up for big ones.', cats, 'add-category', 'Add category', 'cats-section')}
    ${listSection('Cards & accounts', 'For credit cards, enter the day the statement closes and the day the payment is due — the Cards tab uses them to show each bill.', accts, 'add-account', 'Add card or account')}
    <section class="card"><h2>Sync between phones</h2>${sync}</section>
    <section class="card">
      <h2>Backup <small>app version ${APP_VERSION}</small></h2>
      <div class="inline">
        <button class="btn" data-act="export-json">Download backup</button>
        <button class="btn" data-act="export-csv">Export CSV</button>
        <label class="btn">Restore backup<input type="file" accept=".json,application/json" id="importfile" hidden></label>
      </div>
      <button class="btn danger wide" data-act="reset">Erase all data</button>
    </section>
    <p class="footer-note">Budget App · data saved ${st.familyId ? 'and shared with your family' : 'on this device only'}</p>`;

  view.querySelectorAll('[data-setting]').forEach((el) => el.addEventListener('change', () => onSetting(el)));
  document.getElementById('importfile').addEventListener('change', importBackup);
}

// Payments that come round more than once a month (or on paydays).
const repeats = (b) => !b.cardId && (b.frequency || 'monthly') !== 'monthly';
function billWhen(b, short = false) {
  const f = b.frequency || 'monthly';
  if (f === 'payday') {
    const inc = b.incomeId && store.get('incomes', b.incomeId);
    if (short) return `After ${inc ? inc.name : 'payday'}${b.percent ? ` (${b.percent}%)` : ''}`;
    return `After each ${inc ? esc(inc.name) : 'paycheck'}${b.percent ? ` · ${b.percent}% of it` : ''}`;
  }
  if (f === 'biweekly') return 'Every 2 weeks';
  if (f === 'weekly') return 'Every week';
  return `Due on the ${ordinal(b.dueDay)}`;
}
const billAmt = (b) => (repeats(b) && b.frequency === 'payday' && b.percent ? `${b.percent}%` : money(b.amount));
const billMonthTotal = (b, key = homePeriod()) => sum(B.billStatus(S(), key).filter((x) => x.bill.id === b.id), (x) => x.amount);

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function setSlot(i) {
  localStorage.setItem(SLOT_KEY, String(i));
  localStorage.removeItem('budget-me');
  Sync.updateMyName(me());
}

// Rename person i everywhere: settings, and the "who" / "added by" on entries.
function renameMember(i, name) {
  const ms = [...S().settings.members];
  const old = ms[i];
  const next = String(name || '').trim();
  if (!next || old === next) return;
  ms[i] = next;
  store.setSettings({ members: ms });
  if (old) {
    for (const t of S().transactions.filter((x) => x.who === old || x.createdBy === old || x.updatedBy === old)) {
      const r = { ...t };
      for (const f of ['who', 'createdBy', 'updatedBy']) if (r[f] === old) r[f] = next;
      store.put('transactions', r, { quiet: true });
    }
  }
  if (mySlot() === i) Sync.updateMyName(next);
}

// "Who's using this phone?" — names for both people, and which one is here.
function askWho() {
  const ms = S().settings.members;
  const val = (i) => (DEFAULT_NAMES.includes(ms[i]) ? '' : ms[i] || '');
  const slot = mySlot();
  dlg.innerHTML = `<form class="dform" novalidate>
    <h2>Who's using this phone?</h2>
    <p class="hint">Type both your names and tap the circle next to yours. Anything added on this phone will be marked with your name, and the names are shared with your partner's phone.</p>
    ${[0, 1]
      .map(
        (i) => `<div class="who-row">
          <input type="radio" name="slot" value="${i}" id="slot${i}" ${slot === i ? 'checked' : ''} aria-label="This is me">
          <input name="name${i}" value="${esc(val(i))}" placeholder="${i === 0 ? 'First person\'s name' : 'Second person\'s name'}" autocomplete="off">
          <label for="slot${i}" class="who-me">This is me</label>
        </div>`,
      )
      .join('')}
    <p class="neg form-err"></p>
    <div class="actions"><span class="grow"></span><button type="button" class="btn" data-dlg="later">Later</button><button type="submit" class="btn primary">Save</button></div>
  </form>`;
  const form = dlg.querySelector('form');
  form.onsubmit = (e) => {
    e.preventDefault();
    const pick = form.querySelector('[name=slot]:checked');
    const names = [form.name0.value.trim(), form.name1.value.trim()];
    const err = !names[0] || !names[1] ? 'Type both names.' : names[0].toLowerCase() === names[1].toLowerCase() ? 'Use two different names.' : !pick ? 'Tap "This is me" next to your name.' : '';
    if (err) return (form.querySelector('.form-err').textContent = err);
    renameMember(0, names[0]);
    renameMember(1, names[1]);
    setSlot(Number(pick.value));
    dlg.close();
    toast(`Hi ${me()}! Spending you add here is marked as yours.`);
    render();
  };
  form.querySelector('[data-dlg="later"]').onclick = () => {
    ui.whoLater = true;
    dlg.close();
    flushRender();
  };
  form.querySelectorAll('input[name^=name]').forEach((inp, i) => inp.addEventListener('focus', () => !form.querySelector('[name=slot]:checked') && (form[`slot${i}`].checked = true)));
  dlg.showModal();
}

function onSetting(el) {
  const k = el.dataset.setting;
  const s = S().settings;
  if (k === 'me') {
    if (el.value === '') return;
    setSlot(Number(el.value));
    return toast(`Got it — this phone is ${me()}'s`);
  }
  if (k === 'member0' || k === 'member1') renameMember(k === 'member0' ? 0 : 1, el.value);
  if (k === 'cardTiming') {
    store.setSettings({ cardTiming: el.value });
    toast(el.value === 'due' ? 'Card purchases now count in the month the bill is due' : 'Card purchases now count in the month you buy');
  }
  if (k === 'periodMode') {
    const toPay = el.value === 'paycheck';
    if (toPay !== payMode()) switchPeriods(toPay);
  }
  if (k === 'monthStartDay') {
    const n = Math.min(28, Math.max(1, parseInt(el.value, 10) || 1));
    store.setSettings({ monthStartDay: n });
    ui.period = null;
  }
}

/* ---------- Months or 4-week pay periods ---------- */

// The next payday (today or later) of an every-2-weeks paycheck, if there is one
function nextPayday() {
  const t = D.today();
  for (const inc of S().incomes.filter((i) => i.frequency === 'biweekly' || i.frequency === 'weekly')) {
    const [p] = B.paydaysBetween(inc, t, D.addDaysIso(t, 27));
    if (p) return p.date;
  }
  return t;
}

function applyPeriodSwitch(toPay, anchor) {
  const sw = B.periodSwitch(S(), toPay, anchor);
  for (const [t, id] of sw.removes) store.remove(t, id);
  for (const [t, r] of sw.puts) store.put(t, r);
  store.setSettings(sw.settings);
  ui.period = null;
  ui.calMonth = null;
}

function switchPeriods(toPay, keepMode = false) {
  if (!toPay) {
    if (!confirm('Switch back to calendar months? Category amounts will be changed from per-period to monthly amounts (× 13 ÷ 12).')) return render();
    applyPeriodSwitch(false);
    toast('Budget now runs by calendar month');
    return render();
  }
  const cats = S().categories.filter((c) => c.budget);
  openForm({
    title: keepMode ? 'Start payday' : 'Budget every 2 paychecks',
    saveLabel: keepMode ? 'Save' : 'Switch',
    values: { anchor: keepMode ? S().settings.periodAnchor : nextPayday() },
    fields: [
      {
        name: 'anchor',
        label: 'First period starts on payday',
        type: 'date',
        hint: `Each budget period is then 4 weeks from a payday, with exactly 2 paychecks.${keepMode ? '' : ` Category amounts change from monthly to per period (× 12 ÷ 13): ${cats.slice(0, 3).map((c) => `${esc(c.name)} ${money(c.budget)} → ${money(Math.round((c.budget * 12) / 13 / 100) * 100)}`).join(', ')}${cats.length > 3 ? '…' : ''}.`} The money-over-time graph will start on this day.`,
      },
    ],
    onSave: (v) => {
      if (!v.anchor) return 'Pick the payday the first period starts on.';
      applyPeriodSwitch(true, v.anchor);
      toast(keepMode ? 'Start payday changed' : 'Budget now runs every 2 paychecks');
    },
  });
  // cancelling leaves the setting as it was
  dlg.addEventListener('close', () => render(), { once: true });
}

/* ---------- Generic dialog form ---------- */
function fieldHtml(f, val) {
  return `<div class="field" data-field="${f.name}">${fieldInner(f, val)}</div>`;
}

function fieldInner(f, val) {
  const id = `f_${f.name}`;
  const hint = f.hint ? `<small class="hint">${f.hint}</small>` : '';
  switch (f.type) {
    case 'money':
      return `<label for="${id}">${f.label}<input id="${id}" name="${f.name}" inputmode="decimal" placeholder="0.00" value="${esc(centsToInput(val))}">${hint}</label>`;
    case 'int':
      return `<label for="${id}">${f.label}<input id="${id}" name="${f.name}" type="number" min="${f.min ?? ''}" max="${f.max ?? ''}" value="${esc(val ?? '')}">${hint}</label>`;
    case 'select':
      return `<label for="${id}">${f.label}<select id="${id}" name="${f.name}">${f.options.map((o) => `<option value="${esc(o.value)}" ${String(val ?? '') === String(o.value) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>${hint}</label>`;
    case 'checkbox':
      return `<label class="checkbox"><input name="${f.name}" type="checkbox" ${val ? 'checked' : ''}> ${f.label}</label>${hint}`;
    case 'color':
      return `<label for="${id}">${f.label}<input id="${id}" name="${f.name}" type="color" value="${esc(val || '#2563eb')}"></label>`;
    case 'date':
      return `<label for="${id}">${f.label}<input id="${id}" name="${f.name}" type="date" value="${esc(val || '')}">${hint}</label>`;
    default:
      return `<label for="${id}">${f.label}<input id="${id}" name="${f.name}" value="${esc(val ?? '')}" ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''} ${f.inputmode ? `inputmode="${esc(f.inputmode)}"` : ''}>${hint}</label>`;
  }
}

function openForm({ title, fields, values = {}, onSave, onDelete, saveLabel = 'Save' }) {
  dlg.innerHTML = `<form class="dform" novalidate>
    <h2>${esc(title)}</h2>
    ${fields.map((f) => fieldHtml(f, values[f.name])).join('')}
    <p class="neg form-err"></p>
    <div class="actions">
      ${onDelete ? '<button type="button" class="btn danger" data-dlg="del">Delete</button>' : ''}
      <span class="grow"></span>
      <button type="button" class="btn" data-dlg="cancel">Cancel</button>
      <button type="submit" class="btn primary">${esc(saveLabel)}</button>
    </div>
  </form>`;
  const form = dlg.querySelector('form');
  const close = () => { dlg.close(); flushRender(); };
  form.onsubmit = (e) => {
    e.preventDefault();
    const out = {};
    for (const f of fields) {
      const el = form.elements[f.name];
      if (f.type === 'money') out[f.name] = parseMoney(el.value);
      else if (f.type === 'int') out[f.name] = el.value === '' ? null : parseInt(el.value, 10);
      else if (f.type === 'checkbox') out[f.name] = el.checked;
      else out[f.name] = el.value.trim();
    }
    const err = onSave(out);
    if (err) {
      form.querySelector('.form-err').textContent = err;
      return;
    }
    close();
    render();
  };
  form.querySelector('[data-dlg="cancel"]').onclick = close;
  form.querySelector('[data-dlg="del"]')?.addEventListener('click', () => {
    if (values.name && !confirm(`Delete "${values.name}"?`)) return;
    onDelete();
    close();
    render();
  });
  // fields with showIf(values) only appear when relevant
  const refresh = () => {
    const raw = {};
    for (const f of fields) {
      const el = form.elements[f.name];
      raw[f.name] = f.type === 'checkbox' ? el.checked : el.value;
    }
    for (const f of fields) if (f.showIf) form.querySelector(`[data-field="${f.name}"]`).hidden = !f.showIf(raw);
  };
  form.addEventListener('change', refresh);
  refresh();
  dlg.showModal();
  form.querySelector('input,select')?.focus();
}

const dayErr = (n, label) => (!n || n < 1 || n > 31 ? `${label} must be a day from 1 to 31.` : null);

const FREQ = { weekly: 'Every week', biweekly: 'Every 2 weeks', semimonthly: 'Twice a month', monthly: 'Once a month' };

function scheduleText(i) {
  const f = i.frequency || 'monthly';
  if (f === 'weekly' || f === 'biweekly') return `${FREQ[f]} on ${D.parse(i.anchorDate || D.today()).toLocaleDateString(undefined, { weekday: 'long' })}s`;
  if (f === 'semimonthly') return `The ${ordinal(i.day || 1)} & ${ordinal(i.day2 || 15)}`;
  return `The ${ordinal(i.day || 1)} of each month`;
}

function editIncome(id) {
  const rec = id ? store.get('incomes', id) : null;
  const isDays = (v) => v.frequency === 'monthly' || v.frequency === 'semimonthly';
  openForm({
    title: rec ? 'Edit paycheck' : 'Add paycheck',
    values: rec || { frequency: 'biweekly', anchorDate: D.today(), day: 1, day2: 15, weekendEarly: true },
    fields: [
      { name: 'name', label: 'Name', placeholder: "e.g. Sam's paycheck" },
      { name: 'amount', label: 'Take-home per paycheck', type: 'money' },
      { name: 'frequency', label: 'How often', type: 'select', options: Object.entries(FREQ).map(([value, label]) => ({ value, label })) },
      { name: 'anchorDate', label: 'Date of any recent (or next) payday', type: 'date', showIf: (v) => !isDays(v), hint: 'Every other payday is worked out from this one.' },
      { name: 'day', label: 'Paid on day', type: 'int', min: 1, max: 31, showIf: isDays },
      { name: 'day2', label: 'And on day', type: 'int', min: 1, max: 31, showIf: (v) => v.frequency === 'semimonthly', hint: 'Use 31 for "last day of the month".' },
      { name: 'weekendEarly', label: 'If payday falls on a weekend, I get paid the Friday before', type: 'checkbox', showIf: isDays },
    ],
    onSave: (v) => {
      if (!v.name) return 'Give it a name.';
      if (v.amount === null || v.amount < 0) return 'Enter the amount of one paycheck.';
      if (!isDays(v) && !v.anchorDate) return 'Enter the date of one payday.';
      if (isDays(v)) {
        const e = dayErr(v.day, 'Pay day') || (v.frequency === 'semimonthly' ? dayErr(v.day2, 'Second pay day') : null);
        if (e) return e;
      }
      store.put('incomes', { ...(rec || {}), ...v });
    },
    onDelete: rec && (() => store.remove('incomes', rec.id)),
  });
}

function editBill(id, preset = {}) {
  const rec = id ? store.get('bills', id) : null;
  const cards = S().accounts.filter((a) => a.type === 'credit');
  const bank = S().accounts.filter((a) => a.type !== 'credit');
  const onCard = (v) => v.payWith && v.payWith !== 'bank';
  const freq = (v) => (onCard(v) ? 'monthly' : v.frequency || 'monthly');
  const monthly = (v) => freq(v) === 'monthly';
  const incomes = S().incomes;
  const values = rec
    ? { ...rec, payWith: rec.cardId || 'bank', frequency: rec.frequency || 'monthly', percent: rec.percent ? String(rec.percent) : '', anchorDate: rec.anchorDate || D.today() }
    : { dueDay: 1, payWith: 'bank', frequency: 'monthly', anchorDate: D.today(), ...preset };
  openForm({
    title: rec ? 'Edit fixed payment' : 'Add fixed payment',
    values,
    fields: [
      { name: 'name', label: 'Name', placeholder: 'e.g. Mortgage, Netflix, Car insurance' },
      {
        name: 'frequency',
        label: 'How often',
        type: 'select',
        showIf: (v) => !onCard(v),
        options: [
          { value: 'monthly', label: 'Once a month' },
          { value: 'payday', label: 'After each paycheck (e.g. tithe, savings)' },
          { value: 'biweekly', label: 'Every 2 weeks' },
          { value: 'weekly', label: 'Every week' },
        ],
      },
      {
        name: 'incomeId',
        label: 'After which paycheck?',
        type: 'select',
        showIf: (v) => freq(v) === 'payday',
        options: [{ value: '', label: incomes.length > 1 ? 'Every paycheck (all of them)' : 'Every paycheck' }, ...incomes.map((i) => ({ value: i.id, label: `Only after ${i.name}` }))],
        hint: incomes.length ? 'It\'s due on each payday, so it always matches your real paychecks — including months with a third paycheck.' : 'Add your paychecks in Setup first.',
      },
      { name: 'percent', label: 'Percent of the paycheck (optional)', placeholder: 'e.g. 10', inputmode: 'decimal', showIf: (v) => freq(v) === 'payday', hint: 'For a tithe of 10%, type 10 and leave the amount empty. Or leave this empty and enter a fixed amount.' },
      { name: 'amount', label: 'Amount', type: 'money', hint: 'Monthly: a typical month if it changes. Repeating: the amount each time.' },
      { name: 'varies', label: 'Amount changes each month (electric, water, gas…)', type: 'checkbox', showIf: monthly, hint: 'The budget uses the average of the last 3 months until you enter this month\'s real bill.' },
      { name: 'anchorDate', label: 'Date of any one payment (past or next)', type: 'date', showIf: (v) => freq(v) === 'weekly' || freq(v) === 'biweekly', hint: 'The rest are worked out from this date.' },
      {
        name: 'payWith',
        label: 'How is it paid?',
        type: 'select',
        options: [{ value: 'bank', label: 'I pay it (bank / checking)' }, ...cards.map((c) => ({ value: c.id, label: `Charged automatically to ${c.name}` }))],
        hint: cards.length ? 'Card charges go on the statement for the day they\'re charged — nothing to tick off.' : 'Add a credit card under Cards & accounts to set up automatic card charges.',
      },
      { name: 'dueDay', label: 'Due on day of month', type: 'int', min: 1, max: 31, showIf: (v) => !onCard(v) && monthly(v) },
      { name: 'chargeDay', label: 'Charged to the card on day of month', type: 'int', min: 1, max: 31, showIf: onCard, hint: 'Check a past statement for the date it posts.' },
      { name: 'accountId', label: 'Usually paid from', type: 'select', showIf: (v) => !onCard(v), options: [{ value: '', label: '—' }, ...bank.map((a) => ({ value: a.id, label: a.name }))] },
    ],
    onSave: (v) => {
      if (!v.name) return 'Give it a name.';
      const card = onCard(v);
      const f = freq(v);
      const pct = f === 'payday' && v.percent ? parseFloat(v.percent.replace('%', '').replace(',', '.')) : null;
      if (pct !== null && !(pct > 0 && pct <= 100)) return 'Percent should be a number like 10.';
      if (pct === null && (v.amount === null || v.amount < 0)) return 'Enter an amount.';
      if (f === 'payday' && !incomes.length) return 'Add your paychecks in Setup first, so it knows when you get paid.';
      if ((f === 'weekly' || f === 'biweekly') && !v.anchorDate) return 'Enter the date of one payment.';
      const day = card ? v.chargeDay : f === 'monthly' ? v.dueDay : rec?.dueDay || 1;
      const e = dayErr(day, card ? 'Charge day' : 'Due day');
      if (e) return e;
      store.put('bills', {
        ...(rec || { startPeriod: currentPeriod() }),
        name: v.name,
        amount: v.amount || 0,
        varies: f === 'monthly' && !!v.varies,
        frequency: f,
        incomeId: f === 'payday' ? v.incomeId || null : null,
        percent: pct,
        anchorDate: f === 'weekly' || f === 'biweekly' ? v.anchorDate : null,
        dueDay: day,
        cardId: card ? v.payWith : null,
        accountId: card ? null : v.accountId || null,
      });
    },
    onDelete: rec && (() => store.remove('bills', rec.id)),
  });
  // keep the two day fields in step so switching doesn't lose the day
  const f = dlg.querySelector('form');
  f.elements.chargeDay.value = f.elements.dueDay.value;
  f.elements.dueDay.addEventListener('input', () => (f.elements.chargeDay.value = f.elements.dueDay.value));
  f.elements.chargeDay.addEventListener('input', () => (f.elements.dueDay.value = f.elements.chargeDay.value));
}

// Enter this month's amount of a bank bill whose amount changes (electric…).
function billMonth(billId, key) {
  const bill = store.get('bills', billId);
  const st = B.billStatus(S(), key).find((b) => b.bill.id === billId);
  if (!bill || !st) return editBill(billId);
  const estimate = B.billEstimate(S(), bill, key);
  const id = B.billAmountId(billId, key);
  openForm({
    title: `${bill.name} · ${D.periodLabel(key, sd())}`,
    saveLabel: st.paid ? 'Save amount paid' : 'Save this month\'s bill',
    values: { amount: st.amount },
    fields: [
      {
        name: 'amount',
        label: st.paid ? `Amount paid on ${D.short(st.paid.date)}` : `Amount on this month's bill (due ${D.short(st.due)})`,
        type: 'money',
        hint: st.paid ? 'Already ticked off as paid — this changes the amount paid.' : `Estimate: ${esc(money(estimate))}, the average of recent months. Type the real amount once the bill arrives; tick it off on Home when you pay.`,
      },
    ],
    onSave: (v) => {
      if (v.amount === null || v.amount < 0) return 'Enter the amount.';
      if (st.paid) store.put('transactions', { ...st.paid, amount: v.amount });
      else store.put('billAmounts', { id, billId, period: key, amount: v.amount });
    },
    onDelete: !st.paid && st.entered ? () => store.remove('billAmounts', id) : null,
  });
  const del = dlg.querySelector('[data-dlg="del"]');
  if (del) del.textContent = 'Use estimate';
  dlg.querySelector('.actions').insertAdjacentHTML('afterbegin', `<button type="button" class="btn" data-dlg="editbill">Edit payment</button>`);
  dlg.querySelector('[data-dlg="editbill"]').onclick = () => { dlg.close(); editBill(billId); };
}

// "Mortgage, Tithe ×2, Electric +1 more"
function soonNames(items) {
  const n = new Map();
  for (const i of items) n.set(i.label, (n.get(i.label) || 0) + 1);
  const names = [...n].map(([l, c]) => `${esc(l)}${c > 1 ? ` ×${c}` : ''}`);
  return names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3} more` : '');
}

// Tick off everything whose due date has passed (paid before using the app).
function markPastPaid() {
  const sf = B.soFar(S());
  if (!sf.pastDue.length || !confirm(`Mark ${sf.pastDue.length} payment${sf.pastDue.length === 1 ? '' : 's'} as paid on their due dates?`)) return;
  for (const i of sf.pastDue) {
    if (i.kind === 'card') {
      const id = B.stmtId(i.acct.id, i.close);
      store.put('statements', { ...(store.get('statements', id) || { id, accountId: i.acct.id, close: i.close }), paid: true, paidDate: i.date });
    } else {
      store.put('transactions', { billId: i.bill.id, billPeriod: sf.key, ...(i.occ ? { billDate: i.occ } : {}), categoryId: null, amount: i.amount, date: i.date, accountId: i.bill.accountId || null, who: me(), note: '', createdAt: Date.now() });
    }
  }
  toast('Marked as paid');
  render();
}

// Everything coming in and going out of checking in a future month.
function inOutCard(key, parts = false) {
  const t = B.checkingTimeline(S(), key);
  if (!t.rows.length && !t.open) return parts ? null : '';
  const today = D.today();
  const { start } = D.periodRange(key, sd());
  const bal = (c) => `${c < 0 ? '−' : ''}${money(Math.abs(c))}`;
  const sub = (i) =>
    i.kind === 'pay' ? 'Payday' : i.kind === 'extra' ? 'Extra income' : i.kind === 'savings' ? 'Moved from savings' : i.kind === 'spend' ? 'Logged purchases from checking' : i.kind === 'transfer' ? 'Transfer to savings'
    : i.kind === 'card' ? (i.done ? 'Card bill · paid' : i.estimate ? 'Card bill · still adding up' : 'Card bill · statement closed') : i.done ? 'Bill · paid' : i.estimate ? 'Bill · estimate' : 'Bill';
  const act = (i) =>
    i.kind === 'pay' ? `data-act="edit-paycheck" data-id="${i.incomeId}" data-date="${i.date}"`
    : i.kind === 'extra' || i.kind === 'savings' ? `data-act="edit-deposit" data-id="${i.id}"`
    : i.kind === 'card' ? `data-act="edit-stmt" data-id="${i.acct.id}" data-close="${i.close}"`
    : i.kind === 'bill' ? `data-act="edit-bill" data-id="${i.billId}"`
    : i.kind === 'transfer' ? `data-act="edit-transfer" data-id="${i.id}"`
    : `data-act="cal-goto" data-date="${i.date}"`;
  const into = sum(t.rows.filter((r) => r.amount > 0), (r) => r.amount);
  const out = -sum(t.rows.filter((r) => r.amount < 0), (r) => r.amount);
  const needStart = t.isFirst && !B.hasStartBalance(S());
  const openRow = `<li class="row tap" ${t.isFirst ? 'data-act="start-balance"' : `data-act="period" data-n="-1"`}>
      <div class="date-chip">${esc(D.short(start))}</div>
      <div class="grow"><div>${t.isFirst ? 'In checking at the start' : `Carried over from last ${pu()}`}</div><div class="sub">${t.isFirst ? (needStart ? '<b class="warn">Tap to enter what\'s in checking</b>' : 'Tap to change') : `What was left in checking`}</div></div>
      <div class="amts"><div class="amt">${bal(t.open)}</div></div></li>`;
  const alert = t.short
    ? `<div class="alert">
        <div><b>⚠️ Checking runs ${t.negative ? 'short' : 'low'}.</b> It goes below ${t.min ? `your ${money(t.min)} minimum` : '$0'} on <b>${esc(D.short(t.below))}</b>${t.low.date !== t.below ? ` and gets down to <b class="${t.negative ? 'neg' : 'warn'}">${bal(t.low.balance)}</b> on ${esc(D.short(t.low.date))}` : ` (<b class="${t.negative ? 'neg' : 'warn'}">${bal(t.low.balance)}</b>)`}${t.nextPay ? `, before your ${esc(D.short(t.nextPay.date))} paycheck` : ''}. Move ${money(t.short)} from savings by ${esc(D.short(t.below))}, or pay something later.</div>
        <button class="btn primary wide" data-act="cover-savings" data-key="${key}" data-amount="${t.short}" data-date="${t.below}">Cover ${money(t.short)} from savings</button>
      </div>`
    : t.low.date
      ? `<div class="sub flow">✓ Checking stays above ${t.min ? `your ${money(t.min)} minimum` : '$0'} · lowest <b>${bal(t.low.balance)}</b> on ${esc(D.short(t.low.date))}</div>`
      : '';
  const minLine = `<button class="link min-line" data-act="min-checking">${t.min ? `Always keep at least ${money(t.min)} in checking · change` : 'Set a minimum to always keep in checking'}</button>`;
  const lowTxt = t.low.date ? `lowest ${bal(t.low.balance)} ${esc(D.short(t.low.date))}` : '';
  const summary = `<span class="grow">Checking balance</span><small>${t.short ? `<b class="${t.negative ? 'neg' : 'warn'}">⚠️ ${lowTxt}</b>` : needStart ? '<b class="warn">enter your balance</b>' : lowTxt}${lowTxt ? ' · ' : ''}ends ${bal(t.end)}</small>`;
  const body = `<div id="inout">
    ${needStart ? `<p class="hint">Enter what's in checking on ${esc(D.short(start))}, before that day's paycheck, so these balances are real.</p>` : ''}
    ${alert}
    ${minLine}
    <ul class="rows">${openRow}${t.rows
      .map((i) => `<li class="row tap ${i.amount > 0 ? 'payday' : ''} ${i.balance < 0 ? 'short' : i.balance < t.min ? 'low' : ''} ${i.date < today ? 'past' : ''}" ${act(i)}>
        <div class="date-chip">${esc(D.short(i.date))}</div>
        <div class="grow"><div>${esc(i.label)}</div><div class="sub">${sub(i)}</div></div>
        <div class="amts"><div class="amt ${i.amount > 0 ? 'pos' : ''}">${i.estimate ? '≈ ' : ''}${i.amount > 0 ? '+' : '−'}${money(Math.abs(i.amount))}</div><div class="bal ${i.balance < 0 ? 'neg' : i.balance < t.min ? 'warn' : ''}">${bal(i.balance)}</div></div></li>`)
      .join('')}</ul>
    <div class="plan">
      <div class="plan-row"><span>Starts with</span><b>${bal(t.open)}</b></div>
      <div class="plan-row"><span>Coming in</span><b class="pos">+${money(into)}</b></div>
      <div class="plan-row"><span>Going out</span><b>−${money(out)}</b></div>
      <div class="plan-row total"><span>= Ends with <small class="muted">(carries into next ${pu()})</small></span><b class="${t.end < 0 ? 'neg' : ''}">${bal(t.end)}</b></div>
    </div>
    <a class="btn wide" href="#/add/income">+ Add extra income (bonus, tax refund, gift)</a>
    <p class="hint">The right-hand number is what's left in checking after each line. It counts paychecks, bills, card bills, purchases you log on your debit card and transfers to savings. Card bills still adding up grow as you use the card.</p>
  </div>`;
  if (parts) return { sub: `${t.short ? `<b class="${t.negative ? 'neg' : 'warn'}">⚠️ ${lowTxt}</b>` : needStart ? '<b class="warn">enter your balance</b>' : lowTxt}${lowTxt ? ' · ' : ''}ends ${bal(t.end)}`, body, open: needStart };
  return fold('checking', summary, body, needStart);
}

// Credit cards at a glance; tap for the Cards page
function cardsCard() {
  const credit = S().accounts.filter((a) => a.type === 'credit');
  if (!credit.length) return '';
  const t = D.today();
  const rows = credit.map((a) => {
    const info = B.cardInfo(S(), a, t);
    const last = info.last;
    const owed = !last || last.amount <= 0 ? 'no bill due' : last.paid ? `${money(last.amount)} bill paid` : last.due >= t ? `bill ${money(last.amount)} due ${esc(D.short(last.due))}` : `<b class="warn">bill ${money(last.amount)} was due ${esc(D.short(last.due))} · paid?</b>`;
    return `<li class="row tap" data-act="go" data-href="#/cards"><span class="cdot charge"></span><div class="grow"><div>${esc(a.name)}</div><div class="sub">${owed} · this cycle ${money(info.current.amount)} so far</div></div><span class="chev">›</span></li>`;
  });
  return `<section class="card"><h2>Cards <a class="link" href="#/cards">Open ›</a></h2><ul class="rows">${rows.join('')}</ul></section>`;
}

// The rest of the app, one tap away from Home
function moreCard(showTrend) {
  const link = (href, icon, label, sub) => `<li class="row tap" data-act="go" data-href="${href}"><span class="tp-ic">${icon}</span><div class="grow"><div>${label}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div><span class="chev">›</span></li>`;
  return `${showTrend ? trendTile() : ''}
  <section class="card"><ul class="rows">
    ${link('#/calendar/meeting', '🗓️', 'Weekly meeting', 'What happened so far and what\'s coming')}
    ${link('#/calendar', '📅', 'Calendar', 'Paydays, bills and planned spending by day')}
    ${link('#/activity', '🧾', 'All activity', 'Every purchase, payment and paycheck')}
  </ul></section>`;
}

// The least you always want in checking
function editMinChecking() {
  openForm({
    title: 'Minimum in checking',
    values: { amount: B.minChecking(S()) || null },
    fields: [{ name: 'amount', label: 'Always keep at least', type: 'money', hint: 'A cushion you never want to dip below. The app warns you ahead of time if bills would take checking under it, and suggestions for savings leave it in checking. Leave empty for no minimum.' }],
    onSave: (v) => {
      if (v.amount !== null && v.amount < 0) return 'Enter an amount (or leave it empty).';
      store.setSettings({ minChecking: v.amount || 0 });
      toast(v.amount ? `Keeping at least ${money(v.amount)} in checking` : 'No minimum');
    },
  });
}

// What was in checking when the budget started
function editStartBalance() {
  const d = B.trendStart(S());
  openForm({
    title: 'In checking at the start',
    values: { amount: B.hasStartBalance(S()) ? B.startBalance(S()) : null },
    fields: [{ name: 'amount', label: `Checking balance on ${D.short(d)}`, type: 'money', hint: 'What your checking account has that morning, before that day\'s paycheck lands. Leave out money you\'ve logged as moved to or from savings before then, since the app adds that on its own. Each period after that starts with what the one before ended with.' }],
    onSave: (v) => {
      if (v.amount === null) return 'Enter the balance (0 is fine).';
      store.setSettings({ startBalance: v.amount });
    },
  });
}


// "Spending | Income" switch at the top of the + screen
function addSwitch(on) {
  return `<div class="seg add-switch" role="tablist">
    <a href="#/add" role="tab" class="${on === 'spending' ? 'on' : ''}" aria-selected="${on === 'spending'}">Spending</a>
    <a href="#/add/income" role="tab" class="${on === 'income' ? 'on' : ''}" aria-selected="${on === 'income'}">Income</a>
  </div>`;
}

const INCOME_KINDS = ['Bonus', 'Tax refund', 'Gift', 'Sold something', 'Reimbursement', 'From savings', 'Other'];

// Add extra income: bonus, tax refund, gift cash… (paychecks come in on their own)
function renderIncome() {
  const v = { date: D.today(), who: me() };
  view.innerHTML = `
    ${addSwitch('income')}
    <form class="card add-form" id="incform" autocomplete="off">
      <h2>Add extra income</h2>
      <label class="amount-field"><span>$</span><input name="amount" inputmode="decimal" placeholder="0.00" required autofocus></label>
      <fieldset class="chips"><legend>What is it?</legend>
        ${INCOME_KINDS.map((k, i) => `<label class="chip"><input type="radio" name="kind" value="${esc(k)}" ${i === 0 ? 'checked' : ''}><span>${esc(k)}</span></label>`).join('')}
      </fieldset>
      <label>Date it came in <input type="date" name="date" value="${esc(v.date)}" required></label>
      ${members().length > 1
        ? `<fieldset class="seg"><legend>Whose</legend>${members().map((m) => `<label><input type="radio" name="who" value="${esc(m)}" ${v.who === m ? 'checked' : ''}><span>${esc(m)}</span></label>`).join('')}</fieldset>`
        : ''}
      <label>Note <input name="note" placeholder="e.g. Grandma's Christmas gift (optional)"></label>
      <p class="hint" id="inchint"></p>
      <div class="actions">
        <span class="grow"></span>
        <button type="button" class="btn" data-act="back">Cancel</button>
        <button type="submit" class="btn primary">Save</button>
      </div>
    </form>
    <p class="hint center">Regular paychecks are added automatically. To change one paycheck's amount, tap it on Home.</p>`;
  const form = document.getElementById('incform');
  const hint = () => {
    const d = form.date.value || D.today();
    const key = D.periodKeyFor(d, sd());
    const early = key < B.firstPeriod(S());
    document.getElementById('inchint').innerHTML = early
      ? `That's before your budget starts (${esc(D.short(B.trendStart(S())))}), so it won't count.`
      : form.kind.value === 'From savings'
      ? `Counts as money in for <b>${esc(D.periodLabel(key, sd()))}</b> so its bills are covered. It isn't earnings, so your money-over-time graph leaves it out.`
      : `Counts as income in <b>${esc(D.periodLabel(key, sd()))}</b>: it adds to that ${pu()}'s unplanned money and to your money-over-time graph.`;
  };
  form.date.addEventListener('change', hint);
  form.addEventListener('change', (e) => e.target.name === 'kind' && hint());
  hint();
  form.onsubmit = (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const amount = parseMoney(f.get('amount'));
    if (!amount || amount <= 0) return toast('Enter an amount');
    const kind = f.get('kind') || 'Other';
    const note = String(f.get('note') || '').trim();
    store.put('deposits', { amount, date: f.get('date') || D.today(), note: note ? (kind === 'Other' ? note : `${kind} · ${note}`) : kind, kind, who: f.get('who') || me() });
    toast(`+${money(amount)} ${kind.toLowerCase()} added`);
    go('#/');
  };
}

/* ---------- Calendar ---------- */

// Calendar month shown, "YYYY-MM" (calendar months, whatever the budget month)
const monthOf = (d) => d.slice(0, 7);
const shiftMonth = (m, n) => { const d = new Date(+m.slice(0, 4), +m.slice(5) - 1 + n, 1); return `${d.getFullYear()}-${D.pad(d.getMonth() + 1)}`; };
const firstMonth = () => monthOf(B.trendStart(S()));
const calMonth = () => ui.calMonth || (monthOf(D.today()) < firstMonth() ? firstMonth() : monthOf(D.today()));
const monthName = (m, opts = { month: 'long', year: 'numeric' }) => new Date(+m.slice(0, 4), +m.slice(5) - 1, 1).toLocaleDateString(undefined, opts);
const longDay = (d) => D.parse(d).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

function calSwitch(on) {
  return `<div class="seg add-switch" role="tablist">
    <a href="#/calendar" role="tab" class="${on === 'month' ? 'on' : ''}" aria-selected="${on === 'month'}">Calendar</a>
    <a href="#/calendar/meeting" role="tab" class="${on === 'meeting' ? 'on' : ''}" aria-selected="${on === 'meeting'}">Weekly meeting</a>
  </div>`;
}

// One line for a calendar item (paycheck, bill, card bill, card charge)
function calItemRow(i) {
  const signedAmt = `${i.estimate ? '≈ ' : ''}${i.amount > 0 ? '+' : '−'}${money(Math.abs(i.amount))}`;
  if (i.kind === 'pay' || i.kind === 'extra' || i.kind === 'savings') {
    const act = i.kind === 'pay' ? `data-act="edit-paycheck" data-id="${i.incomeId}" data-date="${i.date}"` : `data-act="edit-deposit" data-id="${i.id}"`;
    const sub = i.kind === 'pay' ? (i.done ? 'Payday ✓' : 'Payday') : i.kind === 'savings' ? 'Moved from savings' : 'Extra income';
    return `<li class="row tap payday" ${act}><span class="cdot pay"></span><div class="grow"><div>${esc(i.label)}</div><div class="sub">${sub}</div></div><div class="amt pos">${signedAmt}</div></li>`;
  }
  if (i.kind === 'charge') {
    return `<li class="row tap ${i.done ? 'paid' : ''}" data-act="adjust-charge" data-id="${i.billId}" data-occ="${i.occ}"><span class="cdot charge"></span><div class="grow"><div>${esc(i.label)}</div><div class="sub">💳 ${i.done ? 'Charged' : 'Charges'} to ${esc(i.card.name)} · paid with that card's bill</div></div><div class="amt muted">${signedAmt}</div></li>`;
  }
  const isCard = i.kind === 'card';
  const check = isCard
    ? `<button class="check ${i.done ? 'on' : ''}" data-act="toggle-stmt" data-id="${i.acct.id}" data-close="${i.close}" aria-label="${i.done ? 'Mark unpaid' : 'Mark paid'}">${i.done ? '✓' : ''}</button>`
    : `<button class="check ${i.done ? 'on' : ''}" data-act="toggle-bill" data-id="${i.billId}" data-period="${i.period}"${i.occ ? ` data-occ="${i.occ}"` : ''} aria-label="${i.done ? 'Mark unpaid' : 'Mark paid'}">${i.done ? '✓' : ''}</button>`;
  const open = isCard ? `data-act="edit-stmt" data-id="${i.acct.id}" data-close="${i.close}"` : `data-act="edit-bill" data-id="${i.billId}"`;
  const sub = isCard ? (i.done ? 'Card bill · paid' : i.estimate ? 'Card bill · still adding up' : 'Card bill') : i.done ? 'Bill · paid' : i.estimate ? 'Bill · estimate' : 'Bill';
  return `<li class="row ${i.done ? 'paid' : ''}">${check}<div class="grow tap" ${open}><div>${esc(i.label)}</div><div class="sub">${sub}</div></div><div class="amt">${signedAmt}</div></li>`;
}

// One line for a planned-spending day
function planRow(p, showDate = false) {
  const result =
    p.status === 'over' ? `<b class="neg">${money(-p.diff)} over</b>`
    : p.status === 'under' ? `<b class="pos">${money(p.diff)} under</b>`
    : p.status === 'none' ? '<b class="warn">nothing logged</b>'
    : p.status === 'today' ? 'today'
    : 'planned';
  const sub = p.logged ? `Budget ${money(p.budget)} · spent ${money(p.actual)} · ${result}` : `Budget ${money(p.budget)} · ${result}`;
  return `<li class="row tap" data-act="plan-day" data-id="${p.plan.id}" data-date="${p.date}">
    ${showDate ? `<div class="date-chip">${esc(D.short(p.date))}</div>` : `<span class="cdot plan" ></span>`}
    <div class="grow"><div>${esc(p.plan.name || p.cat?.name || 'Planned')}${p.cat && p.plan.name ? ` <span class="muted">· ${esc(p.cat.name)}</span>` : ''}</div><div class="sub">${sub}</div></div>
    <div class="amt ${p.status === 'over' ? 'neg' : ''}">${p.logged ? money(p.actual) : money(p.budget)}</div>
  </li>`;
}

function renderCalendar() {
  const m = calMonth();
  const y = +m.slice(0, 4), mo = +m.slice(5) - 1;
  const start = `${m}-01`;
  const end = `${m}-${D.pad(D.daysInMonth(y, mo))}`;
  const today = D.today();
  const days = B.calendarDays(S(), start, end, today);
  const sel = ui.calDay && monthOf(ui.calDay) === m ? ui.calDay : monthOf(today) === m ? today : start;
  ui.calSel = sel;
  const atFirst = m <= firstMonth();
  const lead = new Date(y, mo, 1).getDay();
  const wk = [...Array(7)].map((_, i) => new Date(2023, 0, 1 + i).toLocaleDateString(undefined, { weekday: 'narrow' }));
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push('<span class="cal-blank"></span>');
  for (let n = 1; n <= D.daysInMonth(y, mo); n++) {
    const d = `${m}-${D.pad(n)}`;
    const e = days.get(d);
    const dots = [];
    if (e) {
      if (e.items.some((i) => i.amount > 0)) dots.push('<i class="cdot pay"></i>');
      if (e.items.some((i) => i.kind === 'bill' || i.kind === 'card')) dots.push(`<i class="cdot bill ${e.items.filter((i) => i.kind === 'bill' || i.kind === 'card').every((i) => i.done) ? 'done' : ''}"></i>`);
      if (e.items.some((i) => i.kind === 'charge')) dots.push('<i class="cdot charge"></i>');
      if (e.plans.length) dots.push(`<i class="cdot plan ${e.plans.some((p) => p.status === 'over') ? 'over' : e.plans.every((p) => p.status === 'under') ? 'under' : ''}"></i>`);
    }
    const amt = e?.spent ? `<span class="cal-amt">${dollars(e.spent)}</span>` : e?.plans.length ? `<span class="cal-amt plan">${dollars(sum(e.plans, (p) => p.budget))}</span>` : '';
    const label = `${longDay(d)}${e ? `: ${[e.items.length ? `${e.items.length} payment${e.items.length > 1 ? 's' : ''}` : '', e.plans.length ? `${e.plans.length} planned` : '', e.spent ? `${money(e.spent)} spent` : ''].filter(Boolean).join(', ')}` : ''}`;
    cells.push(`<button class="cal-day ${d === today ? 'today' : ''} ${d === sel ? 'sel' : ''} ${d < today ? 'past' : ''}" data-act="cal-day" data-date="${d}" aria-label="${esc(label)}" aria-pressed="${d === sel}">
      <span class="cal-n">${n}</span><span class="cal-dots">${dots.join('')}</span>${amt}</button>`);
  }

  // the selected day
  const e = days.get(sel) || { items: [], plans: [], spent: 0, txs: [] };
  const txRows = e.txs
    .slice()
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .map((t) => {
      const c = S().categories.find((x) => x.id === t.categoryId);
      return `<li class="row tap" data-act="edit-tx" data-id="${t.id}"><span class="cdot" style="background:${esc(c?.color || 'var(--muted)')}"></span><div class="grow"><div>${esc(t.note || c?.name || 'Spending')}</div><div class="sub">${[t.note ? c?.name : '', t.accountId ? acctName(t.accountId) : '', t.who].filter(Boolean).map(esc).join(' · ')}</div></div><div class="amt">${money(t.amount)}</div></li>`;
    })
    .join('');
  const empty = !e.items.length && !e.plans.length && !e.txs.length;
  const dayCard = `<section class="card" id="calday">
    <h2>${esc(longDay(sel))}${sel === today ? ' <span class="pill">today</span>' : ''}</h2>
    ${e.items.length ? `<ul class="rows">${e.items.map(calItemRow).join('')}</ul>` : ''}
    ${e.plans.length ? `<div class="day-head">Planned spending</div><ul class="rows">${e.plans.map((p) => planRow(p)).join('')}</ul>` : ''}
    ${e.txs.length ? `<div class="day-head">Spent · ${money(e.spent)}</div><ul class="rows">${txRows}</ul>` : ''}
    ${empty ? '<p class="hint">Nothing on this day yet.</p>' : ''}
    <div class="btn-row">
      <button class="btn" data-act="edit-plan" data-date="${sel}">+ Plan spending</button>
      <button class="btn primary" data-act="add-on" data-date="${sel}">+ Add spending</button>
    </div>
  </section>`;

  // all plans
  const plans = (S().plans || []).slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  const planList = `<section class="card">
    <h2>Planned spending</h2>
    ${plans.length
      ? `<ul class="rows">${plans
          .map((p) => {
            const c = S().categories.find((x) => x.id === p.categoryId);
            return `<li class="row tap" data-act="edit-plan" data-id="${p.id}"><span class="cdot" style="background:${esc(c?.color || 'var(--accent)')}"></span><div class="grow"><div>${esc(p.name || c?.name || 'Planned')}</div><div class="sub">${esc(planWhen(p))}${c ? ` · ${esc(c.name)}` : ''}</div></div><div class="amt">${money(p.amount || 0)}</div></li>`;
          })
          .join('')}</ul>`
      : '<p class="hint">Plan regular spending with a budget for each time, like <b>Groceries every Monday, $150</b>. When you log spending in that category on that day, the calendar shows if you came in over or under.</p>'}
    <button class="btn wide" data-act="edit-plan" data-date="${sel}">+ Plan spending</button>
  </section>`;

  view.innerHTML = `
    ${calSwitch('month')}
    <section class="card cal">
      <div class="cal-head">
        <button class="icon-btn" data-act="cal-month" data-n="-1" ${atFirst ? 'disabled' : ''} aria-label="Previous month">‹</button>
        <h2>${esc(monthName(m))}</h2>
        <button class="icon-btn" data-act="cal-month" data-n="1" aria-label="Next month">›</button>
      </div>
      ${monthOf(today) !== m && monthOf(today) >= firstMonth() ? '<button class="link cal-back" data-act="cal-today">Back to today</button>' : ''}
      <div class="cal-grid">${wk.map((w) => `<span class="cal-wk">${w}</span>`).join('')}${cells.join('')}</div>
      <div class="cal-legend"><span><i class="cdot pay"></i>Payday</span><span><i class="cdot bill"></i>Bill due</span><span><i class="cdot charge"></i>Card charge</span><span><i class="cdot plan"></i>Planned</span></div>
    </section>
    ${dayCard}
    ${planList}`;
}

function planWhen(p) {
  const wd = p.date ? D.parse(p.date).toLocaleDateString(undefined, { weekday: 'long' }) : '';
  const r = p.repeat || 'once';
  const base = r === 'weekly' ? `Every ${wd}` : r === 'biweekly' ? `Every other ${wd}` : r === 'monthly' ? `Monthly on the ${ordinal(+p.date.slice(8))}` : `${D.short(p.date)}`;
  return `${base}${r !== 'once' && p.until ? ` until ${D.short(p.until)}` : ''}`;
}

function editPlan(id, date) {
  const rec = id ? store.get('plans', id) : null;
  const cats = S().categories;
  if (!cats.length) return toast('Add a spending category in Setup first');
  openForm({
    title: rec ? 'Planned spending' : 'Plan spending',
    values: rec ? { ...rec, repeat: rec.repeat || 'once' } : { name: '', categoryId: cats[0].id, amount: null, date: date || D.today(), repeat: 'weekly', until: '' },
    fields: [
      { name: 'name', label: 'What', placeholder: 'e.g. Grocery run, Date night' },
      { name: 'categoryId', label: 'Category', type: 'select', options: cats.map((c) => ({ value: c.id, label: c.name })), hint: 'Spending you log in this category on the day counts against this plan.' },
      { name: 'amount', label: 'Budget each time', type: 'money' },
      { name: 'date', label: rec ? 'First day' : 'Day', type: 'date' },
      { name: 'repeat', label: 'Repeat', type: 'select', options: Object.entries(B.PLAN_REPEAT).map(([value, label]) => ({ value, label })) },
      { name: 'until', label: 'Stop after (optional)', type: 'date', showIf: (v) => v.repeat !== 'once' },
    ],
    onSave: (v) => {
      if (!v.amount || v.amount <= 0) return 'Enter a budget for each time.';
      if (!v.date) return 'Pick a day.';
      if (v.until && v.until < v.date) return 'The stop date is before the first day.';
      store.put('plans', { ...(rec || { who: me() }), name: v.name, categoryId: v.categoryId, amount: v.amount, date: v.date, repeat: v.repeat, until: v.repeat === 'once' ? '' : v.until });
      if (!rec) toast('Added to the calendar');
    },
    onDelete: rec && (() => store.remove('plans', rec.id)),
  });
}

// Tap a planned day: log spending for it, skip just this day, or edit the plan
function planDay(id, date) {
  const plan = store.get('plans', id);
  if (!plan) return;
  const [p] = B.plannedSpending(S(), date, date).filter((x) => x.plan.id === id);
  const c = S().categories.find((x) => x.id === plan.categoryId);
  const repeats = (plan.repeat || 'once') !== 'once';
  dlg.innerHTML = `<form class="dform" method="dialog">
    <h2>${esc(plan.name || c?.name || 'Planned')} · ${esc(D.short(date))}</h2>
    <p class="hint">Budget ${money(plan.amount || 0)}${p?.logged ? ` · spent ${money(p.actual)} in ${esc(c?.name || 'this category')} that day · <b class="${p.diff < 0 ? 'neg' : 'pos'}">${money(Math.abs(p.diff))} ${p.diff < 0 ? 'over' : 'under'}</b>` : c ? ` · log spending in ${esc(c.name)} on this day to compare` : ''}</p>
    <div class="stack">
      <button type="button" class="btn primary wide" data-pd="log">+ Add spending for this</button>
      ${repeats ? '<button type="button" class="btn wide" data-pd="skip">Skip this day only</button>' : ''}
      <button type="button" class="btn wide" data-pd="edit">Change the plan${repeats ? ' (every time)' : ''}</button>
      <button type="button" class="btn wide" data-pd="cancel">Cancel</button>
    </div>
  </form>`;
  dlg.querySelector('form').onclick = (e) => {
    const b = e.target.closest('[data-pd]');
    if (!b) return;
    dlg.close();
    if (b.dataset.pd === 'log') return addOn(date, plan.categoryId);
    if (b.dataset.pd === 'skip') { store.put('plans', { ...plan, skips: [...new Set([...(plan.skips || []), date])] }); toast(`Skipped ${D.short(date)}`); return render(); }
    if (b.dataset.pd === 'edit') return editPlan(id);
    flushRender();
  };
  dlg.showModal();
}

// Open the Add screen for a given day (and category)
function addOn(date, catId) {
  ui.presetDate = date;
  ui.calDay = date;
  ui.addReturn = location.hash || '#/calendar';
  go(catId ? `#/add/c:${encodeURIComponent(catId)}` : '#/add');
}

/* ---------- Weekly meeting ---------- */

function renderMeeting() {
  const key = homePeriod();
  const today = D.today();
  const m = B.meeting(S(), key, today);
  const label = D.periodLabel(key, sd());
  const mname = payMode() ? 'this pay period' : label.split(' ')[0];
  const Mname = mname[0].toUpperCase() + mname.slice(1);
  const head = m.started
    ? `${longDay(today)} · ${m.daysLeft} day${m.daysLeft === 1 ? '' : 's'} left in ${mname}${payMode() ? ` (${label})` : ''}`
    : `${longDay(today)} · ${payMode() ? `the first pay period (${label})` : mname} starts ${D.short(m.start)}`;

  // talking points
  const talk = [];
  const tl = B.checkingTimeline(S(), key, today);
  if (tl.short) talk.push(`<li class="row tap" data-act="cover-savings" data-key="${key}" data-amount="${tl.short}" data-date="${tl.below}"><span class="tp-ic">⚠️</span><div class="grow"><div>Checking goes below ${tl.min ? `your ${money(tl.min)} minimum` : '$0'} on ${esc(D.short(tl.below))} (down to <b class="${tl.negative ? 'neg' : 'warn'}">${tl.low.balance < 0 ? '−' : ''}${money(Math.abs(tl.low.balance))}</b>)</div><div class="sub">${tl.nextPay ? `Before the ${esc(D.short(tl.nextPay.date))} paycheck. ` : ''}Tap to cover it from savings, or plan to pay something later.</div></div></li>`);
  for (const i of m.pastDue) talk.push(`<li class="row"><span class="tp-ic">⏰</span><div class="grow"><div>${esc(i.label)} isn't ticked off</div><div class="sub">Was due ${esc(D.short(i.date))} · ${money(-i.amount)}</div></div></li>`);
  for (const c of m.over) talk.push(`<li class="row tap" data-act="cat-activity" data-id="${c.cat.id}"><span class="tp-ic">🔴</span><div class="grow"><div>${esc(c.cat.name)} is <b class="neg">${money(-c.remaining)} over</b></div><div class="sub">Spent ${money(c.spent)} of ${money(c.available)}</div></div></li>`);
  for (const c of m.fast) talk.push(`<li class="row tap" data-act="cat-activity" data-id="${c.cat.id}"><span class="tp-ic">🟠</span><div class="grow"><div>${esc(c.cat.name)} is going fast</div><div class="sub">Spent ${money(c.spent)} of ${money(c.available)} · ${money(c.remaining)} left for ${m.daysLeft} days</div></div></li>`);
  for (const p of m.plansDone.filter((x) => x.status === 'none')) talk.push(`<li class="row tap" data-act="plan-day" data-id="${p.plan.id}" data-date="${p.date}"><span class="tp-ic">❓</span><div class="grow"><div>${esc(p.plan.name || p.cat?.name || 'Planned')} on ${esc(D.short(p.date))}: nothing logged</div><div class="sub">Did it happen? Tap to log it or skip it.</div></div></li>`);
  const prevKey = D.shiftPeriod(key, -1);
  if (m.started && prevKey >= B.firstPeriod(S())) {
    const sg = B.savingsSuggestion(S(), prevKey, today);
    if (sg.wrap.canMove > 0) {
      const what = payMode() ? 'Last pay period' : pName(prevKey);
      talk.push(sg.suggest > 0
        ? `<li class="row tap" data-act="add-transfer" data-period="${prevKey}" data-amount="${sg.suggest}"><span class="tp-ic">💰</span><div class="grow"><div>${esc(what)} left <b class="pos">${money(sg.wrap.canMove)}</b> over</div><div class="sub">Move ${money(sg.suggest)} to savings${sg.rest > 0 ? ` now and ${money(sg.rest)} after the ${esc(D.short(sg.nextPay?.date || sg.low.date))} paycheck` : ''}. Tap once it's moved.</div></div></li>`
        : `<li class="row"><span class="tp-ic">💰</span><div class="grow"><div>${esc(what)} left <b class="pos">${money(sg.wrap.canMove)}</b> over</div><div class="sub">Keep it in checking until ${sg.nextPay ? `the ${esc(D.short(sg.nextPay.date))} paycheck` : 'the bills are paid'}, then move it to savings.</div></div></li>`);
    }
  }
  for (const c of m.good.slice(0, 3)) talk.push(`<li class="row tap" data-act="cat-activity" data-id="${c.cat.id}"><span class="tp-ic">🟢</span><div class="grow"><div>${esc(c.cat.name)} is doing well</div><div class="sub">${money(c.remaining)} left of ${money(c.available)}</div></div></li>`);

  const soFar = m.started
    ? `<section class="card">
        <h2>${payMode() ? 'So far this pay period' : `So far in ${esc(mname)}`}</h2>
        <div class="plan">
          <div class="plan-row"><span>Money in</span><b class="pos">+${money(m.soFar.received)}</b></div>
          <div class="plan-row"><span>Bills &amp; card bills paid</span><b>−${money(m.soFar.paid)}</b></div>
          <div class="plan-row"><span>Spent from categories</span><b>${money(m.catSpent)} <small class="muted">of ${money(m.budgetTotal)}</small></b></div>
          <div class="plan-row total"><span>Left to spend</span><b class="${m.leftToSpend < 0 ? 'neg' : ''}">${m.leftToSpend < 0 ? '−' : ''}${money(Math.abs(m.leftToSpend))}</b></div>
        </div>
        ${(() => { const u = B.overview(S(), key, today).unassigned; return u > 0 ? `<div class="sub flow">💰 Stay on budget and at least <b class="pos">${money(u)}</b> goes to savings at the end of this ${pu()}, plus whatever is left in your categories.</div>` : ''; })()}
        <div class="day-head">Past 7 days · ${money(m.week.total)} in ${m.week.count} purchase${m.week.count === 1 ? '' : 's'}</div>
        ${m.week.cats.length ? `<ul class="rows">${m.week.cats.map((x) => `<li class="row"><span class="cdot" style="background:${esc(x.cat?.color || 'var(--muted)')}"></span><div class="grow">${esc(x.cat?.name || 'Other')}</div><div class="amt">${money(x.amount)}</div></li>`).join('')}</ul>` : '<p class="hint">Nothing logged in the past 7 days.</p>'}
        ${m.plansDone.length
          ? `<div class="day-head">Planned spending so far</div>
            ${m.plansSummary.budget ? `<div class="sub flow">Planned ${money(m.plansSummary.budget)} · spent ${money(m.plansSummary.actual)} · <b class="${m.plansSummary.actual > m.plansSummary.budget ? 'neg' : 'pos'}">${money(Math.abs(m.plansSummary.budget - m.plansSummary.actual))} ${m.plansSummary.actual > m.plansSummary.budget ? 'over' : 'under'}</b></div>` : ''}
            <ul class="rows">${m.plansDone.map((p) => planRow(p, true)).join('')}</ul>`
          : ''}
      </section>`
    : '';

  const ahead = m.ahead;
  const weeks = new Map();
  const addTo = (d, html) => {
    const wkStart = D.addDaysIso(d, -D.parse(d).getDay());
    if (!weeks.has(wkStart)) weeks.set(wkStart, []);
    weeks.get(wkStart).push({ d, html });
  };
  for (const i of ahead.items) addTo(i.date, calItemRow(i).replace('<li class="row', `<li data-d="${i.date}" class="row`).replace(/<span class="cdot (pay|charge)"><\/span>/, `<div class="date-chip">${esc(D.short(i.date))}</div>`).replace(/(<li[^>]*>)(<button class="check)/, `$1<div class="date-chip">${esc(D.short(i.date))}</div>$2`));
  for (const p of ahead.plans) addTo(p.date, planRow(p, true));
  const weekHtml = [...weeks.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([w, list]) => `<div class="day-head">Week of ${esc(D.short(w))}</div><ul class="rows">${list.sort((a, b) => a.d.localeCompare(b.d)).map((x) => x.html).join('')}</ul>`)
    .join('');
  const comingCard = `<section class="card">
    <h2>${payMode() ? (m.started ? 'Rest of this pay period' : `Coming up · ${esc(label)}`) : m.started ? `Rest of ${esc(mname)}` : `Coming in ${esc(mname)}`}</h2>
    <div class="plan">
      <div class="plan-row"><span>Still coming in</span><b class="pos">+${money(ahead.in)}</b></div>
      <div class="plan-row"><span>Bills &amp; card bills to pay</span><b>−${money(ahead.out)}</b></div>
      ${ahead.planned ? `<div class="plan-row"><span>Planned spending</span><b>${money(ahead.planned)}</b></div>` : ''}
    </div>
    ${weekHtml || `<p class="hint">Nothing else scheduled this ${pu()}.</p>`}
    <a class="btn wide" href="#/calendar">Open the calendar to plan spending</a>
  </section>`;

  view.innerHTML = `
    ${calSwitch('meeting')}
    <p class="today-line">📅 ${esc(head)}</p>
    <section class="card">
      <h2>Things to talk about</h2>
      ${talk.length ? `<ul class="rows">${talk.join('')}</ul>` : '<p class="hint">Nothing needs attention. Nice work! 🎉</p>'}
    </section>
    ${soFar}
    ${comingCard}`;
}

/* ---------- Money over time ---------- */

const signed = (c) => (c > 0 ? `+${money(c)}` : c < 0 ? `−${money(-c)}` : money(0));
// whole dollars for the narrow month table: "$2,800", "+$3,523", "−$291"
const dollars = (c, sign = false) => `${c < 0 ? '−' : sign && c > 0 ? '+' : ''}$${Math.round(Math.abs(c) / 100).toLocaleString()}`;
const monthShort = (key) => (payMode() ? D.short(key) : sd() === 1 ? D.parse(`${key}-01`).toLocaleDateString(undefined, { month: 'short', year: '2-digit' }) : D.periodLabel(key, sd()));
const startLabel = (d) => D.parse(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

function trendTile() {
  const f = B.cashFlow(S());
  if (!f.days.length) {
    return `<a class="card trend-tile" href="#/trend"><div class="grow"><div class="hero-label">Money over time</div>
      <div class="sub">Your graph of paychecks vs. money out of checking starts <b>${esc(startLabel(f.start))}</b> ›</div></div></a>`;
  }
  return `<a class="card trend-tile" href="#/trend">
    <div class="grow"><div class="hero-label">Since ${esc(D.short(f.start))}</div>
      <div class="trend-amt ${f.total < 0 ? 'neg' : 'pos'}">${f.total < 0 ? '▼' : '▲'} ${signed(f.total)}</div>
      <div class="sub">${f.projection.length ? `Heading for ${signed(f.projectedEnd)} by ${esc(D.short(f.end))} · ` : ''}See graph ›</div></div>
    ${sparkline(f.days.slice(-90), f.projection)}
  </a>`;
}

function renderTrend() {
  const f = B.cashFlow(S());
  const range = ui.trendRange || 'ytd';
  const today = D.today();
  const from = {
    '1m': D.addDaysIso(today, -30),
    '3m': D.addDaysIso(today, -91),
    ytd: `${today.slice(0, 4)}-01-01`,
    all: f.start,
  }[range];
  const points = f.days.filter((d) => d.date >= from);
  const shown = points.length ? points : f.days;
  const ins = sum(f.events.filter((e) => e.amount > 0), (e) => e.amount);
  const outs = -sum(f.events.filter((e) => e.amount < 0), (e) => e.amount);
  const key = homePeriod();
  const { start, end } = D.periodRange(key, sd());
  const pays = B.paychecks(S(), start, end);
  const deps = B.depositsBetween(S(), start, end);
  const chips = [['1m', '1M'], ['3m', '3M'], ['ytd', 'YTD'], ['all', 'All']]
    .map(([k, l]) => `<button class="chip-btn ${k === range ? 'on' : ''}" data-act="trend-range" data-range="${k}">${l}</button>`)
    .join('');
  const monthRows = f.months
    .slice()
    .reverse()
    .map((m) => `<tr><th scope="row">${esc(monthShort(m.key))}</th><td>${dollars(m.in)}</td><td>−${dollars(m.out)}</td><td class="${m.net < 0 ? 'neg' : 'pos'}">${dollars(m.net, true)}</td><td>${dollars(m.total, true)}</td></tr>`)
    .join('');
  view.innerHTML = `
    <p class="intro"><a class="link" href="#/">‹ Home</a></p>
    ${f.days.length
      ? `<section class="card">
      <div class="hero-label">Since ${esc(startLabel(f.start))}</div>
      <div class="trend-big ${f.total < 0 ? 'neg' : 'pos'}">${f.total < 0 ? '▼' : '▲'} ${signed(f.total)}</div>
      <div class="sub">In ${money(ins)} · out of checking ${money(outs)}${f.projection.length ? ` · heading for <b>${signed(f.projectedEnd)}</b> by ${esc(D.short(f.end))} (estimate)` : ''}</div>
      <div class="chip-row">${chips}</div>
      <div id="trend-chart"></div>
      <p class="hint trend-key"><span class="k-solid"></span> what happened &nbsp; <span class="k-dot"></span> estimate to ${esc(D.short(f.end))} &nbsp; <span class="k-ring"></span> moved to savings (not counted)</p>
    </section>`
      : `<section class="card"><h2>Money over time</h2>
      <p>Your graph starts on <b>${esc(startLabel(f.start))}</b>. From then on it starts at $0 and goes up with each paycheck and down with money that leaves checking, so you can see if you're making or losing money over time.</p></section>`}
    ${monthRows
      ? `<section class="card"><h2>${payMode() ? 'Pay period by pay period' : 'Month by month'}</h2>
      <table class="mtable"><thead><tr><th scope="col">${payMode() ? 'Starts' : 'Month'}</th><th scope="col">In</th><th scope="col">Out</th><th scope="col">Net</th><th scope="col">Total</th></tr></thead><tbody>${monthRows}</tbody></table></section>`
      : ''}
    <section class="card">
      <h2>Money in · ${esc(D.periodLabel(key, sd()))} <small>${money(sum(pays, (p) => p.amount) + sum(deps, (d) => d.amount))}</small></h2>
      <p class="hint">Tap a paycheck to enter what actually landed in checking (overtime, a smaller check).</p>
      <ul class="rows">${[...pays.map((p) => ({ date: p.date, html: `<li class="row tap" data-act="edit-paycheck" data-id="${p.income.id}" data-date="${p.date}">
          <div class="date-chip">${esc(D.short(p.date))}</div><div class="grow"><div>${esc(p.income.name)}</div><div class="sub">${p.date > today ? 'Payday ahead' : 'Paycheck'}${p.adjusted ? ` · usually ${money(p.usual)}` : ''}</div></div>
          <div class="amt pos">+${money(p.amount)}</div></li>` })),
        ...deps.map((d) => ({ date: d.date, html: `<li class="row tap" data-act="edit-deposit" data-id="${d.id}">
          <div class="date-chip">${esc(D.short(d.date))}</div><div class="grow"><div>${esc(d.note || 'Extra income')}</div><div class="sub">Extra income${d.who ? ` · ${esc(d.who)}` : ''}</div></div>
          <div class="amt pos">+${money(d.amount)}</div></li>` }))]
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((r) => r.html)
        .join('') || `<li class="empty">No paychecks this ${pu()}.</li>`}</ul>
      <button class="btn wide" data-act="add-deposit">+ Add extra income (bonus, refund, sold something)</button>
    </section>
    <section class="card">
      <h2>What counts</h2>
      <p class="hint"><b>Up:</b> paychecks and extra income. <b>Down:</b> money that leaves checking — debit and cash purchases, bills you tick off as paid, and credit card bills when you mark them paid. Card purchases count when the card gets paid, not when you buy. Moving money to savings doesn't count, since it's still your money.</p>
      <p class="hint">Counting from <b>${esc(startLabel(f.start))}</b> · <button class="link" data-act="trend-start">change</button></p>
    </section>`;
  const box = document.getElementById('trend-chart');
  if (box) drawTrend(box, { points: shown, proj: f.projection, markers: f.markers });
}

function editPaycheck(incomeId, date) {
  const inc = store.get('incomes', incomeId);
  if (!inc) return;
  const id = B.payAmountId(incomeId, date);
  const rec = store.get('payAmounts', id);
  openForm({
    title: `${inc.name} · ${D.weekday(date)}`,
    saveLabel: 'Save',
    values: { amount: rec ? rec.amount : inc.amount },
    fields: [{ name: 'amount', label: 'Amount that landed in checking', type: 'money', hint: `Usually ${esc(money(inc.amount))}. This changes only this paycheck.` }],
    onSave: (v) => {
      if (v.amount === null || v.amount < 0) return 'Enter the amount.';
      if (v.amount === inc.amount) return void (rec && store.remove('payAmounts', id));
      store.put('payAmounts', { id, incomeId, date, amount: v.amount });
    },
    onDelete: rec ? () => store.remove('payAmounts', id) : null,
  });
  const del = dlg.querySelector('[data-dlg="del"]');
  if (del) del.textContent = 'Use usual amount';
}

function editDeposit(id) {
  const rec = id ? store.get('deposits', id) : null;
  openForm({
    title: rec ? 'Extra income' : 'Add extra income',
    values: rec || { date: D.today(), note: '' },
    fields: [
      { name: 'amount', label: 'Amount', type: 'money' },
      { name: 'date', label: 'Date it came in', type: 'date' },
      { name: 'note', label: 'What was it?', placeholder: 'e.g. Bonus, tax refund, sold the bike' },
    ],
    onSave: (v) => {
      if (!v.amount || v.amount <= 0) return 'Enter the amount.';
      if (!v.date) return 'Enter the date.';
      store.put('deposits', { ...(rec || { who: me() }), amount: v.amount, date: v.date, note: v.note });
      if (!rec) toast(`+${money(v.amount)} added`);
    },
    onDelete: rec && (() => store.remove('deposits', rec.id)),
  });
}

// Move money from savings into checking to cover a month that comes up short.
function coverFromSavings(key, amount, by) {
  const { start } = D.periodRange(key, sd());
  const end = by || D.periodRange(key, sd()).end;
  const t = D.today();
  openForm({
    title: `Cover ${payMode() ? 'this pay period' : pName(key)} from savings`,
    saveLabel: 'Save',
    values: { amount, date: t < start ? start : t > end ? end : t, note: '' },
    fields: [
      { name: 'amount', label: 'Amount moved from savings to checking', type: 'money', hint: `${money(amount)} keeps checking at ${B.minChecking(S()) ? `your ${money(B.minChecking(S()))} minimum` : '$0'} or above${by ? `. Move it by ${D.short(by)}` : ''}.` },
      { name: 'date', label: 'Date', type: 'date' },
      { name: 'note', label: 'Note (optional)', placeholder: 'e.g. From emergency fund' },
    ],
    onSave: (v) => {
      if (!v.amount || v.amount <= 0) return 'Enter the amount.';
      if (!v.date) return 'Enter the date.';
      const note = String(v.note || '').trim();
      store.put('deposits', { amount: v.amount, date: v.date, kind: 'From savings', note: note ? `From savings · ${note}` : 'From savings', who: me() });
      toast(`+${money(v.amount)} from savings added`);
    },
  });
}

function editTrendStart() {
  openForm({
    title: 'Budget starts on',
    values: { start: B.trendStart(S()) },
    fields: [{ name: 'start', label: 'Start date', type: 'date', hint: 'Anything before this is ignored, and the money-over-time graph starts at $0 on this day.' }],
    onSave: (v) => {
      if (!v.start) return 'Pick a date.';
      store.setSettings({ trendStart: v.start });
      ui.period = null;
    },
  });
}

/* ---------- Month wrap-up & transfers to savings ---------- */

function wrapCard(key) {
  const w = B.monthWrap(S(), key);
  const label = D.periodLabel(key, sd());
  const line = (name, amt, sign) => `<div class="plan-row"><span>${name}</span><b>${sign}${money(Math.abs(amt))}</b></div>`;
  const catRows = w.cats
    .map((c) => `<li class="row"><div class="grow"><div>${esc(c.cat.name)}</div><div class="sub">Spent ${money(c.spent)} of ${money(c.budget)}</div></div>
      <div class="amt ${c.under < 0 ? 'neg' : 'pos'}">${c.under < 0 ? `${money(-c.under)} over` : `${money(c.under)} under`}</div></li>`)
    .join('');
  const rollRows = w.rollover
    .map((c) => `<li class="row"><div class="grow"><div>${esc(c.cat.name)} <span class="pill">rollover</span></div><div class="sub">Spent ${money(c.spent)} of ${money(c.budget)} · ${c.under >= 0 ? `${money(c.under)} stays in the category for later` : `${money(-c.under)} over comes out of next month`}</div></div></li>`)
    .join('');
  const tRows = w.transfers
    .map((t) => `<li class="row tap" data-act="edit-transfer" data-id="${t.id}"><span class="check on">✓</span><div class="grow"><div>Moved to savings${t.note ? ` · ${esc(t.note)}` : ''}</div><div class="sub">${esc(D.short(t.date))}${t.who ? ` · ${esc(t.who)}` : ''}</div></div><div class="amt">${money(t.amount)}</div></li>`)
    .join('');
  const big = w.leftOver >= 0
    ? `<div class="wrap-big pos">${money(w.leftOver)}</div><div class="hero-sub">${w.finished ? 'left over' : 'left over so far'} — ${w.leftOver > 0 ? 'under budget' : 'right on budget'}</div>`
    : `<div class="wrap-big neg">${money(-w.leftOver)}</div><div class="hero-sub">${w.finished ? 'more went out than came in' : 'over so far'}</div>`;
  return `<section class="card wrap">
    <h2>${esc(label)} wrap-up${w.finished ? '' : ` <small>${pu()} not over yet</small>`}</h2>
    ${big}
    <div class="plan">
      ${line(`Paychecks`, w.income, '+')}
      ${line('Fixed payments', w.bills, '−')}
      ${line('Spending', w.spending, '−')}
      ${w.setAside ? line('Kept in rollover categories', w.setAside, '−') : ''}
      <div class="plan-row total"><span>= Left over</span><b class="${w.leftOver < 0 ? 'neg' : ''}">${w.leftOver < 0 ? '−' : ''}${money(Math.abs(w.leftOver))}</b></div>
    </div>
    <p class="hint">That's ${money(Math.abs(w.planned))} ${w.planned >= 0 ? 'you never budgeted' : 'over-planned'} ${w.underBudget >= 0 ? `plus ${money(w.underBudget)} under budget in your categories` : `minus ${money(-w.underBudget)} over budget in your categories`}.</p>
    ${catRows ? `<ul class="rows">${catRows}</ul>` : ''}
    ${rollRows ? `<ul class="rows">${rollRows}</ul>` : ''}
    ${tRows ? `<h3>Moved to savings</h3><ul class="rows">${tRows}</ul>` : ''}
    ${w.leftOver > 0 ? saveBox(key) : `<p class="hint">Nothing left over to move to savings this ${pu()}.</p>`}
  </section>`;
}

// First 10 days of a month: a nudge about how last month went.
function wrapBanner(key) {
  const prev = D.shiftPeriod(key, -1);
  const { start } = D.periodRange(key, sd());
  if (D.daysBetween(start, D.today()) > 9 || localStorage.getItem(`budget-wrap-seen-${prev}`)) return '';
  if (!S().incomes.length) return '';
  const w = B.monthWrap(S(), prev);
  if (w.transfers.length && !w.canMove) return '';
  const label = D.periodLabel(prev, sd());
  const sg = B.savingsSuggestion(S(), prev);
  return `<section class="card wrap-banner">
    <div class="grow tap" data-act="period" data-n="-1">
      <div><b>${esc(label)} is done.</b> ${w.leftOver >= 0 ? `You finished <b class="pos">${money(w.leftOver)} under budget</b>.` : `You went <b class="neg">${money(-w.leftOver)} over</b>.`}</div>
      <div class="sub">See the wrap-up ›</div>
    </div>
    <button class="icon-btn" data-act="dismiss-wrap" data-period="${prev}" aria-label="Hide">×</button>
    ${sg.suggest > 0 ? `<button class="btn primary wide" data-act="add-transfer" data-period="${prev}" data-amount="${sg.suggest}">💰 Move ${money(sg.suggest)} to savings</button>` : ''}
  </section>`;
}

// "Move $X to savings": everything left over, keeping enough in checking for bills before payday
function saveBox(key) {
  const sg = B.savingsSuggestion(S(), key);
  const w = sg.wrap;
  if (w.canMove <= 0) return `<p class="save-line">✓ All ${money(w.moved)} left over is in savings.</p>`;
  const done = !w.finished ? `<p class="hint">The ${pu()} isn't over yet, so this can still change.</p>` : '';
  if (sg.suggest <= 0) {
    return `<div class="save-box"><p class="save-line">${money(w.canMove)} is left over, but keep it in checking for now: bills on ${esc(D.short(sg.low.date))} need it${sg.nextPay ? `. Move it after your ${esc(D.short(sg.nextPay.date))} paycheck` : ''}.</p>${done}</div>`;
  }
  return `<div class="save-box">
    <p class="save-line">Move <b>${money(sg.suggest)}</b> to savings${w.moved ? ` (${money(w.moved)} already moved)` : ''}.</p>
    ${sg.rest > 0 ? `<p class="hint">${money(w.canMove)} is left over, but keep ${money(sg.rest)} in checking so the bills on ${esc(D.short(sg.low.date))} are covered${B.minChecking(S()) ? ` and you stay above your ${money(B.minChecking(S()))} minimum` : ''}${sg.nextPay ? `, and move it after your ${esc(D.short(sg.nextPay.date))} paycheck` : ''}.</p>` : ''}
    ${done}
    <button class="btn primary wide" data-act="add-transfer" data-period="${key}" data-amount="${sg.suggest}">I moved ${money(sg.suggest)} to savings</button>
    <button class="link" data-act="add-transfer" data-period="${key}">Moved a different amount</button>
  </div>`;
}

function editTransfer(id, key, amount) {
  const rec = id ? store.get('transfers', id) : null;
  const k = rec ? rec.period : key;
  const w = B.monthWrap(S(), k);
  const { end } = D.periodRange(k, sd());
  openForm({
    title: `Savings from ${D.periodLabel(k, sd())}`,
    saveLabel: rec ? 'Save' : 'Record transfer',
    values: rec ? { ...rec } : { amount: amount ?? w.canMove, date: D.today() < end ? end : D.today(), note: '' },
    fields: [
      { name: 'amount', label: 'Amount moved to savings', type: 'money', hint: rec ? '' : `${money(w.canMove)} was left over and not yet moved.` },
      { name: 'date', label: 'Date', type: 'date' },
      { name: 'note', label: 'Note (optional)', placeholder: 'e.g. Emergency fund, Vacation' },
    ],
    onSave: (v) => {
      if (!v.amount || v.amount <= 0) return 'Enter the amount you moved.';
      if (!v.date) return 'Enter the date.';
      store.put('transfers', { ...(rec || { who: me() }), period: k, amount: v.amount, date: v.date, note: v.note });
      if (!rec) toast(`${money(v.amount)} to savings recorded`);
    },
    onDelete: rec && (() => store.remove('transfers', rec.id)),
  });
}

// Change (or reset) one month's amount of an automatic card charge.
function adjustCharge(billId, occ) {
  const bill = store.get('bills', billId);
  const card = B.billCard(S(), bill);
  if (!card) return editBill(billId);
  const [y, m] = occ.split('-').map(Number);
  const date = D.iso(D.dateOn(y, m - 1, bill.dueDay || 1));
  const existing = S().transactions.find((t) => t.billId === billId && t.billOcc === occ);
  const st = B.statementDue(card, date);
  const estimate = B.billEstimate(S(), bill, occ);
  openForm({
    title: `${bill.name} · ${D.short(date)}`,
    saveLabel: 'Save for this month',
    values: { amount: existing ? existing.amount : estimate },
    fields: [
      {
        name: 'amount',
        label: `Amount charged to ${card.name} on ${D.short(date)}`,
        type: 'money',
        hint: `Goes on the ${esc(card.name)} statement closing ${esc(D.short(st.close))}, due ${esc(D.short(st.due))}. ${bill.varies ? `Estimate: ${esc(money(estimate))} (average of recent months). Enter the real amount once you know it.` : `Usually ${esc(money(bill.amount))}.`} Enter 0 if it was skipped this month.`,
      },
    ],
    onSave: (v) => {
      if (v.amount === null || v.amount < 0) return 'Enter the amount.';
      if (!bill.varies && v.amount === bill.amount) {
        if (existing) store.remove('transactions', existing.id);
        return;
      }
      store.put('transactions', { ...(existing || { createdAt: Date.now(), who: me(), note: '' }), billId, billOcc: occ, amount: v.amount, date, accountId: card.id, categoryId: null });
    },
    onDelete: existing && (() => store.remove('transactions', existing.id)),
  });
  const del = dlg.querySelector('[data-dlg="del"]');
  if (del) del.textContent = bill.varies ? 'Use estimate' : 'Use usual amount';
  dlg.querySelector('.actions').insertAdjacentHTML('afterbegin', `<button type="button" class="btn" data-dlg="editbill">Edit payment</button>`);
  dlg.querySelector('[data-dlg="editbill"]').onclick = () => { dlg.close(); editBill(billId); };
}

function editCategory(id) {
  const rec = id ? store.get('categories', id) : null;
  openForm({
    title: rec ? 'Edit category' : 'Add category',
    values: rec || { color: '#2563eb' },
    fields: [
      { name: 'name', label: 'Name' },
      { name: 'budget', label: payMode() ? 'Amount per pay period (4 weeks)' : 'Monthly amount', type: 'money' },
      { name: 'rollover', label: `Roll unspent money (or overspending) into next ${pu()}`, type: 'checkbox' },
      { name: 'color', label: 'Color', type: 'color' },
    ],
    onSave: (v) => {
      if (!v.name) return 'Give it a name.';
      if (v.budget !== null && v.budget < 0) return 'Amount cannot be negative.';
      const base = rec || { order: S().categories.length + 1 };
      const startPeriod = v.rollover && !base.rollover ? currentPeriod() : base.startPeriod || currentPeriod();
      store.put('categories', { ...base, ...v, budget: v.budget || 0, startPeriod });
    },
    onDelete:
      rec &&
      (() => {
        const n = S().transactions.filter((t) => t.categoryId === rec.id).length;
        if (n && !confirm(`${n} transaction(s) use this category. They'll show as Uncategorized. Continue?`)) return;
        store.remove('categories', rec.id);
      }),
  });
}

function editAccount(id) {
  const rec = id ? store.get('accounts', id) : null;
  openForm({
    title: rec ? 'Edit card / account' : 'Add card / account',
    values: rec || { type: 'credit' },
    fields: [
      { name: 'name', label: 'Name', placeholder: 'e.g. Chase Visa' },
      { name: 'type', label: 'Type', type: 'select', options: [{ value: 'credit', label: 'Credit card' }, { value: 'debit', label: 'Debit / checking' }, { value: 'cash', label: 'Cash' }] },
      { name: 'closingDay', label: 'Statement closing day (credit cards)', type: 'int', min: 1, max: 31, hint: 'Printed on your statement as "closing date".' },
      { name: 'dueDay', label: 'Payment due day (credit cards)', type: 'int', min: 1, max: 31 },
    ],
    onSave: (v) => {
      if (!v.name) return 'Give it a name.';
      if (v.type === 'credit') {
        const e = dayErr(v.closingDay, 'Closing day') || dayErr(v.dueDay, 'Due day');
        if (e) return e;
      }
      store.put('accounts', { ...(rec || {}), ...v });
    },
    onDelete: rec && (() => store.remove('accounts', rec.id)),
  });
}

function toggleBill(billId, occ, key = period()) {
  const st = B.billStatus(S(), key).find((b) => b.bill.id === billId && (!occ || b.occ === occ));
  if (!st) return;
  if (st.paid) {
    if (confirm(`Mark ${st.bill.name} as not paid?`)) store.remove('transactions', st.paid.id);
    return;
  }
  const t = D.today();
  const { start, end } = D.periodRange(key, sd());
  openForm({
    title: `Pay ${st.bill.name}${st.repeat ? ` · ${D.short(st.due)}` : ''}`,
    saveLabel: 'Mark paid',
    values: { amount: st.amount, date: st.repeat ? (t >= st.due && t <= end ? t : st.due) : t >= start && t <= end ? t : st.due, accountId: st.bill.accountId || '' },
    fields: [
      { name: 'amount', label: 'Amount paid', type: 'money' },
      { name: 'date', label: 'Date paid', type: 'date' },
      { name: 'accountId', label: 'Paid from', type: 'select', options: [{ value: '', label: 'Other / bank transfer' }, ...S().accounts.map((a) => ({ value: a.id, label: a.name }))] },
    ],
    onSave: (v) => {
      if (v.amount === null || v.amount < 0) return 'Enter the amount.';
      if (!v.date) return 'Enter the date.';
      store.put('transactions', { billId, billPeriod: key, ...(st.repeat ? { billDate: st.occ } : {}), categoryId: null, amount: v.amount, date: v.date, accountId: v.accountId || null, who: me(), note: '', createdAt: Date.now() });
      toast(`${st.bill.name} marked paid`);
    },
  });
}

/* ---------- Backup ---------- */
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function exportCsv() {
  const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const rows = [['Date', 'Amount', 'Category', 'Bill', 'Paid with', 'Who', 'Note']];
  for (const t of S().transactions.slice().sort((a, b) => a.date.localeCompare(b.date))) {
    rows.push([t.date, (t.amount / 100).toFixed(2), t.billId ? '' : catName(t.categoryId), t.billId ? store.get('bills', t.billId)?.name || '' : '', acctName(t.accountId), t.who, t.note]);
  }
  download(`budget-${D.today()}.csv`, rows.map((r) => r.map(q).join(',')).join('\n'), 'text/csv');
}

async function importBackup(e) {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const data = normalize(JSON.parse(await file.text()));
    if (!confirm('Replace everything with this backup?')) return;
    replaceEverything(data);
    toast('Backup restored');
  } catch (err) {
    alert(`Could not read that file: ${err.message}`);
  }
}

// Replace all data, and push the change to the shared household if syncing.
function replaceEverything(data) {
  const backend = store.backend;
  const old = [...store.records()];
  store.replaceAll(data);
  if (backend) {
    for (const [type, r] of old) if (type !== 'settings') backend.remove(type, r.id);
    for (const [type, r] of store.records()) backend.put(type, r);
  }
}

/* ---------- Events ---------- */
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const { act, id } = el.dataset;
  try {
    switch (act) {
      case 'period': {
        const n = Number(el.dataset.n);
        ui.period = n === 0 ? null : D.shiftPeriod(period(), n);
        if (ui.period && ui.period < B.firstPeriod(S())) ui.period = B.firstPeriod(S());
        if (ui.period === homePeriod()) ui.period = null;
        return render();
      }
      case 'back': return history.length > 1 ? history.back() : go('#/');
      case 'cat-activity': ui.filter = { cat: id, acct: '', who: '' }; return go('#/activity');
      case 'edit-tx': return go(`#/edit/${id}`);
      case 'toggle-bill': return toggleBill(id, el.dataset.occ, el.dataset.period || undefined);
      case 'mark-past-paid': return markPastPaid();
      case 'edit-paycheck': return editPaycheck(id, el.dataset.date);
      case 'add-deposit': return editDeposit(null);
      case 'edit-deposit': return editDeposit(id);
      case 'period-anchor': return switchPeriods(true, true);
      case 'fab': return route().name === 'calendar' && route().id !== 'meeting' && ui.calSel ? addOn(ui.calSel) : go('#/add');
      case 'cal-month': ui.calMonth = shiftMonth(calMonth(), Number(el.dataset.n)); ui.calDay = null; return render();
      case 'cal-day': ui.calDay = el.dataset.date; render(); return document.getElementById('calday')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      case 'cal-today': ui.calMonth = null; ui.calDay = null; return render();
      case 'edit-plan': return editPlan(id, el.dataset.date);
      case 'plan-day': return planDay(id, el.dataset.date);
      case 'add-on': return addOn(el.dataset.date, el.dataset.cat);
      case 'cover-savings': return coverFromSavings(el.dataset.key, Number(el.dataset.amount), el.dataset.date);
      case 'start-balance': return editStartBalance();
      case 'go': return go(el.dataset.href);
      case 'edit-cats':
        go('#/settings');
        return setTimeout(() => document.getElementById('cats-section')?.scrollIntoView({ block: 'start' }), 60);
      case 'save-info': return toast('What goes to savings at the end if you spend the rest of your budget as planned — more if you spend less.', 5000);
      case 'min-checking': return editMinChecking();
      case 'scroll-inout': {
        e.preventDefault();
        ui.folds.checking = true;
        render();
        return document.getElementById('inout')?.scrollIntoView({ behavior: 'smooth' });
      }
      case 'cal-goto': ui.calMonth = el.dataset.date.slice(0, 7); ui.calDay = el.dataset.date; return go('#/calendar');
      case 'trend-range': ui.trendRange = el.dataset.range; return render();
      case 'trend-start': return editTrendStart();
      case 'add-transfer': return editTransfer(null, el.dataset.period, el.dataset.amount ? Number(el.dataset.amount) : undefined);
      case 'edit-transfer': return editTransfer(id);
      case 'dismiss-wrap': localStorage.setItem(`budget-wrap-seen-${el.dataset.period}`, '1'); return render();
      case 'adjust-charge': return adjustCharge(id, el.dataset.occ);
      case 'bill-month': return billMonth(id, el.dataset.period);
      case 'add-card-charge': return editBill(null, { payWith: id, dueDay: 1 });
      case 'toggle-stmt': return toggleStatement(id, el.dataset.close);
      case 'edit-stmt': return editStatement(id, el.dataset.close);
      case 'goto-cards': return go('#/cards');
      case 'split-cards': return splitAllCards();
      case 'split-stmt': return splitStatement(id, el.dataset.close);
      case 'add-income': return editIncome();
      case 'edit-income': return editIncome(id);
      case 'add-bill': return editBill();
      case 'edit-bill': return editBill(id);
      case 'add-category': return editCategory();
      case 'edit-category': return editCategory(id);
      case 'add-account': return editAccount();
      case 'edit-account': return editAccount(id);
      case 'export-json': return download(`budget-backup-${D.today()}.json`, JSON.stringify(S(), null, 2), 'application/json');
      case 'export-csv': return exportCsv();
      case 'reset':
        if (confirm('Erase ALL budget data? This cannot be undone. (Download a backup first!)') && confirm('Really erase everything?')) {
          replaceEverything(defaultState());
          toast('All data erased');
        }
        return;
      case 'save-config':
        Sync.saveConfig(document.getElementById('sburl').value, document.getElementById('sbkey').value);
        return location.reload();
      case 'clear-config':
        if (confirm('Disconnect Supabase on this device?')) { Sync.clearConfig(); location.reload(); }
        return;
      case 'sync-now':
        await Sync.refresh();
        return toast(Sync.status.pending ? 'Still offline — will retry' : 'Up to date');
      case 'ask-who': return askWho();
      case 'suggest-code':
        document.getElementById('famcode').value = Sync.suggestCode();
        return;
      case 'start-family':
        el.disabled = true;
        await Sync.startFamily(document.getElementById('famcode').value, me());
        return toast('Family started! Enter the same code on the other phone and tap Join family.');
      case 'join-family':
        if (!confirm('Joining replaces the budget on this phone with your family\'s shared budget. Continue?')) return;
        el.disabled = true;
        await Sync.joinFamily(document.getElementById('famcode').value, me());
        localStorage.removeItem(SLOT_KEY); // the family's names replace this phone's
        localStorage.removeItem('budget-me');
        ui.whoLater = false;
        toast("Joined! You're now sharing a budget.");
        return setTimeout(askWho, 600);
      case 'reveal-code':
        el.textContent = el.dataset.code;
        return;
      case 'remove-device':
        if (confirm(`Disconnect ${el.dataset.name}? It can rejoin with the family code.`)) await Sync.removeDevice(id);
        return;
      case 'leave-family':
        if (confirm('Stop syncing on this phone? Your budget stays here as a copy, and you can rejoin with the family code.')) await Sync.leaveFamily();
        return;
    }
  } catch (err) {
    console.error(err);
    alert(err.message || String(err));
    el.disabled = false;
  }
});

document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-filter]');
  if (!el) return;
  ui.filter[el.dataset.filter] = el.value;
  render();
});

/* ---------- Router ---------- */
function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const [name, id] = h.split('/');
  return { name: name || 'home', id };
}

function render() {
  ui.pendingRender = false;
  const r = route();
  if (ui.updateReady && !dlg.open && r.name !== 'add' && r.name !== 'edit') return location.reload();
  document.getElementById('back').hidden = r.name === 'home';
  document.getElementById('gear').hidden = r.name !== 'home';
  const titles = { home: 'Budget', add: 'Add', edit: 'Edit', activity: 'Activity', cards: 'Cards', settings: 'Setup', calendar: 'Calendar', bills: 'Fixed payments', trend: 'Money over time' };
  document.getElementById('title').textContent = r.name === 'calendar' && r.id === 'meeting' ? 'Weekly meeting' : titles[r.name] || 'Budget';
  document.getElementById('sync-dot').className = Sync.status.familyId && !Sync.status.pending ? 'on' : Sync.status.configured ? 'pending' : '';
  if (needsWho() && !ui.whoLater && !dlg.open && r.name !== 'add' && r.name !== 'edit') setTimeout(() => needsWho() && !dlg.open && askWho(), 300);
  document.getElementById('fab').hidden = !(r.name === 'home' || (r.name === 'calendar' && r.id !== 'meeting'));
  if (r.name === 'calendar') r.id === 'meeting' ? renderMeeting() : renderCalendar();
  else if (r.name === 'add') (r.id === 'income' ? renderIncome() : renderAdd(null, r.id?.startsWith('c:') ? decodeURIComponent(r.id.slice(2)) : null));
  else if (r.name === 'edit') renderAdd(r.id);
  else if (r.name === 'activity') renderActivity();
  else if (r.name === 'cards') renderCards();
  else if (r.name === 'bills') renderBills();
  else if (r.name === 'trend') renderTrend();
  else if (r.name === 'settings') renderSettings();
  else renderHome();
}

// Don't wipe a half-filled form when a sync update arrives from the other phone.
function isEditing() {
  const r = route().name;
  return dlg.open || r === 'add' || r === 'edit' || (r === 'settings' && document.activeElement?.matches('input,textarea,select'));
}
function flushRender() {
  if (ui.pendingRender) render();
}
function softRender() {
  if (isEditing()) ui.pendingRender = true;
  else render();
}

store.subscribe((source) => (source === 'remote' ? softRender() : render()));
window.addEventListener('hashchange', () => {
  window.scrollTo(0, 0);
  render();
});
document.addEventListener('focusout', () => setTimeout(() => !isEditing() && flushRender(), 0));

render();
Sync.init(store, softRender);

// Updates: check whenever the app comes back to the front (a home-screen app
// can stay open for days), and reload once a new version has taken over.
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker
    .register('./sw.js', { updateViaCache: 'none' })
    .then((reg) => {
      const check = () => reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check());
      setInterval(check, 30 * 60 * 1000);
    })
    .catch(() => {});
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return void (hadController = true); // first install: nothing to refresh
    if (dlg.open || route().name === 'add' || route().name === 'edit') {
      ui.updateReady = true; // don't lose what someone is typing; reload when they leave
      return;
    }
    location.reload();
  });
}

// exposed for debugging in the browser console
window.budget = { store, B, D, uid };

// Keep "today" right if the app stays open past midnight.
{
  let day = D.today();
  const check = () => {
    if (D.today() === day) return;
    day = D.today();
    ui.period = null;
    render();
  };
  setInterval(check, 60 * 1000);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check());
}
