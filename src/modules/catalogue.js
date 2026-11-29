import * as db from '../lib/db.js';
import { S, whenReady } from '../lib/state.js';
import { restoreTab, suspendTab } from './tabops.js';
import { getSettings } from '../lib/settings.js';
import { resolve } from '../lib/rules.js';
import { isHttp, isParked, parseParked, uid, hostOf } from '../lib/util.js';
import { buildCataloguePdf, sortItems, catalogueFilename } from '../lib/reports.js';

const norm = (u) => { try { const x = new URL(u); x.hash = ''; return x.href; } catch { return u; } };
const lastCap = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const realUrl = (t) => (isParked(t.url) ? parseParked(t.url).url : t.url || '');
async function waitComplete(id, ms) { const end = Date.now() + ms; while (Date.now() < end) { const t = await chrome.tabs.get(id).catch(() => null); if (!t || t.status === 'complete') return; await sleep(300); } }
async function shrink(dataUrl, maxW, q) {
  const bmp = await createImageBitmap(await (await fetch(dataUrl)).blob()); const sc = Math.min(1, maxW / bmp.width);
  const w = Math.round(bmp.width * sc), h = Math.round(bmp.height * sc); const c = new OffscreenCanvas(w, h);
  c.getContext('2d').drawImage(bmp, 0, 0, w, h); bmp.close(); return { blob: await c.convertToBlob({ type: 'image/jpeg', quality: q }), w, h };
}
/** Thumbnails can only be captured while a tab is visible, so they are taken when a tab is active and finished loading. */
export async function capture(tabId, force = false) {
  const s = await getSettings(); if (!s.modules.catalogue || (!force && !s.catalogue.captureThumbs)) return;
  const t = await chrome.tabs.get(tabId).catch(() => null);
  if (!t || !t.active || t.incognito || t.status !== 'complete' || !isHttp(t.url) || isParked(t.url)) return;
  if (resolve(t.url, s).thumbnails === 'off') return;
  const key = norm(t.url); if (!force && Date.now() - (lastCap.get(key) || 0) < 45000) return; lastCap.set(key, Date.now());
  try {
    const data = await chrome.tabs.captureVisibleTab(t.windowId, { format: 'jpeg', quality: 80 });
    const { blob, w, h } = await shrink(data, s.catalogue.thumbWidth, s.catalogue.thumbQuality);
    await db.put('thumbs', { key, at: Date.now(), blob, w, h, title: t.title || '' });
    const n = await db.count('thumbs');
    if (n > s.catalogue.keepThumbs + 40) { const old = await db.scan('thumbs', { index: 'at', dir: 'next', limit: n - s.catalogue.keepThumbs }); await db.removeKeys('thumbs', old.map((x) => x.key)); }
  } catch { if (force) { await sleep(900); return capture(tabId, false); } /* window minimized, restricted page, rate limit */ }
}
export function register() {
  chrome.tabs.onUpdated.addListener((id, ci, t) => { if (ci.status === 'complete' && t.active) setTimeout(() => capture(id), 1800); });
  chrome.tabs.onActivated.addListener(({ tabId }) => setTimeout(() => capture(tabId), 900));
}
export async function tick() { for (const t of await chrome.tabs.query({ active: true })) capture(t.id); }

export async function collect(opts, windowId) {
  await whenReady(); const tabs = await chrome.tabs.query(opts.currentWindowOnly && windowId ? { windowId } : {});
  const items = [];
  for (const t of tabs) {
    if (t.incognito) continue; const parked = isParked(t.url); const pk = parked ? parseParked(t.url) : null;
    if (parked && !opts.includeSuspended) continue; const url = pk ? pk.url : t.url || ''; if (!isHttp(url)) continue;
    const th = await db.get('thumbs', norm(url)); const st = S.stats[t.id] || {};
    items.push({ title: (pk ? pk.title : t.title) || hostOf(url), url, host: hostOf(url), windowId: t.windowId, index: t.index, state: parked ? 'suspended' : 'loaded',
      thumb: th ? { key: th.key, bytes: new Uint8Array(await th.blob.arrayBuffer()), w: th.w, h: th.h } : null,
      lastActive: st.last || t.lastAccessed || 0, firstActive: st.first || 0, activeMs: st.activeMs || 0, ramAvg: st.ramN ? st.ramSum / st.ramN : 0, ramMax: st.ramMax || 0 });
  }
  return items;
}
export async function createCatalogue(over = {}, { windowId, name } = {}) {
  const s = await getSettings(); const o = { ...s.catalogue.pdf, ...over };
  if (o.forcePreviews) await forcePreviews({ windowId: o.currentWindowOnly ? windowId : null });
  const items = sortItems(await collect(o, windowId), o.sort, o.sortDir); if (!items.length) throw new Error('No open web tabs to catalogue.');
  const { bytes, pages } = await buildCataloguePdf(items, o);
  const id = uid(); const rec = { id, kind: 'catalogue', name: name || catalogueFilename(o.filename).replace(/\.pdf$/, ''), createdAt: Date.now(), tabCount: items.length, pages, size: bytes.length, blob: new Blob([bytes], { type: 'application/pdf' }), options: o, index: items.map((i) => ({ title: i.title, url: i.url })) };
  await db.put('library', rec); return { id, autoDownload: !!o.autoDownload };
}

/** Generates previews for tabs that have none: briefly activates each tab (loading suspended/discarded ones), captures it,
 *  puts the tab back in its previous state and finally re-activates the tab you were on. Thumbnails can only be captured from a visible tab. */
export async function forcePreviews({ windowId = null, onlyMissing = true } = {}) {
  const s = await getSettings(); await whenReady();
  if (S.forcing) return { busy: true, done: 0, total: 0 };
  const tabs = (await chrome.tabs.query(windowId ? { windowId } : {})).filter((t) => !t.incognito);
  const todo = [];
  for (const t of tabs) { const u = realUrl(t); if (!isHttp(u) || resolve(u, s).thumbnails === 'off') continue; if (onlyMissing && await db.get('thumbs', norm(u))) continue; todo.push(t); }
  const origActive = {}; tabs.filter((t) => t.active).forEach((t) => (origActive[t.windowId] = t.id));
  const rediscard = []; const seen = new Set(); let done = 0;
  const prog = (running) => chrome.storage.session.set({ previewProgress: { running, done, total: todo.length } }).catch(() => {});
  S.forcing = true; S.cancelForce = false; await prog(true);
  try {
    for (const t0 of todo) {
      if (S.cancelForce) break;
      const key = norm(realUrl(t0)); if (seen.has(key)) { done++; continue; } seen.add(key);
      const t = await chrome.tabs.get(t0.id).catch(() => null); if (!t) continue;
      const wasParked = isParked(t.url), wasDisc = !!t.discarded;
      try {
        if (wasParked) await restoreTab(t); else if (wasDisc) await chrome.tabs.reload(t.id);
        await chrome.tabs.update(t.id, { active: true });
        await sleep(400); await waitComplete(t.id, 20000); await sleep(1500);
        await capture(t.id, true);
        if (wasParked) await suspendTab(t.id); else if (wasDisc) rediscard.push(t.id);
      } catch { /* tab closed or not capturable */ }
      done++; await prog(true); await sleep(650); // captureVisibleTab is rate limited (~2/s)
    }
  } finally {
    for (const id of Object.values(origActive)) await chrome.tabs.update(id, { active: true }).catch(() => {});
    for (const id of rediscard) await chrome.tabs.discard(id).catch(() => {});
    S.forcing = false; await prog(false);
  }
  return { done, total: todo.length, cancelled: S.cancelForce };
}
