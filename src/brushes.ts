import { Emitter, uid } from './util';
import { parseAbr } from './abr';
import { getSettings } from './settings';

/** A brush tip: an alpha mask (white + transparency) that gets tinted with the paint color. */
export interface Tip {
  id: string; name: string; user: boolean;
  mask: HTMLCanvasElement;
  /** the "round" tip is regenerated from the hardness setting */
  dynamic?: boolean;
  /** mask already contains ABR angle/ellipse shape; stamping must not re-apply them */
  baked?: boolean;
  invert?: boolean;
  /** path of the source file inside the managed brush folder (for auto-load dedupe) */
  source?: string;
  def: { spacing: number; angle?: number; roundness?: number; follow?: boolean; scatter?: number; size?: number };
}

const SZ = 128, C = SZ / 2;
const mk = (w = SZ, h = SZ) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

function rand(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const roundCache = new Map<number, HTMLCanvasElement>();
export function roundMask(hard: number): HTMLCanvasElement {
  const k = Math.max(0, Math.min(100, Math.round(hard / 5) * 5));
  let c = roundCache.get(k);
  if (c) return c;
  c = mk();
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(C, C, (C - 1) * (k / 100), C, C, C - 1);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(1, k >= 99 ? 'rgba(255,255,255,1)' : 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.beginPath(); g.arc(C, C, C - 1, 0, Math.PI * 2); g.fill();
  roundCache.set(k, c);
  return c;
}

type Draw = (g: CanvasRenderingContext2D) => void;
const poly = (g: CanvasRenderingContext2D, pts: number[][]) => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fill(); };

const BUILTIN: { id: string; name: string; draw: Draw; def: Tip['def'] }[] = [
  { id: 'square', name: 'مربعة', draw: g => g.fillRect(10, 10, 108, 108), def: { spacing: 12 } },
  { id: 'flat', name: 'قلم خط مسطح', draw: g => { g.beginPath(); g.ellipse(C, C, 60, 12, 0, 0, Math.PI * 2); g.fill(); }, def: { spacing: 4, angle: 45, roundness: 100 } },
  { id: 'thuluth', name: 'قلم ثلث (رفيع)', draw: g => { g.beginPath(); g.ellipse(C, C, 60, 7, 0, 0, Math.PI * 2); g.fill(); }, def: { spacing: 3, angle: 60 } },
  { id: 'reed', name: 'قلم قصب (حاد)', draw: g => g.fillRect(6, C - 9, 116, 18), def: { spacing: 4, angle: 45 } },
  { id: 'leaf', name: 'ورقة', draw: g => { g.beginPath(); g.moveTo(6, C); g.quadraticCurveTo(C, C - 56, 122, C); g.quadraticCurveTo(C, C + 56, 6, C); g.fill(); }, def: { spacing: 55, follow: true } },
  { id: 'diamond', name: 'معيّن', draw: g => poly(g, [[C, 6], [122, C], [C, 122], [6, C]]), def: { spacing: 40, follow: true } },
  { id: 'star', name: 'نجمة', draw: g => { const p: number[][] = []; for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 26 : 60; p.push([C + r * Math.cos(a), C + r * Math.sin(a)]); } poly(g, p); }, def: { spacing: 60, scatter: 0 } },
  { id: 'flower', name: 'وردة', draw: g => { for (let i = 0; i < 6; i++) { g.save(); g.translate(C, C); g.rotate((i * Math.PI) / 3); g.beginPath(); g.ellipse(0, -32, 14, 30, 0, 0, Math.PI * 2); g.fill(); g.restore(); } g.beginPath(); g.arc(C, C, 12, 0, Math.PI * 2); g.fill(); }, def: { spacing: 70 } },
  { id: 'ring', name: 'حلقة', draw: g => { g.lineWidth = 12; g.strokeStyle = '#fff'; g.beginPath(); g.arc(C, C, 52, 0, Math.PI * 2); g.stroke(); }, def: { spacing: 45 } },
  { id: 'dots', name: 'نقاط', draw: g => { const r = rand(7); for (let i = 0; i < 10; i++) { const a = r() * 6.28, d = r() * 46; g.beginPath(); g.arc(C + Math.cos(a) * d, C + Math.sin(a) * d, 5 + r() * 9, 0, 6.28); g.fill(); } }, def: { spacing: 30, scatter: 20 } },
  { id: 'grain', name: 'حبيبات', draw: g => { const r = rand(3); for (let i = 0; i < 900; i++) { const a = r() * 6.28, d = Math.sqrt(r()) * 60; g.globalAlpha = 0.25 + r() * 0.75; g.beginPath(); g.arc(C + Math.cos(a) * d, C + Math.sin(a) * d, 0.8 + r() * 2.2, 0, 6.28); g.fill(); } g.globalAlpha = 1; }, def: { spacing: 8, scatter: 30 } },
  { id: 'ink', name: 'حبر', draw: g => { const r = rand(11), n = 14, pts: number[][] = []; for (let i = 0; i < n; i++) { const a = (i / n) * 6.28, d = 44 + r() * 18; pts.push([C + Math.cos(a) * d, C + Math.sin(a) * d]); } g.beginPath(); g.moveTo((pts[0][0] + pts[n - 1][0]) / 2, (pts[0][1] + pts[n - 1][1]) / 2); for (let i = 0; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; g.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2); } g.fill(); }, def: { spacing: 8 } },
];

