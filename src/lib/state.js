import { debounce } from './util.js';
/** Volatile runtime state, mirrored to chrome.storage.session (RAM-only, wiped on browser restart) so it survives service-worker sleep. */
const KEY = 'tfState';
export const S = { activeIds: new Set(), newTabs: new Set(), frozen: new Set(), stats: {}, heap: {}, scroll: {}, visit: {}, cur: null, startupUntil: 0, blockSig: '', blocked: [], mediaLocked: new Set(), forcing: false, cancelForce: false };
const dump = () => ({ ...S, activeIds: [...S.activeIds], newTabs: [...S.newTabs], frozen: [...S.frozen], mediaLocked: [...S.mediaLocked] });
let ready;
export const whenReady = () => (ready ??= load());
async function load() {
  try {
    const o = (await chrome.storage.session.get(KEY))[KEY] || {};
    for (const k of ['stats', 'heap', 'scroll', 'visit']) S[k] = o[k] || {};
    S.frozen = new Set(o.frozen || []); S.mediaLocked = new Set(o.mediaLocked || []); S.newTabs = new Set(o.newTabs || []);
    S.cur = o.cur || null; S.startupUntil = o.startupUntil || 0; S.blockSig = o.blockSig || ''; S.blocked = o.blocked || [];
  } catch { /* first run */ }
  const tabs = await chrome.tabs.query({}); const ids = new Set(tabs.map((t) => t.id));
  S.activeIds = new Set(tabs.filter((t) => t.active).map((t) => t.id));
  for (const k of ['stats', 'heap', 'scroll', 'visit']) for (const id of Object.keys(S[k])) if (!ids.has(+id)) delete S[k][id];
  S.frozen = new Set([...S.frozen].filter((i) => ids.has(i))); S.mediaLocked = new Set([...S.mediaLocked].filter((i) => ids.has(i)));
}
export const save = debounce(() => chrome.storage.session.set({ [KEY]: dump() }).catch(() => {}), 1000);
export const statOf = (id) => (S.stats[id] ??= { first: 0, last: 0, count: 0, activeMs: 0, ramSum: 0, ramN: 0, ramMax: 0 });
export function forget(id) { for (const k of ['stats', 'heap', 'scroll', 'visit']) delete S[k][id]; S.activeIds.delete(id); S.newTabs.delete(id); S.frozen.delete(id); save(); }
