import * as db from '../lib/db.js';
import { S, whenReady, save, statOf, forget } from '../lib/state.js';
import { getSettings } from '../lib/settings.js';
import { matches } from '../lib/rules.js';
import { isHttp, isParked, hostOf } from '../lib/util.js';

const BUILTIN = { 'github.com': 'Development', 'gitlab.com': 'Development', 'stackoverflow.com': 'Development', 'developer.mozilla.org': 'Development', 'npmjs.com': 'Development', 'youtube.com': 'Video', 'youtu.be': 'Video', 'netflix.com': 'Video', 'twitch.tv': 'Video', 'vimeo.com': 'Video', 'twitter.com': 'Social', 'x.com': 'Social', 'facebook.com': 'Social', 'instagram.com': 'Social', 'reddit.com': 'Social', 'linkedin.com': 'Social', 'mail.google.com': 'Mail', 'outlook.live.com': 'Mail', 'docs.google.com': 'Docs', 'drive.google.com': 'Docs', 'notion.so': 'Docs', 'google.com': 'Search', 'bing.com': 'Search', 'duckduckgo.com': 'Search', 'wikipedia.org': 'Reference', 'amazon.com': 'Shopping', 'ebay.com': 'Shopping', 'bbc.com': 'News', 'cnn.com': 'News', 'nytimes.com': 'News' };
export function categorize(url, s) {
  for (const r of s.history.categoryRules || []) if (r.pattern && matches(r.pattern, url)) return r.category;
  const h = hostOf(url).replace(/^www\./, '');
  for (const k in BUILTIN) if (h === k || h.endsWith('.' + k)) return BUILTIN[k];
  return 'Uncategorized';
}
const V = new Map(); let chain = Promise.resolve();
const q = (fn) => (chain = chain.then(fn).catch((e) => console.warn('[tf:history]', e)));
async function getVisit(tabId) {
  const id = S.visit[tabId]; if (!id) return null;
  let v = V.get(id); if (!v) { v = await db.get('history', id); if (v) V.set(id, v); } return v || null;
}
const trackable = async (tab) => {
  const s = await getSettings();
  return s.modules.history && !tab.incognito && isHttp(tab.url) && !isParked(tab.url) && !s.history.ignoreHosts.some((p) => matches(p, tab.url));
};
async function startVisit(tab) {
  if (!(await trackable(tab))) return; const s = await getSettings();
  const v = { tabId: tab.id, windowId: tab.windowId, url: tab.url, title: tab.title || '', host: hostOf(tab.url), start: Date.now(), end: null, loadedAt: null, activeMs: 0, activations: 0, category: categorize(tab.url, s), events: [{ t: Date.now(), e: 'open' }] };
  v.id = await db.add('history', v); V.set(v.id, v); S.visit[tab.id] = v.id; save();
}
async function endVisit(tabId) {
  const v = await getVisit(tabId);
  if (v) { v.end = Date.now(); await db.put('history', v); V.delete(v.id); }
  delete S.visit[tabId]; save();
}
export function logEvent(tabId, e) {
  q(async () => { const v = await getVisit(tabId); if (!v) return; v.events.push({ t: Date.now(), e }); if (v.events.length > 80) v.events.splice(1, 10); await db.put('history', v); });
}
async function closeSlice() {
  const c = S.cur; if (!c) return; S.cur = null; const dt = Math.max(0, Date.now() - c.since);
  statOf(c.tabId).activeMs += dt; const v = await getVisit(c.tabId);
  if (v) { v.activeMs += dt; await db.put('history', v); } save();
}
async function openSlice(tabId, count = true) {
  S.cur = { tabId, since: Date.now() }; const now = Date.now(); const st = statOf(tabId);
  if (count) { st.count++; st.last = now; st.first ||= now; const v = await getVisit(tabId); if (v) { v.activations++; v.events.push({ t: now, e: 'activate' }); await db.put('history', v); } }
  save();
}
const focusedActive = async () => { const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); return t; };

export function register() {
  chrome.tabs.onActivated.addListener(({ tabId }) => q(async () => { await whenReady(); if (S.forcing) return; S.activeIds.clear(); (await chrome.tabs.query({ active: true })).forEach((t) => S.activeIds.add(t.id)); await closeSlice(); await openSlice(tabId); }));
  chrome.tabs.onUpdated.addListener((tabId, ci, tab) => q(async () => {
    await whenReady();
    if (ci.url) { const was = S.cur?.tabId === tabId; if (was) await closeSlice(); await endVisit(tabId); await startVisit(tab); if (was) await openSlice(tabId, false); }
    const v = (ci.title !== undefined || ci.status === 'complete') && await getVisit(tabId);
    if (v) { if (ci.title) v.title = ci.title; if (ci.status === 'complete') { v.loadedAt = Date.now(); v.events.push({ t: v.loadedAt, e: 'loaded' }); } await db.put('history', v); }
  }));
  chrome.tabs.onRemoved.addListener((tabId) => q(async () => { await whenReady(); if (S.cur?.tabId === tabId) await closeSlice(); await endVisit(tabId); forget(tabId); }));
  chrome.tabs.onCreated.addListener((t) => { if (t.active) whenReady().then(() => S.activeIds.add(t.id)); });
  chrome.windows.onFocusChanged.addListener((wid) => q(async () => {
    await whenReady(); await closeSlice();
    if (wid === chrome.windows.WINDOW_ID_NONE) return;
    const [t] = await chrome.tabs.query({ active: true, windowId: wid }); if (t) await openSlice(t.id, false);
  }));
  chrome.idle.onStateChanged.addListener((st) => q(async () => { if (st === 'active') { const t = await focusedActive(); if (t) await openSlice(t.id, false); } else await closeSlice(); }));
}
export async function init() {
  await whenReady(); const s = await getSettings();
  chrome.idle.setDetectionInterval(Math.max(15, +s.history.idleSec || 60));
  if (!S.cur) { const t = await focusedActive(); if (t) await openSlice(t.id, false); }
}
export async function purge() {
  const s = await getSettings(); const cut = Date.now() - (+s.history.retainDays || 365) * 864e5;
  if (s.history.retainDays > 0) await db.removeWhere('history', { index: 'start', range: IDBKeyRange.upperBound(cut) });
}
