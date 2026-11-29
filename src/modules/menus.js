import { getSettings, saveSettings } from '../lib/settings.js';
import { run } from './commands.js';

const MODS = { lazy: 'Lazy tab loading', suspend: 'Suspend & memory policies', network: 'Network control', media: 'Media control', history: 'History tracking', sessions: 'Sessions & recovery', catalogue: 'PDF catalogue & thumbnails', xvideo: 'X / Twitter video' };
/* Chrome allows at most 6 top-level items in the action (toolbar icon) menu. */
const TREE = [
  ['open', 'Open', [['openDashboard', 'Dashboard'], ['openSearch', 'Search tabs...'], ['openDownloads', 'Download video / sections...'], ['openHistory', 'History'], ['openCatalogues', 'PDF catalogues'], ['openSessions', 'Sessions & saved groups'], ['openSettings', 'Settings']]],
  ['this', 'This tab', [['suspend', 'Suspend (remember scroll)'], ['unload', 'Unload (forced, stateless)'], ['discard', 'Discard (native)'], ['restore', 'Restore / load'], ['stopNet', 'Stop connections'], ['resumeNet', 'Resume connections'], ['whitelistSite', 'Never touch this site (whitelist)'], ['blacklistSite', 'Always release this site (blacklist)'], ['unlistSite', 'Remove from lists'], ['allowAutoplay', 'Allow autoplay on this site'], ['blockAutoplay', 'Block autoplay on this site']]],
  ['close', 'Close tabs', [['closeLeft', 'To the left / above'], ['closeRight', 'To the right / below'], ['closeOthers', 'All other tabs'], ['closeDuplicates', 'Duplicates'], ['closeSuspended', 'All suspended / unloaded']]],
  ['window', 'This window', [['snapshotWindow', 'Save this window\'s tabs (snapshot)'], ['catalogueWindow', 'Export this window as PDF catalogue'], ['forcePreviewsWindow', 'Generate missing previews (this window)'], null, ['suspendInactiveWin', 'Suspend inactive tabs here'], ['discardInactiveWin', 'Discard inactive tabs here'], ['groupByDomain', 'Group by domain'], ['ungroupAll', 'Ungroup all'], ['collapseAll', 'Collapse groups (all windows)'], ['expandAll', 'Expand groups (all windows)']]],
  ['bulk', 'All windows', [['suspendInactive', 'Suspend all inactive'], ['unloadInactive', 'Unload all inactive'], ['discardInactive', 'Discard all inactive'], ['restoreAll', 'Restore all'], ['stopNetInactive', 'Stop connections in inactive tabs'], ['resumeNetAll', 'Resume all stopped'], null, ['snapshot', 'Save snapshot of all windows'], ['restoreLast', 'Restore latest snapshot'], ['catalogue', 'Create PDF catalogue of all windows'], ['forcePreviews', 'Generate missing previews (all)']]]
];
export async function build(s) {
  await chrome.contextMenus.removeAll(); if (!s.modules.menus) return;
  const A = ['action'];
  for (const [id, title, kids] of TREE) {
    chrome.contextMenus.create({ id: 'p:' + id, title, contexts: A });
    kids.forEach((k, i) => (k ? chrome.contextMenus.create({ id: 'c:' + k[0], parentId: 'p:' + id, title: k[1], contexts: A }) : chrome.contextMenus.create({ id: 's:' + id + i, parentId: 'p:' + id, type: 'separator', contexts: A })));
  }
  chrome.contextMenus.create({ id: 'p:mods', title: 'Modules', contexts: A });
  for (const [k, t] of Object.entries(MODS)) chrome.contextMenus.create({ id: 'm:' + k, parentId: 'p:mods', title: t, type: 'checkbox', checked: !!s.modules[k], contexts: A });
  chrome.contextMenus.create({ id: 'c:openDownloads', title: 'Download video / sections (TabForge)', contexts: ['page', 'video', 'link'] });
  chrome.contextMenus.create({ id: 'c:openLazy', title: 'Open link in lazy background tab', contexts: ['link'] });
  chrome.contextMenus.create({ id: 'c:suspend', title: 'Suspend this tab (TabForge)', contexts: ['page'] });
}
export function register() {
  chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    const id = String(info.menuItemId);
    if (id.startsWith('m:')) { await saveSettings({ modules: { [id.slice(2)]: !!info.checked } }); return; }
    if (id.startsWith('c:')) await run(id.slice(2), { tab, args: { url: id === 'c:openDownloads' ? info.linkUrl || undefined : info.linkUrl } }).catch((e) => console.warn('[tf:menu]', e));
  });
}
