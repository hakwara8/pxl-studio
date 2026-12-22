import type { PNode, Box, M } from './types';
import { app } from './app';
import type { PEv, ToolImpl, Viewport, SnapT } from './canvas';
import { hitDeep, localBox } from './layout';
import { I, inv, ap, mul, T, S, R, about } from './geom';

type HId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'rot';
const HP: Record<string, [number, number]> = { nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5], se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5] };
const CUR: Record<string, string> = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', rot: 'crosshair' };

interface Frame { M: M; b: Box; single: boolean }
export function frame(): Frame | null {
  const d = app.doc, ns = d.topmost(d.sel);
  if (!ns.length) return null;
  if (ns.length === 1) { const n = ns[0]; return { M: d.worldM(n.id), b: { ...localBox(n) }, single: true }; }
  return { M: I, b: d.selBox(ns)!, single: false };
}
const fp = (vp: Viewport, f: Frame, fx: number, fy: number) => {
  const p = ap(f.M, f.b.x + f.b.w * fx, f.b.y + f.b.h * fy);
  return vp.toScreen(p.x, p.y);
};
function rotHandle(vp: Viewport, f: Frame) {
  const top = fp(vp, f, 0.5, 0), bot = fp(vp, f, 0.5, 1);
  let ux = top.x - bot.x, uy = top.y - bot.y;
  const l = Math.hypot(ux, uy);
  if (l < 1e-6) { ux = 0; uy = -1; } else { ux /= l; uy /= l; }
  return { x: top.x + ux * 24, y: top.y + uy * 24, top };
}
export function hitHandle(vp: Viewport, f: Frame, sx: number, sy: number): HId | null {
  let best: HId | null = null, bd = 9;
  for (const k of Object.keys(HP)) {
    const p = fp(vp, f, HP[k][0], HP[k][1]), d = Math.max(Math.abs(p.x - sx), Math.abs(p.y - sy));
    if (d < bd) { bd = d; best = k as HId; }
  }
  if (best) return best; // resize handles take priority
  const r = rotHandle(vp, f);
  if (Math.hypot(sx - r.x, sy - r.y) <= 10) return 'rot';
  return null;
}

function chainOf(n: PNode): PNode[] {
  const d = app.doc, out: PNode[] = [];
  let e = d.find(n.id);
  while (e) { out.push(e.n); e = e.p ? d.find(e.p.id) : undefined; }
  return out; // leaf … root ancestor
}
function resolveTarget(leaf: PNode): PNode {
  const d = app.doc, chain = chainOf(leaf);
  // if a sibling inside the same group is selected, stay inside that group
  for (const sid of d.sel) {
    const se = d.find(sid);
    if (se && se.p) {
      const k = chain.findIndex(c => c.id === se.p!.id);
      if (k >= 1) return chain[k - 1];
    }
  }
  return chain[chain.length - 1];
}

type Mode =
  | { k: 'move'; sx: number; sy: number; items: { n: PNode; m0: M }[]; box0: Box; t: SnapT; moved: boolean; dup: boolean; only?: string }
  | { k: 'resize'; h: HId; f: Frame; items: { n: PNode; m0: M }[] }
  | { k: 'rotate'; f: Frame; items: { n: PNode; m0: M }[]; c: { x: number; y: number }; a0: number; ang: number; cx: number; cy: number }
  | { k: 'marquee'; x0: number; y0: number; x1: number; y1: number; add: boolean }
  | null;

let mode: Mode = null;
const movable = () => app.doc.topmost(app.doc.sel).filter(n => !n.locked && n.visible);
const items = () => movable().map(n => ({ n, m0: [...n.m] as M }));
const vpOf = () => app.vp;
const pointInBox = (b: Box, x: number, y: number) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
const restoreItems = (m: { items: { n: PNode; m0: M }[] }) => { for (const it of m.items) it.n.m = [...it.m0] as M; };