function builtinTips(): Tip[] {
  const round: Tip = { id: 'round', name: 'دائرية', user: false, dynamic: true, mask: roundMask(70), def: { spacing: 8 } };
  return [round, ...BUILTIN.map(b => {
    const m = mk(); const g = m.getContext('2d')!; g.fillStyle = '#fff'; b.draw(g);
    return { id: b.id, name: b.name, user: false, mask: m, def: b.def } as Tip;
  })];
}

/* ---------------- tinting ---------------- */
const tintCache = new Map<string, HTMLCanvasElement>();
function inverted(m: HTMLCanvasElement): HTMLCanvasElement {
  const c = mk(m.width, m.height), g = c.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.globalCompositeOperation = 'destination-out'; g.drawImage(m, 0, 0);
  return c;
}
export function tinted(tip: Tip, color: string, hard: number): HTMLCanvasElement {
  const hk = tip.dynamic ? Math.round(hard / 5) * 5 : 0;
  const key = `${tip.id}|${tip.invert ? 1 : 0}|${hk}|${color}`;
  let c = tintCache.get(key);
  if (c) return c;
  let src = tip.dynamic ? roundMask(hard) : tip.mask;
  if (tip.invert) src = inverted(src);
  c = mk(src.width, src.height);
  const g = c.getContext('2d')!;
  g.fillStyle = color; g.fillRect(0, 0, c.width, c.height);
  g.globalCompositeOperation = 'destination-in'; g.drawImage(src, 0, 0);
  if (tintCache.size > 80) tintCache.clear();
  tintCache.set(key, c);
  return c;
}

/** Thumbnail: tip painted black on white, like the GIMP brush grid. */
export function thumb(tip: Tip, px: number, hard = 70): HTMLCanvasElement {
  const c = mk(px, px), g = c.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, px, px);
  const t = tinted(tip, '#000000', hard);
  const s = Math.min(px / t.width, px / t.height) * 0.9;
  g.drawImage(t, (px - t.width * s) / 2, (px - t.height * s) / 2, t.width * s, t.height * s);
  return c;
}

/* ---------------- import ---------------- */
export const BRUSH_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'gbr', 'abr'];
export const extOf = (n: string) => (n.split('.').pop() || '').toLowerCase();

function squareMask(w: number, h: number, draw: (g: CanvasRenderingContext2D, ox: number, oy: number, s: number) => void): HTMLCanvasElement {
  const side = Math.min(256, Math.max(w, h)), s = side / Math.max(w, h);
  const c = mk(side, side);
  draw(c.getContext('2d', { willReadFrequently: true })!, (side - w * s) / 2, (side - h * s) / 2, s);
  return c;
}
/** Use the alpha channel when the image has transparency; otherwise dark pixels paint (like brush bitmaps). */
function toMask(c: HTMLCanvasElement): HTMLCanvasElement {
  const g = c.getContext('2d', { willReadFrequently: true })!;
  const d = g.getImageData(0, 0, c.width, c.height), px = d.data;
  let hasAlpha = false;
  for (let i = 3; i < px.length; i += 4) if (px[i] < 250) { hasAlpha = true; break; }
  for (let i = 0; i < px.length; i += 4) {
    const a = hasAlpha ? px[i + 3] : 255 - (0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]);
    px[i] = px[i + 1] = px[i + 2] = 255; px[i + 3] = a;
  }
  g.putImageData(d, 0, 0);
  return c;
}

