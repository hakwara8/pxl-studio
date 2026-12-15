import type { PNode, BN, Sub, M } from './types';
import { app } from './app';
import type { ToolImpl, SnapT } from './canvas';
import { mkShape, mkText, solid, nonePaint, deepClone } from './doc';
import { T, I, inv, ap, mul, bn, setSmooth, splitAt, nearest, shapeSubs, cloneSubs } from './geom';
import { invalidate, hitDeep, textLayout, localBox } from './layout';
import { ensureFont } from './fonts';
import { clamp } from './util';

const vp = () => app.vp;

export function applyStyle(n: PNode, line = false) {
  n.fill = deepClone(app.fill);
  n.stroke = deepClone(app.stroke);
  if (line) {
    n.fill = nonePaint();
    if (n.stroke.paint.type === 'none') n.stroke.paint = solid('#0b5f8a');
    if (n.stroke.width < 1) n.stroke.width = 4;
    n.stroke.cap = 'round';
  }
}

/* ============================ basic shapes ============================ */
function shapeTool(kind: 'rect' | 'ellipse' | 'star' | 'line'): ToolImpl {
  let st: { p0: { x: number; y: number }; node?: PNode; t: SnapT } | null = null;
  const create = (): PNode => {
    let n: PNode;
    if (kind === 'line') {
      n = mkShape('path', 0, 0);
      n.shape!.subs = [{ closed: false, n: [bn(0, 0), bn(0, 0)] }];
      n.name = 'Line';
      applyStyle(n, true);
    } else {
      n = mkShape(kind, 1, 1);
      if (kind === 'rect') n.shape!.r = app.shape.r;
      if (kind === 'star') { n.shape!.n = app.shape.n; n.shape!.inner = app.shape.inner; }
      applyStyle(n);
    }
    app.doc.add(n);
    return n;
  };
  const update = (n: PNode, p0: { x: number; y: number }, p: { x: number; y: number }, e: { shift: boolean; alt: boolean }) => {
    if (kind === 'line') {
      let { x, y } = p;
      if (e.shift) {
        const a = Math.round(Math.atan2(y - p0.y, x - p0.x) / (Math.PI / 4)) * (Math.PI / 4), l = Math.hypot(x - p0.x, y - p0.y);
        x = p0.x + Math.cos(a) * l; y = p0.y + Math.sin(a) * l;
      }
      const s = n.shape!.subs[0].n;
      s[0].x = p0.x; s[0].y = p0.y; s[1].x = x; s[1].y = y;
      invalidate(n);
      return;
    }
    let x0 = p0.x, y0 = p0.y, x1 = p.x, y1 = p.y;
    if (e.alt) { x0 = p0.x - (x1 - p0.x); y0 = p0.y - (y1 - p0.y); }
    if (e.shift) {
      const s = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
      x1 = x0 + Math.sign(x1 - x0 || 1) * s; y1 = y0 + Math.sign(y1 - y0 || 1) * s;
    }
    n.shape!.w = Math.max(0.5, Math.abs(x1 - x0)); n.shape!.h = Math.max(0.5, Math.abs(y1 - y0));
    n.m = T(Math.min(x0, x1), Math.min(y0, y1));
    invalidate(n);
  };
  return {
    cursor: 'crosshair',
    down(e) {
      const t = vp().targets();
      st = { p0: vp().snapPt(t, e.x, e.y), t };
    },
    move(e) {
      if (!st) return;
      const p = vp().snapPt(st.t, e.x, e.y);
      if (!st.node) {
        if (Math.hypot(p.x - st.p0.x, p.y - st.p0.y) * vp().z < 3) return;
        st.node = create();
      }
      update(st.node, st.p0, p, e);
      app.doc.changed();
    },
    up(e) {
      const d = app.doc;
      vp().snapLines = [];
      if (!st) return;
      if (!st.node && kind !== 'line') {
        const s = Math.round(Math.min(d.w, d.h) / 5);
        const n = create();
        update(n, { x: st.p0.x - s / 2, y: st.p0.y - s / 2 }, { x: st.p0.x + s / 2, y: st.p0.y + s / 2 }, { shift: false, alt: false });
        d.changed();
        st.node = n;
      }
      if (st.node) d.commit();
      st = null;
      void e;
    },
  };
}
export const rectTool = shapeTool('rect');
export const ellipseTool = shapeTool('ellipse');
export const starTool = shapeTool('star');
export const lineTool = shapeTool('line');

