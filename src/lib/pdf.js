/** Minimal dependency-free PDF writer: Flate page streams, JPEG images, URI link annotations, Info metadata. */
const enc = new TextEncoder();
const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
const f2 = (n) => String(Math.round(n * 100) / 100);
export const rgb = (h) => { const n = parseInt(h.replace('#', ''), 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
const col = (c) => c.map(f2).join(' ');
const CP = { 0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B, 0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F };
/** Encode as WinAnsi bytes or return null when the text has characters the standard Helvetica font cannot show. */
export function winAnsi(str) {
  const out = [];
  for (const ch of str) { const c = ch.codePointAt(0); if ((c >= 0x20 && c <= 0x7E) || (c >= 0xA0 && c <= 0xFF)) out.push(c); else if (CP[c]) out.push(CP[c]); else return null; }
  return out;
}
const W = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
export const nativeWidth = (str, size, bold) => { let w = 0; for (const ch of str) { const c = ch.codePointAt(0); w += (c >= 32 && c <= 126 ? W[c - 32] : 556); } return (w * size / 1000) * (bold ? 1.06 : 1); };
export const PAGE_SIZES = { A3: [841.89, 1190.55], A4: [595.28, 841.89], A5: [419.53, 595.28], Letter: [612, 792], Legal: [612, 1008] };
const utf16 = (s) => { let o = '<FEFF'; for (let i = 0; i < s.length; i++) o += s.charCodeAt(i).toString(16).padStart(4, '0'); return o + '>'; };
const uriStr = (u) => Array.from(u, (c) => (/[\x21-\x7E]/.test(c) ? c : encodeURIComponent(c))).join('').replace(/[\\()]/g, '\\$&');
async function deflate(bytes) {
  const cs = new CompressionStream('deflate'); const w = cs.writable.getWriter(); w.write(bytes); w.close();
  return new Uint8Array(await new Response(cs.readable).arrayBuffer());
}
class Page {
  constructor(pdf, w, h) { this.pdf = pdf; this.w = w; this.h = h; this.ops = []; this.used = new Set(); this.annots = []; }
  text(x, y, str, { size = 10, bold = false, color = [0, 0, 0] } = {}) {
    const b = winAnsi(str); if (!b) return false;
    this.ops.push(`BT /${bold ? 'F2' : 'F1'} ${f2(size)} Tf ${col(color)} rg ${f2(x)} ${f2(this.h - y)} Td <${hex(b)}> Tj ET`); return true;
  }
  rect(x, y, w, h, { fill, stroke, lw = 0.5 } = {}) {
    this.ops.push(`${fill ? col(fill) + ' rg ' : ''}${stroke ? col(stroke) + ' RG ' + lw + ' w ' : ''}${f2(x)} ${f2(this.h - y - h)} ${f2(w)} ${f2(h)} re ${fill && stroke ? 'B' : fill ? 'f' : 'S'}`);
  }
  line(x1, y1, x2, y2, color = [0.8, 0.8, 0.8], lw = 0.5) { this.ops.push(`${col(color)} RG ${lw} w ${f2(x1)} ${f2(this.h - y1)} m ${f2(x2)} ${f2(this.h - y2)} l S`); }
  image(name, x, y, w, h) { this.used.add(name); this.ops.push(`q ${f2(w)} 0 0 ${f2(h)} ${f2(x)} ${f2(this.h - y - h)} cm /${name} Do Q`); }
  link(x, y, w, h, url) { if (url) this.annots.push({ rect: [x, this.h - y - h, x + w, this.h - y], url }); }
}
export class PDF {
  constructor(meta = {}) {
    this.meta = meta; this.objs = [null, null, null]; this.pages = []; this.imgs = new Map();
    this.f1 = this.addObj('<< /Type/Font /Subtype/Type1 /BaseFont/Helvetica /Encoding/WinAnsiEncoding >>');
    this.f2 = this.addObj('<< /Type/Font /Subtype/Type1 /BaseFont/Helvetica-Bold /Encoding/WinAnsiEncoding >>');
  }
  addObj(dict, stream) { this.objs.push({ dict, stream }); return this.objs.length; }
  addImage(key, jpeg, w, h) {
    if (this.imgs.has(key)) return this.imgs.get(key).name;
    const name = 'Im' + (this.imgs.size + 1);
    const id = this.addObj(`<< /Type/XObject /Subtype/Image /Width ${w} /Height ${h} /ColorSpace/DeviceRGB /BitsPerComponent 8 /Filter/DCTDecode >>`, jpeg);
    this.imgs.set(key, { name, id }); return name;
  }
  addPage(w, h) { const p = new Page(this, w, h); this.pages.push(p); return p; }
  async build() {
    const kids = []; const idOf = {}; for (const v of this.imgs.values()) idOf[v.name] = v.id;
    for (const p of this.pages) {
      const cid = this.addObj('<< /Filter/FlateDecode >>', await deflate(enc.encode(p.ops.join('\n'))));
      const an = p.annots.map((a) => this.addObj(`<< /Type/Annot /Subtype/Link /Rect [${a.rect.map(f2).join(' ')}] /Border [0 0 0] /A << /S/URI /URI (${uriStr(a.url)}) >> >>`));
      const xo = [...p.used].map((n) => `/${n} ${idOf[n]} 0 R`).join(' ');
      kids.push(this.addObj(`<< /Type/Page /Parent 2 0 R /MediaBox [0 0 ${f2(p.w)} ${f2(p.h)}] /Resources << /Font << /F1 ${this.f1} 0 R /F2 ${this.f2} 0 R >> /XObject << ${xo} >> >> /Contents ${cid} 0 R${an.length ? ' /Annots [' + an.map((i) => i + ' 0 R').join(' ') + ']' : ''} >>`));
    }
    const m = this.meta; const d = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    this.objs[0] = { dict: '<< /Type/Catalog /Pages 2 0 R >>' };
    this.objs[1] = { dict: `<< /Type/Pages /Count ${kids.length} /Kids [${kids.map((k) => k + ' 0 R').join(' ')}] >>` };
    const info = ['Title', 'Author', 'Subject', 'Keywords'].filter((k) => m[k.toLowerCase()]).map((k) => `/${k} ${utf16(m[k.toLowerCase()])}`).join(' ');
    this.objs[2] = { dict: `<< ${info} /Creator ${utf16('TabForge')} /Producer ${utf16('TabForge (local)')} /CreationDate (D:${d}Z) >>` };
    const parts = []; let off = 0; const offs = [];
    const push = (u8) => { parts.push(u8); off += u8.length; };
    push(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2D, 0x31, 0x2E, 0x35, 0x0A, 0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A]));
    this.objs.forEach((o, i) => {
      offs[i] = off; push(enc.encode(`${i + 1} 0 obj\n`));
      if (o.stream) { push(enc.encode(o.dict.replace(/>>\s*$/, `/Length ${o.stream.length} >>`) + '\nstream\n')); push(o.stream); push(enc.encode('\nendstream')); }
      else push(enc.encode(o.dict));
      push(enc.encode('\nendobj\n'));
    });
    const xr = off; let x = `xref\n0 ${this.objs.length + 1}\n0000000000 65535 f \n`;
    for (const o of offs) x += String(o).padStart(10, '0') + ' 00000 n \n';
    push(enc.encode(x + `trailer\n<< /Size ${this.objs.length + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xr}\n%%EOF\n`));
    const out = new Uint8Array(off); let p = 0; for (const a of parts) { out.set(a, p); p += a.length; }
    return out;
  }
}
