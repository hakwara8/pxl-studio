import type { PNode, M } from './types';
import { app } from './app';
import type { ToolImpl } from './canvas';
import { hitDeep } from './layout';
import { inv, ap, scaleOf } from './geom';
import { wandMask, maskToCanvas, deleteMasked } from './pixel';
import { solid } from './doc';
import { brushes, tinted } from './brushes';

const vp = () => app.vp;

/** mapping between node-local coordinates and asset pixels (crop aware) */
function mapping(n: PNode, src: HTMLCanvasElement) {
  const im = n.image!, [cl, ct, cr, cb] = im.crop;
  const sx = src.width * cl, sy = src.height * ct;
  const sw = Math.max(1, src.width * (1 - cl - cr)), sh = Math.max(1, src.height * (1 - ct - cb));
  return { sx, sy, sw, sh, kx: sw / im.w, ky: sh / im.h };
}
function imageAt(x: number, y: number): PNode | null {
  const leaf = hitDeep(app.doc.root, x, y, 2 / vp().z);
  return leaf && leaf.type === 'image' ? leaf : null;
}
function selectedImage(): PNode | null {
  const d = app.doc;
  if (d.sel.length !== 1) return null;
  const n = d.get(d.sel[0]);
  return n && n.type === 'image' ? n : null;
}
export function newPaintLayer(): PNode {
  const d = app.doc, s = Math.min(1, 4096 / Math.max(d.w, d.h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(d.w * s)); c.height = Math.max(1, Math.round(d.h * s));
  const n = d.mkImage(c, 'Paint layer', d.w, d.h);
  d.add(n);
  return n;
}

/* ============================ brush / eraser ============================ */
type Lin = [number, number, number, number]; // a b c d (canvas matrix order, no translation)
const mulL = (p: Lin, q: Lin): Lin => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3]];
const rotL = (a: number): Lin => [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a)];
const MX: Lin = [-1, 0, 0, 1], MY: Lin = [1, 0, 0, -1];

/** linear parts of every symmetry copy (identity first) */
export function symLins(): Lin[] {
  const { mode, n, mirror } = app.sym;
  const id: Lin = [1, 0, 0, 1];
  if (mode === 'h') return [id, MX];
  if (mode === 'v') return [id, MY];
  if (mode === 'hv') return [id, MX, MY, [-1, 0, 0, -1]];
  if (mode === 'radial') {
    const N = Math.max(2, Math.min(32, Math.round(n))), out: Lin[] = [];
    for (let k = 0; k < N; k++) { const r = rotL((2 * Math.PI * k) / N); out.push(r); if (mirror) out.push(mulL(r, MX)); }
    return out;
  }
  return [id];
}

interface Stroke {
  n: PNode; c: HTMLCanvasElement; base: HTMLCanvasElement; sl: HTMLCanvasElement;
  W: M; iW: M; map: ReturnType<typeof mapping>; last: { x: number; y: number } | null; erase: boolean; created: boolean;
  cen: { x: number; y: number }; lins: Lin[]; rem: number; dir: number;
  sm: { x: number; y: number } | null; target: { x: number; y: number; pr: number; pen: boolean } | null;
}
let stroke: Stroke | null = null;
let hoverPt: { sx: number; sy: number } | null = null;

