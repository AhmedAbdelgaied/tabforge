import { S, whenReady, save } from '../lib/state.js';
import { getSettings } from '../lib/settings.js';
import { resolve } from '../lib/rules.js';
import { isHttp } from '../lib/util.js';
import { parkLazy } from './tabops.js';
import { logEvent } from './history.js';

const startup = () => Date.now() < S.startupUntil;
async function shouldPark(tab, url, s, isNew) {
  if (!s.modules.lazy || tab.incognito || tab.active || !isHttp(url)) return false;
  if (tab.pinned && s.lazy.skipPinned) return false;
  const r = resolve(url, s);
  if (r.exempt || r.lazy === 'never') return false;
  if (r.lazy === 'always') return true;
  if (startup() && s.lazy.startupActiveOnly) return true;
  if (!isNew) return false;
  return s.lazy.scope !== 'opener' || tab.openerTabId != null;
}
async function park(tab, url, title) {
  S.newTabs.delete(tab.id); save();
  await parkLazy(tab.id, url, title); logEvent(tab.id, 'lazy');
}
export function register() {
  // 1) Tab is created in the background (middle-click, Ctrl+click, "open all", window.open in background...)
  chrome.tabs.onCreated.addListener(async (tab) => {
    await whenReady(); if (tab.active) { S.activeIds.add(tab.id); return; }
    const s = await getSettings(); S.newTabs.add(tab.id); save();
    const url = tab.pendingUrl || tab.url;
    if (isHttp(url) && await shouldPark(tab, url, s, true)) await park(tab, url, '');
  });
  // 2) Second chance: tab had no URL at creation, first navigation is about to start (earliest hook for that case)
  chrome.webNavigation.onBeforeNavigate.addListener(async (d) => {
    if (d.frameId !== 0 || !isHttp(d.url)) return; await whenReady();
    if (S.activeIds.has(d.tabId) || (!S.newTabs.has(d.tabId) && !startup())) return;
    const tab = await chrome.tabs.get(d.tabId).catch(() => null); if (!tab || tab.active) return;
    const s = await getSettings(); if (await shouldPark(tab, d.url, s, S.newTabs.has(d.tabId))) await park(tab, d.url, tab.title);
  });
  chrome.webNavigation.onCommitted.addListener((d) => { if (d.frameId === 0) { S.newTabs.delete(d.tabId); } });
}
/** "Load only the active tab on startup": park every other tab; keep parking tabs Chrome restores during the next 20 s. */
export async function onStartup() {
  await whenReady(); const s = await getSettings();
  if (!s.modules.lazy || !s.lazy.startupActiveOnly) return;
  S.startupUntil = Date.now() + 20000; save();
  for (const t of await chrome.tabs.query({})) {
    const url = t.url || t.pendingUrl;
    if (!t.active && isHttp(url) && await shouldPark(t, url, s, false)) await park(t, url, t.title);
  }
}
