import { $, h, send, toast, fmtAgo, fmtDur, fmtMB, fmtDate } from './ui.js';
let data = null, sortKey = 'index', sortDir = 1; const sel = new Set(); let stateFilter = null;
const COLS = [['', null], ['Tab', 'title'], ['State', 'state'], ['Win / group', 'windowId'], ['JS heap', 'heap'], ['Playback', 'media'], ['Connections', 'conn'], ['Last active', 'lastAccessed'], ['Active time', 'activeMs'], ['Avg heap', 'ramAvg'], ['Actions', null]];
const STATES = ['active', 'loaded', 'loading', 'suspended', 'unloaded', 'discarded', 'stopped'];
const cmd = async (c, ids, label, args) => { try { const n = await send({ type: 'tf:cmd', cmd: c, tabIds: ids, args }); toast(`${label || c}: ${n} tab(s)`); await load(); } catch (e) { toast(e.message); } };

function parseQuery(q) {
  const f = { text: [], state: null, win: null, audible: false };
  for (const w of q.toLowerCase().split(/\s+/).filter(Boolean)) { if (w.startsWith('state:')) f.state = w.slice(6); else if (w.startsWith('win:')) f.win = +w.slice(4); else if (w === 'audible') f.audible = true; else f.text.push(w); }
  return f;
}
function rows() {
  const f = parseQuery($('#q').value); const winIds = [...new Set(data.rows.map((r) => r.windowId))];
  let r = data.rows.filter((x) => (!stateFilter || x.state === stateFilter) && (!f.state || x.state === f.state) && (!f.win || winIds.indexOf(x.windowId) + 1 === f.win) && (!f.audible || x.audible) && f.text.every((t) => (x.title + ' ' + x.url).toLowerCase().includes(t)));
  const v = (x) => { const k = sortKey === 'index' ? x.windowId * 1e4 + x.index : x[sortKey]; return typeof k === 'string' ? k.toLowerCase() : k ?? -1; };
  return r.sort((a, b) => (v(a) < v(b) ? -1 : v(a) > v(b) ? 1 : 0) * sortDir);
}
function render() {
  if (!data) return; const s = data.summary;
  $('#stats').replaceChildren(...[['Open', s.total], ['Windows', data.windows], ['Active', s.active], ['Loaded', s.loaded], ['Suspended', s.suspended], ['Unloaded', s.unloaded], ['Discarded', s.discarded], ['Playing', s.playing], ['Stopped', s.stopped]].map(([l, n]) => h('div', { class: 'stat' }, h('b', {}, n), h('span', {}, l))));
  const m = data.mem; const used = m ? m.capacity - m.availableCapacity : 0;
  $('#mem').replaceChildren(h('div', { class: 'small' }, m ? `System memory: ${fmtMB(used)} used of ${fmtMB(m.capacity)} (${fmtMB(m.availableCapacity)} free).  ` : 'System memory unavailable.  ', `Open tabs' JS heap (measured, not total RAM): ${fmtMB(s.heap)}`), m && h('div', { class: 'meter', role: 'img', 'aria-label': 'System memory used' }, h('i', { style: { width: Math.round((used / m.capacity) * 100) + '%' } })));
  $('#chips').replaceChildren(...STATES.map((x) => h('button', { class: 'chip', 'aria-pressed': stateFilter === x, onclick: () => { stateFilter = stateFilter === x ? null : x; render(); } }, `${x} ${data.rows.filter((r) => r.state === x).length}`)));
  const list = rows(); $('#empty').hidden = list.length > 0;
  $('#head').replaceChildren(h('th', { class: 'nosort' }, h('input', { type: 'checkbox', 'aria-label': 'Select all shown', onchange: (e) => { list.forEach((r) => (e.target.checked ? sel.add(r.id) : sel.delete(r.id))); render(); } })), ...COLS.slice(1).map(([l, k]) => h('th', { class: k ? '' : 'nosort', onclick: k && (() => { sortDir = sortKey === k ? -sortDir : 1; sortKey = k; render(); }), 'aria-sort': sortKey === k ? (sortDir > 0 ? 'ascending' : 'descending') : 'none' }, l + (sortKey === k ? (sortDir > 0 ? ' ▲' : ' ▼') : ''))));
  const wins = [...new Set(data.rows.map((r) => r.windowId))];
  $('#body').replaceChildren(...list.map((r) => h('tr', { class: sel.has(r.id) ? 'sel' : '' },
    h('td', {}, h('input', { type: 'checkbox', checked: sel.has(r.id), 'aria-label': 'Select tab', onchange: (e) => { e.target.checked ? sel.add(r.id) : sel.delete(r.id); render(); } })),
    h('td', {}, h('div', { class: 'ttl' }, h('img', { class: 'fav', src: r.favicon, alt: '' }), h('div', {}, h('b', { title: r.title }, (r.pinned ? '📌 ' : '') + r.title), h('span', { title: r.url }, r.url)))),
    h('td', { class: 's-' + r.state }, h('span', { class: 'dot' }), r.state),
    h('td', {}, 'W' + (wins.indexOf(r.windowId) + 1), r.groupTitle ? ' / ' + r.groupTitle : r.groupId >= 0 ? ' / group' : ''),
    h('td', { class: 'num', title: r.heapAt ? 'sampled ' + fmtAgo(r.heapAt) + ' ago' : '' }, r.heap == null ? '-' : fmtMB(r.heap)),
    h('td', {}, r.media || '-'), h('td', {}, r.conn || '-'), h('td', {}, r.active ? 'now' : fmtAgo(r.lastAccessed)), h('td', { class: 'num' }, r.activeMs ? fmtDur(r.activeMs) : '-'), h('td', { class: 'num' }, r.ramAvg ? fmtMB(r.ramAvg) : '-'),
    h('td', { class: 'acts' }, ...[['focus', 'Go'], ['suspend', 'Suspend'], ['unload', 'Unload'], ['discard', 'Discard'], ['restore', 'Restore'], r.state === 'stopped' ? ['resumeNet', 'Resume'] : ['stopNet', 'Stop'], ['close', '✕']].map(([c, l]) => h('button', { class: 'ghost' + (c === 'close' ? ' danger' : ''), title: c, onclick: () => cmd(c, [r.id], c) }, l))))));
  $('#grp').replaceChildren(...(data.groups.length ? [h('b', { class: 'small' }, 'Tab groups:')] : []), ...data.groups.map((g) => h('span', { class: 'row small' }, h('span', { class: 'chip', style: { border: '1px solid var(--rule)' } }, g.title || 'untitled'), ...[['saveGroup', 'Save'], ['suspendGroup', 'Suspend'], ['closeGroup', 'Close']].map(([c, l]) => h('button', { class: 'ghost small', onclick: () => cmd(c, null, l, { groupId: g.id }) }, l)))));
  const ids = [...sel].filter((i) => data.rows.some((r) => r.id === i)); const bk = ids.length ? ids : null;
  $('#bulk').replaceChildren(h('b', { class: 'small' }, ids.length ? `${ids.length} selected:` : 'Bulk (inactive tabs):'),
    ...(ids.length ? [['suspend', 'Suspend'], ['unload', 'Unload'], ['discard', 'Discard'], ['restore', 'Restore'], ['stopNet', 'Stop connections'], ['resumeNet', 'Resume'], ['mute', 'Mute'], ['close', 'Close']] : [['suspendInactive', 'Suspend'], ['unloadInactive', 'Unload'], ['discardInactive', 'Discard'], ['restoreAll', 'Restore all'], ['stopNetInactive', 'Stop connections'], ['resumeNetAll', 'Resume stopped'], ['groupByDomain', 'Group by domain'], ['closeDuplicates', 'Close duplicates'], ['closeSuspended', 'Close suspended']]).map(([c, l]) => h('button', { class: c === 'close' ? 'danger' : '', onclick: () => cmd(c, bk, l) }, l)),
    ids.length ? h('button', { class: 'ghost', onclick: () => { sel.clear(); render(); } }, 'Clear selection') : null);
}
async function load(sample = false) {
  try { data = await send({ type: 'tf:overview', sample }); } catch (e) { toast(e.message); return; }
  const live = new Set(data.rows.map((r) => r.id)); [...sel].forEach((i) => !live.has(i) && sel.delete(i)); render();
}
$('#q').oninput = render; $('#refresh').onclick = () => load(true);
let timer; $('#auto').onchange = (e) => { clearInterval(timer); if (e.target.checked) timer = setInterval(() => load(true), 10000); };
setInterval(() => !document.hidden && load(false), 4000);
for (const b of document.querySelectorAll('nav button')) b.onclick = () => { document.querySelectorAll('nav button').forEach((x) => x.setAttribute('aria-selected', x === b)); for (const v of ['tabs', 'sessions', 'groups']) $('#v-' + v).hidden = v !== b.dataset.v; if (b.dataset.v === 'sessions') loadSnaps(); if (b.dataset.v === 'groups') loadGroups(); };

