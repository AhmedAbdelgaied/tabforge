import * as db from './db.js';
import { getSettings, replaceSettings, merge } from './settings.js';
import { DEFAULTS } from './defaults.js';
const FORMAT = 'tabforge-backup';
export async function exportBackup({ snapshots = true } = {}) {
  const { savedGroups = [] } = await chrome.storage.local.get('savedGroups');
  const s = await getSettings();
  return { format: FORMAT, version: 1, exportedAt: new Date().toISOString(), settings: s, rules: s.rules, savedGroups, snapshots: snapshots ? await db.all('snapshots') : [] };
}
/** mode: 'merge' keeps existing rules/groups/snapshots and adds new ones by id; 'replace' overwrites them. */
export async function importBackup(obj, { mode = 'merge', parts = { settings: true, rules: true, groups: true, snapshots: true } } = {}) {
  if (!obj || obj.format !== FORMAT) throw new Error('Not a TabForge backup file.');
  if (obj.version > 1) throw new Error('Backup was created by a newer TabForge version.');
  const cur = await getSettings(); const r = { settings: 0, rules: 0, groups: 0, snapshots: 0 };
  if (parts.settings && obj.settings) { const { rules, ...rest } = obj.settings; await replaceSettings(merge(merge(DEFAULTS, cur), { ...rest, rules: cur.rules })); r.settings = 1; }
  if (parts.rules && Array.isArray(obj.rules)) {
    const base = mode === 'replace' ? [] : (await getSettings()).rules; const ids = new Set(base.map((x) => x.id)); const add = obj.rules.filter((x) => x.pattern && !ids.has(x.id));
    await replaceSettings({ ...(await getSettings()), rules: [...base, ...add] }); r.rules = add.length;
  }
  if (parts.groups && Array.isArray(obj.savedGroups)) {
    const { savedGroups = [] } = await chrome.storage.local.get('savedGroups'); const base = mode === 'replace' ? [] : savedGroups; const ids = new Set(base.map((x) => x.id)); const add = obj.savedGroups.filter((x) => !ids.has(x.id));
    await chrome.storage.local.set({ savedGroups: [...base, ...add] }); r.groups = add.length;
  }
  if (parts.snapshots && Array.isArray(obj.snapshots)) {
    if (mode === 'replace') await db.clear('snapshots');
    const have = new Set((await db.all('snapshots')).map((x) => x.id)); for (const sn of obj.snapshots) if (!have.has(sn.id)) { await db.put('snapshots', sn); r.snapshots++; }
  }
  return r;
}
/** Weekly rolling copy of settings+rules+groups (kept locally, last 5). */
export async function autoBackup() {
  const b = await exportBackup({ snapshots: false }); await db.put('kv', { key: 'backup:' + Date.now(), at: Date.now(), data: b });
  const all = (await db.all('kv')).filter((x) => x.key.startsWith('backup:')).sort((a, b2) => b2.at - a.at);
  for (const o of all.slice(5)) await db.del('kv', o.key);
}
export const listAutoBackups = async () => (await db.all('kv')).filter((x) => x.key.startsWith('backup:')).sort((a, b) => b.at - a.at);
