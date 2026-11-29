import { S, whenReady } from '../lib/state.js';
import { getSettings } from '../lib/settings.js';
import { resolve } from '../lib/rules.js';
import { isHttp, isParked } from '../lib/util.js';
import { suspendTab, discardTab, unloadTab, probe } from './tabops.js';

const act = { suspend: suspendTab, discard: discardTab, unload: unloadTab };
function eligible(t, s, a) {
  if (t.active || t.incognito || !isHttp(t.url) || isParked(t.url) || t.discarded) return false;
  if (t.pinned && s.suspend.skipPinned) return false;
  if (t.audible && s.suspend.skipAudible) return false;
  if (s.suspend.protectGroups && t.groupId >= 0) return false;
  if (a === 'discard' && t.autoDiscardable === false) return false;
  return !resolve(t.url, s).exempt;
}
async function apply(t, a, s) {
  if (a !== 'unload') { const p = await probe(t.id); if (p && ((s.suspend.skipDirtyForms && p.dirty) || (s.suspend.skipAudible && p.media?.playing))) return false; }
  return act[a](t);
}
export async function runPolicies() {
  await whenReady(); const s = await getSettings(); if (!s.modules.suspend) return;
  const tabs = await chrome.tabs.query({}); const now = Date.now(); let n = 0;
  // 1) inactivity timeout (per-site override via rules / blacklist)
  for (const t of tabs) {
    if (n >= 20 || !eligible(t, s, s.suspend.action)) continue;
    const mins = resolve(t.url, s).suspendAfterMin ?? s.suspend.inactivityMin; if (!mins) continue;
    if ((now - (t.lastAccessed || now)) / 60000 >= mins && await apply(t, s.suspend.action, s)) n++;
  }
  // 2) keep at most N loaded tabs (least recently used go first)
  if (s.suspend.keepLoadedMax > 0) {
    const loaded = (await chrome.tabs.query({})).filter((t) => isHttp(t.url) && !isParked(t.url) && !t.discarded);
    const extra = loaded.length - s.suspend.keepLoadedMax;
    if (extra > 0) for (const t of loaded.filter((x) => eligible(x, s, s.suspend.action)).sort((a, b) => a.lastAccessed - b.lastAccessed).slice(0, extra)) await apply(t, s.suspend.action, s);
  }
  // 3) memory pressure: system RAM below threshold -> release LRU inactive tabs
  if (s.suspend.memoryEnabled) {
    try {
      const m = await chrome.system.memory.getInfo();
      if (m.availableCapacity / 1048576 < s.suspend.memoryAvailableMB) {
        const a = s.suspend.memoryAction; let k = 0;
        const cands = (await chrome.tabs.query({})).filter((t) => eligible(t, s, a) && (now - t.lastAccessed) / 60000 >= s.suspend.memoryMinIdleMin).sort((x, y) => x.lastAccessed - y.lastAccessed);
        for (const t of cands) { if (k >= s.suspend.memoryMaxPerRun) break; if (await apply(t, a, s)) k++; }
      }
    } catch { /* system.memory unavailable */ }
  }
}
export function register() {
  chrome.tabs.onUpdated.addListener(async (tabId, ci, tab) => {
    if (ci.status !== 'complete') return; await whenReady();
    if (S.scroll[tabId] != null) { const y = S.scroll[tabId]; delete S.scroll[tabId]; if (y > 0) chrome.scripting.executeScript({ target: { tabId }, func: (yy) => scrollTo(0, yy), args: [y] }).catch(() => {}); }
    const s = await getSettings();
    if (s.modules.suspend && s.suspend.protectFromChrome && isHttp(tab.url) && resolve(tab.url, s).exempt && tab.autoDiscardable !== false) chrome.tabs.update(tabId, { autoDiscardable: false }).catch(() => {});
  });
}
