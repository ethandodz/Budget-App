// The "money over time" line graph: a running total that starts at $0.
// Plain SVG, no library. Above $0 is green, below is red (the $0 line and
// the +/− signs carry the same meaning for anyone who can't tell the colors
// apart). Dotted = estimate for the rest of the month.
import * as D from './dates.js';
import { money } from './util.js';

const NS = 'http://www.w3.org/2000/svg';
const el = (name, attrs = {}, parent) => {
  const n = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
};

// ~4 round-number gridlines that always include $0
function ticks(lo, hi) {
  const span = Math.max(hi - lo, 1000);
  const raw = span / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw);
  const a = Math.floor(lo / step) * step;
  const b = Math.ceil(hi / step) * step;
  const out = [];
  for (let v = a; v <= b + 1; v += step) out.push(Math.round(v));
  return out;
}

const short$ = (cents) => {
  const d = Math.abs(cents) / 100;
  const s = d >= 1000 ? `$${(d / 1000).toFixed(d >= 10000 || d % 1000 === 0 ? 0 : 1)}k` : `$${Math.round(d)}`;
  return cents < 0 ? `−${s}` : s;
};
const signed = (cents) => (cents > 0 ? `+${money(cents)}` : cents < 0 ? `−${money(-cents)}` : money(0));

let uid = 0;

/* Draw into `box`. points: [{date,total,events}] (what happened), proj:
 * [{date,total,events,spending}] (estimate), markers: [{date,amount,note}]. */
export function drawTrend(box, { points, proj = [], markers = [] }) {
  box.innerHTML = '';
  box.classList.add('trend');
  const all = [...points.map((p) => ({ ...p, est: false })), ...proj.map((p) => ({ ...p, est: true }))];
  if (!all.length) return;
  const W = Math.max(280, box.clientWidth || 340);
  const H = 230;
  const m = { l: 46, r: 14, t: 14, b: 26 };
  const vals = all.map((p) => p.total);
  const tk = ticks(Math.min(0, ...vals), Math.max(0, ...vals));
  const lo = tk[0];
  const hi = tk[tk.length - 1];
  const n = all.length;
  const x = (i) => m.l + (n === 1 ? (W - m.l - m.r) / 2 : (i * (W - m.l - m.r)) / (n - 1));
  const y = (v) => m.t + ((hi - v) * (H - m.t - m.b)) / (hi - lo || 1);
  const id = `tr${++uid}`;

  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': 'Running total over time' }, box);
  const defs = el('defs', {}, svg);
  el('rect', { x: 0, y: 0, width: W, height: y(0) }, el('clipPath', { id: `${id}a` }, defs));
  el('rect', { x: 0, y: y(0), width: W, height: H }, el('clipPath', { id: `${id}b` }, defs));

  // gridlines + y labels
  for (const v of tk) {
    el('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: v === 0 ? 'tl-zero' : 'tl-grid' }, svg);
    el('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end', class: `tl-axis${v === 0 ? ' tl-axis0' : ''}` }, svg).textContent = short$(v);
  }
  // x labels: month starts for long spans, otherwise about weekly
  const span = n;
  const labelAt = [];
  all.forEach((p, i) => {
    const d = D.parse(p.date);
    if (span > 50 ? d.getDate() === 1 : span > 14 ? d.getDay() === 1 : i === 0 || i === n - 1 || i % Math.ceil(n / 4) === 0) labelAt.push(i);
  });
  let lastX = -99;
  for (const i of labelAt) {
    if (x(i) - lastX < 44 || x(i) > W - 18) continue;
    lastX = x(i);
    const d = D.parse(all[i].date);
    const t = span > 50 ? d.toLocaleDateString(undefined, { month: 'short' }) : D.short(all[i].date);
    el('text', { x: x(i), y: H - 8, 'text-anchor': i === 0 ? 'start' : 'middle', class: 'tl-axis' }, svg).textContent = t;
  }

  const line = (from, to) =>
    all
      .slice(from, to)
      .map((p, k) => `${k ? 'L' : 'M'}${x(from + k).toFixed(1)},${y(p.total).toFixed(1)}`)
      .join('');
  const area = (from, to) => `${line(from, to)}L${x(to - 1).toFixed(1)},${y(0)}L${x(from).toFixed(1)},${y(0)}Z`;
  const np = points.length;
  for (const [clip, cls] of [[`${id}a`, 'pos'], [`${id}b`, 'neg']]) {
    const g = el('g', { 'clip-path': `url(#${clip})` }, svg);
    if (np) {
      el('path', { d: area(0, np), class: `tl-area tl-${cls}` }, g);
      el('path', { d: line(0, np), class: `tl-line tl-${cls}` }, g);
    }
    if (proj.length) el('path', { d: line(Math.max(0, np - 1), n), class: `tl-line tl-est tl-${cls}` }, g);
  }
  // savings transfers: hollow rings on the line (not counted)
  const at = new Map(all.map((p, i) => [p.date, i]));
  for (const mk of markers) {
    const i = at.get(mk.date);
    if (i !== undefined) el('circle', { cx: x(i), cy: y(all[i].total), r: 4.5, class: 'tl-mark' }, svg);
  }
  // today's dot
  if (np) {
    const last = points[np - 1].total;
    el('circle', { cx: x(np - 1), cy: y(last), r: 4.5, class: `tl-dot tl-${last < 0 ? 'neg' : 'pos'}` }, svg);
  }

  // crosshair + tooltip
  const cross = el('line', { y1: m.t, y2: H - m.b, class: 'tl-cross', visibility: 'hidden' }, svg);
  const focus = el('circle', { r: 5, class: 'tl-focus', visibility: 'hidden' }, svg);
  const tip = document.createElement('div');
  tip.className = 'tl-tip';
  tip.hidden = true;
  box.appendChild(tip);
  const byDate = new Map();
  for (const mk of markers) (byDate.get(mk.date) || byDate.set(mk.date, []).get(mk.date)).push(mk);
  let cur = -1;
  const show = (i) => {
    cur = Math.max(0, Math.min(n - 1, i));
    const p = all[cur];
    cross.setAttribute('x1', x(cur));
    cross.setAttribute('x2', x(cur));
    focus.setAttribute('cx', x(cur));
    focus.setAttribute('cy', y(p.total));
    focus.setAttribute('class', `tl-focus tl-${p.total < 0 ? 'neg' : 'pos'}`);
    cross.setAttribute('visibility', 'visible');
    focus.setAttribute('visibility', 'visible');
    tip.replaceChildren();
    const head = document.createElement('div');
    head.className = 'tl-tip-head';
    head.textContent = `${D.weekday(p.date)}${p.est ? ' · estimate' : ''}`;
    const tot = document.createElement('div');
    tot.className = 'tl-tip-total';
    tot.textContent = signed(p.total);
    tip.append(head, tot);
    const rows = [...(p.events || []).map((e) => [e.label, e.amount])];
    if (p.est && p.spending) rows.push(['Spending budget (spread out)', -p.spending]);
    for (const mk of byDate.get(p.date) || []) rows.push([`Moved to savings${mk.note ? ` · ${mk.note}` : ''} (not counted)`, null, mk.amount]);
    for (const [label, amt, info] of rows.slice(0, 6)) {
      const r = document.createElement('div');
      r.className = 'tl-tip-row';
      const a = document.createElement('span');
      a.textContent = label;
      const b = document.createElement('b');
      b.textContent = amt === null ? money(info) : signed(amt);
      r.append(a, b);
      tip.appendChild(r);
    }
    if (rows.length > 6) {
      const more = document.createElement('div');
      more.className = 'tl-tip-row';
      more.textContent = `+${rows.length - 6} more`;
      tip.appendChild(more);
    }
    tip.hidden = false;
    const tw = tip.offsetWidth;
    tip.style.left = `${Math.min(Math.max(0, x(cur) - tw / 2), W - tw)}px`;
  };
  const hide = () => {
    cur = -1;
    tip.hidden = true;
    cross.setAttribute('visibility', 'hidden');
    focus.setAttribute('visibility', 'hidden');
  };
  const hit = el('rect', { x: m.l - 10, y: 0, width: W - m.l - m.r + 20, height: H, fill: 'transparent', class: 'tl-hit' }, svg);
  const nearest = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) * W) / r.width;
    return n === 1 ? 0 : Math.round(((px - m.l) * (n - 1)) / (W - m.l - m.r));
  };
  hit.addEventListener('pointermove', (ev) => show(nearest(ev)));
  hit.addEventListener('pointerdown', (ev) => show(nearest(ev)));
  hit.addEventListener('pointerleave', (ev) => ev.pointerType === 'mouse' && hide());
  box.tabIndex = 0;
  box.setAttribute('aria-label', 'Running total graph. Use the left and right arrow keys to move day by day.');
  box.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
      ev.preventDefault();
      show(cur < 0 ? np - 1 : cur + (ev.key === 'ArrowRight' ? 1 : -1));
    } else if (ev.key === 'Escape') hide();
  });
  box.addEventListener('blur', hide);
}

