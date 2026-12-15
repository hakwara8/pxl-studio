import type { M, BN, Sub, ShapeD, Box } from './types';

export const I: M = [1, 0, 0, 1, 0, 0];
export const mul = (a: M, b: M): M => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
];
export const inv = (m: M): M => {
  const d = m[0] * m[3] - m[1] * m[2] || 1e-12;
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
};
export const ap = (m: M, x: number, y: number) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
export const T = (x: number, y: number): M => [1, 0, 0, 1, x, y];
export const S = (sx: number, sy: number): M => [sx, 0, 0, sy, 0, 0];
export const R = (a: number): M => { const c = Math.cos(a), s = Math.sin(a); return [c, s, -s, c, 0, 0]; };
export const scaleOf = (m: M) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1e-9;
export const rotOf = (m: M) => Math.atan2(m[1], m[0]);
export const isId = (m: M) => m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0;
/** rotate/scale about a point (p in the same space as m) */
export const about = (px: number, py: number, m: M): M => mul(T(px, py), mul(m, T(-px, -py)));

export const bn = (x: number, y: number, ix = 0, iy = 0, ox = 0, oy = 0): BN => ({ x, y, ix, iy, ox, oy });
const K = 0.5522847498;

export function shapeSubs(s: ShapeD): Sub[] {
  const { w, h } = s;
  if (s.kind === 'path') return s.subs;
  if (s.kind === 'rect') {
    const r = Math.max(0, Math.min(s.r, w / 2, h / 2));
    if (r < 0.001) return [{ closed: true, n: [bn(0, 0), bn(w, 0), bn(w, h), bn(0, h)] }];
    const k = r * K;
    return [{
      closed: true,
      n: [
        bn(r, 0, -k, 0, 0, 0), bn(w - r, 0, 0, 0, k, 0),
        bn(w, r, 0, -k, 0, 0), bn(w, h - r, 0, 0, 0, k),
        bn(w - r, h, k, 0, 0, 0), bn(r, h, 0, 0, -k, 0),
        bn(0, h - r, 0, k, 0, 0), bn(0, r, 0, 0, 0, -k),
      ],
    }];
  }
  if (s.kind === 'ellipse') {
    const cx = w / 2, cy = h / 2, kx = cx * K, ky = cy * K;
    return [{
      closed: true,
      n: [
        { ...bn(cx, 0, -kx, 0, kx, 0), sm: true }, { ...bn(w, cy, 0, -ky, 0, ky), sm: true },
        { ...bn(cx, h, kx, 0, -kx, 0), sm: true }, { ...bn(0, cy, 0, ky, 0, -ky), sm: true },
      ],
    }];
  }
  // star / polygon
  const n = Math.max(3, Math.round(s.n)), cnt = s.inner >= 0.99 ? n : n * 2;
  const rx = w / 2, ry = h / 2, pts: BN[] = [];
  for (let i = 0; i < cnt; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / cnt;
    const f = s.inner >= 0.99 ? 1 : i % 2 ? s.inner : 1;
    pts.push(bn(rx + rx * f * Math.cos(a), ry + ry * f * Math.sin(a)));
  }
  return [{ closed: true, n: pts }];
}

const isLine = (a: BN, b: BN) => !a.ox && !a.oy && !b.ix && !b.iy;
export function segPoint(a: BN, b: BN, t: number) {
  const u = 1 - t;
  const x1 = a.x + a.ox, y1 = a.y + a.oy, x2 = b.x + b.ix, y2 = b.y + b.iy;
  return {
    x: u * u * u * a.x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * b.x,
    y: u * u * u * a.y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * b.y,
  };
}
const segCount = (s: Sub) => (s.closed ? s.n.length : s.n.length - 1);

export function pathOf(subs: Sub[]): Path2D {
  const p = new Path2D();
  for (const s of subs) {
    const n = s.n;
    if (!n.length) continue;
    p.moveTo(n[0].x, n[0].y);
    const c = segCount(s);
    for (let i = 0; i < c; i++) {
      const a = n[i], b = n[(i + 1) % n.length];
      if (isLine(a, b)) p.lineTo(b.x, b.y);
      else p.bezierCurveTo(a.x + a.ox, a.y + a.oy, b.x + b.ix, b.y + b.iy, b.x, b.y);
    }
    if (s.closed) p.closePath();
  }
  return p;
}

export function subsBox(subs: Sub[]): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
  for (const s of subs) {
    const c = segCount(s);
    if (s.n.length === 1) add(s.n[0].x, s.n[0].y);
    for (let i = 0; i < c; i++) {
      const a = s.n[i], b = s.n[(i + 1) % s.n.length];
      add(a.x, a.y); add(b.x, b.y);
      if (!isLine(a, b)) for (let k = 1; k < 16; k++) { const p = segPoint(a, b, k / 16); add(p.x, p.y); }
    }
  }
  if (x0 === Infinity) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function xformSubs(subs: Sub[], m: M): Sub[] {
  return subs.map(s => ({
    closed: s.closed,
    n: s.n.map(n => {
      const p = ap(m, n.x, n.y);
      const i = { x: m[0] * n.ix + m[2] * n.iy, y: m[1] * n.ix + m[3] * n.iy };
      const o = { x: m[0] * n.ox + m[2] * n.oy, y: m[1] * n.ox + m[3] * n.oy };
      return { x: p.x, y: p.y, ix: i.x, iy: i.y, ox: o.x, oy: o.y, sm: n.sm };
    }),
  }));
}
export const cloneSubs = (s: Sub[]): Sub[] => JSON.parse(JSON.stringify(s));

