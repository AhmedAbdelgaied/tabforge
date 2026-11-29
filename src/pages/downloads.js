import { $, h, send, toast, fmtDur } from './ui.js';
import { getSettings, saveSettings } from '../lib/settings.js';
import { isParked, parseParked, uid } from '../lib/util.js';

const COLORS = ['#1f7a6d', '#4a6fa5', '#c9791a', '#8a5aa8', '#b4412c', '#3d8f4f', '#a0577a', '#5a7d9a'];
let ST = null, src = null, sections = [], sel = 0, opts = {}; const open = new Set();
const T = (s) => { if (s == null) return ''; s = Math.max(0, +s); const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60; return `${hh}:${String(mm).padStart(2, '0')}:${ss.toFixed(1).padStart(4, '0')}`; };
const P = (v) => { v = String(v).trim(); if (!v) return null; const p = v.split(':').map(Number); if (p.some(isNaN)) return null; return p.reduce((a, x) => a * 60 + x, 0); };
const call = (type, extra) => send({ type, ...extra });
const err = (e) => toast(e.message || String(e), 5000);

/* ------------------------------------------------ status / permissions */
async function refresh() {
  ST = await call('dl:state'); renderHost(); renderQueue();
}
function renderHost() {
  const m = ST.perms, hi = ST.host.info; const missing = ['native', 'downloads', 'offscreen'].some((k) => !m[k]);
  $('#hoststat').textContent = hi ? `yt-dlp ${hi.ytdlp || '?'} - ${hi.ffmpeg ? 'ffmpeg ok' : 'ffmpeg missing'}` : ST.host.error ? 'helper not connected' : '';
  const b = $('#banner'); b.replaceChildren();
  if (missing) b.append(h('div', { class: 'banner' }, 'The downloader needs extra permissions (native messaging for the yt-dlp helper, downloads, and a background engine). Nothing is requested until you allow it. ',
    h('button', { class: 'primary', onclick: async () => { const ok = await chrome.permissions.request({ permissions: ['nativeMessaging', 'downloads', 'offscreen'] }); toast(ok ? 'Granted' : 'Not granted'); await call('dl:host').catch(() => {}); await refresh(); } }, 'Allow')));
  else if (!hi) b.append(h('div', { class: 'banner' }, 'yt-dlp helper not connected: ', h('b', {}, ST.host.error || 'not checked yet'), '. The built-in engine still works for HLS streams. To use yt-dlp (any site, precise cuts, merging with re-encode) run native/install.bat or native/install.sh once, then ', h('button', { onclick: async () => { await call('dl:host'); await refresh(); } }, 'Check again')));
}

