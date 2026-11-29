import { getSettings } from '../lib/settings.js';
import { uid, isParked, parseParked, isHttp } from '../lib/util.js';

const HOST = 'com.tabforge.host';
let port = null, hostInfo = null, hostError = '', rid = 0, jobs = [], loaded = null, saveT, notifyT;
const pending = new Map();
const have = (api) => typeof chrome[api] !== 'undefined';
const perms = () => ({ native: have('runtime') && !!chrome.runtime.connectNative, downloads: have('downloads'), offscreen: have('offscreen') });

/* ---------------- queue persistence ("autosave": every state change is written to storage; interrupted jobs resume) */
const load = () => (loaded ??= chrome.storage.local.get('dlJobs').then(({ dlJobs = [] }) => {
  jobs = dlJobs.map((j) => (j.status === 'running' ? { ...j, status: 'queued', note: 'Resumed after restart', sections: j.sections.map((s) => (s.status === 'running' ? { ...s, status: 'pending' } : s)) } : j));
}));
const persist = () => { clearTimeout(saveT); saveT = setTimeout(() => chrome.storage.local.set({ dlJobs: jobs }), 400); notify(); };
const notify = () => { clearTimeout(notifyT); notifyT = setTimeout(() => chrome.runtime.sendMessage({ type: 'dl:changed' }).catch(() => {}), 200); };

/* ---------------- native host */
const hostCfg = async () => { const d = (await getSettings()).downloader; return { ytdlpPath: d.ytdlpPath, ffmpegPath: d.ffmpegPath, proxy: d.proxy, cookiesFrom: d.cookiesFrom, cookiesFile: d.cookiesFile, rateLimit: d.rateLimit, aria2c: d.aria2c, fragments: d.fragments }; };
function connect() {
  if (port) return port;
  if (!chrome.runtime.connectNative) throw new Error('Downloader permissions are not enabled yet.');
  port = chrome.runtime.connectNative(HOST);
  port.onMessage.addListener(onHost);
  port.onDisconnect.addListener(() => {
    hostError = chrome.runtime.lastError?.message || 'Native host disconnected'; port = null; hostInfo = null;
    for (const [, p] of pending) p.reject(new Error(hostError)); pending.clear();
    for (const j of jobs) if (j.engine === 'native' && j.status === 'running') { j.status = 'error'; j.error = 'Native host stopped: ' + hostError; }
    persist();
  });
  return port;
}
async function hostCall(cmd, payload = {}) {
  const cfg = await hostCfg();
  return new Promise((resolve, reject) => {
    const id = ++rid; pending.set(id, { resolve, reject });
    try { connect().postMessage({ reqId: id, cmd, cfg, ...payload }); } catch (e) { pending.delete(id); reject(e); }
  });
}
export async function hostStatus() {
  try { hostInfo = await hostCall('hello'); hostError = ''; } catch (e) { hostInfo = null; hostError = String(e.message || e); }
  return { info: hostInfo, error: hostError };
}
function onHost(m) {
  if (m.reqId != null) { const p = pending.get(m.reqId); if (p) { pending.delete(m.reqId); m.ok ? p.resolve(m.result) : p.reject(new Error(m.error || 'failed')); } return; }
  if (m.event) onEvent(m);
}