async function loadSnaps() {
  const list = await send({ type: 'tf:snapshots' });
  $('#snaps').replaceChildren(...(list.length ? list.map((s) => h('div', { class: 'card' }, h('div', { class: 'row' }, h('b', {}, s.name || (s.kind === 'auto' ? 'Automatic snapshot' : 'Snapshot')), h('span', { class: 'dim small' }, `${fmtDate(s.at)} - ${s.count} tabs in ${s.windows} window(s)`), h('span', { class: 'grow' }),
    h('button', { onclick: async () => { await send({ type: 'tf:restoreSnapshot', id: s.id, opts: { target: 'new', lazy: true } }); toast('Restoring as lazy tabs'); } }, 'Restore (new window)'),
    h('button', { onclick: async () => { await send({ type: 'tf:restoreSnapshot', id: s.id, opts: { target: 'current', lazy: true } }); toast('Restoring'); } }, 'Restore here'),
    h('button', { onclick: async () => { const n = prompt('Name', s.name || ''); if (n != null) { await send({ type: 'tf:renameSnapshot', id: s.id, name: n }); loadSnaps(); } } }, 'Rename'),
    h('button', { class: 'danger', onclick: async () => { await send({ type: 'tf:deleteSnapshot', id: s.id }); loadSnaps(); } }, 'Delete')),
    h('details', {}, h('summary', { class: 'small dim' }, 'Tabs'), h('ul', { class: 'small' }, ...s.tabs.flat().slice(0, 200).map((t) => h('li', {}, t.title || t.url)))))) : [h('p', { class: 'dim' }, 'No snapshots yet. Automatic snapshots are taken on the interval set in Settings.')]));
}
async function loadGroups() {
  const g = await send({ type: 'tf:savedGroups' });
  $('#sgroups').replaceChildren(...(g.length ? g.map((x) => h('div', { class: 'card row' }, h('b', {}, x.title), h('span', { class: 'dim small' }, `${x.tabs.length} tabs - ${fmtDate(x.at)}`), h('span', { class: 'grow' }), h('button', { onclick: async () => { await send({ type: 'tf:restoreGroup', id: x.id }); toast('Opened as lazy group'); } }, 'Open'), h('button', { class: 'danger', onclick: async () => { await send({ type: 'tf:deleteGroup', id: x.id }); loadGroups(); } }, 'Delete'))) : [h('p', { class: 'dim' }, 'No saved groups.')]));
}
$('#snap').onclick = async () => { await send({ type: 'tf:snapshot', name: $('#sname').value }); $('#sname').value = ''; loadSnaps(); toast('Snapshot saved'); };
const rec = await send({ type: 'tf:recovery' }).catch(() => null);
if (rec) $('#banner').append(h('div', { class: 'banner' }, `The last automatic snapshot had ${rec.count} tabs but far fewer are open now. `, h('button', { onclick: async () => { await send({ type: 'tf:recover', restore: true }); location.reload(); } }, 'Restore it (lazy)'), ' ', h('button', { onclick: async () => { await send({ type: 'tf:recover' }); location.reload(); } }, 'Dismiss')));
const hash = new URLSearchParams(location.hash.slice(1)); if (hash.get('q')) $('#q').value = hash.get('q');
if (location.hash === '#search') $('#q').focus(); if (location.hash === '#sessions') document.querySelector('[data-v=sessions]').click();
await load(true);