function begin(e: { x: number; y: number }, erase: boolean): boolean {
  const d = app.doc;
  let n: PNode | null = erase ? imageAt(e.x, e.y) || selectedImage() : selectedImage();
  let created = false;
  if (!n) {
    if (erase) { app.toast('اختر صورة أو حرك المؤشر فوقها لاستعمال الممحاة'); return false; }
    n = newPaintLayer(); created = true;
  }
  const c = d.cloneAsset(n);
  const base = document.createElement('canvas'); base.width = c.width; base.height = c.height;
  base.getContext('2d')!.drawImage(c, 0, 0);
  const sl = document.createElement('canvas'); sl.width = c.width; sl.height = c.height;
  const W = d.worldM(n.id), iW = inv(W), map = mapping(n, c);
  const lc = ap(iW, d.w / 2, d.h / 2);
  stroke = {
    n, c, base, sl, W, iW, map, last: null, erase, created, lins: symLins(), rem: 0, dir: 0, sm: null, target: null,
    cen: { x: map.sx + lc.x * map.kx, y: map.sy + lc.y * map.ky },
  };
  return true;
}
function refresh(s: Stroke, x0: number, y0: number, x1: number, y1: number) {
  const rx = Math.max(0, Math.floor(x0)), ry = Math.max(0, Math.floor(y0));
  const rw = Math.min(s.c.width, Math.ceil(x1)) - rx, rh = Math.min(s.c.height, Math.ceil(y1)) - ry;
  if (rw <= 0 || rh <= 0) return;
  const g = s.c.getContext('2d')!;
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  g.clearRect(rx, ry, rw, rh);
  g.drawImage(s.base, rx, ry, rw, rh, rx, ry, rw, rh);
  g.globalAlpha = app.brush.opacity / 100;
  g.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
  g.drawImage(s.sl, rx, ry, rw, rh, rx, ry, rw, rh);
  g.restore();
}
/** feed a (possibly smoothed) document point into the stroke and stamp along the segment */
function paintTo(x: number, y: number, pr: number, pen: boolean) {
  const s = stroke!, b = app.brush;
  const l = ap(s.iW, x, y);
  const px = s.map.sx + l.x * s.map.kx, py = s.map.sy + l.y * s.map.ky;
  const size = b.size * (pen ? 0.25 + 0.75 * (pr || 0.5) * 1.6 : 1);
  const r = Math.max(0.4, ((size / 2) / scaleOf(s.W)) * s.map.kx);
  const g = s.sl.getContext('2d')!;
  const tip = brushes.get(b.tip);
  const tint = tinted(tip, s.erase ? '#000000' : b.color, b.hardness);
  // ABR computed tips already contain their ellipse/rotation in the mask
  const aspect = tip.baked ? 1 : Math.max(0.05, b.roundness / 100);
  const last = s.last || { x: px, y: py };
  const L = Math.hypot(px - last.x, py - last.y);
  if (L > 0.5) s.dir = Math.atan2(py - last.y, px - last.x);
  const base0 = ((tip.baked ? 0 : b.angle) * Math.PI) / 180 + (b.follow ? s.dir : 0);
  const step = Math.max(0.6, 2 * r * (b.spacing / 100));
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  let pos = s.rem;
  while (pos <= L + 1e-6) {
    const t = L > 0 ? pos / L : 0;
    let sx = last.x + (px - last.x) * t, sy = last.y + (py - last.y) * t;
    if (b.scatter > 0) { const a = Math.random() * 6.283, d = Math.sqrt(Math.random()) * (b.scatter / 100) * r * 2; sx += Math.cos(a) * d; sy += Math.sin(a) * d; }
    for (const A of s.lins) {
      const dx = sx - s.cen.x, dy = sy - s.cen.y;
      const cx = A[0] * dx + A[2] * dy + s.cen.x, cy = A[1] * dx + A[3] * dy + s.cen.y;
      const m = mulL(A, mulL(rotL(base0), [1, 0, 0, aspect]));
      g.setTransform(m[0], m[1], m[2], m[3], cx, cy);
      g.drawImage(tint, -r, -r, r * 2, r * 2);
      bx0 = Math.min(bx0, cx); by0 = Math.min(by0, cy); bx1 = Math.max(bx1, cx); by1 = Math.max(by1, cy);
    }
    pos += step;
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  s.rem = pos - L;
  s.last = { x: px, y: py };
  if (bx0 !== Infinity) {
    const mg = r * 1.5 + 3 + b.scatter / 100 * r * 2;
    refresh(s, bx0 - mg, by0 - mg, bx1 + mg, by1 + mg);
    delete s.n._fc;
    app.doc.changed();
  }
}
/** stabilizer: the brush trails the pointer by `smooth`% */
function feed(e: { x: number; y: number; raw: PointerEvent }) {
  const s = stroke!;
  const pr = e.raw.pressure, pen = e.raw.pointerType === 'pen';
  s.target = { x: e.x, y: e.y, pr, pen };
  const k = 1 - Math.min(0.96, app.brush.smooth / 100);
  if (!s.sm || k >= 1) s.sm = { x: e.x, y: e.y };
  else s.sm = { x: s.sm.x + (e.x - s.sm.x) * k, y: s.sm.y + (e.y - s.sm.y) * k };
  paintTo(s.sm.x, s.sm.y, pr, pen);
}
function brushLike(forceErase: boolean): ToolImpl {
  return {
    cursor: 'none',
    down(e) {
      if (!begin(e, forceErase || app.brush.erase)) return;
      feed(e);
    },
    move(e) { hoverPt = { sx: e.sx, sy: e.sy }; if (stroke) feed(e); },
    hover(e) { hoverPt = { sx: e.sx, sy: e.sy }; },
    up() {
      if (!stroke) return;
      const s = stroke;
      // let the stabilized brush catch up with the final pointer position
      if (s.target && s.sm && app.brush.smooth > 0) {
        const k = 1 - Math.min(0.96, app.brush.smooth / 100);
        for (let i = 0; i < 40 && Math.hypot(s.target.x - s.sm.x, s.target.y - s.sm.y) > 0.5; i++) {
          s.sm = { x: s.sm.x + (s.target.x - s.sm.x) * Math.max(k, 0.25), y: s.sm.y + (s.target.y - s.sm.y) * Math.max(k, 0.25) };
          paintTo(s.sm.x, s.sm.y, s.target.pr, s.target.pen);
        }
      }
      stroke = null;
      app.doc.select([s.n.id]);
      app.doc.commit();
    },
    deactivate() { hoverPt = null; },
    overlay(g, v) {
      // symmetry guides
      const { mode, n } = app.sym;
      if (mode !== 'off') {
        const d = app.doc, c = v.toScreen(d.w / 2, d.h / 2);
        g.save(); g.strokeStyle = 'rgba(255,60,120,.85)'; g.lineWidth = 1; g.setLineDash([6, 4]);
        const line = (x0: number, y0: number, x1: number, y1: number) => { g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); };
        const big = Math.hypot(d.w, d.h) * v.z;
        if (mode === 'h' || mode === 'hv') line(c.x, c.y - big, c.x, c.y + big);
        if (mode === 'v' || mode === 'hv') line(c.x - big, c.y, c.x + big, c.y);
        if (mode === 'radial') {
          const N = Math.max(2, Math.min(32, Math.round(n)));
          for (let k = 0; k < N; k++) { const a = (Math.PI * k) / N; line(c.x - Math.cos(a) * big, c.y - Math.sin(a) * big, c.x + Math.cos(a) * big, c.y + Math.sin(a) * big); }
        }
        g.restore();
      }
      if (!hoverPt) return;
      const r = (app.brush.size / 2) * v.z;
      g.strokeStyle = 'rgba(0,0,0,.8)'; g.lineWidth = 1;
      g.beginPath(); g.arc(hoverPt.sx, hoverPt.sy, Math.max(1.5, r), 0, Math.PI * 2); g.stroke();
      g.strokeStyle = 'rgba(255,255,255,.9)';
      g.beginPath(); g.arc(hoverPt.sx, hoverPt.sy, Math.max(1.5, r) + 1, 0, Math.PI * 2); g.stroke();
    },
  };
}
export const brushTool = brushLike(false);
export const eraserTool = brushLike(true);

