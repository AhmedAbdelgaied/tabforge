import { getSettings, saveSettings } from '../lib/settings.js';
import { isParked, parseParked, uid, hostOf, parkedUrl, isHttp } from '../lib/util.js';
import * as ops from './tabops.js';
import * as sessions from './sessions.js';
import * as cat from './catalogue.js';
import * as media from './media.js';
import { syncBlock } from './network.js';

const page = (hash = '') => chrome.tabs.create({ url: chrome.runtime.getURL('src/pages/dashboard.html') + hash });
const loaded = (t) => isHttp(t.url) && !isParked(t.url) && !t.discarded && !t.active;
const eachTab = async (ids, fn) => { let n = 0; for (const id of ids) if (await fn(id)) n++; return n; };
async function setRule(tab, mode) {
  const s = await getSettings(); const host = hostOf(isParked(tab.url) ? parseParked(tab.url).url : tab.url).replace(/^www\./, ''); if (!host) return;
  const rules = s.rules.filter((r) => !(r.pattern === host && ['whitelist', 'blacklist'].includes(r.mode)));
  if (mode !== 'normal') rules.push({ id: uid(), pattern: host, mode, enabled: true, note: 'added from menu' });
  await saveSettings({ rules });
}
async function closeRel(tab, dir) {
  const s = await getSettings(); const tabs = await chrome.tabs.query({ windowId: tab.windowId });
  // Tab index order == strip order in horizontal AND vertical layouts: lower index = left/above.
  const ids = tabs.filter((t) => (dir < 0 ? t.index < tab.index : t.index > tab.index) && !(t.pinned && s.tabs.closeSkipPinned)).map((t) => t.id);
  if (ids.length) await ops.closeTabs(ids); return ids.length;
}
const inWin = async (tab) => (await chrome.tabs.query({ windowId: tab?.windowId ?? chrome.windows.WINDOW_ID_CURRENT }));

