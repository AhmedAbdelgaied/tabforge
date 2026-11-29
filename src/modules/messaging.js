import { getSettings, saveSettings } from '../lib/settings.js';
import { S, whenReady, save } from '../lib/state.js';
import { run } from './commands.js';
import { overview, sampleAll } from './memory.js';
import { mediaCfg } from './media.js';
import * as sessions from './sessions.js';
import * as cat from './catalogue.js';
import { syncBlock } from './network.js';
import { syncScripts } from './scripts.js';

const H = {
  'tf:mediaCfg': (m) => mediaCfg(m.url, m.top),
  'tf:gate': async (m, sender) => { if (!sender.tab) return false; await whenReady(); if (m.locked) S.mediaLocked.add(sender.tab.id); else S.mediaLocked.delete(sender.tab.id); save(); await syncBlock(); return true; },
  'tf:resync': async () => { await syncScripts(await getSettings()); return (await chrome.storage.local.get('scriptStatus')).scriptStatus; },
  'tf:overview': (m) => overview({ sample: !!m.sample }),
  'tf:cmd': (m) => run(m.cmd, { tabIds: m.tabIds, args: m.args, tab: m.tab }),
  'tf:sample': () => sampleAll().then(() => true),
  'tf:parkedRestore': async (m, sender) => { if (sender.tab) { await whenReady(); S.scroll[sender.tab.id] = m.y || 0; save(); } return true; },
  'tf:catalogue': (m) => cat.createCatalogue(m.options || {}, { windowId: m.windowId, name: m.name }),
  'tf:forcePreviews': (m) => cat.forcePreviews(m.opts || {}),
  'tf:cancelPreviews': async () => { S.cancelForce = true; return true; },
  'tf:snapshots': () => sessions.listSnapshots(),
  'tf:snapshot': (m) => sessions.snapshot({ kind: 'manual', name: m.name || '' }),
  'tf:restoreSnapshot': (m) => sessions.restoreSnapshot(m.id, m.opts),
  'tf:deleteSnapshot': (m) => sessions.deleteSnapshot(m.id),
  'tf:renameSnapshot': (m) => sessions.renameSnapshot(m.id, m.name),
  'tf:savedGroups': () => sessions.savedGroups(),
  'tf:restoreGroup': (m) => sessions.restoreGroup(m.id),
  'tf:deleteGroup': (m) => sessions.deleteGroup(m.id),
  'tf:recovery': async () => (await chrome.storage.local.get('recovery')).recovery || null,
  'tf:recover': async (m) => { const r = (await chrome.storage.local.get('recovery')).recovery; if (r && m.restore) await sessions.restoreSnapshot(r.id, { lazy: true }); await sessions.clearRecovery(); return true; },
  'tf:state': async (m) => { await whenReady(); const t = m.tabId; const s = await getSettings(); return { frozen: S.frozen.has(t), settings: s }; },
  'tf:setModule': (m) => saveSettings({ modules: { [m.name]: !!m.on } }).then(() => true)
};
export function register() {
  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    const h = m && H[m.type]; if (!h) return false;
    Promise.resolve(h(m, sender)).then((r) => reply({ ok: true, r }), (e) => reply({ ok: false, error: String(e?.message || e) }));
    return true;
  });
}
