import * as db from '../lib/db.js';
import { getSettings } from '../lib/settings.js';
import { isParked, parseParked, parkedUrl, uid, isHttp } from '../lib/util.js';

const sigOf = (wins) => wins.flatMap((w) => w.tabs.map((t) => t.url)).join('|');
export async function snapshot({ kind = 'manual', name = '', windowId = null } = {}) {
  const [wins, groups] = await Promise.all([chrome.windows.getAll({ populate: true, windowTypes: ['normal'] }), chrome.tabGroups.query({})]);
  const gm = Object.fromEntries(groups.map((g) => [g.id, g])); const used = new Set();
  const windows = wins.filter((w) => !w.incognito && (windowId == null || w.id === windowId)).map((w) => ({
    focused: w.focused,
    tabs: w.tabs.map((t) => { const o = isParked(t.url) ? parseParked(t.url) : null; return { url: o ? o.url : t.url || t.pendingUrl || '', title: o ? o.title : t.title || '', pinned: t.pinned, active: t.active, group: t.groupId >= 0 ? t.groupId : null, suspended: !!o, discarded: !!t.discarded }; }).filter((t) => isHttp(t.url))
  })).filter((w) => w.tabs.length);
  windows.forEach((w) => w.tabs.forEach((t) => t.group != null && used.add(t.group)));
  const sn = { id: uid(), at: Date.now(), kind, name, windows, groups: [...used].map((id) => ({ id, title: gm[id]?.title || '', color: gm[id]?.color || 'grey', collapsed: !!gm[id]?.collapsed })), count: windows.reduce((a, w) => a + w.tabs.length, 0), sig: sigOf(windows) };
  if (!sn.count) return null; await db.put('snapshots', sn); return sn;
}
export async function autoSnapshot() {
  const s = await getSettings(); if (!s.modules.sessions) return;
  const { recovery } = await chrome.storage.local.get('recovery'); if (recovery) return; // keep the pre-crash snapshot until the user decides
  const list = (await db.all('snapshots')).filter((x) => x.kind === 'auto').sort((a, b) => b.at - a.at);
  const sn = await snapshot({ kind: 'auto' }); if (!sn) return;
  if (list[0] && list[0].sig === sn.sig) { await db.del('snapshots', sn.id); return; }
  for (const old of list.slice(Math.max(0, s.sessions.keepAuto - 1))) await db.del('snapshots', old.id);
}
export const listSnapshots = async () => (await db.all('snapshots')).sort((a, b) => b.at - a.at).map(({ windows, ...r }) => ({ ...r, windows: windows.length, tabs: windows.map((w) => w.tabs.map((t) => ({ title: t.title, url: t.url }))) }));
async function openGroup(urls, windowId, grp, { lazy }) {
  const tabs = []; for (const [i, u] of urls.entries()) tabs.push(await chrome.tabs.create({ url: lazy && i > 0 ? parkedUrl({ url: u.url, title: u.title, lazy: true }) : u.url, active: false, windowId }));
  if (grp) { const gid = await chrome.tabs.group({ tabIds: tabs.map((t) => t.id), createProperties: { windowId } }); await chrome.tabGroups.update(gid, { title: grp.title, color: grp.color }); }
  return tabs;
}
export async function restoreSnapshot(id, { target = 'new', lazy = true } = {}) {
  const sn = await db.get('snapshots', id); if (!sn) return false; const gm = Object.fromEntries(sn.groups.map((g) => [g.id, g]));
  for (const [wi, w] of sn.windows.entries()) {
    const urls = w.tabs.map((t) => (lazy && !t.active ? parkedUrl({ url: t.url, title: t.title, lazy: true }) : t.url));
    let win, tabs;
    if (target === 'current' && wi === 0) { win = await chrome.windows.getCurrent(); tabs = []; for (const u of urls) tabs.push(await chrome.tabs.create({ url: u, active: false, windowId: win.id })); }
    else { win = await chrome.windows.create({ url: urls, focused: wi === 0 }); tabs = win.tabs; }
    const byGroup = {};
    w.tabs.forEach((t, i) => { if (!tabs[i]) return; if (t.pinned) chrome.tabs.update(tabs[i].id, { pinned: true }); else if (t.group != null) (byGroup[t.group] ??= []).push(tabs[i].id); });
    for (const [g, ids] of Object.entries(byGroup)) { const gid = await chrome.tabs.group({ tabIds: ids, createProperties: { windowId: win.id } }); const m = gm[g]; if (m) await chrome.tabGroups.update(gid, { title: m.title, color: m.color, collapsed: m.collapsed }); }
    const ai = w.tabs.findIndex((t) => t.active); if (ai >= 0 && tabs[ai]) chrome.tabs.update(tabs[ai].id, { active: true });
  }
  return true;
}
export const deleteSnapshot = (id) => db.del('snapshots', id);
export async function renameSnapshot(id, name) { const s = await db.get('snapshots', id); if (s) { s.name = name; s.kind = s.kind === 'auto' ? 'manual' : s.kind; await db.put('snapshots', s); } }

