import { Store, defaultState, normalize } from './store.js';
import * as D from './dates.js';
import * as B from './budget.js';
import * as Sync from './sync.js';
import { money, parseMoney, centsToInput, esc, uid, sum } from './util.js';

const store = new Store();
const view = document.getElementById('view');
const dlg = document.getElementById('dlg');

const ui = {
  period: null, // null = current budget month
  filter: { cat: '', acct: '', who: '' },
  pendingRender: false,
};

/* ---------- small helpers ---------- */
const S = () => store.state;
const sd = () => S().settings.monthStartDay || 1;
const currentPeriod = () => D.periodKeyFor(D.today(), sd());
const period = () => ui.period || currentPeriod();
const catName = (id) => store.get('categories', id)?.name || 'Uncategorized';
const acctName = (id) => store.get('accounts', id)?.name || '';
const members = () => S().settings.members.filter(Boolean);
const me = () => localStorage.getItem('budget-me') || members()[0] || '';

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), 3200);
}

const go = (hash) => { location.hash = hash; };

function periodNav() {
  const key = period();
  const isCur = key === currentPeriod();
  return `<div class="period-nav">
    <button class="icon-btn" data-act="period" data-n="-1" aria-label="Previous month">‹</button>
    <div class="period-label">${esc(D.periodLabel(key, sd()))}${isCur ? '' : ' <button class="link" data-act="period" data-n="0">today</button>'}</div>
    <button class="icon-btn" data-act="period" data-n="1" aria-label="Next month">›</button>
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
  const needsSetup = !S().incomes.length || !S().categories.some((c) => c.budget);

  const setup = needsSetup
    ? `<section class="card setup">
        <h2>Let's set up your budget</h2>
        <ol>
          <li class="${S().incomes.length ? 'done' : ''}">Add your monthly take-home pay</li>
          <li class="${S().bills.length ? 'done' : ''}">Add fixed bills (mortgage, car payment, insurance…)</li>
          <li class="${S().categories.some((c) => c.budget) ? 'done' : ''}">Give each spending category a monthly amount</li>
          <li class="${S().accounts.some((a) => a.type === 'credit') ? 'done' : ''}">Add your credit cards with statement &amp; due days</li>
        </ol>
        <a class="btn primary" href="#/settings">Go to Setup</a>
      </section>`
    : '';

  const up = isCur ? B.upcoming(S(), D.today(), 31) : [];
  const upcoming = up.length
    ? `<section class="card">
        <h2>Coming up <small>next 31 days · ${money(sum(up, (i) => i.amount))}</small></h2>
        <ul class="rows">${up
          .map(
            (i) => `<li class="row ${i.overdue ? 'overdue' : ''}">
              <div class="date-chip">${esc(D.short(i.date))}</div>
              <div class="grow"><div>${esc(i.label)}</div>
                <div class="sub">${i.overdue ? 'Overdue' : i.kind === 'card' ? (i.estimate ? 'Open cycle — so far' : 'Statement balance') : 'Bill'}</div></div>
              <div class="amt">${money(i.amount)}</div>
            </li>`,
          )
          .join('')}</ul>
      </section>`
    : '';

  const cats = ov.cats
    .map((c) => {
      const left = c.remaining;
      return `<li class="cat-row" data-act="cat-activity" data-id="${c.cat.id}">
        <div class="cat-top">
          <span class="dot" style="background:${esc(c.cat.color || '#888')}"></span>
          <span class="grow">${esc(c.cat.name)}${c.cat.rollover ? ' <span class="pill" title="Unspent money rolls over">rollover</span>' : ''}</span>
          <span class="amt ${left < 0 ? 'neg' : ''}">${left < 0 ? `${money(-left)} over` : `${money(left)} left`}</span>
        </div>
        ${bar(c.spent, c.available, c.cat.color)}
        <div class="sub">${money(c.spent)} of ${money(c.available)}${c.carry ? ` (${money(c.budget)} + ${money(c.carry)} rolled over)` : ''}</div>
      </li>`;
    })
    .join('');

  const bills = ov.bills.length
    ? `<section class="card">
        <h2>Fixed bills <small>${money(ov.billsPaid)} paid · ${money(ov.billsUnpaid)} to go</small></h2>
        <ul class="rows">${ov.bills
          .map(
            (b) => `<li class="row ${b.paid ? 'paid' : ''}">
              <button class="check ${b.paid ? 'on' : ''}" data-act="toggle-bill" data-id="${b.bill.id}" aria-label="${b.paid ? 'Mark unpaid' : 'Mark paid'}">${b.paid ? '✓' : ''}</button>
              <div class="grow"><div>${esc(b.bill.name)}</div>
                <div class="sub">${b.paid ? `Paid ${esc(D.short(b.paid.date))}${b.paid.accountId ? ` · ${esc(acctName(b.paid.accountId))}` : ''}` : `Due ${esc(D.short(b.due))}`}</div></div>
              <div class="amt">${money(b.paid ? b.paid.amount : b.bill.amount)}</div>
            </li>`,
          )
          .join('')}</ul>
      </section>`
    : '';

  view.innerHTML = `
    ${periodNav()}
    <section class="card hero">
      <div class="hero-label">Left to spend this month</div>
      <div class="hero-amt ${ov.leftToSpend < 0 ? 'neg' : ''}">${money(ov.leftToSpend)}</div>
      ${isCur && daysLeft > 0 ? `<div class="hero-sub">≈ ${money(Math.max(0, Math.floor(ov.leftToSpend / daysLeft)))}/day for ${daysLeft} more day${daysLeft === 1 ? '' : 's'}</div>` : ''}
      <div class="stats">
        <div><span>Income</span><b>${money(ov.income)}</b></div>
        <div><span>Bills</span><b>${money(ov.billsTotal)}</b></div>
        <div><span>Budgeted</span><b>${money(ov.budgetTotal)}</b></div>
        <div><span>${ov.unassigned < 0 ? 'Over-planned' : 'Unplanned'}</span><b class="${ov.unassigned < 0 ? 'neg' : ''}">${money(ov.unassigned)}</b></div>
      </div>
    </section>
    ${setup}
    ${upcoming}
    <section class="card">
      <h2>Spending <small>${money(ov.catSpent)} spent</small></h2>
      <ul class="cats">${cats || '<li class="empty">No categories yet.</li>'}</ul>
    </section>
    ${bills}
  `;
}

/* ---------- Add / edit a transaction ---------- */
function renderAdd(id) {
  const tx = id ? store.get('transactions', id) : null;
  if (id && !tx) return go('#/activity');
  const bill = tx?.billId ? store.get('bills', tx.billId) : null;
  const lastAcct = localStorage.getItem('budget-last-acct');
  const v = tx || { date: D.today(), accountId: S().accounts.some((a) => a.id === lastAcct) ? lastAcct : S().accounts[0]?.id, who: me() };
  const refund = tx && tx.amount < 0;
  const cats = B.categorySummaries(S(), D.periodKeyFor(v.date, sd()));

  view.innerHTML = `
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
                <span><i class="dot" style="background:${esc(c.cat.color || '#888')}"></i>${esc(c.cat.name)}<small class="${c.remaining < 0 ? 'neg' : ''}">${money(c.remaining)}</small></span></label>`,
            )
            .join('')}
        </fieldset>`
      }
      <div class="grid2">
        <label>Paid with
          <select name="accountId">${S().accounts.map((a) => `<option value="${a.id}" ${v.accountId === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}<option value="" ${!v.accountId ? 'selected' : ''}>Other / cash</option></select>
        </label>
        <label>Date <input type="date" name="date" value="${esc(v.date)}" required></label>
      </div>
      ${
        members().length > 1
          ? `<fieldset class="seg"><legend>Who</legend>${members()
              .map((m) => `<label><input type="radio" name="who" value="${esc(m)}" ${v.who === m ? 'checked' : ''}><span>${esc(m)}</span></label>`)
              .join('')}</fieldset>`
          : ''
      }
      <label>Note <input name="note" placeholder="Where / what (optional)" value="${esc(v.note || '')}"></label>
      ${bill ? '' : `<label class="checkbox"><input type="checkbox" name="refund" ${refund ? 'checked' : ''}> This is a refund / return</label>`}
      <div class="actions">
        ${tx ? '<button type="button" class="btn danger" data-act="delete-tx">Delete</button>' : ''}
        <span class="grow"></span>
        <button type="button" class="btn" data-act="back">Cancel</button>
        <button type="submit" class="btn primary">Save</button>
      </div>
    </form>`;

  const form = document.getElementById('txform');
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
      const c = B.categorySummaries(S(), D.periodKeyFor(rec.date, sd())).find((x) => x.cat.id === rec.categoryId);
      toast(`Saved ${money(amount)} · ${c.cat.name}: ${c.remaining < 0 ? `${money(-c.remaining)} over` : `${money(c.remaining)} left`}`);
    } else toast('Saved');
    history.length > 1 && tx ? history.back() : go('#/');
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
  const { start, end } = D.periodRange(key, sd());
  const f = ui.filter;
  const list = S()
    .transactions.filter((t) => (t.billId ? t.billPeriod === key : t.date >= start && t.date <= end))
    .filter((t) => (!f.cat || (f.cat === 'bills' ? t.billId : t.categoryId === f.cat)) && (!f.acct || (t.accountId || 'none') === f.acct) && (!f.who || t.who === f.who))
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
      <select data-filter="cat">${opt('', 'All categories', f.cat)}${opt('bills', 'Fixed bills', f.cat)}${S().categories.map((c) => opt(c.id, c.name, f.cat)).join('')}</select>
      <select data-filter="acct">${opt('', 'All cards', f.acct)}${S().accounts.map((a) => opt(a.id, a.name, f.acct)).join('')}${opt('none', 'Other / cash', f.acct)}</select>
      ${members().length > 1 ? `<select data-filter="who">${opt('', 'Everyone', f.who)}${members().map((m) => opt(m, m, f.who)).join('')}</select>` : ''}
    </div>
    <section class="card">
      <h2>${list.length} transaction${list.length === 1 ? '' : 's'} <small>${money(sum(list, (t) => t.amount))}</small></h2>
      ${
        list.length
          ? [...groups]
              .map(
                ([date, txs]) => `<div class="day-head">${esc(D.weekday(date))}</div><ul class="rows">${txs
                  .map((t) => {
                    const cat = t.billId ? null : store.get('categories', t.categoryId);
                    const title = t.billId ? store.get('bills', t.billId)?.name || 'Bill' : t.note || cat?.name || 'Spending';
                    const subParts = [t.billId ? 'Fixed bill' : t.note ? cat?.name || '' : '', acctName(t.accountId), members().length > 1 ? t.who : ''].filter(Boolean);
                    return `<li class="row tap" data-act="edit-tx" data-id="${t.id}">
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

/* ---------- Cards ---------- */
function renderCards() {
  const t = D.today();
  const credit = S().accounts.filter((a) => a.type === 'credit');
  const other = S().accounts.filter((a) => a.type !== 'credit');
  const key = currentPeriod();
  const { start, end } = D.periodRange(key, sd());

  const creditHtml = credit
    .map((a) => {
      const info = B.cardInfo(S(), a, t);
      const L = info.last;
      const C = info.current;
      return `<section class="card">
        <h2>${esc(a.name)} <button class="link" data-act="edit-account" data-id="${a.id}">edit</button></h2>
        <div class="stmt ${L.paid ? 'paid' : ''}">
          <div class="grow">
            <div class="sub">Last statement · ${esc(D.short(L.start))} – ${esc(D.short(L.close))}</div>
            <div class="big">${money(L.total)}</div>
            <div class="sub ${!L.paid && L.due < t && L.total > 0 ? 'neg' : ''}">${L.paid ? `Paid ✓` : `Due ${esc(D.short(L.due))}${L.due < t && L.total > 0 ? ' — past due?' : ` · in ${D.daysBetween(t, L.due)} days`}`}</div>
          </div>
          <button class="btn ${L.paid ? '' : 'primary'}" data-act="toggle-stmt" data-id="${a.id}" data-close="${L.close}" data-amount="${L.total}">${L.paid ? 'Undo' : 'Mark paid'}</button>
        </div>
        <div class="stmt">
          <div class="grow">
            <div class="sub">Current cycle · ${esc(D.short(C.start))} – ${esc(D.short(C.close))} (closes in ${D.daysBetween(t, C.close)} days)</div>
            <div class="big">${money(C.total)} <small>so far</small></div>
            <div class="sub">Will be due ${esc(D.short(C.due))}</div>
          </div>
        </div>
      </section>`;
    })
    .join('');

  const otherHtml = other.length
    ? `<section class="card"><h2>Other accounts <small>this budget month</small></h2><ul class="rows">${other
        .map(
          (a) => `<li class="row tap" data-act="edit-account" data-id="${a.id}"><div class="grow"><div>${esc(a.name)}</div><div class="sub">${a.type === 'cash' ? 'Cash' : 'Debit / checking'}</div></div>
          <div class="amt">${money(sum(S().transactions.filter((x) => x.accountId === a.id && (x.billId ? x.billPeriod === key : x.date >= start && x.date <= end)), (x) => x.amount))}</div></li>`,
        )
        .join('')}</ul></section>`
    : '';

  view.innerHTML = `
    <p class="intro">Your <b>budget</b> counts spending by the day you buy something. This page shows what each card's <b>bill</b> will be, based on its own statement dates.</p>
    ${creditHtml || '<section class="card"><p class="empty">No credit cards yet.</p></section>'}
    ${otherHtml}
    <button class="btn wide" data-act="add-account">+ Add a card or account</button>`;
}

/* ---------- Settings ---------- */
function listSection(title, hint, items, addAct, addLabel) {
  return `<section class="card">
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
    .map((i) => `<li class="row tap" data-act="edit-income" data-id="${i.id}"><div class="grow">${esc(i.name)}</div><div class="amt">${money(i.amount)}</div></li>`)
    .join('');
  const bills = s.bills
    .slice()
    .sort((a, b) => a.dueDay - b.dueDay)
    .map((b) => `<li class="row tap" data-act="edit-bill" data-id="${b.id}"><div class="grow"><div>${esc(b.name)}</div><div class="sub">Due on the ${ordinal(b.dueDay)}${b.accountId ? ` · ${esc(acctName(b.accountId))}` : ''}</div></div><div class="amt">${money(b.amount)}</div></li>`)
    .join('');
  const cats = B.categorySummaries(s, currentPeriod())
    .map(
      ({ cat }) => `<li class="row tap" data-act="edit-category" data-id="${cat.id}"><span class="dot" style="background:${esc(cat.color || '#888')}"></span><div class="grow"><div>${esc(cat.name)}</div><div class="sub">${cat.rollover ? 'Unspent money rolls over' : 'Resets every month'}</div></div><div class="amt">${money(cat.budget)}</div></li>`,
    )
    .join('');
  const accts = s.accounts
    .map(
      (a) => `<li class="row tap" data-act="edit-account" data-id="${a.id}"><div class="grow"><div>${esc(a.name)}</div><div class="sub">${a.type === 'credit' ? `Credit · closes on the ${ordinal(a.closingDay)}, due the ${ordinal(a.dueDay)}` : a.type === 'cash' ? 'Cash' : 'Debit / checking'}</div></div></li>`,
    )
    .join('');
  const totals = B.overview(s, currentPeriod());

  let sync;
  if (!st.configured) {
    sync = `<p class="hint">Right now your data lives only on this device. To share one budget between two phones, connect a free Firebase project (one-time, ~10 minutes — steps are in the README), then paste its config here.</p>
      <textarea id="fbcfg" rows="5" placeholder="const firebaseConfig = { apiKey: ..., authDomain: ..., projectId: ... }"></textarea>
      <button class="btn primary wide" data-act="save-config">Connect Firebase</button>`;
  } else if (st.error && !st.ready) {
    sync = `<p class="neg">${esc(st.error)}</p><button class="btn wide" data-act="clear-config">Remove Firebase config</button>`;
  } else if (!st.ready) {
    sync = '<p class="hint">Connecting…</p>';
  } else if (!st.user) {
    sync = `<p class="hint">Sign in with Google so the app knows it's you.</p><button class="btn primary wide" data-act="sign-in">Sign in with Google</button>
      <button class="btn wide" data-act="clear-config">Remove Firebase config</button>`;
  } else if (!st.householdId) {
    sync = `<p class="hint">Signed in as <b>${esc(st.user.email)}</b>.</p>
      <p class="hint"><b>First person:</b> create the household. Everything on this device gets uploaded.</p>
      <button class="btn primary wide" data-act="create-household">Create household</button>
      <p class="hint"><b>Second person:</b> enter the code from your partner's phone. (They need to add your email first.) This replaces the data on this device.</p>
      <div class="inline"><input id="hhcode" placeholder="Household code" autocapitalize="characters"><button class="btn" data-act="join-household">Join</button></div>
      <button class="btn wide" data-act="sign-out">Sign out</button>`;
  } else {
    sync = `<p class="ok">✓ Syncing as <b>${esc(st.user.email)}</b></p>
      ${st.error ? `<p class="neg">${esc(st.error)}</p>` : ''}
      <p class="hint">Household code: <b class="code">${esc(st.householdId)}</b></p>
      <div class="sub">Who can access it:</div>
      <ul class="rows">${st.members.map((m) => `<li class="row"><div class="grow">${esc(m)}</div>${m !== st.user.email ? `<button class="link" data-act="remove-member" data-email="${esc(m)}">remove</button>` : ''}</li>`).join('')}</ul>
      <div class="inline"><input id="newmember" type="email" placeholder="Partner's Google email"><button class="btn" data-act="add-member">Add</button></div>
      <div class="inline"><button class="btn" data-act="leave-household">Stop syncing on this device</button></div>`;
  }

  view.innerHTML = `
    <section class="card">
      <h2>Household</h2>
      <div class="grid2">
        <label>Person 1 <input data-setting="member0" value="${esc(s.settings.members[0] || '')}"></label>
        <label>Person 2 <input data-setting="member1" value="${esc(s.settings.members[1] || '')}"></label>
      </div>
      <label>On this phone, I am
        <select data-setting="me">${members().map((m) => `<option ${me() === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select>
      </label>
      <label>Budget month starts on day
        <input type="number" min="1" max="28" data-setting="monthStartDay" value="${s.settings.monthStartDay || 1}">
      </label>
      <p class="hint">Use 1 for calendar months, or your payday (e.g. 15) to budget paycheck to paycheck.</p>
    </section>
    <section class="card plan">
      <h2>Monthly plan</h2>
      <div class="plan-row"><span>Take-home income</span><b>${money(totals.income)}</b></div>
      <div class="plan-row"><span>− Fixed bills</span><b>${money(sum(s.bills, (b) => b.amount))}</b></div>
      <div class="plan-row"><span>− Spending categories</span><b>${money(totals.budgetTotal)}</b></div>
      <div class="plan-row total"><span>= Not planned yet</span><b class="${totals.income - sum(s.bills, (b) => b.amount) - totals.budgetTotal < 0 ? 'neg' : ''}">${money(totals.income - sum(s.bills, (b) => b.amount) - totals.budgetTotal)}</b></div>
      <p class="hint">Aim for $0 here: give every dollar a job — even if that job is a "Savings" category.</p>
    </section>
    ${listSection('Income', 'Monthly take-home pay (after taxes). Add each paycheck source.', income, 'add-income', 'Add income')}
    ${listSection('Fixed bills', 'Same-every-month payments: mortgage, car, insurance, phone, subscriptions. They are set aside before anything else. Tick them off on the Home screen when paid.', bills, 'add-bill', 'Add bill')}
    ${listSection('Spending categories', 'Money you spend a little at a time. Turn on <b>rollover</b> for things that are lumpy (gifts, clothes, car repairs) so quiet months save up for big ones.', cats, 'add-category', 'Add category')}
    ${listSection('Cards & accounts', 'For credit cards, enter the day the statement closes and the day the payment is due — the Cards tab uses them to show each bill.', accts, 'add-account', 'Add card or account')}
    <section class="card"><h2>Sync between phones</h2>${sync}</section>
    <section class="card">
      <h2>Backup</h2>
      <div class="inline">
        <button class="btn" data-act="export-json">Download backup</button>
        <button class="btn" data-act="export-csv">Export CSV</button>
        <label class="btn">Restore backup<input type="file" accept=".json,application/json" id="importfile" hidden></label>
      </div>
      <button class="btn danger wide" data-act="reset">Erase all data</button>
    </section>
    <p class="footer-note">Budget App · data saved ${st.householdId ? 'to your shared household' : 'on this device'}</p>`;

  view.querySelectorAll('[data-setting]').forEach((el) => el.addEventListener('change', () => onSetting(el)));
  document.getElementById('importfile').addEventListener('change', importBackup);
}

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function onSetting(el) {
  const k = el.dataset.setting;
  const s = S().settings;
  if (k === 'me') {
    localStorage.setItem('budget-me', el.value);
    return toast(`Got it — new spending defaults to ${el.value}`);
  }
  if (k === 'member0' || k === 'member1') {
    const ms = [...s.members];
    const i = k === 'member0' ? 0 : 1;
    const old = ms[i];
    ms[i] = el.value.trim();
    store.setSettings({ members: ms });
    if (old && me() === old) localStorage.setItem('budget-me', ms[i]);
    // keep "who" on old transactions in step with the rename
    if (old && ms[i] && old !== ms[i]) for (const t of S().transactions.filter((x) => x.who === old)) store.put('transactions', { ...t, who: ms[i] });
  }
  if (k === 'monthStartDay') {
    const n = Math.min(28, Math.max(1, parseInt(el.value, 10) || 1));
    store.setSettings({ monthStartDay: n });
    ui.period = null;
  }
}

/* ---------- Generic dialog form ---------- */
function fieldHtml(f, val) {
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
      return `<label for="${id}">${f.label}<input id="${id}" name="${f.name}" type="date" value="${esc(val || '')}"></label>`;
    default:
      return `<label for="${id}">${f.label}<input id="${id}" name="${f.name}" value="${esc(val ?? '')}" ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''}>${hint}</label>`;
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
    if (!confirm(`Delete "${values.name || 'this'}"?`)) return;
    onDelete();
    close();
    render();
  });
  dlg.showModal();
  form.querySelector('input,select')?.focus();
}

const dayErr = (n, label) => (!n || n < 1 || n > 31 ? `${label} must be a day from 1 to 31.` : null);

function editIncome(id) {
  const rec = id ? store.get('incomes', id) : null;
  openForm({
    title: rec ? 'Edit income' : 'Add income',
    values: rec || {},
    fields: [
      { name: 'name', label: 'Name', placeholder: 'e.g. My paycheck' },
      { name: 'amount', label: 'Take-home per month', type: 'money', hint: 'Paid every 2 weeks? Multiply one check by 26 and divide by 12.' },
    ],
    onSave: (v) => {
      if (!v.name) return 'Give it a name.';
      if (v.amount === null || v.amount < 0) return 'Enter an amount.';
      store.put('incomes', { ...(rec || {}), ...v });
    },
    onDelete: rec && (() => store.remove('incomes', rec.id)),
  });
}

function editBill(id) {
  const rec = id ? store.get('bills', id) : null;
  openForm({
    title: rec ? 'Edit bill' : 'Add fixed bill',
    values: rec || { dueDay: 1 },
    fields: [
      { name: 'name', label: 'Name', placeholder: 'e.g. Mortgage' },
      { name: 'amount', label: 'Amount each month', type: 'money', hint: 'Varies a little (like electric)? Use a typical amount — you can enter the real one when you mark it paid.' },
      { name: 'dueDay', label: 'Due on day of month', type: 'int', min: 1, max: 31 },
      { name: 'accountId', label: 'Usually paid from', type: 'select', options: [{ value: '', label: '—' }, ...S().accounts.map((a) => ({ value: a.id, label: a.name }))] },
    ],
    onSave: (v) => {
      if (!v.name) return 'Give it a name.';
      if (v.amount === null || v.amount < 0) return 'Enter an amount.';
      const e = dayErr(v.dueDay, 'Due day');
      if (e) return e;
      store.put('bills', { ...(rec || { startPeriod: currentPeriod() }), ...v, accountId: v.accountId || null });
    },
    onDelete:
      rec &&
      (() => {
        store.remove('bills', rec.id);
      }),
  });
}

function editCategory(id) {
  const rec = id ? store.get('categories', id) : null;
  openForm({
    title: rec ? 'Edit category' : 'Add category',
    values: rec || { color: '#2563eb' },
    fields: [
      { name: 'name', label: 'Name' },
      { name: 'budget', label: 'Monthly amount', type: 'money' },
      { name: 'rollover', label: 'Roll unspent money (or overspending) into next month', type: 'checkbox' },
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

function toggleBill(billId) {
  const key = period();
  const st = B.billStatus(S(), key).find((b) => b.bill.id === billId);
  if (!st) return;
  if (st.paid) {
    if (confirm(`Mark ${st.bill.name} as not paid?`)) store.remove('transactions', st.paid.id);
    return;
  }
  const t = D.today();
  const { start, end } = D.periodRange(key, sd());
  openForm({
    title: `Pay ${st.bill.name}`,
    saveLabel: 'Mark paid',
    values: { amount: st.bill.amount, date: t >= start && t <= end ? t : st.due, accountId: st.bill.accountId || '' },
    fields: [
      { name: 'amount', label: 'Amount paid', type: 'money' },
      { name: 'date', label: 'Date paid', type: 'date' },
      { name: 'accountId', label: 'Paid from', type: 'select', options: [{ value: '', label: 'Other / bank transfer' }, ...S().accounts.map((a) => ({ value: a.id, label: a.name }))] },
    ],
    onSave: (v) => {
      if (v.amount === null || v.amount < 0) return 'Enter the amount.';
      if (!v.date) return 'Enter the date.';
      store.put('transactions', { billId, billPeriod: key, categoryId: null, amount: v.amount, date: v.date, accountId: v.accountId || null, who: me(), note: '', createdAt: Date.now() });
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
        if (ui.period === currentPeriod()) ui.period = null;
        return render();
      }
      case 'back': return history.length > 1 ? history.back() : go('#/');
      case 'cat-activity': ui.filter = { cat: id, acct: '', who: '' }; return go('#/activity');
      case 'edit-tx': return go(`#/edit/${id}`);
      case 'toggle-bill': return toggleBill(id);
      case 'toggle-stmt': {
        const pid = B.stmtPaidId(id, el.dataset.close);
        if (store.get('stmtPaid', pid)) store.remove('stmtPaid', pid);
        else store.put('stmtPaid', { id: pid, accountId: id, close: el.dataset.close, amount: Number(el.dataset.amount) });
        return;
      }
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
        Sync.saveConfig(document.getElementById('fbcfg').value);
        return location.reload();
      case 'clear-config':
        if (confirm('Disconnect Firebase on this device?')) { Sync.clearConfig(); location.reload(); }
        return;
      case 'sign-in': return await Sync.signIn();
      case 'sign-out': return await Sync.signOut();
      case 'create-household':
        el.disabled = true;
        await Sync.createHousehold();
        return toast('Household created — now add your partner\'s email');
      case 'join-household':
        if (!confirm('Joining replaces the data on this device with the shared household. Continue?')) return;
        await Sync.joinHousehold(document.getElementById('hhcode').value);
        return toast('Joined! You\'re now sharing a budget.');
      case 'add-member':
        await Sync.addMember(document.getElementById('newmember').value);
        return toast('Added. They can now join with the household code.');
      case 'remove-member':
        if (confirm(`Remove ${el.dataset.email}?`)) await Sync.removeMember(el.dataset.email);
        return;
      case 'leave-household':
        if (confirm('Stop syncing on this device? Your data stays here as a copy.')) Sync.leaveHousehold();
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
  document.querySelectorAll('.tabbar a').forEach((a) => a.classList.toggle('active', a.dataset.route === r.name || (r.name === 'edit' && a.dataset.route === 'add')));
  const titles = { home: 'Budget', add: 'Add', edit: 'Edit', activity: 'Activity', cards: 'Cards', settings: 'Setup' };
  document.getElementById('title').textContent = titles[r.name] || 'Budget';
  document.getElementById('sync-dot').className = Sync.status.householdId ? 'on' : Sync.status.configured ? 'pending' : '';
  if (r.name === 'add') renderAdd();
  else if (r.name === 'edit') renderAdd(r.id);
  else if (r.name === 'activity') renderActivity();
  else if (r.name === 'cards') renderCards();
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

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// exposed for debugging in the browser console
window.budget = { store, B, D, uid };