const f = (n: number) => String(Math.round(n * 1000) / 1000);
export function subsToD(subs: Sub[], m?: M): string {
  if (m) subs = xformSubs(subs, m);
  let d = '';
  for (const s of subs) {
    const n = s.n;
    if (!n.length) continue;
    d += `M${f(n[0].x)} ${f(n[0].y)}`;
    const c = segCount(s);
    for (let i = 0; i < c; i++) {
      const a = n[i], b = n[(i + 1) % n.length];
      if (isLine(a, b)) d += `L${f(b.x)} ${f(b.y)}`;
      else d += `C${f(a.x + a.ox)} ${f(a.y + a.oy)} ${f(b.x + b.ix)} ${f(b.y + b.iy)} ${f(b.x)} ${f(b.y)}`;
    }
    if (s.closed) d += 'Z';
  }
  return d;
}

/** split segment i (between n[i] and n[i+1]) at t, inserting a new smooth node */
export function splitAt(s: Sub, i: number, t: number): number {
  const a = s.n[i], b = s.n[(i + 1) % s.n.length];
  const p0 = { x: a.x, y: a.y }, p1 = { x: a.x + a.ox, y: a.y + a.oy };
  const p2 = { x: b.x + b.ix, y: b.y + b.iy }, p3 = { x: b.x, y: b.y };
  const L = (p: any, q: any) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
  const q0 = L(p0, p1), q1 = L(p1, p2), q2 = L(p2, p3), r0 = L(q0, q1), r1 = L(q1, q2), s0 = L(r0, r1);
  const nn: BN = { x: s0.x, y: s0.y, ix: r0.x - s0.x, iy: r0.y - s0.y, ox: r1.x - s0.x, oy: r1.y - s0.y, sm: true };
  a.ox = q0.x - a.x; a.oy = q0.y - a.y;
  b.ix = q2.x - b.x; b.iy = q2.y - b.y;
  s.n.splice(i + 1, 0, nn);
  return i + 1;
}

export function nearest(subs: Sub[], x: number, y: number) {
  let best = { si: -1, i: -1, t: 0, d: Infinity };
  subs.forEach((s, si) => {
    const c = segCount(s);
    for (let i = 0; i < c; i++) {
      const a = s.n[i], b = s.n[(i + 1) % s.n.length];
      for (let k = 0; k <= 32; k++) {
        const t = k / 32, p = segPoint(a, b, t), d = Math.hypot(p.x - x, p.y - y);
        if (d < best.d) best = { si, i, t, d };
      }
    }
  });
  return best;
}

/** make node smooth (auto handles from neighbours) or corner */
export function setSmooth(s: Sub, i: number, smooth: boolean) {
  const n = s.n[i];
  if (!smooth) { n.ix = n.iy = n.ox = n.oy = 0; n.sm = false; return; }
  const N = s.n.length;
  const prev = s.closed || i > 0 ? s.n[(i - 1 + N) % N] : n;
  const next = s.closed || i < N - 1 ? s.n[(i + 1) % N] : n;
  let dx = next.x - prev.x, dy = next.y - prev.y;
  const l = Math.hypot(dx, dy) || 1;
  dx /= l; dy /= l;
  const len = Math.min(Math.hypot(n.x - prev.x, n.y - prev.y), Math.hypot(next.x - n.x, next.y - n.y)) / 3;
  n.ox = dx * len; n.oy = dy * len; n.ix = -dx * len; n.iy = -dy * len; n.sm = true;
}

/* ---------- SVG path data parser (M L H V C S Q T A Z, abs + rel) ---------- */
function arcToBez(x1: number, y1: number, rx: number, ry: number, phiDeg: number, fa: number, fs: number, x2: number, y2: number) {
  if (!rx || !ry) return [[x1, y1, x2, y2, x2, y2]];
  rx = Math.abs(rx); ry = Math.abs(ry);
  const phi = (phiDeg * Math.PI) / 180, c = Math.cos(phi), s = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = c * dx + s * dy, y1p = -s * dx + c * dy;
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) { const q = Math.sqrt(lam); rx *= q; ry *= q; }
  const sign = fa === fs ? -1 : 1;
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const co = sign * Math.sqrt(Math.max(0, num / (den || 1e-12)));
  const cxp = (co * rx * y1p) / ry, cyp = (-co * ry * x1p) / rx;
  const cx = c * cxp - s * cyp + (x1 + x2) / 2, cy = s * cxp + c * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const th1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dth = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!fs && dth > 0) dth -= 2 * Math.PI; else if (fs && dth < 0) dth += 2 * Math.PI;
  const segs = Math.max(1, Math.ceil(Math.abs(dth) / (Math.PI / 2) - 1e-9));
  const d = dth / segs, t = (4 / 3) * Math.tan(d / 4), out: number[][] = [];
  const P = (a: number) => [cx + c * rx * Math.cos(a) - s * ry * Math.sin(a), cy + s * rx * Math.cos(a) + c * ry * Math.sin(a)];
  const D = (a: number) => [-c * rx * Math.sin(a) - s * ry * Math.cos(a), -s * rx * Math.sin(a) + c * ry * Math.cos(a)];
  for (let k = 0; k < segs; k++) {
    const a1 = th1 + k * d, a2 = a1 + d, p1 = P(a1), p2 = P(a2), d1 = D(a1), d2 = D(a2);
    out.push([p1[0] + t * d1[0], p1[1] + t * d1[1], p2[0] - t * d2[0], p2[1] - t * d2[1], p2[0], p2[1]]);
  }
  return out;
}