function loadImg(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(blob), im = new Image();
    im.onload = () => { URL.revokeObjectURL(url); res(im); };
    im.onerror = () => { URL.revokeObjectURL(url); rej(new Error('bad image')); };
    im.src = url;
  });
}

/** GIMP .gbr (v1/v2). Grayscale data is stored "black = paint", so alpha = 255 - value. */
async function maskFromGbr(buf: ArrayBuffer): Promise<{ mask: HTMLCanvasElement; name: string; spacing: number }> {
  const dv = new DataView(buf);
  const hs = dv.getUint32(0), ver = dv.getUint32(4), w = dv.getUint32(8), h = dv.getUint32(12), bytes = dv.getUint32(16);
  if (!(ver === 1 || ver === 2) || !w || !h || w > 4096 || h > 4096 || bytes < 1 || bytes > 4 || hs + w * h * bytes > buf.byteLength) throw new Error('bad gbr');
  let spacing = 25, off = 20;
  if (ver === 2) { spacing = dv.getUint32(24); off = 28; }
  const name = new TextDecoder().decode(new Uint8Array(buf, off, Math.max(0, hs - off))).replace(/\0.*$/, '');
  const px = new Uint8Array(buf, hs, w * h * bytes);
  const img = new ImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    let a: number;
    if (bytes === 1) a = 255 - px[i];
    else if (bytes === 2) a = ((255 - px[i * 2]) * px[i * 2 + 1]) / 255;
    else if (bytes === 3) a = 255 - (0.299 * px[i * 3] + 0.587 * px[i * 3 + 1] + 0.114 * px[i * 3 + 2]);
    else a = px[i * 4 + 3];
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 255; img.data[i * 4 + 3] = a;
  }
  const src = mk(w, h); src.getContext('2d')!.putImageData(img, 0, 0);
  const mask = squareMask(w, h, (g, ox, oy, s) => g.drawImage(src, ox, oy, w * s, h * s));
  return { mask, name, spacing: Math.max(1, Math.min(200, spacing)) };
}

export async function tipFromBlob(blob: Blob, fileName: string): Promise<{ mask: HTMLCanvasElement; name?: string; spacing?: number }> {
  const ext = extOf(fileName);
  if (ext === 'gbr') return maskFromGbr(await blob.arrayBuffer());
  const im = await loadImg(blob);
  const w = im.naturalWidth || 256, h = im.naturalHeight || 256;
  const c = squareMask(w, h, (g, ox, oy, s) => g.drawImage(im, ox, oy, w * s, h * s));
  return { mask: toMask(c) };
}

/* ---------------- Photoshop .abr ---------------- */
/** Downsample an ABR 8-bit alpha mask into a square white+alpha canvas (max 256px, aspect preserved). */
function sampledMask(alpha: Uint8Array, w: number, h: number): HTMLCanvasElement {
  const side = Math.min(256, Math.max(w, h));
  const s = side / Math.max(w, h);
  const dw = Math.max(1, Math.round(w * s)), dh = Math.max(1, Math.round(h * s));
  const img = new ImageData(dw, dh);
  const out = img.data;
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor((y * h) / dh), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / dh));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor((x * w) / dw), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * w) / dw));
      let sum = 0, cnt = 0;
      for (let yy = y0; yy < y1 && yy < h; yy++) {
        const row = yy * w;
        for (let xx = x0; xx < x1 && xx < w; xx++) { sum += alpha[row + xx]; cnt++; }
      }
      const o = (y * dw + x) * 4;
      out[o] = out[o + 1] = out[o + 2] = 255;
      out[o + 3] = cnt ? Math.round(sum / cnt) : 0;
    }
  }
  const src = mk(dw, dh);
  src.getContext('2d')!.putImageData(img, 0, 0);
  const c = mk(side, side);
  c.getContext('2d')!.drawImage(src, Math.round((side - dw) / 2), Math.round((side - dh) / 2));
  return c;
}

const canvasToPng = (c: HTMLCanvasElement) => new Promise<Blob>((res, rej) =>
  c.toBlob(b => (b ? res(b) : rej(new Error('canvas.toBlob failed'))), 'image/png'));

async function maskFromPng(blob: Blob): Promise<HTMLCanvasElement> {
  const im = await loadImg(blob);
  const w = im.naturalWidth || im.width, h = im.naturalHeight || im.height;
  return squareMask(w, h, (g, ox, oy, s) => g.drawImage(im, ox, oy, w * s, h * s));
}

