import { S, save, statOf, whenReady } from '../lib/state.js';
import { isHttp, isParked, parseParked, faviconUrl } from '../lib/util.js';
import { probe } from './tabops.js';

export async function sampleTab(t) {
  const p = await probe(t.id); if (!p) return null;
  S.heap[t.id] = { b: p.heap || 0, at: Date.now(), media: p.media, net: p.net }; return p;
}
/** Active tabs only: cheap, runs from the 1-minute tick. Builds the per-tab "RAM while active" statistics. */
export async function sampleActive() {
  await whenReady();
  for (const t of await chrome.tabs.query({ active: true })) {
    if (t.incognito || !isHttp(t.url) || isParked(t.url)) continue;
    const p = await sampleTab(t);
    if (p?.heap) { const st = statOf(t.id); st.ramSum += p.heap; st.ramN++; st.ramMax = Math.max(st.ramMax, p.heap); }
  }
  save();
}
export async function sampleAll() {
  const tabs = (await chrome.tabs.query({})).filter((t) => isHttp(t.url) && !t.discarded && !t.incognito);
  for (let i = 0; i < tabs.length; i += 8) await Promise.all(tabs.slice(i, i + 8).map(sampleTab));
  save();
}
export async function overview({ sample = false } = {}) {
  await whenReady(); if (sample) await sampleAll();
  const [tabs, groups, wins] = await Promise.all([chrome.tabs.query({}), chrome.tabGroups.query({}), chrome.windows.getAll()]);
  let mem = null; try { mem = await chrome.system.memory.getInfo(); } catch { /* */ }
  const gm = Object.fromEntries(groups.map((g) => [g.id, g]));
  const rows = tabs.map((t) => {
    const parked = isParked(t.url); const pk = parked ? parseParked(t.url) : null; const url = pk ? pk.url : t.url || t.pendingUrl || '';
    const h = S.heap[t.id]; const st = S.stats[t.id] || {};
    const state = S.frozen.has(t.id) ? 'stopped' : parked ? (pk.lazy ? 'unloaded' : 'suspended') : t.discarded ? 'discarded' : t.status === 'loading' ? 'loading' : t.active ? 'active' : 'loaded';
    const media = t.audible ? 'playing (audio)' : h?.media?.playing ? 'playing' : h?.media?.count ? 'paused' : '';
    const n = h?.net; const conn = state === 'stopped' ? 'stopped' : S.blocked.includes(t.id) ? 'bg-blocked' : n ? `${n.ws + n.es} sock / ${n.xhr + n.fetch} req` : '';
    return { id: t.id, windowId: t.windowId, index: t.index, title: (pk ? pk.title : t.title) || url, url, host: (() => { try { return new URL(url).hostname; } catch { return ''; } })(),
      favicon: faviconUrl(url, 32), state, active: t.active, pinned: t.pinned, audible: !!t.audible, muted: !!t.mutedInfo?.muted, groupId: t.groupId, groupTitle: gm[t.groupId]?.title || '',
      heap: parked || t.discarded ? null : h?.b ?? null, heapAt: h?.at || 0, media, conn, lastAccessed: t.lastAccessed || 0,
      activeMs: st.activeMs || 0, activations: st.count || 0, ramAvg: st.ramN ? st.ramSum / st.ramN : 0, ramMax: st.ramMax || 0 };
  });
  const c = (f) => rows.filter(f).length;
  return { rows, groups, windows: wins.length, mem,
    summary: { total: rows.length, active: c((r) => r.active), loaded: c((r) => ['active', 'loaded', 'loading'].includes(r.state)), suspended: c((r) => r.state === 'suspended'), unloaded: c((r) => r.state === 'unloaded'), discarded: c((r) => r.state === 'discarded'), stopped: c((r) => r.state === 'stopped'), audible: c((r) => r.audible), playing: c((r) => r.media.startsWith('playing')), loading: c((r) => r.state === 'loading'), heap: rows.reduce((a, r) => a + (r.heap || 0), 0) } };
}