/* ============================ pen ============================ */
let pen: { n: PNode; s: Sub } | null = null;
let penDrag: BN | null = null;
let penHover: { x: number; y: number } | null = null;

function penFinish(close = false) {
  if (!pen) return;
  const { n, s } = pen;
  pen = null; penDrag = null;
  const d = app.doc;
  if (s.n.length < 2) { d.remove([n.id]); return; }
  if (close) { s.closed = true; n.fill = deepClone(app.fill); }
  invalidate(n);
  d.commit();
  d.select([n.id]);
}
export const penTool: ToolImpl = {
  cursor: 'crosshair',
  deactivate() { penFinish(false); penHover = null; },
  down(e) {
    const v = vp(), d = app.doc;
    const t = v.targets();
    const p = v.snapPt(t, e.x, e.y);
    if (pen && pen.s.n.length >= 2) {
      const f = pen.s.n[0], fs = v.toScreen(f.x, f.y);
      if (Math.hypot(fs.x - e.sx, fs.y - e.sy) < 9) { penFinish(true); return; }
    }
    if (!pen) {
      const n = mkShape('path', 0, 0);
      n.name = 'Path';
      n.shape!.subs = [{ closed: false, n: [] }];
      n.fill = nonePaint();
      n.stroke = deepClone(app.stroke);
      if (n.stroke.paint.type === 'none') n.stroke.paint = solid('#111111');
      if (n.stroke.width < 1) n.stroke.width = 3;
      n.stroke.cap = 'round'; n.stroke.join = 'round';
      d.add(n);
      pen = { n, s: n.shape!.subs[0] };
    }
    const b = bn(p.x, p.y);
    pen.s.n.push(b);
    penDrag = b;
    invalidate(pen.n);
    d.changed();
  },
  move(e) {
    if (!penDrag) return;
    const dx = e.x - penDrag.x, dy = e.y - penDrag.y;
    if (Math.hypot(dx, dy) * vp().z > 3) {
      penDrag.ox = dx; penDrag.oy = dy;
      penDrag.ix = e.alt ? 0 : -dx; penDrag.iy = e.alt ? 0 : -dy;
      penDrag.sm = !e.alt;
    }
    invalidate(pen!.n);
    app.doc.changed();
  },
  up() { penDrag = null; },
  hover(e) { penHover = { x: e.x, y: e.y }; },
  dbl() {
    if (pen && pen.s.n.length >= 2) {
      const a = pen.s.n[pen.s.n.length - 1], b = pen.s.n[pen.s.n.length - 2];
      if (Math.hypot(a.x - b.x, a.y - b.y) < 1) pen.s.n.pop();
    }
    penFinish(false);
  },
  key(e) {
    if (!pen) return false;
    if (e.key === 'Enter' || e.key === 'Escape') { penFinish(false); return true; }
    if (e.key === 'Backspace' || e.key === 'Delete') { pen.s.n.pop(); invalidate(pen.n); app.doc.changed(); if (!pen.s.n.length) { app.doc.remove([pen.n.id]); pen = null; } return true; }
    return false;
  },
  overlay(g, v) {
    if (!pen || !penHover || !pen.s.n.length) return;
    const last = pen.s.n[pen.s.n.length - 1];
    const a = v.toScreen(last.x, last.y), b = v.toScreen(penHover.x, penHover.y);
    const c1 = v.toScreen(last.x + last.ox, last.y + last.oy);
    g.strokeStyle = v.accent; g.lineWidth = 1; g.setLineDash([4, 3]);
    g.beginPath(); g.moveTo(a.x, a.y); g.bezierCurveTo(c1.x, c1.y, b.x, b.y, b.x, b.y); g.stroke(); g.setLineDash([]);
    const f = v.toScreen(pen.s.n[0].x, pen.s.n[0].y);
    g.fillStyle = '#fff'; g.beginPath(); g.arc(f.x, f.y, 5, 0, Math.PI * 2); g.fill(); g.stroke();
  },
};

