import type { PNode, Box, TextD, M } from './types';
import { shapeSubs, subsBox, pathOf, mul, inv, ap, I, scaleOf } from './geom';

let epoch = 0;
export const bumpFonts = () => { epoch++; };
const sc = document.createElement('canvas').getContext('2d')!;

export const fontStr = (t: TextD) => `${t.italic ? 'italic ' : ''}${t.bold ? '700 ' : '400 '}${t.size}px "${t.font}", sans-serif`;
export const isRtl = (s: string) => /[֐-ࣿיִ-﷿ﹰ-﻿]/.test(s);

export function textLayout(n: PNode) {
  const t = n.text!;
  const key = [t.s, t.font, t.size, t.bold, t.italic, t.lh, t.ls, t.align, epoch].join('|');
  if (n._tl && n._tl.key === key) return n._tl as { key: string; lines: string[]; ws: number[]; w: number; h: number; x: number };
  sc.font = fontStr(t);
  if ('letterSpacing' in sc) (sc as any).letterSpacing = t.ls ? t.ls + 'px' : '0px';
  const lines = t.s.split('\n');
  const ws = lines.map(l => (l ? sc.measureText(l).width : 0));
  const w = Math.max(1, ...ws);
  const h = Math.max(1, lines.length) * t.size * t.lh;
  const x = t.align === 'left' ? 0 : t.align === 'center' ? -w / 2 : -w;
  return (n._tl = { key, lines, ws, w, h, x });
}

export function getPath(n: PNode): Path2D {
  if (!n._p) n._p = pathOf(shapeSubs(n.shape!));
  return n._p;
}
export function invalidate(n: PNode) { delete n._p; delete n._bb; }

export function boxCorners(b: Box, m: M) {
  return [ap(m, b.x, b.y), ap(m, b.x + b.w, b.y), ap(m, b.x + b.w, b.y + b.h), ap(m, b.x, b.y + b.h)];
}
export function aabbOf(pts: { x: number; y: number }[]): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
export function unionBox(a: Box | null, b: Box): Box {
  if (!a) return b;
  const x0 = Math.min(a.x, b.x), y0 = Math.min(a.y, b.y), x1 = Math.max(a.x + a.w, b.x + b.w), y1 = Math.max(a.y + a.h, b.y + b.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** bounding box in the node's own local space (excluding its own transform) */
export function localBox(n: PNode): Box {
  switch (n.type) {
    case 'shape':
      if (!n._bb) n._bb = subsBox(shapeSubs(n.shape!));
      return n._bb;
    case 'text': { const l = textLayout(n); return { x: l.x, y: 0, w: l.w, h: l.h }; }
    case 'image': return { x: 0, y: 0, w: n.image!.w, h: n.image!.h };
    case 'group': {
      let u: Box | null = null;
      for (const k of n.kids!) if (k.visible) u = unionBox(u, aabbOf(boxCorners(localBox(k), k.m)));
      return u || { x: 0, y: 0, w: 0, h: 0 };
    }
  }
}

export const strokeExtent = (n: PNode) => (n.stroke.paint.type !== 'none' ? (n.stroke.width / 2) * (n.stroke.join === 'miter' ? 2 : 1) : 0);

/** axis-aligned box in parent space for node n whose parent world matrix is pm */
export function worldBoxOf(n: PNode, pm: M = I): Box {
  return aabbOf(boxCorners(localBox(n), mul(pm, n.m)));
}

/* ---------- hit testing ---------- */
const hc = document.createElement('canvas').getContext('2d')!;
function hitLeaf(n: PNode, lx: number, ly: number, tolL: number): boolean {
  if (n.type === 'shape') {
    const p = getPath(n);
    if (n.fill.type !== 'none' && hc.isPointInPath(p, lx, ly)) return true;
    const sw = n.stroke.paint.type !== 'none' ? n.stroke.width : 0;
    if (sw > 0 || n.fill.type === 'none') {
      hc.lineWidth = Math.max(sw, tolL * 2);
      hc.lineJoin = 'round';
      return hc.isPointInStroke(p, lx, ly);
    }
    return false;
  }
  const b = localBox(n);
  return lx >= b.x && lx <= b.x + b.w && ly >= b.y && ly <= b.y + b.h;
}
/** deepest hit inside a node list (top-most first). returns the leaf */
export function hitDeep(list: PNode[], x: number, y: number, tol: number, pm: M = I): PNode | null {
  for (let i = list.length - 1; i >= 0; i--) {
    const n = list[i];
    if (!n.visible || n.locked) continue;
    const W = mul(pm, n.m), l = ap(inv(W), x, y), tolL = tol / scaleOf(W);
    if (n.type === 'group') {
      if (n.mask && n.kids!.length > 1) {
        // only the masked area counts: test the mask object (top-most child)
        const mk = n.kids![n.kids!.length - 1];
        const ml = ap(inv(mul(W, mk.m)), x, y);
        if (!hitLeaf(mk.type === 'group' ? mk : mk, ml.x, ml.y, tolL)) continue;
      }
      const r = hitDeep(n.kids!, x, y, tol, W);
      if (r) return r;
    } else if (hitLeaf(n, l.x, l.y, tolL)) return n;
  }
  return null;
}
/** hit at root level (returns top-level ancestor) */
export function hitRoot(list: PNode[], x: number, y: number, tol: number): PNode | null {
  for (let i = list.length - 1; i >= 0; i--) {
    const n = list[i];
    if (hitDeep([n], x, y, tol)) return n;
  }
  return null;
}
