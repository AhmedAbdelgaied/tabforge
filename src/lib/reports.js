import { PDF, PAGE_SIZES, winAnsi, nativeWidth, rgb } from './pdf.js';
import { fmtDate, fmtDur } from './util.js';
const INK = rgb('#1b2a2f'), DIM = rgb('#5b6b70'), ACC = rgb('#1f7a6d'), RULE = rgb('#cdd5d3'), CARD = rgb('#f1f4f2');
const SC = 3; // canvas text supersampling

/** Draws text natively (selectable) when Helvetica can show it, otherwise as a canvas-rendered image (any script, incl. RTL). */
class Typesetter {
  constructor(pdf) { this.pdf = pdf; this.cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(10, 10).getContext('2d') : null; this.n = 0; }
  measurer(str, size, bold) {
    if (winAnsi(str) || !this.cv) return (s) => nativeWidth(s, size, bold);
    return (s) => { this.cv.font = `${bold ? 'bold ' : ''}${size * SC}px sans-serif`; return this.cv.measureText(s).width / SC; };
  }
  wrap(str, maxW, maxLines, m) {
    const words = str.replace(/\s+/g, ' ').trim().split(' '); const lines = []; let cur = '';
    const push = (l) => lines.push(l);
    for (let w of words) {
      while (m(w) > maxW) { let k = w.length; while (k > 1 && m(w.slice(0, k)) > maxW) k--; if (cur) { push(cur); cur = ''; } push(w.slice(0, k)); w = w.slice(k); }
      const t = cur ? cur + ' ' + w : w;
      if (m(t) <= maxW) cur = t; else { push(cur); cur = w; }
    }
    if (cur || !lines.length) push(cur);
    if (lines.length > maxLines) {
      lines.length = maxLines; let l = lines[maxLines - 1];
      while (l.length > 1 && m(l + '…') > maxW) l = l.slice(0, -1);
      lines[maxLines - 1] = l.trimEnd() + '…';
    }
    return lines;
  }
  async line(page, str, x, top, size, bold, color) {
    if (!str) return 0;
    if (winAnsi(str) || !this.cv) { page.text(x, top + size * 0.8, str, { size, bold, color }); return nativeWidth(str, size, bold); }
    const m = this.measurer(str, size, bold); const w = m(str);
    const cw = Math.ceil(w * SC) + 4, ch = Math.ceil(size * 1.4 * SC);
    const c = new OffscreenCanvas(cw, ch); const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, cw, ch); g.fillStyle = '#' + color.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
    g.font = `${bold ? 'bold ' : ''}${size * SC}px sans-serif`; g.textBaseline = 'alphabetic';
    g.direction = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(str) ? 'rtl' : 'ltr'; g.textAlign = 'left';
    g.fillText(str, 2, size * SC * 1.0);
    const jpeg = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.92 })).arrayBuffer());
    const name = this.pdf.addImage('t' + this.n++, jpeg, cw, ch);
    page.image(name, x - 2 / SC, top - size * 0.2, cw / SC, ch / SC);
    return w;
  }
  /** Draw wrapped text block; returns height used. */
  async block(page, str, x, top, { size = 10, bold = false, color = INK, maxW, maxLines = 1, link } = {}) {
    str = String(str ?? '').replace(/[\r\n\t]+/g, ' ');
    const lines = this.wrap(str, maxW, maxLines, this.measurer(str, size, bold)); const lh = size * 1.25; let wmax = 0;
    for (let i = 0; i < lines.length; i++) wmax = Math.max(wmax, await this.line(page, lines[i], x, top + i * lh, size, bold, color));
    if (link) page.link(x, top, Math.min(maxW, wmax), lines.length * lh, link);
    return lines.length * lh;
  }
}
const stamp = (t = Date.now()) => fmtDate(t);
const fileDate = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '').replace(/^(\d{8})(\d{4})$/, '$1-$2');
export const catalogueFilename = (pattern) => (pattern || 'tab-catalogue-{date}').replace('{date}', fileDate()).replace(/[\\/:*?"<>|]+/g, '_') + '.pdf';

export function sortItems(items, key, dir) {
  const k = { title: (i) => (i.title || '').toLowerCase(), url: (i) => i.url.toLowerCase(), domain: (i) => i.host, lastActive: (i) => i.lastActive || 0, activeTime: (i) => i.activeMs || 0, ram: (i) => i.ramAvg || 0, window: (i) => i.windowId * 10000 + i.index }[key] || ((i) => i.windowId * 10000 + i.index);
  const out = [...items].sort((a, b) => { const x = k(a), y = k(b); return x < y ? -1 : x > y ? 1 : 0; });
  return dir === 'desc' ? out.reverse() : out;
}
const mb = (b) => (b ? (b / 1048576).toFixed(b / 1048576 >= 100 ? 0 : 1) + ' MB' : '-');

/** items: {title,url,host,thumb:{bytes,w,h}|null,lastActive,firstActive,activeMs,ramAvg,ramMax,state,windowId,index,groupTitle} */
export async function buildCataloguePdf(items, o) {
  const [pw, ph] = PAGE_SIZES[o.pageSize] || PAGE_SIZES.A4; const land = o.orientation === 'landscape';
  const W = land ? ph : pw, H = land ? pw : ph, m = +o.margin || 36, HDR = 46, FTR = 22, gap = 10, pad = 8;
  const pdf = new PDF({ title: o.title, author: o.author, subject: o.subject, keywords: o.keywords });
  const ts = new Typesetter(pdf);
  const list = o.layout !== 'grid';
  const compact = o.layout === 'compact';
  const cols = list ? 1 : Math.max(1, +o.columns || 2);
  const thumbW = compact ? 64 : +o.thumbW || 230, thumbH = compact ? 40 : +o.thumbH || 140;
  const textLines = (o.includeUrl ? 1 : 0) + (o.includeTimes ? 1 : 0) + (o.includeRam ? 1 : 0);
  const textH = 2 * 13.75 + textLines * 11.5 + 4;
  const avail = H - 2 * m - HDR - FTR;
  let cw, ch, rows;
  if (list) { cw = W - 2 * m; ch = compact ? Math.max(thumbH + 2 * 4, 30 + textLines * 10) : Math.max(thumbH + 2 * pad, textH + 2 * pad); rows = Math.max(1, Math.floor((avail + gap) / (ch + gap))); }
  else { rows = Math.max(1, +o.rows || 4); cw = (W - 2 * m - (cols - 1) * gap) / cols; ch = (avail - (rows - 1) * gap) / rows; }
  const per = cols * rows; const pages = Math.max(1, Math.ceil(items.length / per));
  const totalRam = items.reduce((a, i) => a + (i.ramAvg || 0), 0);
  for (let pi = 0; pi < pages; pi++) {
    const p = pdf.addPage(W, H);
    if (pi === 0) {
      await ts.block(p, o.title || 'Tab Catalogue', m, m - 2, { size: 18, bold: true, maxW: W - 2 * m });
      await ts.block(p, `${stamp()}  -  ${items.length} tabs  -  ${new Set(items.map((i) => i.windowId)).size} window(s)${o.includeRam ? '  -  avg JS heap total ' + mb(totalRam) : ''}`, m, m + 22, { size: 8.5, color: DIM, maxW: W - 2 * m });
    } else await ts.block(p, o.title || 'Tab Catalogue', m, m, { size: 9, color: DIM, maxW: W - 2 * m });
    p.line(m, m + HDR - 8, W - m, m + HDR - 8, RULE);
    p.text(W - m - 50, H - m + 8, `${pi + 1} / ${pages}`, { size: 8, color: DIM });
    p.text(m, H - m + 8, 'TabForge - generated locally', { size: 8, color: DIM });
    const slice = items.slice(pi * per, (pi + 1) * per);
    for (let k = 0; k < slice.length; k++) {
      const it = slice[k]; const c = k % cols, r = Math.floor(k / cols);
      const x = m + c * (cw + gap), y = m + HDR + r * (ch + gap);
      p.rect(x, y, cw, ch, { fill: CARD });
      let tx, ty, tw, tbw, tbh;
      if (list) { tbw = thumbW; tbh = thumbH; tx = x + pad + tbw + pad; ty = y + (compact ? 4 : pad); tw = cw - (tx - x) - pad; }
      else { tbw = Math.min(thumbW, cw - 2 * pad); tbh = Math.max(24, Math.min(thumbH, ch - 2 * pad - textH)); tx = x + pad; ty = y + pad + tbh + 6; tw = cw - 2 * pad; }
      const bx = list ? x + pad : x + (cw - tbw) / 2, by = list ? y + (ch - tbh) / 2 : y + pad;
      if (it.thumb) {
        const s = Math.min(tbw / it.thumb.w, tbh / it.thumb.h), dw = it.thumb.w * s, dh = it.thumb.h * s;
        const nm = pdf.addImage(it.thumb.key, it.thumb.bytes, it.thumb.w, it.thumb.h);
        const ix = bx + (tbw - dw) / 2, iy = by + (tbh - dh) / 2;
        p.image(nm, ix, iy, dw, dh); p.rect(ix, iy, dw, dh, { stroke: RULE }); p.link(ix, iy, dw, dh, it.url);
      } else { p.rect(bx, by, tbw, tbh, { stroke: RULE }); p.text(bx + 6, by + tbh / 2 + 3, it.state === 'suspended' ? 'suspended - no preview' : 'no preview', { size: 7.5, color: DIM }); }
      let yy = ty;
      yy += await ts.block(p, it.title || it.host || it.url, tx, yy, { size: 10, bold: true, maxW: tw, maxLines: compact ? 1 : 2, link: it.url });
      if (o.includeUrl) yy += await ts.block(p, it.url, tx, yy + 1, { size: 7.5, color: ACC, maxW: tw, link: it.url }) + 1;
      if (o.includeTimes) yy += await ts.block(p, `Last active ${stamp(it.lastActive)}  -  active ${fmtDur(it.activeMs)}${it.firstActive ? '  -  first ' + stamp(it.firstActive) : ''}`, tx, yy + 1, { size: 7.5, color: DIM, maxW: tw }) + 1;
      if (o.includeRam) yy += await ts.block(p, `RAM while active (JS heap): avg ${mb(it.ramAvg)}, max ${mb(it.ramMax)}`, tx, yy + 1, { size: 7.5, color: DIM, maxW: tw });
    }
  }
  return { bytes: await pdf.build(), pages };
}

/** rows: history visits. Simple linked table. */
export async function buildHistoryPdf(rows, o = {}) {
  const [pw, ph] = PAGE_SIZES[o.pageSize] || PAGE_SIZES.A4; const W = pw, H = ph, m = 36, rh = 34;
  const pdf = new PDF({ title: o.title || 'Browsing history record', subject: o.subject || '', author: o.author || '' }); const ts = new Typesetter(pdf);
  const per = Math.floor((H - 2 * m - 40) / rh); const pages = Math.max(1, Math.ceil(rows.length / per));
  for (let pi = 0; pi < pages; pi++) {
    const p = pdf.addPage(W, H);
    await ts.block(p, o.title || 'Browsing history record', m, m - 2, { size: 14, bold: true, maxW: W - 2 * m });
    await ts.block(p, `${stamp()}  -  ${rows.length} entries  -  page ${pi + 1}/${pages}`, m, m + 17, { size: 8, color: DIM, maxW: W - 2 * m });
    p.line(m, m + 30, W - m, m + 30, RULE);
    for (let k = 0; k < per; k++) {
      const r = rows[pi * per + k]; if (!r) break; const y = m + 38 + k * rh;
      await ts.block(p, stamp(r.start), m, y, { size: 7.5, color: DIM, maxW: 80 });
      await ts.block(p, `${fmtDur(r.activeMs)} active`, m, y + 10, { size: 7, color: DIM, maxW: 80 });
      await ts.block(p, r.category || '', m, y + 19, { size: 7, color: ACC, maxW: 80 });
      await ts.block(p, r.title || r.host, m + 90, y, { size: 9, bold: true, maxW: W - 2 * m - 90, link: r.url });
      await ts.block(p, r.url, m + 90, y + 12, { size: 7, color: ACC, maxW: W - 2 * m - 90, link: r.url });
    }
  }
  return { bytes: await pdf.build(), pages };
}