/* ============================ node editing ============================ */
type NMode =
  | { k: 'nodes'; start: { x: number; y: number }; orig: Map<string, [number, number]>; moved: boolean }
  | { k: 'handle'; si: number; i: number; which: 'in' | 'out' }
  | { k: 'marquee'; x0: number; y0: number; x1: number; y1: number }
  | null;
let nm: NMode = null;
const key = (si: number, i: number) => si + ':' + i;

export function nodeTarget(): PNode | null {
  const d = app.doc;
  if (d.sel.length !== 1) return null;
  const n = d.get(d.sel[0]);
  if (!n || n.type !== 'shape') return null;
  if (n.shape!.kind !== 'path') { d.toPath([n.id]); }
  return n;
}
const sc = (W: M, x: number, y: number) => { const p = ap(W, x, y); return vp().toScreen(p.x, p.y); };
const segHit = (n: PNode, e: { x: number; y: number }) => {
  const W = app.doc.worldM(n.id), l = ap(inv(W), e.x, e.y);
  const r = nearest(n.shape!.subs, l.x, l.y);
  if (r.si < 0) return null;
  // distance in screen px (approx using scale)
  const sx = Math.hypot(W[0], W[1]);
  return r.d * sx * vp().z < 7 ? r : null;
};
const insertAt = (n: PNode, r: { si: number; i: number; t: number }) => {
  const idx = splitAt(n.shape!.subs[r.si], r.i, r.t);
  invalidate(n);
  app.nodeSel = new Set([key(r.si, idx)]);
  app.doc.changed();
  return idx;
};

