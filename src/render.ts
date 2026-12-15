import type { PNode, M, Paint, Box } from './types';
import type { Doc } from './doc';
import { hasFx } from './doc';
import { mul, scaleOf, I, T } from './geom';
import { getPath, localBox, textLayout, fontStr, isRtl, worldBoxOf, aabbOf, boxCorners } from './layout';
import { filterStr, supportsCtxFilter, cpuFilter, defaultFilt } from './pixel';

export interface RC { base: M; cw: number; ch: number; doc: Doc; skip?: Set<string> }

/* ---------- layer pool ---------- */
const pool: HTMLCanvasElement[] = [];
function layer(rc: RC): HTMLCanvasElement {
  const c = pool.pop() || document.createElement('canvas');
  if (c.width !== rc.cw || c.height !== rc.ch) { c.width = rc.cw; c.height = rc.ch; }
  else { const g = c.getContext('2d')!; g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, c.width, c.height); }
  return c;
}
const free = (...cs: HTMLCanvasElement[]) => cs.forEach(c => pool.push(c));
const sm = (g: CanvasRenderingContext2D) => { g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; };
const setM = (g: CanvasRenderingContext2D, m: M) => g.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);

/* ---------- paint ---------- */
export function paintStyle(g: CanvasRenderingContext2D, p: Paint, b: Box): string | CanvasGradient {
  if (p.type === 'solid') return p.color;
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  let gr: CanvasGradient;
  if (p.type === 'linear') {
    const a = (p.angle * Math.PI) / 180, dx = Math.cos(a), dy = Math.sin(a);
    const L = (Math.abs(b.w * dx) + Math.abs(b.h * dy)) / 2 || 1;
    gr = g.createLinearGradient(cx - dx * L, cy - dy * L, cx + dx * L, cy + dy * L);
  } else gr = g.createRadialGradient(cx, cy, 0, cx, cy, Math.hypot(b.w, b.h) / 2 || 1);
  for (const s of p.stops) gr.addColorStop(Math.min(1, Math.max(0, s.o)), s.c);
  return gr;
}

/* ---------- leaf ---------- */
function drawLeaf(g: CanvasRenderingContext2D, rc: RC, n: PNode, W: M) {
  const M0 = mul(rc.base, W);
  setM(g, M0);
  if (n.type === 'shape') {
    const p = getPath(n), b = localBox(n);
    if (n.fill.type !== 'none') { g.fillStyle = paintStyle(g, n.fill, b); g.fill(p); }
    const s = n.stroke;
    if (s.paint.type !== 'none' && s.width > 0) {
      g.lineWidth = s.width; g.lineCap = s.cap; g.lineJoin = s.join;
      g.setLineDash(s.dash > 0 ? [s.dash * s.width, s.dash * s.width] : []);
      g.strokeStyle = paintStyle(g, s.paint, b);
      g.stroke(p);
      g.setLineDash([]);
    }
  } else if (n.type === 'text') {
    const t = n.text!, L = textLayout(n), b = localBox(n);
    g.font = fontStr(t);
    g.textBaseline = 'top';
    g.textAlign = t.align;
    if ('letterSpacing' in g) (g as any).letterSpacing = t.ls ? t.ls + 'px' : '0px';
    const off = (t.size * t.lh - t.size) / 2;
    const fillS = n.fill.type !== 'none' ? paintStyle(g, n.fill, b) : null;
    const hasS = n.stroke.paint.type !== 'none' && n.stroke.width > 0;
    L.lines.forEach((ln, i) => {
      if (!ln) return;
      g.direction = isRtl(ln) ? 'rtl' : 'ltr';
      const y = i * t.size * t.lh + off;
      if (hasS) { g.lineWidth = n.stroke.width; g.lineJoin = 'round'; g.strokeStyle = paintStyle(g, n.stroke.paint, b); g.strokeText(ln, 0, y); }
      if (fillS) { g.fillStyle = fillS; g.fillText(ln, 0, y); }
    });
    g.direction = 'ltr';
  } else if (n.type === 'image') {
    const im = n.image!, a = rc.doc.assets.get(im.asset);
    if (!a) return;
    const src = a.canvas, [cl, ct, cr, cb] = im.crop;
    const sx = src.width * cl, sy = src.height * ct, sw = Math.max(1, src.width * (1 - cl - cr)), sh = Math.max(1, src.height * (1 - ct - cb));
    sm(g);
    const fs = filterStr(im.flt);
    if (!fs) g.drawImage(src, sx, sy, sw, sh, 0, 0, im.w, im.h);
    else if (supportsCtxFilter) {
      g.filter = fs.replace(/blur\(([\d.]+)px\)/, (_, v) => `blur(${(+v * (im.w / sw)).toFixed(2)}px)`);
      g.drawImage(src, sx, sy, sw, sh, 0, 0, im.w, im.h);
      g.filter = 'none';
    } else {
      const key = im.asset + fs + im.crop.join(',');
      if (!n._fc || n._fc.key !== key) n._fc = { key, c: cpuFilter(src, im.flt) };
      g.drawImage(n._fc.c, sx, sy, sw, sh, 0, 0, im.w, im.h);
    }
  }
}