export function parseD(d: string): Sub[] {
  const NUM = /[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/y;
  let i = 0;
  const L = d.length, subs: Sub[] = [];
  let cur: Sub | null = null, cx = 0, cy = 0, sx = 0, sy = 0, cmd = '', prev = '', lcx = 0, lcy = 0;
  const ws = () => { while (i < L && /[\s,]/.test(d[i])) i++; };
  const num = (): number => { ws(); NUM.lastIndex = i; const m = NUM.exec(d); if (!m) throw new Error('bad path'); i = NUM.lastIndex; return parseFloat(m[0]); };
  const flag = (): number => { ws(); const c = d[i++]; return c === '1' ? 1 : 0; };
  const hasNum = () => { ws(); NUM.lastIndex = i; return i < L && NUM.test(d); };
  const start = (x: number, y: number) => { cur = { closed: false, n: [bn(x, y)] }; subs.push(cur); cx = sx = x; cy = sy = y; };
  const line = (x: number, y: number) => { if (!cur) start(cx, cy); cur!.n.push(bn(x, y)); cx = x; cy = y; };
  const curve = (a: number, b: number, c: number, e: number, x: number, y: number) => {
    if (!cur) start(cx, cy);
    const last = cur!.n[cur!.n.length - 1];
    last.ox = a - last.x; last.oy = b - last.y;
    cur!.n.push(bn(x, y, c - x, e - y));
    lcx = c; lcy = e; cx = x; cy = y;
  };
  try {
    while (true) {
      ws();
      if (i >= L) break;
      if (/[A-Za-z]/.test(d[i])) { cmd = d[i++]; } else if (!cmd) break;
      const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
      if (C === 'Z') {
        if (cur) {
          const c0 = cur as Sub;
          c0.closed = true;
          if (c0.n.length > 1) {
            const a = c0.n[0], b = c0.n[c0.n.length - 1];
            if (Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6) { a.ix = b.ix; a.iy = b.iy; c0.n.pop(); }
          }
        }
        cx = sx; cy = sy; cur = null; prev = 'Z';
        continue;
      }
      let first = true;
      do {
        const ox = rel ? cx : 0, oy = rel ? cy : 0;
        switch (C) {
          case 'M': { const x = num() + ox, y = num() + oy; if (first) start(x, y); else line(x, y); break; }
          case 'L': line(num() + ox, num() + oy); break;
          case 'H': line(num() + ox, cy); break;
          case 'V': line(cx, num() + oy); break;
          case 'C': { const a = num() + ox, b = num() + oy, c = num() + ox, e = num() + oy, x = num() + ox, y = num() + oy; curve(a, b, c, e, x, y); break; }
          case 'S': {
            const rf = prev === 'C' || prev === 'S';
            const a = rf ? 2 * cx - lcx : cx, b = rf ? 2 * cy - lcy : cy;
            const c = num() + ox, e = num() + oy, x = num() + ox, y = num() + oy; curve(a, b, c, e, x, y); break;
          }
          case 'Q': case 'T': {
            let qx: number, qy: number;
            if (C === 'Q') { qx = num() + ox; qy = num() + oy; }
            else { const rf = prev === 'Q' || prev === 'T'; qx = rf ? 2 * cx - lcx : cx; qy = rf ? 2 * cy - lcy : cy; }
            const x = num() + ox, y = num() + oy, x0 = cx, y0 = cy;
            curve(x0 + (2 / 3) * (qx - x0), y0 + (2 / 3) * (qy - y0), x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), x, y);
            lcx = qx; lcy = qy; break;
          }
          case 'A': {
            const rx = num(), ry = num(), rot = num(), fa = flag(), fs = flag(), x = num() + ox, y = num() + oy;
            let px = cx, py = cy;
            for (const s of arcToBez(px, py, rx, ry, rot, fa, fs, x, y)) { curve(s[0], s[1], s[2], s[3], s[4], s[5]); }
            break;
          }
          default: i = L;
        }
        prev = C === 'M' ? 'M' : C;
        if (C === 'M') { /* following pairs are implicit L */ }
        first = false;
      } while (hasNum());
      if (C === 'M') prev = 'M';
    }
  } catch { /* keep what we have */ }
  return subs.filter(s => s.n.length > 0);
}