export const COMMANDS = {
  suspend: (c) => eachTab(c.ids, ops.suspendTab), unload: (c) => eachTab(c.ids, ops.unloadTab), discard: (c) => eachTab(c.ids, ops.discardTab),
  restore: (c) => eachTab(c.ids, (id) => ops.restoreTab(id)), stopNet: (c) => eachTab(c.ids, async (id) => (await ops.stopNet(id), true)),
  resumeNet: (c) => eachTab(c.ids, async (id) => (await ops.resumeNet(id), true)), close: async (c) => (await ops.closeTabs(c.ids), c.ids.length),
  focus: async (c) => { const t = await chrome.tabs.update(c.ids[0], { active: true }); await chrome.windows.update(t.windowId, { focused: true }); return 1; },
  mute: (c) => eachTab(c.ids, async (id) => (await chrome.tabs.update(id, { muted: true }), true)),
  closeLeft: (c) => closeRel(c.tab, -1), closeRight: (c) => closeRel(c.tab, 1),
  closeOthers: async (c) => { const ids = (await inWin(c.tab)).filter((t) => t.id !== c.tab.id && !t.pinned).map((t) => t.id); await ops.closeTabs(ids); return ids.length; },
  closeDuplicates: async (c) => { const seen = new Set(); const dup = []; for (const t of (await chrome.tabs.query({})).sort((a, b) => b.active - a.active || a.index - b.index)) { const u = isParked(t.url) ? parseParked(t.url).url : t.url; if (!isHttp(u) || t.pinned) continue; if (seen.has(u)) dup.push(t.id); else seen.add(u); } await ops.closeTabs(dup); return dup.length; },
  closeSuspended: async () => { const ids = (await chrome.tabs.query({})).filter((t) => isParked(t.url)).map((t) => t.id); await ops.closeTabs(ids); return ids.length; },
  suspendInactive: async () => eachTab((await chrome.tabs.query({})).filter((t) => loaded(t) && !t.audible && !t.pinned).map((t) => t.id), ops.suspendTab),
  discardInactive: async () => eachTab((await chrome.tabs.query({})).filter((t) => loaded(t) && !t.audible).map((t) => t.id), ops.discardTab),
  unloadInactive: async () => eachTab((await chrome.tabs.query({})).filter((t) => loaded(t) && !t.audible && !t.pinned).map((t) => t.id), ops.unloadTab),
  restoreAll: async () => eachTab((await chrome.tabs.query({})).filter((t) => isParked(t.url) || t.discarded).map((t) => t.id), (id) => ops.restoreTab(id)),
  stopNetInactive: async () => eachTab((await chrome.tabs.query({})).filter(loaded).map((t) => t.id), async (id) => (await ops.stopNet(id), true)),
  resumeNetAll: async () => { const { S } = await import('../lib/state.js'); return eachTab([...S.frozen], async (id) => (await ops.resumeNet(id), true)); },
  groupByDomain: async (c) => (await sessions.groupByDomain(c.tab?.windowId ?? (await chrome.windows.getCurrent()).id), 1),
  ungroupAll: async (c) => { const ids = (await inWin(c.tab)).filter((t) => t.groupId >= 0).map((t) => t.id); if (ids.length) await chrome.tabs.ungroup(ids); return ids.length; },
  collapseAll: async () => { for (const g of await chrome.tabGroups.query({})) await chrome.tabGroups.update(g.id, { collapsed: true }); return 1; },
  expandAll: async () => { for (const g of await chrome.tabGroups.query({})) await chrome.tabGroups.update(g.id, { collapsed: false }); return 1; },
  saveGroup: async (c) => (await sessions.saveGroup(c.args.groupId), 1),
  closeGroup: async (c) => { const ids = (await chrome.tabs.query({ groupId: c.args.groupId })).map((t) => t.id); await ops.closeTabs(ids); return ids.length; },
  suspendGroup: async (c) => eachTab((await chrome.tabs.query({ groupId: c.args.groupId })).filter((t) => !t.active).map((t) => t.id), ops.suspendTab),
  snapshotWindow: async (c) => ((await sessions.snapshot({ kind: 'manual', name: 'Window ' + new Date().toLocaleString(), windowId: c.tab.windowId })) ? 1 : 0),
  catalogueWindow: async (c) => { const r = await cat.createCatalogue({ currentWindowOnly: true }, { windowId: c.tab.windowId, name: 'window-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') }); await chrome.tabs.create({ url: chrome.runtime.getURL('src/pages/catalogues.html') + '#open=' + r.id + (r.autoDownload ? '&dl=1' : '') }); return 1; },
  forcePreviews: async () => (await cat.forcePreviews({})).done,
  forcePreviewsWindow: async (c) => (await cat.forcePreviews({ windowId: c.tab.windowId })).done,
  suspendInactiveWin: async (c) => eachTab((await inWin(c.tab)).filter((t) => loaded(t) && !t.audible && !t.pinned).map((t) => t.id), ops.suspendTab),
  discardInactiveWin: async (c) => eachTab((await inWin(c.tab)).filter((t) => loaded(t) && !t.audible).map((t) => t.id), ops.discardTab),
  snapshot: async () => ((await sessions.snapshot({ kind: 'manual', name: 'Manual snapshot' })) ? 1 : 0),
  restoreLast: async () => { const l = (await sessions.listSnapshots())[0]; return l ? (await sessions.restoreSnapshot(l.id), 1) : 0; },
  catalogue: async (c) => { const r = await cat.createCatalogue({ currentWindowOnly: false }, { windowId: c.tab?.windowId }); await chrome.tabs.create({ url: chrome.runtime.getURL('src/pages/catalogues.html') + '#open=' + r.id + (r.autoDownload ? '&dl=1' : '') }); return 1; },
  whitelistSite: async (c) => (await setRule(c.tab, 'whitelist'), 1), blacklistSite: async (c) => (await setRule(c.tab, 'blacklist'), 1), unlistSite: async (c) => (await setRule(c.tab, 'normal'), 1),
  allowAutoplay: async (c) => (await media.setSiteAutoplay(c.tab.url, 'allow'), 1), blockAutoplay: async (c) => (await media.setSiteAutoplay(c.tab.url, 'block'), 1),
  setQuality: async (c) => (await media.setSiteQuality(isParked(c.tab.url) ? parseParked(c.tab.url).url : c.tab.url, c.args.q), 1),
  rememberQuality: async (c) => ((await media.rememberQuality(c.tab)) ? 1 : 0),
  openLazy: async (c) => { await chrome.tabs.create({ url: parkedUrl({ url: c.args.url, lazy: true }), active: false, openerTabId: c.tab?.id }); return 1; },
  openDashboard: async () => (await page(), 1), openSearch: async () => (await page('#search'), 1),
  openHistory: async () => (await chrome.tabs.create({ url: chrome.runtime.getURL('src/pages/history.html') }), 1),
  openDownloads: async (c) => { const u = c.args?.url || (c.tab && (isParked(c.tab.url) ? parseParked(c.tab.url).url : c.tab.url)) || ''; await chrome.tabs.create({ url: chrome.runtime.getURL('src/pages/downloads.html') + (u ? '#url=' + encodeURIComponent(u) + (c.tab ? '&tab=' + c.tab.id : '') : '') }); return 1; },
  openCatalogues: async () => (await chrome.tabs.create({ url: chrome.runtime.getURL('src/pages/catalogues.html') }), 1),
  openSettings: async () => (await chrome.runtime.openOptionsPage(), 1), openSessions: async () => (await page('#sessions'), 1),
  refreshBlock: async () => (await syncBlock(), 1)
};
export async function run(cmd, ctx = {}) {
  const fn = COMMANDS[cmd]; if (!fn) throw new Error('Unknown command: ' + cmd);
  const tab = ctx.tab || (ctx.tabIds?.length ? null : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]);
  const ids = ctx.tabIds?.length ? ctx.tabIds : tab ? [tab.id] : [];
  return fn({ tab: tab || (ids[0] ? await chrome.tabs.get(ids[0]).catch(() => null) : null), ids, args: ctx.args || {} });
}