export const nodeTool: ToolImpl = {
  cursor: 'default',
  activate() { nodeTarget(); app.nodeSel.clear(); },
  deactivate() { nm = null; app.nodeSel.clear(); },
  down(e) {
    const d = app.doc, v = vp();
    const n = nodeTarget();
    if (n) {
      const W = d.worldM(n.id), subs = n.shape!.subs;
      // handles of selected nodes
      for (const k of app.nodeSel) {
        const [si, i] = k.split(':').map(Number), nd = subs[si]?.n[i];
        if (!nd) continue;
        for (const w of ['in', 'out'] as const) {
          const hx = w === 'in' ? nd.ix : nd.ox, hy = w === 'in' ? nd.iy : nd.oy;
          if (!hx && !hy) continue;
          const p = sc(W, nd.x + hx, nd.y + hy);
          if (Math.hypot(p.x - e.sx, p.y - e.sy) < 7) { nm = { k: 'handle', si, i, which: w }; return; }
        }
      }
      // nodes
      for (let si = 0; si < subs.length; si++) for (let i = 0; i < subs[si].n.length; i++) {
        const nd = subs[si].n[i], p = sc(W, nd.x, nd.y);
        if (Math.hypot(p.x - e.sx, p.y - e.sy) < 8) {
          const k = key(si, i);
          if (e.shift) { app.nodeSel.has(k) ? app.nodeSel.delete(k) : app.nodeSel.add(k); }
          else if (!app.nodeSel.has(k)) app.nodeSel = new Set([k]);
          if (e.alt) { setSmooth(subs[si], i, true); nm = { k: 'handle', si, i, which: 'out' }; invalidate(n); d.changed(); return; }
          const orig = new Map<string, [number, number]>();
          for (const kk of app.nodeSel) { const [a, b] = kk.split(':').map(Number); const q = subs[a]?.n[b]; if (q) orig.set(kk, [q.x, q.y]); }
          nm = { k: 'nodes', start: ap(inv(W), e.x, e.y), orig, moved: false };
          v.invalidate();
          return;
        }
      }
      const r = segHit(n, e);
      if (r && (e.alt || e.ctrl)) {
        const idx = insertAt(n, r);
        const nd = subs[r.si].n[idx];
        nm = { k: 'nodes', start: ap(inv(W), e.x, e.y), orig: new Map([[key(r.si, idx), [nd.x, nd.y]]]), moved: false };
        return;
      }
    }
    // another shape under cursor?
    const leaf = hitDeep(d.root, e.x, e.y, 5 / v.z);
    if (leaf && leaf.type === 'shape' && (!n || leaf.id !== n.id)) { d.select([leaf.id]); app.nodeSel.clear(); nodeTarget(); return; }
    if (!e.shift) app.nodeSel.clear();
    nm = { k: 'marquee', x0: e.x, y0: e.y, x1: e.x, y1: e.y };
  },
  move(e) {
    const d = app.doc, n = nodeTarget();
    if (!nm || !n) return;
    const W = d.worldM(n.id), l = ap(inv(W), e.x, e.y), subs = n.shape!.subs;
    if (nm.k === 'nodes') {
      const dx = l.x - nm.start.x, dy = l.y - nm.start.y;
      if (!nm.moved && Math.hypot(dx, dy) * vp().z < 2) return;
      nm.moved = true;
      for (const [k, o] of nm.orig) { const [a, b] = k.split(':').map(Number); const q = subs[a].n[b]; q.x = o[0] + dx; q.y = o[1] + dy; }
      invalidate(n); d.changed();
    } else if (nm.k === 'handle') {
      const nd = subs[nm.si].n[nm.i];
      const hx = l.x - nd.x, hy = l.y - nd.y;
      if (nm.which === 'out') { nd.ox = hx; nd.oy = hy; } else { nd.ix = hx; nd.iy = hy; }
      if (nd.sm && !e.alt) {
        const len = nm.which === 'out' ? Math.hypot(nd.ix, nd.iy) || Math.hypot(hx, hy) : Math.hypot(nd.ox, nd.oy) || Math.hypot(hx, hy), hl = Math.hypot(hx, hy) || 1;
        if (nm.which === 'out') { nd.ix = (-hx / hl) * len; nd.iy = (-hy / hl) * len; } else { nd.ox = (-hx / hl) * len; nd.oy = (-hy / hl) * len; }
      } else if (e.alt) nd.sm = false;
      invalidate(n); d.changed();
    } else { nm.x1 = e.x; nm.y1 = e.y; }
  },
  up() {
    const d = app.doc, n = nodeTarget();
    const m = nm; nm = null;
    if (!m || !n) return;
    if (m.k === 'marquee') {
      const W = d.worldM(n.id), x0 = Math.min(m.x0, m.x1), x1 = Math.max(m.x0, m.x1), y0 = Math.min(m.y0, m.y1), y1 = Math.max(m.y0, m.y1);
      n.shape!.subs.forEach((s, si) => s.n.forEach((nd, i) => { const p = ap(W, nd.x, nd.y); if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) app.nodeSel.add(key(si, i)); }));
      vp().invalidate();
    } else if ((m.k === 'nodes' && m.moved) || m.k === 'handle') d.commit();
  },
  dbl(e) {
    const d = app.doc, n = nodeTarget();
    if (!n) return;
    const W = d.worldM(n.id), subs = n.shape!.subs;
    for (let si = 0; si < subs.length; si++) for (let i = 0; i < subs[si].n.length; i++) {
      const nd = subs[si].n[i], p = sc(W, nd.x, nd.y);
      if (Math.hypot(p.x - e.sx, p.y - e.sy) < 8) {
        const smooth = !(nd.ix || nd.iy || nd.ox || nd.oy);
        setSmooth(subs[si], i, smooth);
        app.nodeSel = new Set([key(si, i)]);
        invalidate(n); d.commit();
        return;
      }
    }
    const r = segHit(n, e);
    if (r) { insertAt(n, r); d.commit(); }
  },
  key(e) {
    if (e.key === 'Delete' || e.key === 'Backspace') { nodeOps.del(); return true; }
    if (e.key === 'Escape') { if (app.nodeSel.size) { app.nodeSel.clear(); vp().invalidate(); } else app.setTool('select'); return true; }
    return false;
  },
  overlay(g, v) {
    const n = app.doc.sel.length === 1 ? app.doc.get(app.doc.sel[0]) : null;
    if (!n || n.type !== 'shape') return;
    const W = app.doc.worldM(n.id);
    const subs = shapeSubs(n.shape!);
    g.lineWidth = 1.5; g.strokeStyle = v.accent;
    for (const s of subs) {
      g.beginPath();
      s.n.forEach((nd, i) => { const p = sc(W, nd.x, nd.y); if (!i) g.moveTo(p.x, p.y); });
      const segs = s.closed ? s.n.length : s.n.length - 1;
      g.beginPath();
      if (s.n.length) { const p0 = sc(W, s.n[0].x, s.n[0].y); g.moveTo(p0.x, p0.y); }
      for (let i = 0; i < segs; i++) {
        const a = s.n[i], b = s.n[(i + 1) % s.n.length];
        const c1 = sc(W, a.x + a.ox, a.y + a.oy), c2 = sc(W, b.x + b.ix, b.y + b.iy), p = sc(W, b.x, b.y);
        g.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, p.x, p.y);
      }
      g.stroke();
    }
    subs.forEach((s, si) => s.n.forEach((nd, i) => {
      const k = key(si, i), p = sc(W, nd.x, nd.y), on = app.nodeSel.has(k);
      if (on) {
        for (const h of [[nd.ix, nd.iy], [nd.ox, nd.oy]]) {
          if (!h[0] && !h[1]) continue;
          const q = sc(W, nd.x + h[0], nd.y + h[1]);
          g.strokeStyle = v.accent; g.lineWidth = 1; g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(q.x, q.y); g.stroke();
          g.fillStyle = '#fff'; g.beginPath(); g.arc(q.x, q.y, 4, 0, Math.PI * 2); g.fill(); g.stroke();
        }
      }
      g.fillStyle = on ? v.accent : '#fff'; g.strokeStyle = v.accent; g.lineWidth = 1.5;
      if (nd.sm) { g.beginPath(); g.arc(p.x, p.y, 4.5, 0, Math.PI * 2); g.fill(); g.stroke(); }
      else { g.fillRect(p.x - 4, p.y - 4, 8, 8); g.strokeRect(p.x - 4, p.y - 4, 8, 8); }
    }));
    if (nm && nm.k === 'marquee') {
      const a = v.toScreen(Math.min(nm.x0, nm.x1), Math.min(nm.y0, nm.y1)), b = v.toScreen(Math.max(nm.x0, nm.x1), Math.max(nm.y0, nm.y1));
      g.fillStyle = 'rgba(26,154,214,.12)'; g.strokeStyle = v.accent; g.setLineDash([4, 3]);
      g.fillRect(a.x, a.y, b.x - a.x, b.y - a.y); g.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y); g.setLineDash([]);
    }
  },
};