/* ------------------------------------------------ source */
function resolveEngine() { const e = $('#engine').value; if (e !== 'auto') return e; return ST.host.info ? 'native' : 'browser'; }
async function fetchInfo() {
  const url = $('#url').value.trim(); const tabId = +$('#tabsel').value || (new URLSearchParams(location.hash.slice(1)).get('tab') | 0) || null;
  if (!url && !tabId) return toast('Enter a URL or pick a tab');
  $('#srcmsg').textContent = 'Reading...'; $('#info').replaceChildren(); let pageInfo = null, pageUrl = url;
  try {
    if (tabId && (!url || $('#tabsel').value)) { pageInfo = await call('dl:probeTab', { tabId }); pageUrl = pageInfo.url; $('#url').value = pageUrl; }
    if (!ST.host.info && ST.perms.native) await call('dl:host').catch(() => {}); await refresh();
    const engine = resolveEngine(); src = { url: pageUrl, title: pageInfo?.title || pageUrl, duration: pageInfo?.page?.video?.d || 0, tabId, engine, heights: [], chapters: [], subs: [], page: pageInfo?.page };
    if (engine === 'native') {
      if (!ST.host.info) throw new Error('The yt-dlp helper is not connected (see the banner above).');
      const r = await call('dl:probe', { url: pageUrl });
      if (r.playlist) return showPlaylist(r);
      Object.assign(src, { title: r.title || src.title, duration: r.duration || src.duration, thumbnail: r.thumbnail, heights: r.heights, chapters: r.chapters, subs: [...r.subtitles, ...r.auto_captions.slice(0, 15)], formats: r.formats, live: r.is_live, extractor: r.extractor });
    } else {
      const cand = findHls(pageUrl, pageInfo?.page); if (!cand) throw new Error('No HLS stream found for this page. Open the video once (or paste its .m3u8 link), or use the yt-dlp helper.');
      const r = await call('dl:probeEngine', { url: cand.url });
      Object.assign(src, { hlsUrl: cand.url, title: cand.title || src.title, duration: r.duration || src.duration, thumbnail: cand.thumb, heights: [...new Set(r.variants.map((v) => v.h).filter(Boolean))].sort((a, b) => b - a), live: r.live, extractor: 'HLS' });
      if (r.encrypted) throw new Error('This stream is encrypted; use the yt-dlp helper.');
    }
    sections = []; sel = 0; renderSource(); $('#srcmsg').textContent = '';
  } catch (e) { $('#srcmsg').textContent = ''; err(e); }
}
function findHls(url, page) {
  if (/\.m3u8(\?|#|$)/i.test(url)) return { url };
  const m = /\/status\/(\d+)/.exec(url); const cat = page?.x || [];
  const tw = (m && cat.find((c) => c.tweetId === m[1])) || (cat.length === 1 ? cat[0] : null) || [...cat].sort((a, b) => b.at - a.at)[0];
  if (tw) { const v = tw.videos[0]; const hls = v.variants.find((x) => /mpegurl/i.test(x.type)); if (hls) return { url: hls.url, title: `${tw.user ? '@' + tw.user + ' - ' : ''}${tw.text || 'tweet ' + tw.tweetId}`.slice(0, 90), thumb: v.thumb }; }
  const r = (page?.resources || []).filter((u) => /\.m3u8/i.test(u)); if (r.length) return { url: r[r.length - 1] };
  return null;
}
function showPlaylist(r) {
  $('#info').replaceChildren(h('h3', {}, `Playlist: ${r.title || ''} (${r.entries.length})`), h('div', { class: 'row bar' }, h('button', { class: 'primary', onclick: async () => { for (const e of r.entries) await addEntry(e); toast('Queued ' + r.entries.length); } }, 'Queue all as separate jobs')),
    h('div', { style: { maxHeight: '240px', overflow: 'auto' } }, ...r.entries.map((e) => h('div', { class: 'row small' }, h('span', { class: 'grow' }, e.title || e.url), h('button', { onclick: () => addEntry(e) }, 'Queue')))));
  $('#srcmsg').textContent = '';
}
async function addEntry(e) { await call('dl:add', { spec: { url: e.url, title: e.title, duration: e.duration, engine: 'native', options: { ...opts }, sections: [], playlistItem: false } }); await refresh(); }
function renderSource() {
  $('#info').replaceChildren(h('div', { class: 'info' }, src.thumbnail ? h('img', { src: src.thumbnail, alt: '' }) : null, h('div', {}, h('h3', {}, src.title), h('div', { class: 'small dim' }, [src.extractor, src.duration ? fmtDur(src.duration * 1000) : 'unknown length', src.live ? 'LIVE' : '', src.heights.length ? 'up to ' + src.heights[0] + 'p' : '', 'engine: ' + (src.engine === 'native' ? 'yt-dlp' : 'built-in HLS')].filter(Boolean).join(' - ')))));
  $('#secpanel').hidden = false; $('#optpanel').hidden = false; renderSections(); renderOpts();
}

/* ------------------------------------------------ sections */
const qualities = () => [['best', 'Best'], ...src.heights.map((x) => [String(x), x + 'p']), ...(src.engine === 'native' ? [['audio', 'Audio only'], ['worst', 'Smallest']] : [])];
function addSection(s = {}) { const d = src.duration || 0; sections.push({ id: uid(), label: s.label || '', start: s.start ?? 0, end: s.end ?? (d ? Math.min(d, (s.start ?? 0) + Math.max(5, d / 10)) : null), quality: s.quality || 'best' }); sel = sections.length - 1; renderSections(); }
function renderSections() {
  const d = src.duration || 0; const tl = $('#timeline'); tl.replaceChildren(); tl.hidden = !d;
  sections.forEach((s, i) => {
    const blk = h('div', { class: 'tl-block', style: { background: COLORS[i % COLORS.length] }, 'aria-selected': i === sel, title: `${T(s.start)} - ${T(s.end ?? d)}`, onpointerdown: (e) => dragStart(e, i, 'move') }, s.label || 'S' + (i + 1), h('i', { class: 'tl-h l', onpointerdown: (e) => dragStart(e, i, 'l') }), h('i', { class: 'tl-h r', onpointerdown: (e) => dragStart(e, i, 'r') }));
    place(blk, s, d); tl.append(blk);
  });
  $('#sectools').replaceChildren(h('button', { onclick: () => addSection({ start: sections.length ? (sections[sections.length - 1].end ?? 0) : 0 }) }, '+ Section'),
    h('button', { onclick: () => { sections = []; renderSections(); } }, 'Clear (download whole video)'),
    src.chapters?.length ? h('button', { onclick: () => { sections = src.chapters.map((c) => ({ id: uid(), label: c.title || '', start: c.start, end: c.end, quality: 'best' })); sel = 0; renderSections(); } }, `Use ${src.chapters.length} chapters`) : null,
    src.tabId ? [h('button', { onclick: () => mark('start') }, 'Start <- player'), h('button', { onclick: () => mark('end') }, 'End <- player')] : null,
    h('span', { class: 'small dim' }, sections.length ? '' : 'No sections: the whole video is downloaded.'));
  $('#seclist').replaceChildren(...sections.map((s, i) => h('div', { class: 'secrow' + (i === sel ? ' sel' : ''), onclick: () => { sel = i; renderSections(); } },
    h('span', { class: 'dot-c', style: { background: COLORS[i % COLORS.length] } }),
    h('input', { type: 'text', value: s.label, placeholder: 'label', 'aria-label': 'Label', onchange: (e) => { s.label = e.target.value; } }),
    h('input', { type: 'text', value: T(s.start), 'aria-label': 'Start', onchange: (e) => { s.start = P(e.target.value) ?? 0; renderSections(); } }),
    h('input', { type: 'text', value: s.end == null ? '' : T(s.end), placeholder: 'end of video', 'aria-label': 'End', onchange: (e) => { s.end = P(e.target.value); renderSections(); } }),
    h('select', { 'aria-label': 'Resolution', onchange: (e) => { s.quality = e.target.value; } }, ...qualities().map(([v, l]) => h('option', { value: v, selected: s.quality === v }, l))),
    h('span', {}, h('button', { class: 'ghost', title: 'Duplicate', onclick: (e) => { e.stopPropagation(); sections.splice(i + 1, 0, { ...s, id: uid() }); renderSections(); } }, '⧉'), h('button', { class: 'ghost danger', title: 'Remove', onclick: (e) => { e.stopPropagation(); sections.splice(i, 1); sel = 0; renderSections(); } }, '✕')))));
}
function place(el, s, d) { el.style.left = (s.start / d) * 100 + '%'; el.style.width = (((s.end ?? d) - s.start) / d) * 100 + '%'; }
function dragStart(e, i, mode) {
  e.stopPropagation(); e.preventDefault(); sel = i; const d = src.duration; const tl = $('#timeline'); const rect = tl.getBoundingClientRect(); const s = sections[i]; const o = { st: s.start, en: s.end ?? d };
  const x0 = e.clientX; const el = e.currentTarget.classList.contains('tl-h') ? e.currentTarget.parentElement : e.currentTarget; el.setPointerCapture?.(e.pointerId);
  const mv = (ev) => { const dt = ((ev.clientX - x0) / rect.width) * d; let a = o.st, b = o.en;
    if (mode === 'move') { const len = o.en - o.st; a = Math.min(Math.max(0, o.st + dt), d - len); b = a + len; } else if (mode === 'l') a = Math.min(Math.max(0, o.st + dt), o.en - 0.5); else b = Math.max(Math.min(d, o.en + dt), o.st + 0.5);
    s.start = Math.round(a * 10) / 10; s.end = Math.round(b * 10) / 10; place(el, s, d); };
  const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); renderSections(); };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}