/* ---------- effects ---------- */
function tint(rc: RC, src: HTMLCanvasElement, color: string) {
  const c = layer(rc), g = c.getContext('2d')!;
  g.drawImage(src, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = color;
  g.fillRect(0, 0, c.width, c.height);
  g.globalCompositeOperation = 'source-over';
  return c;
}

function composeFx(ctx: CanvasRenderingContext2D, rc: RC, L: HTMLCanvasElement, n: PNode, pm: M) {
  const fx = n.fx, s = scaleOf(rc.base), BIG = rc.cw + 400;
  let Tc = L;
  const extra: HTMLCanvasElement[] = [];
  if (fx.extrude > 0) {
    Tc = layer(rc); extra.push(Tc);
    const g = Tc.getContext('2d')!, col = tint(rc, L, fx.extrudeColor), a = (fx.extrudeAngle * Math.PI) / 180;
    const total = fx.extrude * s, steps = Math.min(160, Math.max(1, Math.ceil(total)));
    for (let i = steps; i >= 1; i--) { const o = (i / steps) * total; g.drawImage(col, Math.cos(a) * o, Math.sin(a) * o); }
    g.drawImage(L, 0, 0);
    free(col);
  }
  if (fx.emboss > 0) {
    const E = layer(rc); extra.push(E);
    const g = E.getContext('2d')!, e = fx.emboss * s, dk = tint(rc, Tc, '#000'), wh = tint(rc, Tc, '#fff');
    g.globalAlpha = 0.6; g.drawImage(dk, e, e);
    g.globalAlpha = 0.85; g.drawImage(wh, -e, -e);
    g.globalAlpha = 1; g.drawImage(Tc, 0, 0);
    free(dk, wh);
    Tc = E;
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = n.opacity;
  ctx.globalCompositeOperation = n.blend as GlobalCompositeOperation;
  if (fx.reflect > 0) {
    const bw = worldBoxOf(n, pm), bb = aabbOf(boxCorners(bw, rc.base)), bottom = bb.y + bb.h;
    const R = layer(rc), g = R.getContext('2d')!;
    g.setTransform(1, 0, 0, -1, 0, 2 * bottom);
    g.drawImage(Tc, 0, 0);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'destination-in';
    const gr = g.createLinearGradient(0, bottom, 0, bottom + Math.max(1, bb.h * 0.7));
    gr.addColorStop(0, `rgba(0,0,0,${(fx.reflect / 100) * 0.65})`);
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.fillRect(0, bottom, R.width, R.height);
    ctx.drawImage(R, 0, 0);
    free(R);
  }
  const shadowDraw = (color: string, blur: number, dx: number, dy: number, times: number) => {
    ctx.shadowColor = color; ctx.shadowBlur = blur; ctx.shadowOffsetX = BIG + dx; ctx.shadowOffsetY = dy;
    for (let i = 0; i < times; i++) ctx.drawImage(Tc, -BIG, 0);
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetX = ctx.shadowOffsetY = 0;
  };
  if (fx.glow > 0) shadowDraw(fx.glowColor, fx.glow * s, 0, 0, 3);
  if (fx.shadow > 0) shadowDraw(fx.shadowColor, fx.shadow * s, fx.shadowX * s, fx.shadowY * s, 1);
  ctx.drawImage(Tc, 0, 0);
  ctx.restore();
  free(...extra);
}

/* ---------- tree ---------- */
function drawKids(g: CanvasRenderingContext2D, rc: RC, kids: PNode[], W: M) {
  for (const k of kids) drawNode(g, rc, k, W);
}

function drawNode(ctx: CanvasRenderingContext2D, rc: RC, n: PNode, pm: M) {
  if (!n.visible || rc.skip?.has(n.id)) return;
  const W = mul(pm, n.m);
  const isG = n.type === 'group';
  const fx = hasFx(n.fx);
  const needLayer = isG ? n.opacity < 1 || n.blend !== 'source-over' || !!n.mask || fx : fx;
  if (!needLayer) {
    ctx.save();
    ctx.globalAlpha = n.opacity;
    ctx.globalCompositeOperation = n.blend as GlobalCompositeOperation;
    if (isG) drawKids(ctx, rc, n.kids!, W); else drawLeaf(ctx, rc, n, W);
    ctx.restore();
    return;
  }
  const L = layer(rc), g = L.getContext('2d')!;
  if (isG) {
    if (n.mask && n.kids!.length > 1) {
      const kids = n.kids!, content = kids.slice(0, -1), mk = kids[kids.length - 1];
      drawKids(g, rc, content, W);
      const M2 = layer(rc), mg = M2.getContext('2d')!;
      const mkn = { ...mk, opacity: 1, fx: { ...mk.fx, shadow: 0, glow: 0, extrude: 0, emboss: 0, reflect: 0 }, visible: true } as PNode;
      drawNode(mg, { ...rc, skip: undefined }, mkn, W);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'destination-in';
      g.drawImage(M2, 0, 0);
      g.globalCompositeOperation = 'source-over';
      free(M2);
    } else drawKids(g, rc, n.kids!, W);
  } else drawLeaf(g, rc, n, W);
  if (fx) composeFx(ctx, rc, L, n, pm);
  else {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = n.opacity;
    ctx.globalCompositeOperation = n.blend as GlobalCompositeOperation;
    ctx.drawImage(L, 0, 0);
    ctx.restore();
  }
  free(L);
}

export function renderNodes(ctx: CanvasRenderingContext2D, rc: RC, list: PNode[], pm: M = I) {
  sm(ctx);
  for (const n of list) drawNode(ctx, rc, n, pm);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

export function renderDocTo(ctx: CanvasRenderingContext2D, doc: Doc, base: M, cw: number, ch: number, o: { bg?: boolean; skip?: Set<string> } = {}) {
  if (o.bg !== false && doc.bgOn) {
    setM(ctx, base);
    ctx.fillStyle = doc.bg;
    ctx.fillRect(0, 0, doc.w, doc.h);
  }
  renderNodes(ctx, { base, cw, ch, doc, skip: o.skip }, doc.root);
}

/** full-document raster at a scale (artboard clipped) */
export function renderToCanvas(doc: Doc, scale = 1, o: { bg?: boolean; box?: Box; nodes?: PNode[] } = {}): HTMLCanvasElement {
  const b = o.box || { x: 0, y: 0, w: doc.w, h: doc.h };
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(b.w * scale));
  c.height = Math.max(1, Math.round(b.h * scale));
  const g = c.getContext('2d')!, base = mul([scale, 0, 0, scale, 0, 0], T(-b.x, -b.y));
  if (o.bg !== false && doc.bgOn) { setM(g, base); g.fillStyle = doc.bg; g.fillRect(b.x, b.y, b.w, b.h); }
  renderNodes(g, { base, cw: c.width, ch: c.height, doc }, o.nodes || doc.root);
  return c;
}
export { defaultFilt };