/* ---------------- events from native host and from the browser engine */
const overall = (j) => { const s = j.sections; return s.length ? s.reduce((a, x) => a + (x.status === 'done' ? 100 : x.progress || 0), 0) / s.length : 0; };
function onEvent(m) {
  const j = jobs.find((x) => x.id === m.job); if (!j) return;
  const sec = m.section ? j.sections.find((s) => s.id === m.section) : null;
  switch (m.event) {
    case 'section-start': if (sec) { sec.status = 'running'; sec.note = m.variant ? `${m.variant}` : ''; } break;
    case 'progress': if (sec) { if (m.pct != null) sec.progress = m.pct; sec.speed = m.speed; sec.eta = m.eta; sec.bytes = m.bytes; } j.progress = overall(j); break;
    case 'section-done': if (sec) { sec.status = 'done'; sec.progress = 100; sec.file = m.file || sec.file; sec.span = m.span; } j.progress = overall(j); break;
    case 'merge-start': j.phase = 'merging'; j.mergeMode = m.mode; break;
    case 'merge-progress': j.mergePct = m.pct; break;
    case 'merge-done': j.merged = m.file; j.phase = ''; break;
    case 'log': j.log = [...(j.log || []).slice(-150), m.line]; break;
    case 'file': saveBlob(j, m); return;
    case 'job-done': j.status = 'done'; j.phase = ''; j.files = m.files || j.files; j.merged = m.merged || j.merged; j.dir = m.dir || j.dir; j.note = m.note || j.note; j.finished = Date.now(); j.progress = 100; pump(); break;
    case 'job-error': j.status = 'error'; j.error = m.error; j.phase = ''; if (sec) sec.status = 'error'; j.sections.forEach((s) => s.status === 'running' && (s.status = 'pending')); pump(); break;
    case 'job-stopped': j.status = j.pausing ? 'paused' : 'stopped'; j.pausing = false; j.phase = ''; j.sections.forEach((s) => s.status === 'running' && (s.status = 'pending')); pump(); break;
  }
  persist();
}
/** Browser engine produced a file: autosave it into Downloads/<folder>/ without a prompt. */
async function saveBlob(j, m) {
  try {
    if (!chrome.downloads) throw new Error('"downloads" permission not granted');
    const d = (await getSettings()).downloader; const folder = (d.browserFolder || 'TabForge').replace(/[\\:*?"<>|]+/g, '_').replace(/^\/+/, '');
    const id = await chrome.downloads.download({ url: m.url, filename: `${folder}/${m.name}`, saveAs: false, conflictAction: 'uniquify' });
    (j.files ||= []).push(m.name); j.dir = folder; j.downloadIds = [...(j.downloadIds || []), id];
    if (j.merge === 'merge' && m.name.includes(' - merged.')) j.merged = m.name;
  } catch (e) { j.status = 'error'; j.error = 'Saving failed: ' + (e.message || e); }
  persist();
}

/* ---------------- queue control */
const isNative = (j) => j.engine === 'native';
export async function pump() {
  await load(); const s = (await getSettings()).downloader; const run = jobs.filter((j) => j.status === 'running').length;
  let free = Math.max(1, +s.concurrency || 1) - run;
  for (const j of jobs) { if (free <= 0) break; if (j.status === 'queued') { free--; startJob(j).catch((e) => { j.status = 'error'; j.error = String(e.message || e); persist(); }); } }
}
async function ensureOffscreen() {
  if (!chrome.offscreen) throw new Error('"offscreen" permission not granted');
  if (!(await chrome.offscreen.hasDocument())) await chrome.offscreen.createDocument({ url: 'src/downloader/engine.html', reasons: ['BLOBS'], justification: 'Fetch and assemble video segments in the background' });
}
async function startJob(j) {
  j.status = 'running'; j.error = ''; j.started ||= Date.now(); persist();
  const d = (await getSettings()).downloader;
  if (isNative(j)) {
    const options = { ...j.options, outDir: j.options.outDir || d.outDir };
    await hostCall('start', { job: { id: j.id, url: j.url, sections: j.sections, merge: j.merge, options, playlistItem: j.playlistItem, cfg: await hostCfg() } });
  } else {
    await ensureOffscreen();
    await chrome.runtime.sendMessage({ type: 'eng:run', job: { id: j.id, title: j.title, source: j.source, sections: j.sections, merge: j.merge, options: j.options } });
  }
}
export async function stopJob(id, pausing = false) {
  const j = jobs.find((x) => x.id === id); if (!j) return;
  if (j.status === 'running') { j.pausing = pausing; if (isNative(j)) await hostCall('stop', { id }).catch(() => {}); else await chrome.runtime.sendMessage({ type: 'eng:stop', id }).catch(() => {}); }
  else if (j.status === 'queued' || j.status === 'idle') j.status = pausing ? 'paused' : 'stopped';
  persist();
}
export async function addJob(spec) {
  await load(); const d = (await getSettings()).downloader;
  const sections = (spec.sections?.length ? spec.sections : []).map((s) => ({ id: s.id || uid(), label: s.label || '', start: s.start ?? null, end: s.end ?? null, quality: s.quality || 'best', status: 'pending', progress: 0 }));
  const j = { id: uid(), url: spec.url, title: spec.title || spec.url, duration: spec.duration || 0, thumbnail: spec.thumbnail || '', engine: spec.engine || 'native', source: spec.source || null,
    sections: sections.length ? sections : [{ id: uid(), label: '', start: null, end: null, quality: spec.options?.quality || 'best', status: 'pending', progress: 0 }], merge: spec.merge || d.merge,
    options: spec.options || {}, playlistItem: !!spec.playlistItem, status: d.autoStart ? 'queued' : 'idle', created: Date.now(), progress: 0, log: [] };
  jobs.push(j); persist(); pump(); return j;
}
export async function jobAction(id, action) {
  await load(); const i = jobs.findIndex((x) => x.id === id); const j = jobs[i]; if (!j) return;
  if (action === 'start' || action === 'retry' || action === 'resume') { if (j.status !== 'running') { if (action === 'retry') { j.sections.forEach((s) => { if (s.status !== 'done') { s.status = 'pending'; s.progress = 0; } }); j.error = ''; } j.status = 'queued'; } }
  else if (action === 'pause') await stopJob(id, true);
  else if (action === 'stop') await stopJob(id, false);
  else if (action === 'remove') { await stopJob(id); jobs.splice(i, 1); }
  else if (action === 'up' && i > 0) [jobs[i - 1], jobs[i]] = [jobs[i], jobs[i - 1]];
  else if (action === 'down' && i < jobs.length - 1) [jobs[i + 1], jobs[i]] = [jobs[i], jobs[i + 1]];
  else if (action === 'open') { const p = j.merged?.includes('/') || j.merged?.includes('\\') ? j.merged : j.dir; if (isNative(j)) await hostCall('open', { path: j.merged && /[\\/]/.test(j.merged) ? j.merged : j.dir || '' }); else if (j.downloadIds?.length) chrome.downloads.show(j.downloadIds[j.downloadIds.length - 1]); }
  persist(); pump();
}
export async function bulk(action) {
  await load();
  if (action === 'startAll') jobs.forEach((j) => { if (['idle', 'paused', 'stopped'].includes(j.status)) j.status = 'queued'; });
  else if (action === 'pauseAll') for (const j of [...jobs]) if (['running', 'queued'].includes(j.status)) await stopJob(j.id, true);
  else if (action === 'clearDone') jobs = jobs.filter((j) => j.status !== 'done');
  persist(); pump();
}
export async function updateJob(id, patch) { await load(); const j = jobs.find((x) => x.id === id); if (j && j.status !== 'running') Object.assign(j, patch); persist(); }

/* ---------------- probing */
export const probeUrl = (url, playlist) => hostCall('probe', { url, playlist: !!playlist });
export async function probeEngine(url) {
  await ensureOffscreen(); const r = await chrome.runtime.sendMessage({ type: 'eng:probe', url }); if (!r?.ok) throw new Error(r?.error || 'probe failed'); return r.r;
}
/** Collects what the page already knows about its video, without starting playback or any extra request. */
function PAGE_PROBE() {
  const vids = [...document.querySelectorAll('video')].map((v) => ({ d: v.duration, t: v.currentTime, w: v.videoWidth, h: v.videoHeight, area: v.clientWidth * v.clientHeight, src: v.currentSrc && !v.currentSrc.startsWith('blob:') ? v.currentSrc : '' })).sort((a, b) => b.area - a.area);
  const res = performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\.(m3u8|mpd|mp4|webm)(\?|#|$)|videoplayback/i.test(n)).slice(-30);
  let x = []; try { x = window.__tfX ? window.__tfX.catalog() : []; } catch { /* */ }
  const og = (document.querySelector('meta[property="og:video"],meta[property="og:video:url"]') || {}).content || '';
  return { title: document.title, href: location.href, video: vids[0] || null, resources: [...new Set(res)], x, og };
}
export async function probeTab(tabId) {
  const t = await chrome.tabs.get(tabId); const url = isParked(t.url) ? parseParked(t.url).url : t.url; if (!isHttp(url)) throw new Error('This tab has no web page to read.');
  let p = null; try { [{ result: p }] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: PAGE_PROBE }); } catch { /* restricted */ }
  return { url, title: p?.title || t.title, page: p };
}
export async function tabTime(tabId) {
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: () => { const v = [...document.querySelectorAll('video')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]; return v ? { t: v.currentTime, d: v.duration } : null; } });
  return result;
}