/** operations used by the node toolbar / properties panel */
export const nodeOps = {
  selected(): { n: PNode; list: [number, number][] } | null {
    const n = nodeTarget();
    if (!n) return null;
    const list = [...app.nodeSel].map(k => k.split(':').map(Number) as [number, number]).filter(([a, b]) => n.shape!.subs[a]?.n[b]);
    return { n, list };
  },
  del() {
    const s = nodeOps.selected();
    if (!s || !s.list.length) return;
    const d = app.doc, subs = s.n.shape!.subs;
    const rm = new Map<number, Set<number>>();
    s.list.forEach(([a, b]) => { if (!rm.has(a)) rm.set(a, new Set()); rm.get(a)!.add(b); });
    const next: Sub[] = [];
    subs.forEach((sub, si) => {
      const r = rm.get(si);
      if (r) sub.n = sub.n.filter((_, i) => !r.has(i));
      if (sub.n.length >= 2 || (sub.n.length === 1 && !r)) next.push(sub);
    });
    app.nodeSel.clear();
    if (!next.length) { d.remove([s.n.id]); d.commit(); return; }
    s.n.shape!.subs = next;
    invalidate(s.n); d.changed(); d.commit();
  },
  smooth(on: boolean) {
    const s = nodeOps.selected();
    if (!s) return;
    s.list.forEach(([a, b]) => setSmooth(s.n.shape!.subs[a], b, on));
    invalidate(s.n); app.doc.changed(); app.doc.commit();
  },
  close(on: boolean) {
    const n = nodeTarget();
    if (!n) return;
    n.shape!.subs.forEach(s => (s.closed = on));
    invalidate(n); app.doc.changed(); app.doc.commit();
  },
  selectAll() {
    const n = nodeTarget();
    if (!n) return;
    app.nodeSel = new Set(n.shape!.subs.flatMap((s, si) => s.n.map((_, i) => key(si, i))));
    vp().invalidate();
  },
  /** insert a node in the middle of every segment between selected neighbours */
  subdivide() {
    const s = nodeOps.selected();
    if (!s) return;
    for (const sub of s.n.shape!.subs) {
      for (let i = (sub.closed ? sub.n.length : sub.n.length - 1) - 1; i >= 0; i--) splitAt(sub, i, 0.5);
    }
    app.nodeSel.clear();
    invalidate(s.n); app.doc.changed(); app.doc.commit();
  },
  simplifyCopy() { const n = nodeTarget(); return n ? cloneSubs(n.shape!.subs) : []; },
};