async function mark(which) { try { const r = await call('dl:tabTime', { tabId: src.tabId }); if (!r) return toast('No video found in that tab'); if (!sections.length) addSection({ start: 0 }); const s = sections[sel] || sections[0]; s[which] = Math.round(r.t * 10) / 10; renderSections(); } catch (e) { err(e); } }

/* ------------------------------------------------ options */
const OPT = [['container', 'Container', 'select', ['auto', 'mp4', 'mkv', 'webm']], ['merge', 'Sections', 'select', [['merge', 'Merge into one file'], ['both', 'Merge and keep parts'], ['none', 'Keep separate files']]], ['audioFormat', 'Audio-only format', 'select', ['mp3', 'm4a', 'opus', 'flac', 'wav']],
  ['outDir', 'Output folder (helper: any path; built-in: subfolder of Downloads)', 'text'], ['template', 'File name template (yt-dlp)', 'text'], ['subs', 'Subtitle languages (e.g. en,ar)', 'text'], ['sponsorblock', 'SponsorBlock remove (e.g. sponsor,intro)', 'text'], ['extra', 'Extra yt-dlp arguments', 'text'],
  ['accurateCuts', 'Frame-accurate cuts (re-encodes at cut points)', 'check'], ['embedSubs', 'Embed subtitles', 'check'], ['embedThumb', 'Embed thumbnail', 'check'], ['embedMeta', 'Embed metadata', 'check'], ['embedChapters', 'Embed chapters (whole video)', 'check']];
