import { $, h, send, toast } from './ui.js';
import { isParked, parseParked } from '../lib/util.js';
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const real = tab && isParked(tab.url) ? parseParked(tab.url).url : tab?.url || '';
const st = await send({ type: 'tf:state', tabId: tab?.id }); const S = st.settings;
const cmd = async (c, args, label) => { try { const n = await send({ type: 'tf:cmd', cmd: c, tab, args }); toast(label ? `${label}: ${n}` : 'Done'); } catch (e) { toast(e.message); } };
$('#cur').append(h('img', { class: 'fav', src: `${chrome.runtime.getURL('/_favicon/')}?pageUrl=${encodeURIComponent(real)}&size=32` }), h('div', { class: 'grow' }, h('div', { class: 't' }, tab?.title || ''), h('div', { class: 'small dim' }, (() => { try { return new URL(real).hostname; } catch { return ''; } })() + (isParked(tab?.url) ? ' (suspended)' : '') + (st.frozen ? ' (connections stopped)' : ''))));
const mk = (box, items) => items.forEach(([c, t, a]) => $(box).append(h('button', { onclick: () => cmd(c, a, t) }, t)));
mk('#tab', [['suspend', 'Suspend'], ['unload', 'Unload'], ['discard', 'Discard'], ['restore', 'Restore'], ['stopNet', 'Stop connections'], ['resumeNet', 'Resume connections'], ['whitelistSite', 'Never touch site'], ['blacklistSite', 'Always release site'], ['allowAutoplay', 'Allow autoplay'], ['blockAutoplay', 'Block autoplay'], ['closeLeft', 'Close left / above'], ['closeRight', 'Close right / below']]);
mk('#win', [['snapshotWindow', 'Save window tabs'], ['catalogueWindow', 'Window -> PDF'], ['forcePreviews', 'Generate missing previews'], ['suspendInactiveWin', 'Suspend inactive here'], ['discardInactiveWin', 'Discard inactive here'], ['groupByDomain', 'Group by domain']].map(([c, t]) => [c === 'forcePreviews' ? 'forcePreviewsWindow' : c, t]));
mk('#all', [['suspendInactive', 'Suspend inactive'], ['discardInactive', 'Discard inactive'], ['unloadInactive', 'Unload inactive'], ['restoreAll', 'Restore all'], ['stopNetInactive', 'Stop inactive connections'], ['groupByDomain', 'Group by domain'], ['snapshot', 'Save snapshot'], ['closeDuplicates', 'Close duplicates']]);
for (const [k, label] of [['lazy', 'Lazy'], ['suspend', 'Suspend'], ['network', 'Network'], ['media', 'Media'], ['history', 'History'], ['sessions', 'Sessions'], ['catalogue', 'Catalogue'], ['xvideo', 'X video']])
  $('#mods').append(h('label', {}, h('input', { type: 'checkbox', checked: !!S.modules[k], onchange: (e) => send({ type: 'tf:setModule', name: k, on: e.target.checked }) }), label));
$('#dash').onclick = () => cmd('openDashboard'); $('#opt').onclick = () => cmd('openSettings'); $('#hist').onclick = () => cmd('openHistory'); $('#pdf').onclick = () => cmd('catalogue'); $('#dl').onclick = () => cmd('openDownloads');
const host = (() => { try { return new URL(real).hostname.replace(/^www\./, ''); } catch { return ''; } })();
const rule = S.rules.find((r) => r.pattern === host); $('#res-q').value = rule?.quality || '';
$('#res-q').onchange = async (e) => { await send({ type: 'tf:cmd', cmd: 'setQuality', tab, args: { q: e.target.value } }).catch(() => {}); };
$('#rem').onclick = async () => { await cmd('rememberQuality', {}, 'Saved'); };
try { // media gate diagnostics: is the page-world gate present and what is it doing?
  const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: () => (window.__tfMediaInfo ? window.__tfMediaInfo() : null) });
  const g = r?.result; $('#gate').textContent = !S.modules.media ? '' : g ? `Media gate active: ${g.cfg?.autoplay === 'allow' || g.cfg?.off ? 'allowed on this site' : 'blocking'}, ${g.held} downloads held, ${g.deferred} sources deferred` : /^https?:/.test(real) && !isParked(tab.url) ? 'Media gate not present in this page - reload the tab.' : '';
} catch { /* restricted page */ }
try { const { scriptStatus: ss } = await chrome.storage.local.get('scriptStatus'); if (ss && ss.errors.length) $('#gate').textContent += ' Script registration problem: ' + ss.errors[0]; } catch { /* */ }
const rec = await send({ type: 'tf:recovery' });
if (rec) $('#banner').append(h('div', { class: 'banner' }, `Your previous session had ${rec.count} tabs. `, h('button', { onclick: async () => { await send({ type: 'tf:recover', restore: true }); toast('Restoring (lazily)'); } }, 'Restore'), ' ', h('button', { onclick: async () => { await send({ type: 'tf:recover' }); location.reload(); } }, 'Dismiss')));
let t; $('#q').oninput = (e) => { clearTimeout(t); t = setTimeout(async () => {
  const q = e.target.value.toLowerCase().trim(); const box = $('#res'); box.replaceChildren(); if (!q) return;
  const { rows } = await send({ type: 'tf:overview' });
  rows.filter((r) => r.title.toLowerCase().includes(q) || r.url.toLowerCase().includes(q)).slice(0, 12).forEach((r) => box.append(h('button', { onclick: async () => { await send({ type: 'tf:cmd', cmd: 'focus', tabIds: [r.id] }); window.close(); } }, h('img', { class: 'fav', src: r.favicon }), h('span', { class: 'grow', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, r.title), h('span', { class: 'dim small' }, r.state))));
}, 120); };