// Small line for the Home screen (no axes; the page has the full graph).
export function sparkline(points, proj = []) {
  const all = [...points, ...proj];
  if (all.length < 2) return '';
  const W = 120;
  const H = 40;
  const vals = all.map((p) => p.total);
  const lo = Math.min(0, ...vals);
  const hi = Math.max(0, ...vals);
  const x = (i) => (i * W) / (all.length - 1);
  const y = (v) => 3 + ((hi - v) * (H - 6)) / (hi - lo || 1);
  const path = (from, to) => all.slice(from, to).map((p, k) => `${k ? 'L' : 'M'}${x(from + k).toFixed(1)},${y(p.total).toFixed(1)}`).join('');
  const np = points.length;
  const id = `sp${++uid}`;
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">
    <defs><clipPath id="${id}a"><rect x="0" y="0" width="${W}" height="${y(0)}"/></clipPath><clipPath id="${id}b"><rect x="0" y="${y(0)}" width="${W}" height="${H}"/></clipPath></defs>
    <line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" class="tl-zero"/>
    ${['a', 'b']
      .map((c) => `<g clip-path="url(#${id}${c})">${np > 1 ? `<path d="${path(0, np)}" class="tl-line tl-${c === 'a' ? 'pos' : 'neg'}"/>` : ''}${proj.length ? `<path d="${path(Math.max(0, np - 1), all.length)}" class="tl-line tl-est tl-${c === 'a' ? 'pos' : 'neg'}"/>` : ''}</g>`)
      .join('')}
  </svg>`;
}
