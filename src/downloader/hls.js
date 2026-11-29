/** Browser-side HLS engine core (no extension APIs, so it is unit-testable): parse playlists, pick a variant per section,
 *  fetch ONLY the segments that overlap each section, and assemble files. Cuts are segment-accurate (not frame-accurate). */
export const abs = (u, b) => new URL(u, b).href;
export function parseAttrs(s) { const o = {}; const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g; let m; while ((m = re.exec(s))) o[m[1]] = m[2].replace(/^"|"$/g, ''); return o; }
export function parseMaster(text, base) {
  const L = text.split(/\r?\n/); const v = [];
  L.forEach((l, i) => {
    if (!l.startsWith('#EXT-X-STREAM-INF:')) return;
    const a = parseAttrs(l.slice(18)); let j = i + 1; while (j < L.length && (!L[j].trim() || L[j].startsWith('#'))) j++;
    const [w, h] = (a.RESOLUTION || '0x0').split('x').map(Number);
    v.push({ url: abs(L[j].trim(), base), bw: +a.BANDWIDTH || 0, w, h, codecs: a.CODECS || '' });
  });
  return v;
}
export function parseMedia(text, base) {
  const L = text.split(/\r?\n/); const segs = []; let dur = 0, t = 0, map = null, enc = false, range = null, last = 0;
  for (const l of L) {
    if (l.startsWith('#EXTINF:')) dur = parseFloat(l.slice(8));
    else if (l.startsWith('#EXT-X-MAP:')) { const a = parseAttrs(l.slice(11)); map = { url: abs(a.URI, base), range: a.BYTERANGE || null }; }
    else if (l.startsWith('#EXT-X-KEY:')) { const a = parseAttrs(l.slice(11)); if (a.METHOD && a.METHOD !== 'NONE') enc = true; }
    else if (l.startsWith('#EXT-X-BYTERANGE:')) range = l.slice(17).trim();
    else if (l && !l.startsWith('#')) {
      let r = null;
      if (range) { const [n, o] = range.split('@'); const off = o != null ? +o : last; r = `${off}-${off + +n - 1}`; last = off + +n; range = null; }
      segs.push({ url: abs(l.trim(), base), dur, start: t, range: r }); t += dur; dur = 0;
    }
  }
  return { segments: segs, map, encrypted: enc, duration: t, live: !/#EXT-X-ENDLIST/.test(text) };
}
export function pickVariant(vs, q) {
  const v = vs.filter((x) => x.h || x.w); if (!v.length) return vs[0] || null;
  const byQ = (a, b) => (a.h || 0) - (b.h || 0) || a.bw - b.bw;
  if (!q || q === 'best') return [...v].sort(byQ).pop();
  if (q === 'worst') return [...v].sort(byQ)[0];
  const n = +q; if (!n) return [...v].sort(byQ).pop();
  const fit = v.filter((x) => Math.min(x.w || 1e9, x.h || 1e9) <= n || (x.h || 0) <= n).sort(byQ);
  return fit.length ? fit.pop() : [...v].sort(byQ)[0];
}
export const planSection = (media, start, end) => {
  const t1 = end == null ? Infinity : end; const segs = media.segments.filter((s) => s.start + s.dur > (start || 0) && s.start < t1);
  return { segs, from: segs.length ? segs[0].start : 0, to: segs.length ? segs[segs.length - 1].start + segs[segs.length - 1].dur : 0 };
};
const safe = (s) => String(s || 'video').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 100) || 'video';

/** io: { fetchText(url), fetchBytes(url, range), save({name, parts, mime}), emit(evt), isAborted() } */
export async function runJob(job, io) {
  const { emit } = io; const text = await io.fetchText(job.source.url);
  let variants = []; const mediaCache = new Map();
  if (/#EXT-X-STREAM-INF/.test(text)) variants = parseMaster(text, job.source.url);
  const getMedia = async (url, body) => { if (!mediaCache.has(url)) mediaCache.set(url, parseMedia(body ?? await io.fetchText(url), url)); return mediaCache.get(url); };
  const direct = variants.length ? null : await getMedia(job.source.url, text);
  const secs = job.sections.length ? job.sections : [{ id: 'full', start: 0, end: null, quality: 'best' }];
  const outputs = [];
  for (const [i, s] of secs.entries()) {
    if (io.isAborted()) throw new Error('stopped');
    const variant = variants.length ? pickVariant(variants, s.quality || job.options?.quality) : { url: job.source.url, h: 0 };
    if (!variant) throw new Error('No playable variant found');
    const media = direct || await getMedia(variant.url);
    if (media.encrypted) throw new Error('This stream is encrypted (AES-128/DRM); use the native yt-dlp engine.');
    const plan = planSection(media, s.start, s.end); if (!plan.segs.length) throw new Error('Section is outside the video length');
    emit({ event: 'section-start', section: s.id, variant: variant.h ? variant.h + 'p' : '', from: plan.from, to: plan.to });
    const parts = []; let bytes = 0, done = 0;
    if (media.map) { const b = await io.fetchBytes(media.map.url, media.map.range); parts.push(b); bytes += b.length; }
    const results = new Array(plan.segs.length); let next = 0;
    const worker = async () => { while (next < plan.segs.length) { if (io.isAborted()) return; const k = next++; const b = await io.fetchBytes(plan.segs[k].url, plan.segs[k].range); results[k] = b; bytes += b.length; done++; emit({ event: 'progress', section: s.id, pct: (done / plan.segs.length) * 100, bytes }); } };
    await Promise.all(Array.from({ length: Math.min(4, plan.segs.length) }, worker));
    if (io.isAborted()) throw new Error('stopped');
    parts.push(...results);
    const ext = media.map ? 'mp4' : 'ts'; const label = s.label ? ' ' + safe(s.label) : '';
    const name = secs.length > 1 || s.start || s.end != null ? `${safe(job.title)} - S${i + 1}${label}.${ext}` : `${safe(job.title)}.${ext}`;
    outputs.push({ s, parts, ext, name, variant: variant.url, init: media.map?.url || null, span: [plan.from, plan.to] });
    if (job.merge !== 'merge' || secs.length === 1) { await io.save({ name, parts, mime: ext === 'mp4' ? 'video/mp4' : 'video/mp2t' }); emit({ event: 'section-done', section: s.id, file: name, span: [plan.from, plan.to] }); }
    else emit({ event: 'section-done', section: s.id, file: null, span: [plan.from, plan.to] });
  }
  let merged = null, note = '';
  if (outputs.length > 1 && job.merge !== 'none') {
    const ext = outputs[0].ext; const sameInit = outputs.every((o) => o.init === outputs[0].init && o.ext === ext);
    if (ext === 'mp4' && !sameInit) { note = 'Sections use different qualities; joining fragmented MP4 of different qualities needs the native engine. Saved as separate files.'; for (const o of outputs) if (job.merge === 'merge') { await io.save({ name: o.name, parts: o.parts, mime: 'video/mp4' }); } }
    else {
      const parts = ext === 'mp4' ? [outputs[0].parts[0], ...outputs.flatMap((o) => o.parts.slice(1))] : outputs.flatMap((o) => o.parts);
      merged = `${safe(job.title)} - merged.${ext}`; await io.save({ name: merged, parts, mime: ext === 'mp4' ? 'video/mp4' : 'video/mp2t' });
      if (!outputs.every((o) => o.variant === outputs[0].variant)) note = 'Sections have different resolutions: joined by raw stream concatenation (most players handle it; the native engine can re-encode to one size).';
    }
  }
  emit({ event: 'job-done', merged, note });
}
