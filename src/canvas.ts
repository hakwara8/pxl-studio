import type { M, Box, ToolId } from './types';
import { app } from './app';
import { Emitter, clamp } from './util';
import { renderDocTo } from './render';
import { boxCorners, localBox, worldBoxOf } from './layout';
import { I, inv, ap } from './geom';

export interface PEv {
  x: number; y: number; sx: number; sy: number;
  shift: boolean; alt: boolean; ctrl: boolean; button: number; pressure: number; raw: PointerEvent;
}
export interface ToolImpl {
  cursor?: string | (() => string);
  down?(e: PEv): void; move?(e: PEv): void; up?(e: PEv): void; dbl?(e: PEv): void; hover?(e: PEv): void;
  key?(e: KeyboardEvent): boolean | void;
  overlay?(g: CanvasRenderingContext2D, vp: Viewport): void;
  activate?(): void; deactivate?(): void;
}

export interface SnapT { xs: number[]; ys: number[] }

const CSS = (n: string, d: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || d;

export class Viewport extends Emitter {
  el = document.createElement('div');
  main = document.createElement('canvas');
  ov = document.createElement('canvas');
  z = 1; px = 0; py = 0; dpr = 1;
  w = 1; h = 1;
  snapLines: { x?: number; y?: number }[] = [];
  spaceDown = false;
  impl: Record<string, ToolImpl> = {};
  private raf = 0;
  private pan: { sx: number; sy: number; px: number; py: number } | null = null;
  private ptrs = new Map<number, { x: number; y: number }>();
  private pinch: { d: number; z: number; cx: number; cy: number } | null = null;
  private dragging = false;
  private checker: CanvasPattern | null = null;
  private colors = { pb: '#e9edf1', accent: '#1a9ad6' };

  constructor() {
    super();
    this.el.className = 'viewport';
    this.main.className = 'vp-main';
    this.ov.className = 'vp-ov';
    this.el.append(this.main, this.ov);
    this.ov.style.touchAction = 'none';
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(this.el);
    const o = this.ov;
    o.addEventListener('pointerdown', e => this.onDown(e));
    o.addEventListener('pointermove', e => this.onMove(e));
    o.addEventListener('pointerup', e => this.onUp(e));
    o.addEventListener('pointercancel', e => this.onUp(e));
    o.addEventListener('dblclick', e => this.tool().dbl?.(this.ev(e)));
    o.addEventListener('wheel', e => this.onWheel(e), { passive: false });
    o.addEventListener('contextmenu', e => e.preventDefault());
    app.doc.on('change', () => this.invalidate());
    // undo/redo and history steps emit 'commit' (not 'change'), so repaint on those too
    app.doc.on('commit', () => this.invalidate());
    app.doc.on('doc', () => this.invalidate());
    app.on('theme', () => { this.readColors(); this.invalidate(); });
  }
  private readColors() { this.colors = { pb: CSS('--pb', '#e9edf1'), accent: CSS('--ac', '#1a9ad6') }; }
  get accent() { return this.colors.accent; }
  tool(): ToolImpl { return this.impl[app.tool] || {}; }

  resize() {
    const r = this.el.getBoundingClientRect();
    this.dpr = window.devicePixelRatio || 1;
    this.w = Math.max(1, r.width); this.h = Math.max(1, r.height);
    for (const c of [this.main, this.ov]) {
      c.width = Math.round(this.w * this.dpr); c.height = Math.round(this.h * this.dpr);
      c.style.width = this.w + 'px'; c.style.height = this.h + 'px';
    }
    this.readColors();
    this.invalidate();
    this.emit('view');
  }
  base(): M { const k = this.z * this.dpr; return [k, 0, 0, k, this.px * this.dpr, this.py * this.dpr]; }
  toDoc(sx: number, sy: number) { return { x: (sx - this.px) / this.z, y: (sy - this.py) / this.z }; }
  toScreen(x: number, y: number) { return { x: x * this.z + this.px, y: y * this.z + this.py }; }
  /** CSS pixels per document unit */
  get scale() { return this.z; }

  fit(pad = 48) {
    const d = app.doc;
    const z = Math.min((this.w - pad * 2) / d.w, (this.h - pad * 2) / d.h);
    this.z = clamp(z, 0.02, 64);
    this.px = (this.w - d.w * this.z) / 2;
    this.py = (this.h - d.h * this.z) / 2;
    this.viewChanged();
  }
  fitBox(b: Box, pad = 60) {
    const z = Math.min((this.w - pad * 2) / Math.max(1, b.w), (this.h - pad * 2) / Math.max(1, b.h));
    this.z = clamp(z, 0.02, 64);
    this.px = this.w / 2 - (b.x + b.w / 2) * this.z;
    this.py = this.h / 2 - (b.y + b.h / 2) * this.z;
    this.viewChanged();
  }
  zoomAt(f: number, sx = this.w / 2, sy = this.h / 2) {
    const z = clamp(this.z * f, 0.02, 64), k = z / this.z;
    this.px = sx - (sx - this.px) * k;
    this.py = sy - (sy - this.py) * k;
    this.z = z;
    this.viewChanged();
  }
  setZoom(z: number) { this.zoomAt(z / this.z); }
  viewChanged() { this.invalidate(); this.emit('view'); }
  invalidate() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); });
  }

  /* ---------------- events ---------------- */
  ev(e: PointerEvent | MouseEvent): PEv {
    const r = this.ov.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top, p = this.toDoc(sx, sy);
    return { x: p.x, y: p.y, sx, sy, shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey, button: e.button, pressure: (e as PointerEvent).pressure || 0.5, raw: e as PointerEvent };
  }
  private onDown(e: PointerEvent) {
    if (e.button === 2) return; // right click belongs to the context menu
    this.ov.setPointerCapture(e.pointerId);
    const r = this.ov.getBoundingClientRect();
    this.ptrs.set(e.pointerId, { x: e.clientX - r.left, y: e.clientY - r.top });
    if (this.ptrs.size === 2) {
      // two fingers: pinch / pan, cancel any tool drag
      if (this.dragging) { this.tool().up?.(this.ev(e)); this.dragging = false; }
      const [a, b] = [...this.ptrs.values()];
      this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: this.z, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      return;
    }
    const pe = this.ev(e);
    if (e.button === 1 || e.button === 2 || this.spaceDown || app.tool === 'hand') {
      this.pan = { sx: pe.sx, sy: pe.sy, px: this.px, py: this.py };
      this.ov.style.cursor = 'grabbing';
      return;
    }
    if (e.button !== 0) return;
    this.dragging = true;
    this.tool().down?.(pe);
    this.invalidate();
  }
  private onMove(e: PointerEvent) {
    const r = this.ov.getBoundingClientRect();
    if (this.ptrs.has(e.pointerId)) this.ptrs.set(e.pointerId, { x: e.clientX - r.left, y: e.clientY - r.top });
    if (this.pinch && this.ptrs.size >= 2) {
      const [a, b] = [...this.ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      const pz = this.pinch.z * (d / this.pinch.d);
      this.px += cx - this.pinch.cx; this.py += cy - this.pinch.cy;
      this.pinch.cx = cx; this.pinch.cy = cy;
      this.zoomAt(clamp(pz, 0.02, 64) / this.z, cx, cy);
      return;
    }
    const pe = this.ev(e);
    this.emit('pointer', pe);
    if (this.pan) {
      this.px = this.pan.px + pe.sx - this.pan.sx;
      this.py = this.pan.py + pe.sy - this.pan.sy;
      this.viewChanged();
      return;
    }
    if (this.dragging) this.tool().move?.(pe);
    else { this.tool().hover?.(pe); this.updateCursor(); }
    this.invalidate();
  }
  private onUp(e: PointerEvent) {
    this.ptrs.delete(e.pointerId);
    if (this.pinch) { if (this.ptrs.size < 2) this.pinch = null; return; }
    if (this.pan) { this.pan = null; this.updateCursor(); return; }
    if (this.dragging) { this.dragging = false; this.tool().up?.(this.ev(e)); this.invalidate(); }
  }
  private onWheel(e: WheelEvent) {
    e.preventDefault();
    const r = this.ov.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    const mouse = e.deltaMode === 1 || (Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50 && e.deltaX === 0 && !e.shiftKey);
    if (e.ctrlKey || e.metaKey || mouse) {
      const k = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016) * (e.deltaMode === 1 ? 16 : 1));
      this.zoomAt(k, sx, sy);
    } else {
      this.px -= e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
      this.py -= e.shiftKey && !e.deltaX ? 0 : e.deltaY;
      this.viewChanged();
    }
  }
  updateCursor() {
    if (this.pan) return;
    const t = this.tool();
    const c = this.spaceDown || app.tool === 'hand' ? 'grab' : typeof t.cursor === 'function' ? t.cursor() : t.cursor || 'default';
    this.ov.style.cursor = c;
  }
  setTool(id: ToolId, old?: ToolId) {
    if (old) this.impl[old]?.deactivate?.();
    this.impl[id]?.activate?.();
    this.updateCursor();
    this.invalidate();
  }

  /* ---------------- snapping ---------------- */
  targets(ex: Set<string> = new Set()): SnapT {
    const d = app.doc, xs: number[] = [], ys: number[] = [];
    if (app.snap.on) {
      xs.push(0, d.w / 2, d.w); ys.push(0, d.h / 2, d.h);
      if (app.snap.guides) { xs.push(...d.guides.x); ys.push(...d.guides.y); }
      let c = 0;
      for (const n of d.root) {
        if (ex.has(n.id) || !n.visible || n.locked) continue;
        if (++c > 300) break;
        const b = d.worldBox(n);
        xs.push(b.x, b.x + b.w / 2, b.x + b.w); ys.push(b.y, b.y + b.h / 2, b.y + b.h);
      }
    }
    return { xs, ys };
  }
  /** snap a moving box; returns delta to add */
  snapBox(t: SnapT, b: Box, useGrid = true): { dx: number; dy: number } {
    this.snapLines = [];
    if (!app.snap.on) return { dx: 0, dy: 0 };
    const thr = 6 / this.z;
    let best = { dx: 0, dy: 0 }, bx = thr, by = thr, lx: number | undefined, ly: number | undefined;
    for (const v of [b.x, b.x + b.w / 2, b.x + b.w]) for (const s of t.xs) { const d = s - v; if (Math.abs(d) < bx) { bx = Math.abs(d); best.dx = d; lx = s; } }
    for (const v of [b.y, b.y + b.h / 2, b.y + b.h]) for (const s of t.ys) { const d = s - v; if (Math.abs(d) < by) { by = Math.abs(d); best.dy = d; ly = s; } }
    if (useGrid && app.snap.grid) {
      const gs = app.snap.size;
      if (lx === undefined) { const d = Math.round(b.x / gs) * gs - b.x; if (Math.abs(d) < thr * 2) best.dx = d; }
      if (ly === undefined) { const d = Math.round(b.y / gs) * gs - b.y; if (Math.abs(d) < thr * 2) best.dy = d; }
    }
    if (lx !== undefined) this.snapLines.push({ x: lx });
    if (ly !== undefined) this.snapLines.push({ y: ly });
    return best;
  }
  snapPt(t: SnapT, x: number, y: number): { x: number; y: number } {
    const r = this.snapBox(t, { x, y, w: 0, h: 0 });
    return { x: x + r.dx, y: y + r.dy };
  }

  /* ---------------- drawing ---------------- */
  private getChecker(g: CanvasRenderingContext2D) {
    if (this.checker) return this.checker;
    const c = document.createElement('canvas');
    c.width = c.height = 16;
    const x = c.getContext('2d')!;
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, 16, 16);
    x.fillStyle = '#d4d9de'; x.fillRect(0, 0, 8, 8); x.fillRect(8, 8, 8, 8);
    return (this.checker = g.createPattern(c, 'repeat'));
  }
  draw() {
    const d = app.doc, g = this.main.getContext('2d')!, k = this.dpr;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = this.colors.pb;
    g.fillRect(0, 0, this.main.width, this.main.height);
    const base = this.base();
    const ax = this.px * k, ay = this.py * k, aw = d.w * this.z * k, ah = d.h * this.z * k;
    g.save();
    g.shadowColor = 'rgba(0,0,0,.28)'; g.shadowBlur = 18 * k; g.shadowOffsetY = 3 * k;
    g.fillStyle = '#fff'; g.fillRect(ax, ay, aw, ah);
    g.restore();
    if (!d.bgOn) { g.fillStyle = this.getChecker(g) || '#fff'; g.fillRect(ax, ay, aw, ah); }
    // clip artwork to artboard
    g.save();
    g.beginPath(); g.rect(ax, ay, aw, ah); g.clip();
    const skip = app.editing ? new Set([app.editing]) : undefined;
    renderDocTo(g, d, base, this.main.width, this.main.height, { skip });
    g.restore();
    this.drawGrid(g);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 1;
    g.strokeRect(Math.round(ax) + 0.5, Math.round(ay) + 0.5, Math.round(aw), Math.round(ah));
    this.drawOverlay();
  }
  private drawGrid(g: CanvasRenderingContext2D) {
    if (!app.show.grid) return;
    const d = app.doc, s = app.snap.size, step = s * this.z;
    if (step < 5) return;
    const k = this.dpr;
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.beginPath();
    g.rect(this.px * k, this.py * k, d.w * this.z * k, d.h * this.z * k); g.clip();
    g.strokeStyle = 'rgba(100,120,140,.28)'; g.lineWidth = 1;
    g.beginPath();
    for (let x = 0; x <= d.w; x += s) { const X = Math.round((this.px + x * this.z) * k) + 0.5; g.moveTo(X, this.py * k); g.lineTo(X, (this.py + d.h * this.z) * k); }
    for (let y = 0; y <= d.h; y += s) { const Y = Math.round((this.py + y * this.z) * k) + 0.5; g.moveTo(this.px * k, Y); g.lineTo((this.px + d.w * this.z) * k, Y); }
    g.stroke();
    g.restore();
  }
  /** screen-space (css px) context for overlays */
  private drawOverlay() {
    const g = this.ov.getContext('2d')!, k = this.dpr;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.ov.width, this.ov.height);
    g.setTransform(k, 0, 0, k, 0, 0);
    const d = app.doc;
    // guides
    if (app.show.guides) {
      g.strokeStyle = '#18c4c4'; g.lineWidth = 1;
      g.beginPath();
      for (const x of d.guides.x) { const X = Math.round(this.px + x * this.z) + 0.5; g.moveTo(X, 0); g.lineTo(X, this.h); }
      for (const y of d.guides.y) { const Y = Math.round(this.py + y * this.z) + 0.5; g.moveTo(0, Y); g.lineTo(this.w, Y); }
      g.stroke();
    }
    // outlines of the selection
    g.strokeStyle = this.colors.accent; g.lineWidth = 1;
    for (const n of d.selNodes()) {
      const W = d.worldM(n.id), b = localBox(n);
      if (b.w === 0 && b.h === 0) continue;
      const c = boxCorners(b, W).map(p => this.toScreen(p.x, p.y));
      g.beginPath();
      c.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
      g.closePath(); g.stroke();
    }
    this.tool().overlay?.(g, this);
    // snap lines
    if (this.snapLines.length) {
      g.strokeStyle = '#ff2d9a'; g.lineWidth = 1; g.beginPath();
      for (const l of this.snapLines) {
        if (l.x !== undefined) { const X = Math.round(this.px + l.x * this.z) + 0.5; g.moveTo(X, 0); g.lineTo(X, this.h); }
        if (l.y !== undefined) { const Y = Math.round(this.py + l.y * this.z) + 0.5; g.moveTo(0, Y); g.lineTo(this.w, Y); }
      }
      g.stroke();
    }
  }
  /** sample the composited colour at a document point */
  sample(x: number, y: number): string {
    const c = document.createElement('canvas'); c.width = c.height = 3;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    const base: M = [1, 0, 0, 1, -x + 1, -y + 1];
    renderDocTo(g, app.doc, base, 3, 3);
    const p = g.getImageData(1, 1, 1, 1).data;
    return '#' + [0, 1, 2].map(i => p[i].toString(16).padStart(2, '0')).join('');
  }
}
export { I, inv, ap, worldBoxOf };