/* ============================ text ============================ */
let ta: HTMLTextAreaElement | null = null;
let editId: string | null = null;

function place() {
  if (!ta || !editId) return;
  const d = app.doc, n = d.get(editId), v = vp();
  if (!n || !n.text) return;
  const t = n.text, L = textLayout(n), W = d.worldM(n.id);
  const pad = t.align === 'right' ? 6 : t.align === 'center' ? 3 : 0;
  const m = mul([v.z, 0, 0, v.z, v.px, v.py], mul(W, T(L.x - pad, 0)));
  const s = ta.style;
  s.transform = `matrix(${m.join(',')})`;
  s.width = Math.ceil(L.w + 6) + 'px'; s.height = Math.ceil(L.h + 2) + 'px';
  s.fontSize = t.size + 'px'; s.lineHeight = t.size * t.lh + 'px';
  s.fontFamily = `"${t.font}", sans-serif`;
  s.fontWeight = t.bold ? '700' : '400'; s.fontStyle = t.italic ? 'italic' : 'normal';
  s.textAlign = t.align; s.letterSpacing = t.ls ? t.ls + 'px' : '0';
  const f = n.fill;
  s.color = f.type === 'solid' ? f.color : f.type === 'none' ? '#000' : f.stops[0]?.c || '#000';
}
export function finishEdit() {
  if (!ta || !editId) return;
  const d = app.doc, id = editId, el = ta;
  ta = null; editId = null; app.editing = null;
  const n = d.get(id);
  el.remove();
  if (n && n.text) {
    if (!n.text.s.trim()) { d.remove([id]); }
    else d.select([id]);
    d.commit();
  }
  app.emit('editend');
  vp().invalidate();
}
export function editText(id: string) {
  const d = app.doc, n = d.get(id), v = vp();
  if (!n || !n.text) return;
  finishEdit();
  editId = id; app.editing = id;
  ta = document.createElement('textarea');
  ta.className = 'text-edit';
  ta.value = n.text.s;
  ta.setAttribute('dir', 'auto');
  ta.spellcheck = false;
  v.el.appendChild(ta);
  ensureFont(n.text.font).then(() => { place(); v.invalidate(); });
  ta.addEventListener('input', () => {
    n.text!.s = ta!.value;
    n.name = ta!.value.slice(0, 20) || 'Text';
    d.changed(); place();
  });
  ta.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); finishEdit(); app.setTool('select'); }
  });
  ta.addEventListener('blur', () => { if (editId === id) { finishEdit(); } });
  place();
  v.invalidate();
  ta.focus();
  ta.select();
}
(window as any).__editText = editText;
app.doc.on('change', () => place());
app.on('view', () => place());

export const textTool: ToolImpl = {
  cursor: 'text',
  deactivate() { finishEdit(); },
  down(e) {
    const d = app.doc, v = vp();
    const leaf = hitDeep(d.root, e.x, e.y, 5 / v.z);
    if (leaf && leaf.type === 'text') { d.select([leaf.id]); setTimeout(() => editText(leaf.id), 0); return; }
    const t = app.txt;
    const n = mkText('', t.font, t.size);
    n.text!.bold = t.bold; n.text!.italic = t.italic; n.text!.align = t.align;
    applyStyle(n);
    if (n.fill.type === 'none') n.fill = solid('#111111');
    n.m = T(e.x, e.y - (t.size * n.text!.lh) / 2);
    d.add(n);
    setTimeout(() => editText(n.id), 0);
  },
};
export { clamp, I, localBox };
