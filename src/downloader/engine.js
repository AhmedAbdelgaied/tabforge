/* Offscreen document: runs the browser HLS engine without a visible tab. Only chrome.runtime messaging is available here;
   finished files are exposed as blob: URLs and the service worker saves them with chrome.downloads (autosave, no prompt). */
import { runJob, parseMaster, parseMedia, pickVariant } from './hls.js';
const ctl = new Map(); const send = (m) => chrome.runtime.sendMessage({ type: 'eng:event', ...m }).catch(() => {});
async function fetchText(url, signal) { const r = await fetch(url, { credentials: 'include', signal }); if (!r.ok) throw new Error(`HTTP ${r.status} for ${url.split('?')[0].slice(-60)}`); return r.text(); }
async function fetchBytes(url, range, signal) {
  const r = await fetch(url, { credentials: 'include', signal, headers: range ? { Range: 'bytes=' + range } : undefined });
  if (!r.ok && r.status !== 206) throw new Error(`HTTP ${r.status} for segment`); return new Uint8Array(await r.arrayBuffer());
}
async function probe(url) {
  const text = await fetchText(url); const base = url;
  if (/#EXT-X-STREAM-INF/.test(text)) {
    const vs = parseMaster(text, base).sort((a, b) => b.h - a.h); const best = pickVariant(vs, 'best'); const m = parseMedia(await fetchText(best.url), best.url);
    return { kind: 'hls', variants: vs.map((v) => ({ h: v.h, w: v.w, bw: v.bw, url: v.url })), duration: m.duration, live: m.live, segments: m.segments.length, encrypted: m.encrypted };
  }
  if (/^#EXTM3U/.test(text)) { const m = parseMedia(text, base); return { kind: 'hls', variants: [{ h: 0, w: 0, bw: 0, url }], duration: m.duration, live: m.live, segments: m.segments.length, encrypted: m.encrypted }; }
  throw new Error('Not an HLS playlist');
}
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return false;
  if (m.type === 'eng:probe') { probe(m.url).then((r) => reply({ ok: true, r }), (e) => reply({ ok: false, error: String(e.message || e) })); return true; }
  if (m.type === 'eng:stop') { const c = ctl.get(m.id); if (c) { c.aborted = true; c.ac.abort(); } reply({ ok: true }); return false; }
  if (m.type === 'eng:release') { URL.revokeObjectURL(m.url); return false; }
  if (m.type === 'eng:run') {
    const job = m.job; const c = { aborted: false, ac: new AbortController() }; ctl.set(job.id, c);
    const io = { fetchText: (u) => fetchText(u, c.ac.signal), fetchBytes: (u, r) => fetchBytes(u, r, c.ac.signal), isAborted: () => c.aborted,
      emit: (e) => send({ ...e, job: job.id }),
      save: async ({ name, parts, mime }) => { const url = URL.createObjectURL(new Blob(parts, { type: mime })); await send({ event: 'file', job: job.id, name, url }); setTimeout(() => URL.revokeObjectURL(url), 15 * 60 * 1000); } };
    runJob(job, io).catch((e) => send({ event: c.aborted ? 'job-stopped' : 'job-error', job: job.id, error: String(e.message || e) })).finally(() => ctl.delete(job.id));
    reply({ ok: true }); return false;
  }
  return false;
});
