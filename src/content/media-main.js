/* Page-world media gate: no playback, preload or source loading until a trusted user gesture reaches that media element. */
(() => {
  if (window.__tfMedia) return; Object.defineProperty(window, '__tfMedia', { value: 1 });
  const P = HTMLMediaElement.prototype, EP = Element.prototype;
  const O = { play: P.play, load: P.load, setAttr: EP.setAttribute, Audio: window.Audio };
  const dSrc = Object.getOwnPropertyDescriptor(P, 'src'), dPre = Object.getOwnPropertyDescriptor(P, 'preload'), dAuto = Object.getOwnPropertyDescriptor(P, 'autoplay');
  let cfg = null; // null = policy not received yet (everything held back)
  const waiting = [], deferred = new Set(), deferredSrc = new WeakMap(), origPre = new WeakMap(), unlocked = new WeakSet();
  const off = () => !!cfg && (cfg.off || cfg.exempt);
  const allowed = (el) => cfg !== null && (off() || cfg.autoplay === 'allow' || unlocked.has(el));
  const deferOn = (el) => (cfg === null || (!off() && cfg.strictDefer)) && !allowed(el);
  const preOn = (el) => (cfg === null || (!off() && cfg.preload === 'none')) && !allowed(el);
  const block = () => new DOMException('Playback blocked until you interact with the media (TabForge)', 'NotAllowedError');

  let anyUnlocked = false; const holders = [];
  const VID_RE = /\.(m3u8|mpd|m4s|ts|mp4|m4v|webm|cmfv)(\?|#|$)|videoplayback|[?&]mime=video|\/range\/\d/i;
  const AUD_RE = /\.(mp3|aac|m4a|ogg|opus|cmfa)(\?|#|$)|[?&]mime=audio/i;
  /* Segment/manifest downloads are held too, because players may fetch before (or without) touching a <video> src. */
  let gateLocked = false; const gatePending = [];
  const wantLock = () => cfg !== null && !off() && !!cfg.strictDefer && cfg.autoplay !== 'allow';
  const ev = (n, d) => window.dispatchEvent(new CustomEvent(n, { detail: JSON.stringify(d || {}) }));
  function lockGate() { if (!gateLocked && wantLock()) { gateLocked = true; ev('__tf_gate', { locked: true }); } }
  function ackGate() { if (!gateLocked && !gatePending.length) return; gateLocked = false; gatePending.splice(0).forEach((f) => f()); }
  function unlockGate(fn) { if (!gateLocked) { fn(); return; } gatePending.push(fn); if (gatePending.length === 1) { ev('__tf_gate', { locked: false }); setTimeout(ackGate, 600); } }
  window.addEventListener('__tf_gate_ack', ackGate);
  const holdOn = (u) => { if (cfg !== null && !gateLocked && (off() || !cfg.strictDefer || cfg.autoplay === 'allow' || anyUnlocked)) return false; return VID_RE.test(u) || (AUD_RE.test(u) && !!document.querySelector('video,audio')); };
  const flushHolders = () => { if (!holdOn('x.mp4')) holders.splice(0).forEach((f) => f()); };

  function release(el) {
    if (preOn(el) === false && origPre.has(el)) { const v = origPre.get(el); origPre.delete(el); try { v == null ? el.removeAttribute('preload') : dPre.set.call(el, v); } catch { /* */ } }
    let reload = false;
    if (deferredSrc.has(el)) { const v = deferredSrc.get(el); deferredSrc.delete(el); dSrc.set.call(el, v); }
    for (const s of el.querySelectorAll?.('source[data-tf-src]') || []) { O.setAttr.call(s, 'src', s.getAttribute('data-tf-src')); s.removeAttribute('data-tf-src'); reload = true; }
    if (reload) O.load.call(el);
    deferred.delete(el);
  }
  function tame(el) {
    if (allowed(el)) return;
    if (el.hasAttribute('autoplay')) el.removeAttribute('autoplay');
    if (preOn(el) && el.getAttribute('preload') !== 'none') { if (!origPre.has(el)) origPre.set(el, el.getAttribute('preload')); O.setAttr.call(el, 'preload', 'none'); }
    if (deferOn(el)) {
      if (el.hasAttribute('src')) { deferredSrc.set(el, el.getAttribute('src')); el.removeAttribute('src'); deferred.add(el); }
      for (const s of el.querySelectorAll('source[src]')) { s.setAttribute('data-tf-src', s.getAttribute('src')); s.removeAttribute('src'); deferred.add(el); }
    }
  }
  P.play = function play() {
    if (allowed(this)) {
      if (gateLocked) { const self = this, a = arguments; return new Promise((res, rej) => unlockGate(() => { release(self); O.play.apply(self, a).then(res, rej); })); }
      release(this); return O.play.apply(this, arguments);
    }
    if (cfg === null) return new Promise((res, rej) => waiting.push({ el: this, res, rej }));
    return Promise.reject(block());
  };
  const NF = window.fetch;
  if (NF) window.fetch = function fetch(input, init) {
    const u = typeof input === 'string' ? input : (input && input.url) || '';
    if (u && holdOn(u)) return new Promise((res, rej) => holders.push(() => NF.call(this, input, init).then(res, rej)));
    return NF.apply(this, arguments);
  };
  const XP = XMLHttpRequest.prototype, xo = XP.open, xs = XP.send;
  XP.open = function open(m, u) { this.__tfu = String(u); return xo.apply(this, arguments); };
  XP.send = function send() { const a = arguments; if (this.__tfu && holdOn(this.__tfu)) { holders.push(() => xs.apply(this, a)); return; } return xs.apply(this, a); };
  P.load = function load() { if (cfg !== null && !off() && cfg.strictDefer && !allowed(this)) return; return O.load.apply(this, arguments); };
  Object.defineProperty(P, 'src', { configurable: true, enumerable: true, get() { return deferredSrc.has(this) ? deferredSrc.get(this) : dSrc.get.call(this); },
    set(v) { if (v && deferOn(this)) { deferredSrc.set(this, String(v)); deferred.add(this); return; } deferredSrc.delete(this); dSrc.set.call(this, v); } });
  Object.defineProperty(P, 'preload', { configurable: true, enumerable: true, get() { return dPre.get.call(this); }, set(v) { dPre.set.call(this, preOn(this) ? 'none' : v); } });
  Object.defineProperty(P, 'autoplay', { configurable: true, enumerable: true, get() { return dAuto.get.call(this); }, set(v) { dAuto.set.call(this, v && !allowed(this) ? false : v); } });
  EP.setAttribute = function setAttribute(n, v) {
    if (this instanceof HTMLMediaElement) {
      const k = String(n).toLowerCase();
      if (k === 'src' && v && deferOn(this)) { deferredSrc.set(this, String(v)); deferred.add(this); return; }
      if (k === 'autoplay' && !allowed(this)) return;
      if (k === 'preload' && preOn(this)) v = 'none';
    } else if (this instanceof HTMLSourceElement && String(n).toLowerCase() === 'src' && this.parentElement instanceof HTMLMediaElement && deferOn(this.parentElement)) { O.setAttr.call(this, 'data-tf-src', v); deferred.add(this.parentElement); return; }
    return O.setAttr.call(this, n, v);
  };
  if (O.Audio) { const A = function Audio(src) { const a = new O.Audio(); if (src !== undefined) a.src = src; return a; }; A.prototype = O.Audio.prototype; window.Audio = A; }

  const scan = (n) => { if (n.nodeType !== 1) return; if (n.matches('video,audio')) tame(n); n.querySelectorAll('video,audio').forEach(tame); };
  new MutationObserver((rs) => { for (const r of rs) { if (r.type === 'childList') r.addedNodes.forEach(scan); else if (r.target instanceof HTMLMediaElement) tame(r.target); } })
    .observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['autoplay', 'preload'] });
  addEventListener('play', (e) => { const el = e.target; if (el instanceof HTMLMediaElement && cfg !== null && !allowed(el)) { try { el.pause(); } catch { /* */ } } }, true);

  /* Is the click target part of this player's own UI (custom controls, poster overlays)? Bounded so page-sized containers do not count. */
  function related(el, t) {
    const area = (r) => r.width * r.height; const ea = area(el.getBoundingClientRect()) || 1; let a = el;
    for (let i = 0; i < 4 && a.parentElement && a.parentElement !== document.body; i++) { a = a.parentElement; if (area(a.getBoundingClientRect()) > ea * 4) break; if (a.contains(t)) return true; }
    return false;
  }
  function gesture(e) {
    if (!e.isTrusted) return;
    for (const el of document.querySelectorAll('video,audio')) {
      if (unlocked.has(el)) continue; let hit = false;
      try {
        const t = e.target; hit = el === t || el.contains(t) || el === document.activeElement || related(el, t);
        if (!hit && typeof e.clientX === 'number') { const r = el.getBoundingClientRect(); hit = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; }
      } catch { /* */ }
      if (hit) { unlocked.add(el); anyUnlocked = true; unlockGate(() => { release(el); flushHolders(); }); }
    }
  }
  for (const n of ['pointerdown', 'click', 'touchend', 'keydown']) addEventListener(n, gesture, true);

  const Q = { 2160: 'hd2160', 1440: 'hd1440', 1080: 'hd1080', 720: 'hd720', 480: 'large', 360: 'medium', 240: 'small', 144: 'tiny' };
  const TW = { 1080: '1080p60', 720: '720p60', 480: '480p30', 360: '360p30', 240: '160p30', 144: '160p30' };
  function quality() {
    const q = cfg && cfg.quality; if (!q || q === 'auto') return; const h = location.hostname;
    try {
      if (/(^|\.)youtube\.com$/.test(h) && Q[q]) {
        const now = Date.now(); localStorage.setItem('yt-player-quality', JSON.stringify({ data: JSON.stringify({ quality: +q, previousQuality: +q }), expiration: now + 2592e6, creation: now }));
        const set = () => { const p = document.getElementById('movie_player'); if (p && p.setPlaybackQualityRange) { try { p.setPlaybackQualityRange(Q[q], Q[q]); p.setPlaybackQuality && p.setPlaybackQuality(Q[q]); } catch { /* */ } } };
        set(); addEventListener('yt-navigate-finish', set); document.addEventListener('loadeddata', set, true); document.addEventListener('playing', set, true);
      } else if (/(^|\.)twitch\.tv$/.test(h) && TW[q]) localStorage.setItem('video-quality', JSON.stringify({ default: TW[q] }));
    } catch { /* storage blocked */ }
  }
  function apply(c) {
    if (c && c.failed) c = { autoplay: 'block', preload: 'none', strictDefer: true };
    cfg = c || { off: true };
    const pend = waiting.splice(0);
    for (const w of pend) { if (allowed(w.el)) { release(w.el); O.play.call(w.el).then(w.res, w.rej); } else w.rej(block()); }
    for (const el of [...deferred]) { if (allowed(el) || off() || !cfg.strictDefer) release(el); }
    document.querySelectorAll('video,audio').forEach((el) => { if (off() || cfg.preload !== 'none') release(el); });
    lockGate(); flushHolders();
    quality();
  }
  window.addEventListener('__tf_cfg', (e) => { try { apply(JSON.parse(e.detail)); } catch { apply({ off: true }); } });
  Object.defineProperty(window, '__tfMediaInfo', { value: () => ({ cfg, held: holders.length, deferred: deferred.size, unlocked: anyUnlocked }) });
  window.dispatchEvent(new Event('__tf_ready'));
})();