/* ============================ magic wand ============================ */
let maskCv: { mask: Uint8Array; c: HTMLCanvasElement } | null = null;

export const wandOps = {
  clear() { app.pix = null; maskCv = null; vp().invalidate(); app.emit('pix'); },
  invert() {
    if (!app.pix) return;
    const m = app.pix.mask;
    for (let i = 0; i < m.length; i++) m[i] = m[i] ? 0 : 1;
    maskCv = null; vp().invalidate();
  },
  del() {
    const p = app.pix, d = app.doc;
    if (!p) return false;
    const n = d.get(p.id);
    if (!n || n.type !== 'image') return false;
    const c = d.cloneAsset(n);
    deleteMasked(c, p.mask);
    delete n._fc;
    d.commit();
    wandOps.clear();
    return true;
  },
  /** move selected pixels to a new layer */
  toLayer() {
    const p = app.pix, d = app.doc;
    if (!p) return false;
    const n = d.get(p.id);
    if (!n || n.type !== 'image') return false;
    const src = d.assets.get(n.image!.asset)!.canvas;
    const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(src, 0, 0);
    const id = g.getImageData(0, 0, c.width, c.height);
    for (let i = 0; i < p.mask.length; i++) if (!p.mask[i]) id.data[i * 4 + 3] = 0;
    g.putImageData(id, 0, 0);
    const nn = d.mkImage(c, n.name + ' cut', n.image!.w, n.image!.h);
    nn.image!.crop = [...n.image!.crop] as any; nn.m = [...n.m] as M; nn.opacity = n.opacity;
    const e = d.find(n.id)!;
    d.add(nn, { parent: e.p?.id, index: e.list.indexOf(n) + 1 });
    const oc = d.cloneAsset(n);
    deleteMasked(oc, p.mask);
    delete n._fc;
    d.commit();
    wandOps.clear();
    d.select([nn.id]);
    return true;
  },
};

