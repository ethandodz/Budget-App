// Money is stored as whole cents (integers) everywhere to avoid float drift.

export function uid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

export function money(cents, { sign = false } = {}) {
  const n = Math.abs(cents || 0) / 100;
  const s = n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (cents < 0) return `-$${s}`;
  return `${sign && cents > 0 ? '+' : ''}$${s}`;
}

// "$1,234.5" -> 123450. Returns null when not a number.
export function parseMoney(text) {
  if (text === null || text === undefined) return null;
  const cleaned = String(text).replace(/[$,\s]/g, '');
  if (cleaned === '' || !/^-?\d*\.?\d*$/.test(cleaned) || cleaned === '.' || cleaned === '-') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

export const centsToInput = (cents) => (cents === null || cents === undefined ? '' : (cents / 100).toFixed(2));

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export const sum = (arr, f) => arr.reduce((a, x) => a + (f(x) || 0), 0);
