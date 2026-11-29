export const isHttp = (u) => /^https?:\/\//i.test(u || '');
export const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ''; } };
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const PARKED = () => chrome.runtime.getURL('src/pages/parked.html');
export const isParked = (u) => !!u && u.startsWith(PARKED());

/** Parked (suspended/unloaded) placeholder URL. All state lives in the hash, so nothing is ever sent anywhere. */
export function parkedUrl({ url, title = '', y = 0, lazy = false, manual = false }) {
  const p = new URLSearchParams();
  p.set('u', url);
  if (title) p.set('t', title.slice(0, 200));
  if (y) p.set('y', String(Math.round(y)));
  if (lazy) p.set('l', '1');
  if (manual) p.set('m', '1');
  p.set('at', String(Date.now()));
  return PARKED() + '#' + p.toString();
}
export function parseParked(u) {
  const p = new URLSearchParams((u || '').split('#')[1] || '');
  return { url: p.get('u') || '', title: p.get('t') || '', y: +p.get('y') || 0, lazy: p.get('l') === '1', manual: p.get('m') === '1', at: +p.get('at') || 0 };
}
/** Chrome's local favicon cache (needs "favicon" permission) - no network request to the site. */
export const faviconUrl = (pageUrl, size = 32) =>
  `${chrome.runtime.getURL('/_favicon/')}?pageUrl=${encodeURIComponent(pageUrl || 'about:blank')}&size=${size}`;
export const pad = (n) => String(n).padStart(2, '0');
export const fmtDate = (ts) => { if (!ts) return '-'; const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const fmtDur = (ms) => { const s = Math.round((ms || 0) / 1000); if (s < 60) return s + 's'; const m = Math.floor(s / 60); if (m < 60) return m + 'm ' + (s % 60) + 's'; const h = Math.floor(m / 60); return h + 'h ' + (m % 60) + 'm'; };
export const fmtMB = (b) => (b == null ? '-' : (b / 1048576 >= 100 ? Math.round(b / 1048576) : (b / 1048576).toFixed(1)) + ' MB');
export const fmtAgo = (ts) => { if (!ts) return '-'; const s = Math.max(0, Math.round((Date.now() - ts) / 1000)); if (s < 60) return 'now'; const m = Math.round(s / 60); if (m < 60) return m + ' min'; const h = Math.round(m / 60); if (h < 48) return h + ' h'; return Math.round(h / 24) + ' d'; };
