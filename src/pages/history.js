import { $, h, toast, download, fmtDate, fmtDur, faviconUrl } from './ui.js';
import * as db from '../lib/db.js';
import { buildHistoryPdf } from '../lib/reports.js';
import { uid } from '../lib/util.js';
const PAGE = 300; let rows = [], offset = 0; const sel = new Set(); let lastFilter = null;
const CATS = ['Development', 'Video', 'Social', 'Mail', 'Docs', 'Search', 'Reference', 'Shopping', 'News', 'Uncategorized'];
const cat = $('#cat'); CATS.forEach((c) => cat.append(h('option', { value: c }, c)));
function filter() {
  const q = $('#q').value.toLowerCase().trim(), host = $('#host').value.toLowerCase().trim(), c = cat.value, min = +$('#min').value * 1000;
  const from = $('#from').value ? new Date($('#from').value).getTime() : 0, to = $('#to').value ? new Date($('#to').value).getTime() + 864e5 : Infinity;
  return (r) => r.start >= from && r.start < to && (!c || r.category === c) && (!host || r.host.includes(host)) && r.activeMs >= min && (!q || (r.title + ' ' + r.url).toLowerCase().includes(q));
}
async function search(more = false) {
  if (!more) { offset = 0; rows = []; sel.clear(); lastFilter = filter(); }
  const got = await db.scan('history', { index: 'start', dir: 'prev', filter: lastFilter, limit: PAGE, offset }); offset += got.length; rows.push(...got);
  $('#more').hidden = got.length < PAGE; render();
}
const evSummary = (r) => { const c = {}; (r.events || []).forEach((e) => (c[e.e] = (c[e.e] || 0) + 1)); return Object.entries(c).map(([k, v]) => k + (v > 1 ? '×' + v : '')).join(', '); };
function render() {
  $('#count').textContent = `${rows.length} shown${$('#more').hidden ? '' : '+'}`;
  $('#body').replaceChildren(...rows.map((r) => h('tr', { class: sel.has(r.id) ? 'sel' : '' },
    h('td', {}, h('input', { type: 'checkbox', checked: sel.has(r.id), 'aria-label': 'Select', onchange: (e) => { e.target.checked ? sel.add(r.id) : sel.delete(r.id); render(); } })), h('td', {}, fmtDate(r.start)),
    h('td', {}, h('div', { class: 'ttl' }, h('img', { class: 'fav', src: faviconUrl(r.url), alt: '' }), h('div', {}, h('b', {}, h('a', { href: r.url, target: '_blank', rel: 'noreferrer' }, r.title || r.host)), h('span', {}, r.url)))),
    h('td', {}, h('select', { 'aria-label': 'Category', onchange: async (e) => { r.category = e.target.value; await db.put('history', r); } }, ...[...new Set([...CATS, r.category])].map((c) => h('option', { value: c, selected: c === r.category }, c)))),
    h('td', { class: 'num' }, fmtDur(r.activeMs)), h('td', { class: 'num' }, r.end ? fmtDur(r.end - r.start) : 'open'), h('td', { class: 'num' }, r.activations), h('td', { class: 'small dim' }, evSummary(r)))));
  const by = {}; rows.forEach((r) => (by[r.host] = (by[r.host] || 0) + r.activeMs));
  const top = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 10); const mx = top[0]?.[1] || 1;
  $('#top').replaceChildren(...top.map(([k, v]) => h('div', { class: 'row small' }, h('span', { style: { width: '220px' } }, k), h('span', { class: 'meter grow', style: { maxWidth: '400px' } }, h('i', { style: { width: (v / mx) * 100 + '%' } })), fmtDur(v))));
}
const del = async (ids) => { await db.removeKeys('history', ids); ids.forEach((i) => sel.delete(i)); rows = rows.filter((r) => !ids.includes(r.id)); render(); toast(`Deleted ${ids.length}`); };
$('#go').onclick = () => search(); $('#q').onkeydown = (e) => e.key === 'Enter' && search(); $('#more').onclick = () => search(true);
$('#selall').onclick = () => { rows.forEach((r) => sel.add(r.id)); render(); };
$('#del').onclick = () => sel.size && confirm(`Delete ${sel.size} entries?`) && del([...sel]);
$('#delall').onclick = () => rows.length && confirm(`Delete all ${rows.length} shown entries?`) && del(rows.map((r) => r.id));
const stamp = () => new Date().toISOString().slice(0, 10);
$('#json').onclick = () => download(`tabforge-history-${stamp()}.json`, JSON.stringify(rows, null, 1));
$('#csv').onclick = () => { const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"'; download(`tabforge-history-${stamp()}.csv`, ['start,title,url,category,active_s,open_s,activations'].concat(rows.map((r) => [fmtDate(r.start), q(r.title), q(r.url), q(r.category), Math.round(r.activeMs / 1000), r.end ? Math.round((r.end - r.start) / 1000) : '', r.activations].join(','))).join('\n'), 'text/csv'); };
$('#pdf').onclick = async () => {
  if (!rows.length) return toast('Nothing to save');
  const { bytes, pages } = await buildHistoryPdf(rows.slice(0, 3000), { title: 'Browsing history record' });
  await db.put('library', { id: uid(), kind: 'history', name: 'history-' + stamp(), createdAt: Date.now(), tabCount: rows.length, pages, size: bytes.length, blob: new Blob([bytes], { type: 'application/pdf' }), index: rows.slice(0, 3000).map((r) => ({ title: r.title, url: r.url })) });
  toast('Saved to PDF library'); location.href = 'catalogues.html';
};
await search();