function renderOpts() {
  const native = src.engine === 'native'; const box = $('#opts');
  box.replaceChildren(...OPT.filter(([k]) => native || ['merge', 'outDir'].includes(k)).map(([k, l, t, o]) => t === 'check' ? h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!opts[k], onchange: (e) => (opts[k] = e.target.checked) }), l)
    : h('label', {}, l, t === 'select' ? h('select', { onchange: (e) => (opts[k] = e.target.value) }, ...o.map((x) => { const [v, n] = Array.isArray(x) ? x : [x, x]; return h('option', { value: v, selected: (opts[k] ?? '') === v }, n); })) : h('input', { type: 'text', value: opts[k] ?? '', onchange: (e) => (opts[k] = e.target.value) }))));
  if (!native) box.append(h('p', { class: 'small dim' }, 'Built-in engine: segment-accurate cuts, saved as .ts (or .mp4 for fMP4 streams) in Downloads/' + ((ST.settings.browserFolder) || 'TabForge') + '. Mixed-resolution merges are joined by raw concatenation; use the yt-dlp helper for re-encoded merging, subtitles, audio extraction and exact cuts.'));
}
async function enqueue(startNow) {
  if (!src) return;
  const secs = sections.map((s) => ({ ...s, end: s.end ?? (src.duration || null) }));
  const spec = { url: src.engine === 'browser' ? src.url : src.url, title: src.title, duration: src.duration, thumbnail: src.thumbnail, engine: src.engine, source: src.engine === 'browser' ? { url: src.hlsUrl } : null, sections: secs, merge: opts.merge || 'merge', options: { ...opts } };
  if (src.engine === 'native' && spec.options.outDir === '') delete spec.options.outDir;
  try { const j = await call('dl:add', { spec }); if (startNow && j.status !== 'running') await call('dl:action', { id: j.id, action: 'start' }); toast('Added to queue'); await refresh(); } catch (e) { err(e); }
}

