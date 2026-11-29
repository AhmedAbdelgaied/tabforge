/* x.com / twitter.com only.
   1) Inline player: a click on a tweet's video toggles play/pause in place instead of opening the full-screen "reels" viewer.
   2) Default resolution: HLS master playlists from video.twimg.com are rewritten to a single variant.
   Selectors on X change often; enable "debug" in settings to log what a click hits. */
(() => {
  if (window.__tfX) return;
  let cfg = null, ready; const waitCfg = new Promise((r) => (ready = r));
  const wait = () => Promise.race([waitCfg, new Promise((r) => setTimeout(r, 1500))]);
  const target = () => { const q = cfg && cfg.x && cfg.x.quality; return q && q !== 'auto' ? +q : 0; };
  const log = (...a) => { if (cfg && cfg.x && cfg.x.debug) console.log('[TabForge/X]', ...a); };
  const isM3u8 = (u) => /^https?:\/\/video\.twimg\.com\/.*\.m3u8(\?|$)/i.test(String(u));

  /** Keep only the variant whose short side is the largest <= t (or the smallest if none fits). Audio renditions untouched. */
  function filterMaster(text, t) {
    if (!t || typeof text !== 'string' || !/^#EXTM3U/.test(text) || !/#EXT-X-STREAM-INF/.test(text)) return text;
    const lines = text.split(/\r?\n/); const vars = [];
    lines.forEach((l, i) => {
      if (!l.startsWith('#EXT-X-STREAM-INF')) return;
      let u = i + 1; while (u < lines.length && (lines[u] === '' || lines[u].startsWith('#'))) u++;
      const m = /RESOLUTION=(\d+)x(\d+)/.exec(l); const bw = +((/BANDWIDTH=(\d+)/.exec(l) || [])[1] || 0);
      vars.push({ i, u, p: m ? Math.min(+m[1], +m[2]) : 0, bw });
    });
    if (vars.length < 2) return text;
    const fit = vars.filter((v) => v.p && v.p <= t).sort((a, b) => b.p - a.p || b.bw - a.bw)[0];
    const pick = fit || vars.slice().sort((a, b) => a.p - b.p || a.bw - b.bw)[0];
    const drop = new Set(); for (const v of vars) if (v !== pick) { drop.add(v.i); drop.add(v.u); }
    return lines.filter((_, i) => !drop.has(i)).join('\n');
  }

  const NF = window.fetch;
  if (NF) window.fetch = function fetch(input) {
    const u = typeof input === 'string' ? input : (input && input.url) || '';
    if (!isM3u8(u)) return NF.apply(this, arguments);
    const args = arguments;
    return wait().then(() => NF.apply(this, args)).then(async (r) => {
      const t = target(); if (!t) return r;
      const body = await r.clone().text(); const out = filterMaster(body, t); if (out === body) return r;
      log('master playlist filtered to <=' + t + 'p', u); return new Response(out, { status: r.status, statusText: r.statusText, headers: r.headers });
    });
  };
  const XP = XMLHttpRequest.prototype, xo = XP.open, xs = XP.send;
  const dT = Object.getOwnPropertyDescriptor(XP, 'responseText'), dR = Object.getOwnPropertyDescriptor(XP, 'response');
  XP.open = function open(m, u) {
    if (isM3u8(u)) {
      this.__tfm = true;
      Object.defineProperty(this, 'responseText', { configurable: true, get() { return filterMaster(dT.get.call(this), target()); } });
      Object.defineProperty(this, 'response', { configurable: true, get() {
        const v = dR.get.call(this);
        if (typeof v === 'string') return filterMaster(v, target());
        if (v instanceof ArrayBuffer && target()) { const t = new TextDecoder().decode(v), o = filterMaster(t, target()); return o === t ? v : new TextEncoder().encode(o).buffer; }
        return v;
      } });
    }
    return xo.apply(this, arguments);
  };
  XP.send = function send() { if (this.__tfm && !cfg) { const a = arguments; wait().then(() => xs.apply(this, a)); return; } return xs.apply(this, arguments); };

  /* Tweet/video catalogue from X's own API responses (used by the downloader; no extra requests are made). */
  const CAT = new Map();
  function catalog(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(catalog); return; }
    const media = node.legacy && node.legacy.extended_entities && node.legacy.extended_entities.media;
    if (typeof node.rest_id === 'string' && Array.isArray(media)) {
      const videos = media.filter((m) => m.video_info).map((m) => ({ id: m.id_str, duration: m.video_info.duration_millis || 0, thumb: m.media_url_https, variants: (m.video_info.variants || []).map((v) => ({ url: v.url, type: v.content_type, bitrate: v.bitrate || 0 })) }));
      if (videos.length) {
        const u = node.core && node.core.user_results && node.core.user_results.result;
        CAT.delete(node.rest_id); CAT.set(node.rest_id, { tweetId: node.rest_id, user: (u && ((u.core && u.core.screen_name) || (u.legacy && u.legacy.screen_name))) || '', text: String(node.legacy.full_text || '').slice(0, 160), videos, at: Date.now() });
        if (CAT.size > 300) CAT.delete(CAT.keys().next().value);
      }
    }
    for (const k in node) { const v = node[k]; if (v && typeof v === 'object') catalog(v); }
  }
  const isApi = (u) => /\/i\/api\/(graphql|2|1\.1)\//.test(String(u));
  const readText = (t) => { if (typeof t === 'string' && t.includes('"video_info"')) { try { catalog(JSON.parse(t)); } catch { /* */ } } };
  { const f2 = window.fetch; window.fetch = function fetch(input) { const u = typeof input === 'string' ? input : (input && input.url) || ''; const p = f2.apply(this, arguments); if (isApi(u)) p.then((r) => r.clone().text().then(readText)).catch(() => {}); return p; }; }
  { const o2 = XP.open; XP.open = function open(m, u) { if (isApi(u)) this.addEventListener('load', () => { try { if (!this.responseType || this.responseType === 'text') readText(this.responseText); } catch { /* */ } }); return o2.apply(this, arguments); }; }

  /* Inline player ------------------------------------------------------------------
     A click is classified by what is under the pointer (not by the event target): X puts overlays/links above the <video>.
     Controls (small buttons/sliders over the player) keep working; anything else is "the video surface": we stop the event so X
     cannot open its full-screen viewer, and toggle playback in place. */
  const CTRL = 'button,[role="button"],[role="slider"],[role="menuitem"],[role="switch"],input,select,[data-testid*="volume" i],[data-testid*="control" i]';
  const area = (e) => { const r = e.getBoundingClientRect(); return r.width * r.height; };
  const pt = (e) => { const t = (e.changedTouches && e.changedTouches[0]) || e; return [t.clientX, t.clientY]; };
  function videoAt(x, y) {
    for (const v of document.querySelectorAll('article video, [data-testid="videoPlayer"] video, [data-testid="videoComponent"] video')) {
      const r = v.getBoundingClientRect();
      if (r.width && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return v;
    }
    return null;
  }
  function isControl(v, x, y) {
    const box = v.closest('[data-testid="videoPlayer"],[data-testid="videoComponent"]') || v.parentElement; const ba = area(box) || 1;
    for (const el of document.elementsFromPoint(x, y)) {
      if (el === v) break;
      if (!box.contains(el) || el === box) continue; // overlays outside the player box are treated as the surface
      if (el.matches(CTRL) && area(el) < 0.6 * ba) return true;
    }
    return false;
  }
  let guardUntil = 0, urlAtClick = '';
  function onPointer(e) {
    const c = cfg && cfg.x; if (!c || !c.inline || !e.isTrusted) return;
    if ((e.type === 'click' || e.type === 'auxclick') && e.button > 0) return;
    const [x, y] = pt(e); if (typeof x !== 'number') return;
    const v = videoAt(x, y); if (!v) return;
    const ctl = isControl(v, x, y);
    if (e.type === 'click') log('click on video', 'control=' + ctl, 'stack=' + document.elementsFromPoint(x, y).slice(0, 6).map((n) => n.tagName + (n.getAttribute('data-testid') ? '[' + n.getAttribute('data-testid') + ']' : '')).join('>'));
    if (ctl) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.type === 'click') { if (v.paused) v.play().catch(() => {}); else v.pause(); guardUntil = Date.now() + 2500; urlAtClick = location.href; }
  }
  for (const t of ['click', 'dblclick', 'auxclick', 'pointerup', 'mouseup', 'touchend']) window.addEventListener(t, onPointer, true);

  /* Safety net: if X still manages to mount a full-viewport viewer right after one of our clicks, hide it and go back. */
  const viewer = (el) => {
    if (!el || el.nodeType !== 1 || el.hasAttribute('data-tf-hidden')) return false;
    const r = el.getBoundingClientRect(); if (r.width < innerWidth * 0.9 || r.height < innerHeight * 0.9) return false;
    const p = getComputedStyle(el).position; return (p === 'fixed' || p === 'absolute') && !!el.querySelector('video');
  };
  new MutationObserver((recs) => {
    if (!(cfg && cfg.x && cfg.x.guard !== false) || Date.now() > guardUntil) return;
    for (const r of recs) for (const n of r.addedNodes) {
      let el = n; for (let i = 0; i < 4 && el; i++, el = el.parentElement) {
        if (!viewer(el)) continue;
        log('viewer overlay detected - hiding it', el.tagName, el.getAttribute('data-testid') || '');
        el.setAttribute('data-tf-hidden', '1'); el.style.setProperty('display', 'none', 'important');
        el.querySelectorAll('video').forEach((v) => { try { v.pause(); } catch { /* */ } });
        if (location.href !== urlAtClick) { guardUntil = 0; history.back(); }
        return;
      }
    }
  }).observe(document, { childList: true, subtree: true });

  window.addEventListener('__tf_cfg', (e) => { try { cfg = JSON.parse(e.detail); } catch { cfg = {}; } ready(); log('config', cfg.x); });
  Object.defineProperty(window, '__tfX', { value: { filterMaster, catalog: () => [...CAT.values()] } });
  window.dispatchEvent(new Event('__tf_ready'));
})();
