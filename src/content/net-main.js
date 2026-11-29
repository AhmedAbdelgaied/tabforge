/* Page-world hooks: track and (on request) terminate fetch/XHR/WebSocket/EventSource/beacon. Cannot see Workers, WebRTC or the HTTP cache. */
(() => {
  if (window.__tmNet) return;
  const live = { ws: new Set(), es: new Set(), xhr: new Set(), fetch: new Set() }; let frozen = false;
  const err = () => new DOMException('Network stopped by TabForge', 'NetworkError');
  const NF = window.fetch;
  if (NF) window.fetch = function fetch(input, init) {
    if (frozen) return Promise.reject(err());
    const ac = new AbortController(); live.fetch.add(ac);
    const sig = (init && init.signal) || (input instanceof Request ? input.signal : null);
    if (sig) { if (sig.aborted) ac.abort(); else sig.addEventListener('abort', () => ac.abort(), { once: true }); }
    const p = NF.call(this, input, { ...(init || {}), signal: ac.signal }); const d = () => live.fetch.delete(ac); p.then(d, d); return p;
  };
  const XP = XMLHttpRequest.prototype, xs = XP.send;
  XP.send = function send(...a) { if (frozen) throw err(); live.xhr.add(this); this.addEventListener('loadend', () => live.xhr.delete(this), { once: true }); return xs.apply(this, a); };
  const NW = window.WebSocket;
  if (NW) {
    const WS = function WebSocket(u, p) { if (frozen) throw err(); const s = p === undefined ? new NW(u) : new NW(u, p); live.ws.add(s); s.addEventListener('close', () => live.ws.delete(s)); return s; };
    WS.prototype = NW.prototype; for (const k of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) WS[k] = NW[k]; window.WebSocket = WS;
  }
  const NE = window.EventSource;
  if (NE) {
    const ES = function EventSource(u, c) { if (frozen) throw err(); const s = new NE(u, c); live.es.add(s); s.addEventListener('error', () => { if (s.readyState === 2) live.es.delete(s); }); return s; };
    ES.prototype = NE.prototype; for (const k of ['CONNECTING', 'OPEN', 'CLOSED']) ES[k] = NE[k]; window.EventSource = ES;
  }
  const NB = navigator.sendBeacon; if (NB) navigator.sendBeacon = function sendBeacon(...a) { return frozen ? false : NB.apply(navigator, a); };
  const api = {
    stats: () => ({ ws: live.ws.size, es: live.es.size, xhr: live.xhr.size, fetch: live.fetch.size, frozen }),
    stop() { frozen = true; live.ws.forEach((s) => { try { s.close(1000, 'stopped'); } catch { /* */ } }); live.es.forEach((s) => s.close()); live.xhr.forEach((x) => { try { x.abort(); } catch { /* */ } }); live.fetch.forEach((a) => a.abort()); live.ws.clear(); live.es.clear(); live.xhr.clear(); live.fetch.clear(); },
    resume() { frozen = false; }
  };
  Object.defineProperty(window, '__tmNet', { value: api });
  window.addEventListener('__tf_net', (e) => { try { const m = JSON.parse(e.detail); if (m.cmd === 'stop') api.stop(); else if (m.cmd === 'resume') api.resume(); } catch { /* */ } });
})();