/* ---------------- wiring */
const fromExtPage = (sender) => sender.id === chrome.runtime.id && (!sender.tab || (sender.url || '').startsWith(chrome.runtime.getURL('')));
export function register() {
  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    if (!m || typeof m.type !== 'string') return false;
    if (m.type === 'eng:event') { if (sender.id === chrome.runtime.id && !sender.tab) { load().then(() => onEvent(m)); } return false; }
    if (!m.type.startsWith('dl:') || m.type === 'dl:changed') return false;
    if (!fromExtPage(sender)) { reply({ ok: false, error: 'not allowed' }); return false; }
    const H = {
      'dl:state': async () => { await load(); const s = (await getSettings()).downloader; return { jobs, host: { info: hostInfo, error: hostError }, perms: perms(), settings: s }; },
      'dl:host': () => hostStatus(), 'dl:probe': (x) => probeUrl(x.url, x.playlist), 'dl:probeEngine': (x) => probeEngine(x.url), 'dl:probeTab': (x) => probeTab(x.tabId), 'dl:tabTime': (x) => tabTime(x.tabId),
      'dl:add': (x) => addJob(x.spec), 'dl:action': (x) => jobAction(x.id, x.action), 'dl:bulk': (x) => bulk(x.action), 'dl:update': (x) => updateJob(x.id, x.patch),
      'dl:updateYtdlp': () => hostCall('update'), 'dl:pump': () => pump()
    }[m.type];
    if (!H) return false;
    Promise.resolve(H(m)).then((r) => reply({ ok: true, r }), (e) => reply({ ok: false, error: String(e.message || e) })); return true;
  });
  chrome.runtime.onStartup.addListener(() => load().then(pump));
}