/* ------------------------------------------------ queue */
const stClass = (s) => 'chip2 st-' + s;
const speed = (b) => (b ? (b / 1048576 >= 1 ? (b / 1048576).toFixed(1) + ' MB/s' : Math.round(b / 1024) + ' KB/s') : '');
function renderQueue() {
  const q = $('#queue'); if (!ST.jobs.length) { q.replaceChildren(h('p', { class: 'dim' }, 'Queue is empty. Queue state is saved automatically and resumes after a restart.')); return; }
  q.replaceChildren(...ST.jobs.map((j, i) => {
    const act = (a, l, cls = '') => h('button', { class: cls, onclick: () => call('dl:action', { id: j.id, action: a }).then(refresh, err) }, l);
    const run = j.status === 'running';
    return h('div', { class: 'job' }, h('div', { class: 'head' }, j.thumbnail ? h('img', { src: j.thumbnail, alt: '' }) : h('div', { style: { width: '72px' } }),
      h('div', { class: 'grow', style: { minWidth: 0 } }, h('b', {}, j.title), h('div', { class: 'small dim' }, h('span', { class: stClass(j.status) }, j.phase === 'merging' ? `merging${j.mergeMode ? ' (' + j.mergeMode + ')' : ''} ${j.mergePct ? Math.round(j.mergePct) + '%' : ''}` : j.status), ' ', h('span', { class: 'chip2' }, j.engine === 'native' ? 'yt-dlp' : 'built-in'), ' ', j.sections.length > 1 || j.sections[0].start != null ? `${j.sections.length} section(s)` : 'whole video', j.merge !== 'none' && j.sections.length > 1 ? ' - merge: ' + j.merge : '')),
      h('div', { class: 'row' }, run ? [act('pause', 'Pause'), act('stop', 'Stop')] : j.status === 'done' ? [act('open', 'Show')] : [act(j.status === 'error' ? 'retry' : 'start', j.status === 'error' ? 'Retry' : j.status === 'paused' ? 'Resume' : 'Start')],
        act('up', '↑', 'ghost'), act('down', '↓', 'ghost'), h('button', { class: 'ghost', onclick: () => { open.has(j.id) ? open.delete(j.id) : open.add(j.id); renderQueue(); } }, 'Log'), act('remove', '✕', 'ghost danger'))),
      h('div', { class: 'bar2', role: 'progressbar', 'aria-valuenow': Math.round(j.progress || 0) }, h('i', { style: { width: (j.progress || 0) + '%' } })),
      j.error ? h('div', { class: 'small st-error' }, j.error) : null, j.note ? h('div', { class: 'small dim' }, j.note) : null,
      h('div', { class: 'secs' }, ...j.sections.filter((s) => j.sections.length > 1 || s.start != null).map((s, k) => h('div', {}, `${s.label || 'S' + (k + 1)} ${T(s.start)}-${s.end == null ? 'end' : T(s.end)}`, h('div', { class: 'bar2' }, h('i', { style: { width: (s.status === 'done' ? 100 : s.progress || 0) + '%' } })), `${s.status}${s.quality && s.quality !== 'best' ? ' - ' + s.quality + (/^\d+$/.test(s.quality) ? 'p' : '') : ''}${s.speed ? ' - ' + speed(s.speed) : ''}${s.eta ? ' - ETA ' + s.eta + 's' : ''}`))),
      j.merged ? h('div', { class: 'small' }, 'Merged: ', j.merged) : null, open.has(j.id) ? h('pre', { class: 'log' }, (j.log || []).join('\n')) : null);
  }));
}

/* ------------------------------------------------ settings + presets */
const SET = [['engine', 'Default engine', 'select', [['auto', 'Auto'], ['native', 'yt-dlp helper'], ['browser', 'Built-in HLS']]], ['concurrency', 'Parallel jobs', 'number'], ['autoStart', 'Start queued jobs automatically', 'check'], ['outDir', 'Default output folder', 'text'], ['browserFolder', 'Built-in engine folder (inside Downloads)', 'text'],
  ['ytdlpPath', 'yt-dlp path (blank = auto)', 'text'], ['ffmpegPath', 'ffmpeg path (blank = auto)', 'text'], ['cookiesFrom', 'Cookies from browser (chrome, edge, firefox...)', 'text'], ['cookiesFile', 'Cookies file', 'text'], ['proxy', 'Proxy', 'text'], ['rateLimit', 'Rate limit (e.g. 2M)', 'text'], ['fragments', 'Concurrent fragments', 'number'], ['aria2c', 'Use aria2c if installed', 'check'],
  ['container', 'Default container', 'select', ['auto', 'mp4', 'mkv', 'webm']], ['embedMeta', 'Embed metadata by default', 'check'], ['embedChapters', 'Embed chapters by default', 'check']];