function uniqueTipName(base: string, tips: Tip[]): string {
  const stem = (base.trim() || 'Brush').slice(0, 60);
  if (!tips.some(t => t.name === stem)) return stem;
  for (let n = 2; n < 1000; n++) {
    const cand = `${stem} (${n})`;
    if (!tips.some(t => t.name === cand)) return cand;
  }
  return stem;
}

export interface AbrImportResult {
  added: number;
  skipped: number;
  /** false when at least one new brush could not be written to IndexedDB */
  persisted: boolean;
  errors: string[];
}

/* ---------------- persistence (IndexedDB) ---------------- */
interface Rec {
  id: string; name: string; blob: Blob; file: string; invert: boolean;
  spacing?: number; angle?: number; roundness?: number; size?: number;
  /** blob is a white+alpha mask PNG (ABR import), not a source image passed through toMask() */
  rawMask?: boolean;
  /** mask already has angle/ellipse baked in (ABR computed brush) */
  baked?: boolean;
  /** path of the source file in AppData/brushes */
  source?: string;
}
const dbp = (): Promise<IDBDatabase> => new Promise((res, rej) => {
  const rq = indexedDB.open('pxl-brushes', 1);
  rq.onupgradeneeded = () => rq.result.createObjectStore('tips', { keyPath: 'id' });
  rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error);
});
async function dbDo<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await dbp();
  return new Promise((res, rej) => { const rq = fn(db.transaction('tips', mode).objectStore('tips')); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
}

class Library extends Emitter {
  tips: Tip[] = builtinTips();
  ready: Promise<void> | null = null;
  get(id: string) { return this.tips.find(t => t.id === id) || this.tips[0]; }

  init() {
    return (this.ready ??= (async () => {
      try {
        const recs = await dbDo<Rec[]>('readonly', s => s.getAll());
        for (const r of recs) { try { this.tips.push(await this.make(r)); } catch { /* skip broken */ } }
        this.emit('change');
      } catch { /* IndexedDB unavailable: built-in brushes only */ }
    })());
  }
  private async make(r: Rec): Promise<Tip> {
    const def: Tip['def'] = { spacing: r.spacing ?? 20, angle: r.angle, roundness: r.roundness, size: r.size };
    if (r.rawMask) {
      const mask = await maskFromPng(r.blob);
      return { id: r.id, name: r.name, user: true, mask, invert: r.invert, baked: r.baked, source: r.source, def };
    }
    const { mask, spacing } = await tipFromBlob(r.blob, r.file);
    return { id: r.id, name: r.name, user: true, mask, invert: r.invert, source: r.source, def: { ...def, spacing: r.spacing ?? spacing ?? 20 } };
  }
  /** paths of managed-folder files already represented in the library */
  knownSources(): Set<string> {
    const set = new Set<string>();
    for (const t of this.tips) if (t.source) set.add(t.source);
    return set;
  }
  /** Import Photoshop .abr brush files (sampled bitmaps + computed tips). Emits 'change'. */
  async addAbr(files: File[], sources?: (string | undefined)[]): Promise<AbrImportResult> {
    const out: AbrImportResult = { added: 0, skipped: 0, persisted: true, errors: [] };
    const mode = getSettings().abrImportMode;
    for (const [fi, f] of files.entries()) {
      const source = sources?.[fi];
      try {
        const parsed = await parseAbr(await f.arrayBuffer(), f.name.replace(/\.[^.]+$/, ''), { computedMode: mode });
        out.skipped += parsed.skipped.length;
        for (const s of parsed.skipped) console.info(`ABR: skipped "${s.name}" (${s.reason})`);
        for (const t of parsed.tips) {
          try {
            const mask = t.alpha && t.width && t.height
              ? sampledMask(t.alpha, t.width, t.height)
              : roundMask(t.hardness);
            const blob = await canvasToPng(mask);
            const id = 'u' + uid();
            const name = uniqueTipName(t.name, this.tips);
            const rec: Rec = {
              id, name, blob, file: 'abr.png', invert: false, rawMask: true, baked: t.baked, source,
              spacing: t.spacing, angle: t.angle, roundness: t.roundness, size: t.size,
            };
            this.tips.push({
              id, name, user: true, mask, invert: false, baked: t.baked, source,
              def: { spacing: t.spacing, angle: t.angle, roundness: t.roundness, size: t.size },
            });
            try { await dbDo('readwrite', s => s.put(rec)); }
            catch (e) { out.persisted = false; console.warn('ABR: could not save brush to IndexedDB', e); }
            out.added++;
          } catch (e) {
            console.error(`ABR: failed to convert brush "${t.name}"`, e);
            out.skipped++;
          }
        }
      } catch (e: any) {
        console.error(`ABR: failed to parse "${f.name}"`, e);
        out.errors.push(`${f.name}: ${e?.message || e}`);
      }
    }
    if (out.added) this.emit('change');
    return out;
  }
  /** Import brush files (also used for a whole folder). Returns how many were added. */
  async add(files: File[], sources?: (string | undefined)[]): Promise<number> {
    let n = 0;
    const abrIdx = files.map((f, i) => (extOf(f.name) === 'abr' ? i : -1)).filter(i => i >= 0);
    if (abrIdx.length) {
      n += (await this.addAbr(abrIdx.map(i => files[i]), sources ? abrIdx.map(i => sources[i]) : undefined)).added;
    }
    for (const [fi, f] of files.entries()) {
      const ext = extOf(f.name);
      if (ext === 'abr' || !BRUSH_EXT.includes(ext)) continue;
      const source = sources?.[fi];
      try {
        const info = await tipFromBlob(f, f.name);
        const rec: Rec = { id: 'u' + uid(), name: (info.name || f.name.replace(/\.[^.]+$/, '')).slice(0, 40), blob: f, file: f.name, invert: false, spacing: info.spacing, source };
        this.tips.push({ id: rec.id, name: rec.name, user: true, mask: info.mask, invert: false, source, def: { spacing: info.spacing ?? 20 } });
        try { await dbDo('readwrite', s => s.put(rec)); } catch { /* not persisted */ }
        n++;
      } catch { /* unreadable file */ }
    }
    if (n) this.emit('change');
    return n;
  }
  /**
   * Auto-load brush files placed manually in the managed folder.
   * Files already imported (matched by source path) are skipped.
   */
  async addFromFolder(entries: { file: File; path: string }[]): Promise<AbrImportResult> {
    const known = this.knownSources();
    const fresh = entries.filter(e => !known.has(e.path));
    const out: AbrImportResult = { added: 0, skipped: 0, persisted: true, errors: [] };
    if (!fresh.length) return out;
    const abr = fresh.filter(e => extOf(e.file.name) === 'abr');
    if (abr.length) {
      const r = await this.addAbr(abr.map(e => e.file), abr.map(e => e.path));
      out.added += r.added; out.skipped += r.skipped; out.persisted &&= r.persisted; out.errors.push(...r.errors);
    }
    const others = fresh.filter(e => extOf(e.file.name) !== 'abr');
    for (const e of others) {
      const ext = extOf(e.file.name);
      if (!BRUSH_EXT.includes(ext)) { out.skipped++; continue; }
      try {
        const info = await tipFromBlob(e.file, e.file.name);
        const rec: Rec = { id: 'u' + uid(), name: (info.name || e.file.name.replace(/\.[^.]+$/, '')).slice(0, 40), blob: e.file, file: e.file.name, invert: false, spacing: info.spacing, source: e.path };
        this.tips.push({ id: rec.id, name: rec.name, user: true, mask: info.mask, invert: false, source: e.path, def: { spacing: info.spacing ?? 20 } });
        try { await dbDo('readwrite', s => s.put(rec)); }
        catch (err) { out.persisted = false; console.warn('BRUSH: could not save folder brush to IndexedDB', err); }
        out.added++;
      } catch (err) {
        console.warn(`BRUSH: could not load ${e.path}`, err);
        out.skipped++;
      }
    }
    if (out.added) this.emit('change');
    return out;
  }
  async remove(id: string) {
    const i = this.tips.findIndex(t => t.id === id && t.user);
    if (i < 0) return;
    this.tips.splice(i, 1);
    try { await dbDo('readwrite', s => s.delete(id)); } catch { /* ignore */ }
    this.emit('change');
  }
  async setInvert(id: string, v: boolean) {
    const t = this.tips.find(x => x.id === id);
    if (!t) return;
    t.invert = v;
    if (t.user) { try { const r = await dbDo<Rec>('readonly', s => s.get(id)); if (r) { r.invert = v; await dbDo('readwrite', s => s.put(r)); } } catch { /* ignore */ } }
    this.emit('change');
  }
}
export const brushes = new Library();