export const wandTool: ToolImpl = {
  cursor: 'crosshair',
  down(e) {
    const n = imageAt(e.x, e.y);
    if (!n) { app.toast('انقر على صورة لتحديد منطقة بالعصا السحرية'); return; }
    const src = app.doc.assets.get(n.image!.asset)!.canvas, m = mapping(n, src);
    const l = ap(inv(app.doc.worldM(n.id)), e.x, e.y);
    const x = Math.floor(m.sx + l.x * m.kx), y = Math.floor(m.sy + l.y * m.ky);
    if (x < 0 || y < 0 || x >= src.width || y >= src.height) return;
    const mask = wandMask(src, x, y, app.wand.tol, app.wand.contiguous);
    if (e.shift && app.pix && app.pix.id === n.id) for (let i = 0; i < mask.length; i++) if (app.pix.mask[i]) mask[i] = 1;
    app.pix = { id: n.id, mask, w: src.width, h: src.height };
    maskCv = null;
    app.doc.select([n.id]);
    app.emit('pix');
  },
  key(e) {
    if (!app.pix) return false;
    if (e.key === 'Delete' || e.key === 'Backspace') { wandOps.del(); return true; }
    if (e.key === 'Escape') { wandOps.clear(); return true; }
    return false;
  },
  deactivate() { /* keep selection so UI actions still work */ },
  overlay(g, v) {
    const p = app.pix;
    if (!p) return;
    const n = app.doc.get(p.id);
    if (!n || n.type !== 'image') return;
    if (!maskCv || maskCv.mask !== p.mask) maskCv = { mask: p.mask, c: maskToCanvas(p.mask, p.w, p.h) };
    const W = app.doc.worldM(n.id), im = n.image!, src = app.doc.assets.get(im.asset)!.canvas, mp = mapping(n, src);
    g.save();
    g.transform(v.z * W[0], v.z * W[1], v.z * W[2], v.z * W[3], v.z * W[4] + v.px, v.z * W[5] + v.py);
    g.globalAlpha = 0.5;
    g.drawImage(maskCv.c, mp.sx, mp.sy, mp.sw, mp.sh, 0, 0, im.w, im.h);
    g.restore();
  },
};

/* ============================ picker / zoom ============================ */
export const pickerTool: ToolImpl = {
  cursor: 'copy',
  down(e) {
    const c = vp().sample(e.x, e.y);
    const p = solid(c);
    if (e.alt) {
      app.stroke = { ...app.stroke, paint: p };
      app.styleSel(n => { n.stroke.paint = solid(c); });
    } else {
      app.fill = p;
      app.brush.color = c; // foreground color for the brush
      app.styleSel(n => { n.fill = solid(c); });
    }
    app.doc.commit();
    app.emit('style');
    app.toast(c.toUpperCase());
  },
};
export const zoomTool: ToolImpl = {
  cursor: 'zoom-in',
  down(e) { vp().zoomAt(e.alt ? 0.5 : 2, e.sx, e.sy); },
};