async function renderSettings() {
  const s = (await getSettings()).downloader; const g = $('#setgrid');
  g.replaceChildren(...SET.map(([k, l, t, o]) => { const upd = (v) => saveSettings({ downloader: { [k]: v } }); return t === 'check' ? h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!s[k], onchange: (e) => upd(e.target.checked) }), l)
    : h('label', {}, l, t === 'select' ? h('select', { onchange: (e) => upd(e.target.value) }, ...o.map(([v, n]) => h('option', { value: v ?? n, selected: s[k] === (v ?? n) }, n ?? v))) : h('input', { type: t === 'number' ? 'number' : 'text', value: s[k] ?? '', onchange: (e) => upd(t === 'number' ? +e.target.value : e.target.value) })); }));
}
async function loadPresets() { const s = (await getSettings()).downloader; const sel2 = $('#presetsel'); sel2.replaceChildren(h('option', { value: '' }, 'Presets...'), ...s.presets.map((p, i) => h('option', { value: i }, p.name))); }
$('#presetsel').onchange = async (e) => { const s = (await getSettings()).downloader; const p = s.presets[+e.target.value]; if (p) { opts = { ...opts, ...p.opts }; renderOpts(); } };
$('#presetsave').onclick = async () => { const name = prompt('Preset name'); if (!name) return; const s = (await getSettings()).downloader; await saveSettings({ downloader: { presets: [...s.presets.filter((p) => p.name !== name), { name, opts: { ...opts } }] } }); loadPresets(); };
$('#presetdel').onclick = async () => { const i = $('#presetsel').value; if (i === '') return; const s = (await getSettings()).downloader; await saveSettings({ downloader: { presets: s.presets.filter((_, k) => k !== +i) } }); loadPresets(); };

/* ------------------------------------------------ init */
$('#fetch').onclick = fetchInfo; $('#url').onkeydown = (e) => e.key === 'Enter' && fetchInfo();
$('#addq').onclick = () => enqueue(false); $('#addnow').onclick = () => enqueue(true);
$('#startall').onclick = () => call('dl:bulk', { action: 'startAll' }).then(refresh, err); $('#pauseall').onclick = () => call('dl:bulk', { action: 'pauseAll' }).then(refresh, err); $('#cleardone').onclick = () => call('dl:bulk', { action: 'clearDone' }).then(refresh, err);
$('#setbtn').onclick = async () => { await renderSettings(); $('#settings').showModal(); };
$('#chk').onclick = async () => { $('#chkout').textContent = 'Checking...'; try { const r = await call('dl:host'); $('#chkout').textContent = r.info ? JSON.stringify(r.info, null, 2) : r.error; } catch (e) { $('#chkout').textContent = e.message; } refresh(); };
$('#upd').onclick = async () => { $('#chkout').textContent = 'Updating yt-dlp...'; try { $('#chkout').textContent = await call('dl:updateYtdlp'); } catch (e) { $('#chkout').textContent = e.message; } };
chrome.runtime.onMessage.addListener((m) => { if (m?.type === 'dl:changed') refresh(); });
const tabs = await chrome.tabs.query({}); for (const t of tabs) { const u = isParked(t.url) ? parseParked(t.url).url : t.url; if (/^https?:/.test(u || '')) $('#tabsel').append(h('option', { value: t.id }, (t.title || u).slice(0, 70))); }
const dd = (await getSettings()).downloader; opts = { container: dd.container, merge: dd.merge, audioFormat: dd.audioFormat, accurateCuts: dd.accurateCuts, subs: dd.subs, embedSubs: dd.embedSubs, embedThumb: dd.embedThumb, embedMeta: dd.embedMeta, embedChapters: dd.embedChapters, sponsorblock: dd.sponsorblock, extra: dd.extra, template: dd.template, outDir: '' };
$('#engine').value = dd.engine; await loadPresets();
if (chrome.runtime.connectNative) await call('dl:host').catch(() => {}); await refresh();
const hp = new URLSearchParams(location.hash.slice(1)); if (hp.get('url')) { $('#url').value = hp.get('url'); if (hp.get('tab')) $('#tabsel').value = hp.get('tab'); fetchInfo(); }
