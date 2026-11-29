import { $, h, send, toast, download, fmtDate } from './ui.js';
import * as db from '../lib/db.js';
import { getSettings } from '../lib/settings.js';
import { PAGE_SIZES } from '../lib/pdf.js';
let items = [], cur = null, url = null; const S = await getSettings(); const ov = { ...S.catalogue.pdf };
const hash = new URLSearchParams(location.hash.slice(1));
const fields = [['pageSize', Object.keys(PAGE_SIZES)], ['orientation', ['portrait', 'landscape']], ['layout', ['grid', 'list', 'compact']], ['sort', ['window', 'title', 'url', 'domain', 'lastActive', 'activeTime', 'ram']], ['sortDir', ['asc', 'desc']]];
$('#opts').append(...fields.map(([k, o]) => h('label', { class: 'small' }, k + ' ', h('select', { onchange: (e) => (ov[k] = e.target.value) }, ...o.map((v) => h('option', { value: v, selected: ov[k] === v }, v))))),
  ...[['columns', 1], ['rows', 1], ['thumbW', 20], ['thumbH', 20]].map(([k, min]) => h('label', { class: 'small' }, k + ' ', h('input', { type: 'number', min, value: ov[k], style: { width: '64px' }, onchange: (e) => (ov[k] = +e.target.value) }))),
  ...[['includeUrl', 'URLs'], ['includeTimes', 'times'], ['includeRam', 'RAM'], ['currentWindowOnly', 'this window only'], ['includeSuspended', 'suspended'], ['forcePreviews', 'generate missing previews first']].map(([k, l]) => h('label', { class: 'small' }, h('input', { type: 'checkbox', checked: !!ov[k], onchange: (e) => (ov[k] = e.target.checked) }), ' ' + l)),
  h('label', { class: 'small' }, 'title ', h('input', { type: 'text', value: ov.title, onchange: (e) => (ov.title = e.target.value) })));
async function load(openId) {
  items = (await db.all('library')).sort((a, b) => b.createdAt - a.createdAt); draw(); const id = openId || cur?.id || items[0]?.id; if (id) open(id);
}
function draw() {
  const q = $('#q').value.toLowerCase().trim(), k = $('#kind').value;
  const list = items.filter((i) => (!k || i.kind === k) && (!q || i.name.toLowerCase().includes(q) || (i.index || []).some((x) => (x.title + ' ' + x.url).toLowerCase().includes(q))));
  $('#list').replaceChildren(...(list.length ? list.map((i) => {
    const hits = q ? (i.index || []).filter((x) => (x.title + ' ' + x.url).toLowerCase().includes(q)).slice(0, 3) : [];
    return h('button', { class: 'item', 'aria-current': cur?.id === i.id, onclick: () => open(i.id) }, h('b', {}, i.name), h('div', { class: 'small dim' }, `${i.kind === 'history' ? 'History record' : 'Catalogue'} - ${fmtDate(i.createdAt)} - ${i.tabCount} entries, ${i.pages} pages, ${(i.size / 1024).toFixed(0)} KB`), ...hits.map((x) => h('div', { class: 'small' }, '↳ ' + (x.title || x.url))));
  }) : [h('p', { class: 'dim' }, items.length ? 'Nothing matches.' : 'No PDFs yet. Create a catalogue of your open tabs.')]));
}
function open(id) {
  cur = items.find((i) => i.id === id); if (!cur) return; if (url) URL.revokeObjectURL(url); url = URL.createObjectURL(cur.blob); $('#view').src = url; draw();
  $('#tools').replaceChildren(h('b', {}, cur.name), h('span', { class: 'grow' }), h('button', { class: 'primary', onclick: () => download(cur.name + '.pdf', cur.blob) }, 'Download'),
    h('button', { onclick: async () => { const n = prompt('Rename', cur.name); if (n) { cur.name = n; await db.put('library', cur); draw(); open(cur.id); } } }, 'Rename'),
    h('button', { class: 'danger', onclick: async () => { if (!confirm('Delete this PDF?')) return; await db.del('library', cur.id); cur = null; $('#view').src = 'about:blank'; $('#tools').replaceChildren(); load(); } }, 'Delete'));
}
const showProg = (p) => { $('#prog').replaceChildren(...(p && p.running ? [`Generating previews: ${p.done} / ${p.total} - tabs are switched briefly. `, h('button', { class: 'ghost', onclick: () => send({ type: 'tf:cancelPreviews' }) }, 'Cancel')] : [])); $('#prev').disabled = !!(p && p.running); };
chrome.storage.onChanged.addListener((c, a) => { if (a === 'session' && c.previewProgress) showProg(c.previewProgress.newValue); });
showProg((await chrome.storage.session.get('previewProgress')).previewProgress);
$('#prev').onclick = async () => { try { const r = await send({ type: 'tf:forcePreviews', opts: { windowId: ov.currentWindowOnly ? (await chrome.windows.getLastFocused({ windowTypes: ['normal'] })).id : null } }); toast(r.busy ? 'Already running' : `Previews generated: ${r.done} of ${r.total}`); } catch (e) { toast(e.message, 4000); } };
$('#q').oninput = draw; $('#kind').onchange = draw;
$('#new').onclick = async () => { $('#new').disabled = true; try { const r = await send({ type: 'tf:catalogue', options: ov }); await load(r.id); if (r.autoDownload) download(cur.name + '.pdf', cur.blob); toast('Catalogue created'); } catch (e) { toast(e.message, 4000); } $('#new').disabled = false; };
await load(hash.get('open')); if (hash.get('dl') && cur) download(cur.name + '.pdf', cur.blob);
