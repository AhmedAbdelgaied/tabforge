import { isHttp, isParked, parkedUrl, parseParked } from '../lib/util.js';
import { S, save } from '../lib/state.js';
import { logEvent } from './history.js';
import { syncBlock } from './network.js';

/* Serialized into the page (MAIN world) - must be self-contained. */
function PROBE() {
  const r = { scrollY: Math.round(scrollY) };
  try { const m = performance.memory; if (m) { r.heap = m.usedJSHeapSize; r.heapTotal = m.totalJSHeapSize; } } catch { /* */ }
  const ms = [...document.querySelectorAll('video,audio')];
  r.media = { count: ms.length, playing: ms.filter((m) => !m.paused && !m.ended && m.readyState > 2).length };
  const inputs = [...document.querySelectorAll('input,textarea')];
  r.dirty = inputs.some((e) => { const t = (e.type || '').toLowerCase(); if (['hidden', 'submit', 'button', 'reset', 'image', 'file'].includes(t)) return false; if (t === 'checkbox' || t === 'radio') return e.checked !== e.defaultChecked; return !!e.value && e.value !== e.defaultValue; });
  try { r.net = window.__tmNet ? window.__tmNet.stats() : null; } catch { r.net = null; }
  return r;
}
export const getTab = async (t) => (typeof t === 'number' ? chrome.tabs.get(t).catch(() => null) : t);
export const originalUrl = (t) => (isParked(t.url) ? parseParked(t.url).url : t.url || t.pendingUrl || '');
export async function probe(tabId) {
  try { const [r] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: PROBE }); return r?.result || null; } catch { return null; }
}

/** SUSPEND: swap the page for a tiny placeholder that remembers scroll position, title and favicon. Survives restarts. */
export async function suspendTab(t) {
  t = await getTab(t); if (!t || t.incognito || !isHttp(t.url)) return false;
  const p = t.discarded ? null : await probe(t.id);
  await chrome.tabs.update(t.id, { url: parkedUrl({ url: t.url, title: t.title, y: p?.scrollY || 0, manual: t.active }) });
  delete S.heap[t.id]; logEvent(t.id, 'suspend'); return true;
}
/** UNLOAD: forced, stateless release - stops loading, ignores form/media state, forgets scroll. Placeholder is marked "unloaded". */
export async function unloadTab(t) {
  t = await getTab(t); if (!t || t.incognito || !isHttp(t.url)) return false;
  try { await chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, func: () => { try { window.stop(); } catch { /* */ } } }); } catch { /* */ }
  await chrome.tabs.update(t.id, { url: parkedUrl({ url: t.url, title: t.title, lazy: true, manual: t.active }) });
  delete S.heap[t.id]; logEvent(t.id, 'unload'); return true;
}
/** LAZY PARK: used for tabs that never loaded (background opens, startup). */
export const parkLazy = (tabId, url, title = '') => chrome.tabs.update(tabId, { url: parkedUrl({ url, title, lazy: true }) });
/** DISCARD: native Chrome discard - tab stays in the strip, renderer memory freed, reloads when activated. */
export async function discardTab(t) {
  t = await getTab(t); if (!t || t.active || t.discarded) return false;
  try { await chrome.tabs.discard(t.id); delete S.heap[t.id]; logEvent(t.id, 'discard'); return true; } catch { return false; }
}
/** RESTORE: load a suspended/unloaded/discarded tab (optionally without activating it) or lift a network stop. */
export async function restoreTab(t, { activate = false } = {}) {
  t = await getTab(t); if (!t) return false;
  if (isParked(t.url)) {
    const p = parseParked(t.url); if (!p.url) return false;
    S.scroll[t.id] = p.y; save();
    await chrome.tabs.update(t.id, activate ? { url: p.url, active: true } : { url: p.url });
  } else if (t.discarded) { await chrome.tabs.reload(t.id); if (activate) await chrome.tabs.update(t.id, { active: true }); }
  else if (S.frozen.has(t.id)) await resumeNet(t.id);
  else return false;
  logEvent(t.id, 'restore'); return true;
}
/** STOP CONNECTIONS: window.stop(), abort/close fetch/XHR/WebSocket/EventSource (if hooks present), pause media, and DNR-block the tab until resumed. */
export async function stopNet(tabId) {
  S.frozen.add(tabId); save();
  try {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, world: 'MAIN', func: () => {
      try { window.__tmNet && window.__tmNet.stop(); } catch { /* */ }
      try { window.stop(); } catch { /* */ }
      document.querySelectorAll('video,audio').forEach((m) => { try { m.pause(); m.preload = 'none'; } catch { /* */ } });
    } });
  } catch { /* not injectable */ }
  await syncBlock(); logEvent(tabId, 'net-stop');
}
export async function resumeNet(tabId) {
  S.frozen.delete(tabId); save();
  try { await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, world: 'MAIN', func: () => { try { window.__tmNet && window.__tmNet.resume(); } catch { /* */ } } }); } catch { /* */ }
  await syncBlock(); logEvent(tabId, 'net-resume');
}
export const closeTabs = (ids) => chrome.tabs.remove(ids).catch(() => {});
