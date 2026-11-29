import { getSettings, onSettings } from '../lib/settings.js';
import { whenReady } from '../lib/state.js';
import * as lazy from '../modules/lazy.js';
import * as suspend from '../modules/suspend.js';
import * as network from '../modules/network.js';
import * as history from '../modules/history.js';
import * as sessions from '../modules/sessions.js';
import * as catalogue from '../modules/catalogue.js';
import * as menus from '../modules/menus.js';
import * as messaging from '../modules/messaging.js';
import * as memory from '../modules/memory.js';
import { syncScripts } from '../modules/scripts.js';
import { run } from '../modules/commands.js';
import { autoBackup } from '../lib/backup.js';
import * as downloader from '../modules/downloader.js';

// All listeners are registered synchronously at top level (MV3 requirement); each module checks its own enabled flag at event time.
lazy.register(); suspend.register(); network.register(); history.register(); catalogue.register(); menus.register(); messaging.register(); downloader.register();

async function syncAll(s) {
  s ||= await getSettings();
  await Promise.all([syncScripts(s), menus.build(s), history.init()]);
  chrome.alarms.create('tf-tick', { periodInMinutes: 1 });
  if (s.modules.sessions) chrome.alarms.create('tf-snap', { periodInMinutes: Math.max(1, +s.sessions.autoSnapshotMin || 10) }); else chrome.alarms.clear('tf-snap');
  chrome.alarms.create('tf-daily', { periodInMinutes: 1440 });
  await network.syncBlock().catch(() => {});
}
onSettings((s) => syncAll(s));
chrome.runtime.onInstalled.addListener(async (d) => {
  await syncAll(); if (d.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('src/pages/options.html#welcome') });
});
chrome.runtime.onStartup.addListener(async () => {
  await whenReady(); await lazy.onStartup(); await syncAll();
  setTimeout(() => sessions.checkRecovery(), 8000);
});
chrome.alarms.onAlarm.addListener(async (a) => {
  await whenReady();
  if (a.name === 'tf-tick') { await memory.sampleActive(); await suspend.runPolicies(); await network.syncBlock().catch(() => {}); catalogue.tick(); }
  else if (a.name === 'tf-snap') await sessions.autoSnapshot();
  else if (a.name === 'tf-daily') { await history.purge(); await autoBackup(); }
});
chrome.commands.onCommand.addListener((c) => { if (c === 'suspend-tab') run('suspend'); else if (c === 'open-dashboard') run('openDashboard'); });

// Omnibox: "tf <text>" searches open tabs by title/URL.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
chrome.omnibox.onInputChanged.addListener(async (text, suggest) => {
  const q = text.toLowerCase().trim(); const { rows } = await memory.overview();
  suggest(rows.filter((r) => !q || r.title.toLowerCase().includes(q) || r.url.toLowerCase().includes(q)).slice(0, 8).map((r) => ({ content: 'tab:' + r.id, description: `${esc(r.title.slice(0, 80))} <dim>${esc(r.state)} - ${esc(r.host)}</dim>` })));
});
chrome.omnibox.onInputEntered.addListener(async (text) => {
  if (text.startsWith('tab:')) { const id = +text.slice(4); const t = await chrome.tabs.update(id, { active: true }).catch(() => null); if (t) { await chrome.windows.update(t.windowId, { focused: true }); } }
  else chrome.tabs.create({ url: chrome.runtime.getURL('src/pages/dashboard.html#q=' + encodeURIComponent(text)) });
});
