const glob = (p, s) => new RegExp('^' + p.replace(/[.+^${}()|[\]\\?]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i').test(s);
/** Patterns: "example.com" (+subdomains) | "*.example.com" | "example.com/path/*" | "https://x.com/a*" */
export function matches(pattern, url) {
  pattern = (pattern || '').trim();
  if (!pattern) return false;
  let u; try { u = new URL(url); } catch { return false; }
  if (pattern.includes('://')) return glob(pattern, url);
  const i = pattern.indexOf('/');
  const hp = (i < 0 ? pattern : pattern.slice(0, i)).toLowerCase();
  const pp = i < 0 ? '' : pattern.slice(i);
  const host = u.hostname.toLowerCase();
  let ok;
  if (hp.startsWith('*.')) { const b = hp.slice(2); ok = host === b || host.endsWith('.' + b); }
  else if (hp.includes('*')) ok = glob(hp, host);
  else ok = host === hp || host.endsWith('.' + hp);
  if (!ok) return false;
  return !pp || glob(pp.endsWith('*') ? pp : pp + '*', u.pathname + u.search);
}
const score = (r) => r.pattern.length + (r.pattern.includes('/') ? 100 : 0);
const has = (v) => v !== '' && v != null;

/** Merge all matching rules (most specific wins per field). */
export function resolve(url, s) {
  const o = { exempt: false, blacklisted: false, lazy: 'default', suspendAfterMin: null, autoplay: null, strictDefer: null, preload: null, quality: null, network: null, thumbnails: null, matched: [] };
  const rs = (s.rules || []).filter((r) => r.enabled !== false && matches(r.pattern, url)).sort((a, b) => score(a) - score(b));
  for (const r of rs) {
    o.matched.push(r.id);
    if (r.mode === 'whitelist') o.exempt = true;
    if (r.mode === 'blacklist') { o.blacklisted = true; o.lazy = 'always'; o.suspendAfterMin = s.suspend.blacklistMin; o.network = 'aggressive'; }
    for (const f of ['lazy', 'suspendAfterMin', 'autoplay', 'strictDefer', 'preload', 'quality', 'network', 'thumbnails']) if (has(r[f])) o[f] = f === 'suspendAfterMin' ? +r[f] : r[f];
  }
  return o;
}
export function mediaPolicy(url, s) {
  const r = resolve(url, s);
  return {
    autoplay: r.autoplay ?? s.media.autoplay,
    preload: r.preload ?? s.media.preload,
    strictDefer: r.strictDefer != null ? r.strictDefer === 'on' : s.media.strictDefer,
    quality: r.quality ?? s.media.quality,
    exempt: r.exempt && r.autoplay == null
  };
}