/* Saved tab groups (named, portable) */
export const savedGroups = async () => (await chrome.storage.local.get('savedGroups')).savedGroups || [];
export async function saveGroup(groupId) {
  const tabs = await chrome.tabs.query({ groupId }); const g = await chrome.tabGroups.get(groupId);
  const entry = { id: uid(), at: Date.now(), title: g.title || 'Group', color: g.color, tabs: tabs.map((t) => { const o = isParked(t.url) ? parseParked(t.url) : null; return { url: o ? o.url : t.url, title: o ? o.title : t.title }; }).filter((t) => isHttp(t.url)) };
  await chrome.storage.local.set({ savedGroups: [...(await savedGroups()), entry] }); return entry;
}
export async function restoreGroup(id, { lazy = true } = {}) {
  const g = (await savedGroups()).find((x) => x.id === id); if (!g) return false; const w = await chrome.windows.getCurrent();
  await openGroup(g.tabs, w.id, { title: g.title, color: g.color }, { lazy }); return true;
}
export const deleteGroup = async (id) => chrome.storage.local.set({ savedGroups: (await savedGroups()).filter((g) => g.id !== id) });
export async function groupByDomain(windowId) {
  const tabs = (await chrome.tabs.query({ windowId })).filter((t) => !t.pinned && isHttp(isParked(t.url) ? parseParked(t.url).url : t.url));
  const by = {}; for (const t of tabs) { const u = isParked(t.url) ? parseParked(t.url).url : t.url; (by[new URL(u).hostname.replace(/^www\./, '')] ??= []).push(t.id); }
  const colors = ['blue', 'cyan', 'green', 'orange', 'pink', 'purple', 'red', 'yellow', 'grey']; let i = 0;
  for (const [h, ids] of Object.entries(by)) if (ids.length > 1) { const gid = await chrome.tabs.group({ tabIds: ids, createProperties: { windowId } }); await chrome.tabGroups.update(gid, { title: h, color: colors[i++ % colors.length] }); }
}
export async function checkRecovery() {
  const s = await getSettings(); if (!s.modules.sessions || !s.sessions.recoverOnStartup) return;
  const last = (await db.all('snapshots')).filter((x) => x.kind === 'auto').sort((a, b) => b.at - a.at)[0]; if (!last || last.count < 4) return;
  const now = (await chrome.tabs.query({})).length;
  if (now <= Math.max(1, Math.floor(last.count * 0.3))) { await chrome.storage.local.set({ recovery: { id: last.id, count: last.count, at: last.at } }); chrome.action.setBadgeText({ text: '!' }); chrome.action.setBadgeBackgroundColor({ color: '#c2410c' }); }
}
export async function clearRecovery() { await chrome.storage.local.remove('recovery'); chrome.action.setBadgeText({ text: '' }); }