export const selectTool: ToolImpl = {
  cursor: 'default',
  deactivate() { mode = null; },
  hover(e) {
    const vp = vpOf(), f = frame();
    let c = 'default';
    if (f) {
      const h = hitHandle(vp, f, e.sx, e.sy);
      if (h) c = CUR[h];
    }
    if (c === 'default') {
      const leaf = hitDeep(app.doc.root, e.x, e.y, 5 / vp.z);
      const sb = app.doc.selBox();
      if (leaf || (sb && app.doc.sel.length && pointInBox(sb, e.x, e.y))) c = 'move';
    }
    vp.ov.style.cursor = c;
  },
  down(e) {
    const vp = vpOf(), d = app.doc, f = frame();
    if (f) {
      const h = hitHandle(vp, f, e.sx, e.sy);
      if (h === 'rot') {
        const c = ap(f.M, f.b.x + f.b.w / 2, f.b.y + f.b.h / 2);
        mode = { k: 'rotate', f, items: items(), c, a0: Math.atan2(e.y - c.y, e.x - c.x), ang: 0, cx: e.sx, cy: e.sy };
        if (mode.items.length) vp.ov.style.cursor = CUR.rot;
        else mode = null;
        return;
      }
      if (h) {
        const its = items();
        if (!its.length) { mode = null; return; }
        mode = { k: 'resize', h, f, items: its };
        vp.ov.style.cursor = CUR[h];
        return;
      }
    }
    const leaf = hitDeep(d.root, e.x, e.y, 5 / vp.z);
    if (leaf) {
      const chain = chainOf(leaf);
      const inSel = chain.some(n => d.sel.includes(n.id));
      const target = e.ctrl ? leaf : resolveTarget(leaf);
      let only: string | undefined;
      if (e.shift) {
        const has = d.sel.includes(target.id);
        d.select(has ? d.sel.filter(i => i !== target.id) : [...d.sel, target.id]);
        if (has) { mode = null; return; }
      } else if (!inSel || e.ctrl) d.select([target.id]);
      else if (d.sel.length > 1) only = target.id;
      const ex = new Set(d.topmost(d.sel).map(n => n.id));
      const box0 = d.selBox();
      if (!box0) { mode = null; return; }
      const its = items();
      if (!its.length) { mode = null; return; }
      mode = { k: 'move', sx: e.x, sy: e.y, items: its, box0, t: vp.targets(ex), moved: false, dup: false, only };
      return;
    }
    // RC1 fix: allow dragging an already-selected object by clicking inside its selection bbox
    // (e.g. hollow/stroke-only interior, or gaps inside a selected group) without requiring a hit on paint.
    const selBox = d.selBox();
    if (selBox && d.sel.length && pointInBox(selBox, e.x, e.y)) {
      const its = items();
      if (!its.length) { mode = null; return; }
      const ex = new Set(d.topmost(d.sel).map(n => n.id));
      mode = { k: 'move', sx: e.x, sy: e.y, items: its, box0: selBox, t: vp.targets(ex), moved: false, dup: false };
      return;
    }
    if (!e.shift) d.select([]);
    mode = { k: 'marquee', x0: e.x, y0: e.y, x1: e.x, y1: e.y, add: e.shift };
  },
  move(e) {
    const vp = vpOf(), d = app.doc;
    if (!mode) return;
    if (mode.k === 'move') {
      let dx = e.x - mode.sx, dy = e.y - mode.sy;
      if (!mode.moved && Math.hypot(dx, dy) * vp.z < 3) return;
      if (!mode.moved) {
        mode.moved = true;
        if (e.alt && !mode.dup) { d.duplicate(d.sel, 0); mode.items = items(); mode.dup = true; }
      }
      vp.ov.style.cursor = mode.items.length ? 'move' : 'default';
      if (e.shift) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      if (!e.ctrl) {
        const b = mode.box0, s = vp.snapBox(mode.t, { x: b.x + dx, y: b.y + dy, w: b.w, h: b.h });
        dx += s.dx; dy += s.dy;
      } else {
        vp.snapLines = [];
      }
      for (const it of mode.items) d.applyWorld(it.n, T(dx, dy), it.m0);
      d.changed();
    } else if (mode.k === 'resize') {
      const { f, h } = mode, b = f.b, inv0 = inv(f.M), p = ap(inv0, e.x, e.y);
      const [hx, hy] = HP[h];
      let ax = b.x + b.w * (e.alt ? 0.5 : 1 - hx), ay = b.y + b.h * (e.alt ? 0.5 : 1 - hy);
      const ox = b.x + b.w * hx, oy = b.y + b.h * hy;
      let sx = hx === 0.5 || Math.abs(ox - ax) < 1e-9 ? 1 : (p.x - ax) / (ox - ax);
      let sy = hy === 0.5 || Math.abs(oy - ay) < 1e-9 ? 1 : (p.y - ay) / (oy - ay);
      if (e.shift) {
        const corner = hx !== 0.5 && hy !== 0.5;
        const u = corner ? Math.max(Math.abs(sx), Math.abs(sy)) : hx === 0.5 ? Math.abs(sy) : Math.abs(sx);
        sx = Math.sign(hx === 0.5 ? 1 : sx || 1) * u; sy = Math.sign(hy === 0.5 ? 1 : sy || 1) * u;
        if (!corner) { if (hx === 0.5) ax = b.x + b.w / 2; else ay = b.y + b.h / 2; }
      }
      const fix = (v: number) => (Math.abs(v) < 0.01 ? (v < 0 ? -0.01 : 0.01) : v);
      sx = fix(sx); sy = fix(sy);
      const W = mul(f.M, mul(T(ax, ay), mul(S(sx, sy), mul(T(-ax, -ay), inv0))));
      for (const it of mode.items) d.applyWorld(it.n, W, it.m0);
      vp.ov.style.cursor = CUR[h];
      d.changed();
    } else if (mode.k === 'rotate') {
      let a = Math.atan2(e.y - mode.c.y, e.x - mode.c.x) - mode.a0;
      if (e.shift) {
        const step = Math.PI / 12;
        const sign = a < 0 ? -1 : 1;
        a = sign * Math.round(Math.abs(a) / step + 1e-8) * step;
      }
      mode.ang = a;
      mode.cx = e.sx; mode.cy = e.sy;
      const W = about(mode.c.x, mode.c.y, R(a));
      for (const it of mode.items) d.applyWorld(it.n, W, it.m0);
      vp.ov.style.cursor = CUR.rot;
      d.changed();
    } else if (mode.k === 'marquee') { mode.x1 = e.x; mode.y1 = e.y; }
  },
  up(e) {
    const vp = vpOf(), d = app.doc;
    vp.snapLines = [];
    if (!mode) return;
    const m = mode;
    mode = null;
    vp.updateCursor();
    if (m.k === 'move') {
      if (m.moved) d.commit();
      else if (m.only) d.select([m.only]);
    } else if (m.k === 'resize' || m.k === 'rotate') d.commit();
    else if (m.k === 'marquee') {
      const x0 = Math.min(m.x0, m.x1), y0 = Math.min(m.y0, m.y1), x1 = Math.max(m.x0, m.x1), y1 = Math.max(m.y0, m.y1);
      if ((x1 - x0) * vp.z < 3 && (y1 - y0) * vp.z < 3) return;
      const hit = d.root.filter(n => {
        if (!n.visible || n.locked) return false;
        const b = d.worldBox(n);
        return b.x <= x1 && b.x + b.w >= x0 && b.y <= y1 && b.y + b.h >= y0;
      }).map(n => n.id);
      d.select(m.add ? [...new Set([...d.sel, ...hit])] : hit);
    }
    void e;
  },
  dbl(e) {
    const vp = vpOf(), d = app.doc;
    const leaf = hitDeep(d.root, e.x, e.y, 5 / vp.z);
    if (!leaf) return;
    if (leaf.type === 'text') { d.select([leaf.id]); app.setTool('text'); (window as any).__editText?.(leaf.id); return; }
    if (leaf.type === 'shape') { d.select([leaf.id]); app.setTool('node'); return; }
    d.select([leaf.id]);
  },
  key(e) {
    const d = app.doc;
    if (e.key === 'Escape') {
      if (mode && (mode.k === 'move' || mode.k === 'resize' || mode.k === 'rotate')) {
        restoreItems(mode);
        d.changed();
        vpOf().snapLines = [];
        mode = null;
        vpOf().updateCursor();
        return true;
      }
      if (mode && mode.k === 'marquee') {
        vpOf().snapLines = [];
        mode = null;
        vpOf().updateCursor();
        return true;
      }
      d.select([]);
      return true;
    }
    if (!d.sel.length) return false;
    if (e.key.startsWith('Arrow')) {
      const k = e.shiftKey ? 10 : 1, dx = e.key === 'ArrowLeft' ? -k : e.key === 'ArrowRight' ? k : 0, dy = e.key === 'ArrowUp' ? -k : e.key === 'ArrowDown' ? k : 0;
      const ns = movable();
      if (!ns.length) return false;
      for (const n of ns) d.applyWorld(n, T(dx, dy), n.m);
      d.commit();
      return true;
    }
    return false;
  },
  overlay(g, vp) {
    const f = frame();
    if (f && !(mode && mode.k === 'marquee')) {
      const c = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => fp(vp, f, x, y));
      g.strokeStyle = vp.accent; g.lineWidth = 1;
      g.beginPath(); c.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.closePath(); g.stroke();
      const r = rotHandle(vp, f);
      g.beginPath(); g.moveTo(r.top.x, r.top.y); g.lineTo(r.x, r.y); g.stroke();
      g.fillStyle = '#fff';
      g.beginPath(); g.arc(r.x, r.y, 5, 0, Math.PI * 2); g.fill(); g.stroke();
      for (const k of Object.keys(HP)) {
        const p = fp(vp, f, HP[k][0], HP[k][1]);
        g.fillRect(p.x - 4, p.y - 4, 8, 8); g.strokeRect(p.x - 4 + 0.5, p.y - 4 + 0.5, 7, 7);
      }
    }
    if (mode && mode.k === 'rotate') {
      const deg = Math.round((mode.ang * 180 / Math.PI) * 10) / 10;
      const label = `${deg}°`;
      g.save();
      g.font = '12px sans-serif';
      const padX = 6, padY = 4;
      const tw = g.measureText(label).width;
      const bw = tw + padX * 2, bh = 20;
      const bx = mode.cx + 14, by = mode.cy - bh - 10;
      g.fillStyle = 'rgba(0,0,0,.75)';
      g.beginPath();
      const rr = 4, x = bx, y = by, w = bw, h = bh;
      g.moveTo(x + rr, y); g.arcTo(x + w, y, x + w, y + h, rr); g.arcTo(x + w, y + h, x, y + h, rr); g.arcTo(x, y + h, x, y, rr); g.arcTo(x, y, x + w, y, rr); g.closePath();
      g.fill();
      g.fillStyle = '#fff';
      g.textBaseline = 'middle';
      g.fillText(label, bx + padX, by + bh / 2);
      g.restore();
    }
    if (mode && mode.k === 'marquee') {
      const a = vp.toScreen(Math.min(mode.x0, mode.x1), Math.min(mode.y0, mode.y1)), b = vp.toScreen(Math.max(mode.x0, mode.x1), Math.max(mode.y0, mode.y1));
      g.fillStyle = 'rgba(26,154,214,.12)'; g.strokeStyle = vp.accent; g.setLineDash([4, 3]);
      g.fillRect(a.x, a.y, b.x - a.x, b.y - a.y); g.strokeRect(a.x + 0.5, a.y + 0.5, b.x - a.x, b.y - a.y);
      g.setLineDash([]);
    }
  },
};
