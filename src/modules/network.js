import { S, whenReady, save } from '../lib/state.js';
import { getSettings } from '../lib/settings.js';
import { resolve } from '../lib/rules.js';
import { isHttp } from '../lib/util.js';

const SAFE = ['media', 'ping', 'websocket', 'webtransport', 'csp_report', 'other'];
const AGGR = [...SAFE, 'xmlhttprequest', 'image', 'font', 'object'];
const ALL = ['sub_frame', 'stylesheet', 'script', 'image', 'font', 'object', 'xmlhttprequest', 'ping', 'csp_report', 'media', 'websocket', 'webtransport', 'other'];
let timer;

/** Rebuilds the session DNR rules: block selected resource types for inactive (and explicitly stopped) tabs. */
export async function syncBlock() {
  await whenReady(); const s = await getSettings();
  const tabs = await chrome.tabs.query({}); const live = new Set(tabs.map((t) => t.id));
  const safe = [], aggr = [];
  if (s.modules.network) for (const t of tabs) {
    if (t.active || t.incognito || !isHttp(t.url)) continue;
    const r = resolve(t.url, s); if (r.exempt) continue;
    const mode = r.network ?? s.network.blockBackground; if (!mode || mode === 'off') continue;
    if (t.audible && s.network.excludeAudible) continue;
    if (t.pinned && s.network.excludePinned) continue;
    if (t.status === 'loading' && !s.network.blockWhileLoading) continue;
    (mode === 'aggressive' ? aggr : safe).push(t.id);
  }
  const frozen = [...S.frozen].filter((i) => live.has(i)); S.frozen = new Set(frozen);
  const locked = s.modules.media ? [...S.mediaLocked].filter((i) => live.has(i)) : []; S.mediaLocked = new Set(locked);
  const rules = []; let id = 1;
  const add = (ids, types) => ids.length && rules.push({ id: id++, priority: 1, action: { type: 'block' }, condition: { tabIds: ids, resourceTypes: types } });
  add(safe, SAFE); add(aggr, AGGR); add(frozen, ALL);
  // Media gate, enforced by the browser: video/segment requests of a "locked" tab are blocked until the user interacts with a player.
  if (locked.length) rules.push({ id: id++, priority: 2, action: { type: 'block' }, condition: { tabIds: locked, resourceTypes: ['media', 'xmlhttprequest', 'other'], regexFilter: '(\\.(m3u8|mpd|m4s|ts|mp4|m4v|webm|cmfv)(\\?|#|$))|videoplayback|[?&]mime=video' } });
  const sig = JSON.stringify(rules); S.blocked = [...safe, ...aggr, ...frozen, ...locked]; save();
  if (sig === S.blockSig) return; S.blockSig = sig;
  const cur = await chrome.declarativeNetRequest.getSessionRules();
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: cur.map((r) => r.id), addRules: rules });
}
const later = () => { clearTimeout(timer); timer = setTimeout(() => syncBlock().catch(() => {}), 400); };
export function register() {
  chrome.tabs.onActivated.addListener(() => syncBlock().catch(() => {})); // immediate: un-block the tab being shown
  chrome.tabs.onUpdated.addListener((_, ci) => { if (ci.status || ci.audible !== undefined || ci.pinned !== undefined) later(); });
  chrome.tabs.onRemoved.addListener(later);
  chrome.webNavigation.onBeforeNavigate.addListener((d) => { if (d.frameId === 0 && (S.frozen.has(d.tabId) || S.mediaLocked.has(d.tabId))) { S.frozen.delete(d.tabId); S.mediaLocked.delete(d.tabId); later(); } }); // user navigated: lift "stopped" state
}
