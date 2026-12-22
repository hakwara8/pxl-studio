import type { PNode, Paint, StrokeS, Fx, Filt, M, Box, Kind, Sub } from './types';
import { Emitter, uid } from './util';
import { I, mul, inv, T, shapeSubs, cloneSubs } from './geom';
import { invalidate, worldBoxOf, localBox, unionBox, aabbOf, boxCorners } from './layout';

export const solid = (c: string): Paint => ({ type: 'solid', color: c, stops: [{ o: 0, c: '#ffffff' }, { o: 1, c: '#ffd24a' }], angle: 90 });
export const nonePaint = (): Paint => ({ type: 'none', color: '#000000', stops: [{ o: 0, c: '#ffffff' }, { o: 1, c: '#ffd24a' }], angle: 90 });
export const defStroke = (): StrokeS => ({ paint: nonePaint(), width: 4, cap: 'butt', join: 'miter', dash: 0 });
export const defFx = (): Fx => ({ shadow: 0, shadowColor: '#000000', shadowX: 6, shadowY: 6, glow: 0, glowColor: '#00e5ff', extrude: 0, extrudeColor: '#6b1f4a', extrudeAngle: 45, emboss: 0, reflect: 0 });
export const defFilt = (): Filt => ({ b: 100, c: 100, s: 100, h: 0, bl: 0, gray: 0, sepia: 0, inv: 0 });
export const hasFx = (f: Fx) => !!(f.shadow || f.glow || f.extrude || f.emboss || f.reflect);

export function mkNode(type: PNode['type'], name: string, extra: Partial<PNode> = {}): PNode {
  return { id: uid(), type, name, visible: true, locked: false, m: [1, 0, 0, 1, 0, 0], opacity: 1, blend: 'source-over', fill: solid('#1a9ad6'), stroke: defStroke(), fx: defFx(), ...extra } as PNode;
}
export function mkShape(kind: Kind, w: number, h: number, extra: Partial<PNode> = {}): PNode {
  const names: Record<string, string> = { rect: 'Rectangle', ellipse: 'Ellipse', star: 'Star', path: 'Path' };
  return mkNode('shape', names[kind], { shape: { kind, w, h, r: 0, n: 5, inner: 0.45, subs: [] }, ...extra });
}
export function mkText(s: string, font: string, size: number, extra: Partial<PNode> = {}): PNode {
  return mkNode('text', s.slice(0, 20), { text: { s, font, size, bold: false, italic: false, align: 'left', lh: 1.25, ls: 0 }, fill: solid('#111111'), ...extra });
}

export interface Asset { id: string; canvas: HTMLCanvasElement }
export interface FontRec { name: string; data: ArrayBuffer; mime: string; ext: string }
export interface Entry { n: PNode; p: PNode | null; list: PNode[] }

const rep = (k: string, v: any) => (k[0] === '_' ? undefined : v);
export const deepClone = <T>(o: T): T => JSON.parse(JSON.stringify(o, rep));
function reId(n: PNode) { n.id = uid(); n.kids?.forEach(reId); }

export class Doc extends Emitter {
  w = 1080; h = 1350; bg = '#ffffff'; bgOn = true;
  root: PNode[] = [];
  assets = new Map<string, Asset>();
  fonts = new Map<string, FontRec>();
  guides = { x: [] as number[], y: [] as number[] };
  sel: string[] = [];
  name = 'Untitled';
  dirty = false;
  fileHandle: any = null;
  private idx: Map<string, Entry> | null = null;
  private hist: string[] = [];
  private hi = -1;
  private ac = 0;

  /* ---------- structure ---------- */
  touch() { this.idx = null; }
  private index() {
    if (this.idx) return this.idx;
    const m = new Map<string, Entry>();
    const walk = (list: PNode[], p: PNode | null) => list.forEach(n => { m.set(n.id, { n, p, list }); if (n.kids) walk(n.kids, n); });
    walk(this.root, null);
    return (this.idx = m);
  }
  find(id: string) { return this.index().get(id); }
  get(id: string) { return this.index().get(id)?.n; }
  all(): PNode[] { return [...this.index().values()].map(e => e.n); }
  selNodes(): PNode[] { return this.sel.map(id => this.get(id)).filter(Boolean) as PNode[]; }
  worldM(id: string): M {
    let e = this.find(id);
    if (!e) return I;
    let m = e.n.m;
    while (e.p) { m = mul(e.p.m, m); e = this.find(e.p.id)!; }
    return m;
  }
  parentWorld(id: string): M {
    const e = this.find(id);
    if (!e || !e.p) return I;
    return this.worldM(e.p.id);
  }
  worldBox(n: PNode): Box { return worldBoxOf(n, this.parentWorld(n.id)); }
  selBox(nodes = this.selNodes()): Box | null {
    let u: Box | null = null;
    for (const n of nodes) u = unionBox(u, this.worldBox(n));
    return u;
  }
  leaves(n: PNode): PNode[] { return n.type === 'group' ? n.kids!.flatMap(k => this.leaves(k)) : [n]; }
  /** apply world transform W to node whose original local matrix is m0 */
  applyWorld(n: PNode, W: M, m0: M) {
    const pw = this.parentWorld(n.id);
    n.m = mul(inv(pw), mul(W, mul(pw, m0)));
  }

  /* ---------- selection ---------- */
  select(ids: string[]) {
    const s = ids.filter(id => this.find(id));
    if (s.length === this.sel.length && s.every((x, i) => x === this.sel[i])) return;
    this.sel = s;
    this.emit('sel');
  }

  /* ---------- history ---------- */
  snapshot() { return JSON.stringify({ w: this.w, h: this.h, bg: this.bg, bgOn: this.bgOn, guides: this.guides, root: this.root }, rep); }
  private restore(s: string) {
    const o = JSON.parse(s);
    this.w = o.w; this.h = o.h; this.bg = o.bg; this.bgOn = o.bgOn; this.guides = o.guides; this.root = o.root;
    this.touch();
    this.sel = this.sel.filter(id => this.find(id));
    this.dirty = true;
    this.emit('commit'); this.emit('sel');
  }
  resetHistory() { this.hist = [this.snapshot()]; this.hi = 0; }
  changed() { this.touch(); this.emit('change'); }
  commit() {
    this.touch();
    const s = this.snapshot();
    if (s === this.hist[this.hi]) { this.emit('commit'); return; }
    this.hist = this.hist.slice(0, this.hi + 1);
    this.hist.push(s);
    if (this.hist.length > 120) this.hist.shift();
    this.hi = this.hist.length - 1;
    this.dirty = true;
    this.gc();
    this.emit('commit');
  }
  /** drop raster assets no longer referenced by the document or any history state */
  gc(force = false) {
    if (!force && this.assets.size < 6) return;
    const keep = new Set<string>();
    const re = /"asset":"([^"]+)"/g;
    for (const s of this.hist) { let m: RegExpExecArray | null; while ((m = re.exec(s))) keep.add(m[1]); }
    this.usedAssets().forEach(id => keep.add(id));
    for (const id of [...this.assets.keys()]) if (!keep.has(id)) this.assets.delete(id);
  }
  undo() { if (this.hi > 0) { this.hi--; this.restore(this.hist[this.hi]); } }
  redo() { if (this.hi < this.hist.length - 1) { this.hi++; this.restore(this.hist[this.hi]); } }
  get canUndo() { return this.hi > 0; }
  get canRedo() { return this.hi < this.hist.length - 1; }

  /** replace whole document */
  reset(w: number, h: number, bg = '#ffffff', bgOn = true, root: PNode[] = []) {
    this.w = w; this.h = h; this.bg = bg; this.bgOn = bgOn; this.root = root; this.sel = [];
    this.guides = { x: [], y: [] };
    this.touch(); this.resetHistory(); this.dirty = false; this.fileHandle = null;
    this.gc(true);
    this.emit('doc'); this.emit('sel');
  }

  /* ---------- assets ---------- */
  addAsset(c: HTMLCanvasElement): string {
    const id = 'a' + (++this.ac).toString(36) + Math.random().toString(36).slice(2, 5);
    this.assets.set(id, { id, canvas: c });
    return id;
  }
  /** copy-on-write clone for painting */
  cloneAsset(n: PNode): HTMLCanvasElement {
    const src = this.assets.get(n.image!.asset)!.canvas;
    const c = document.createElement('canvas');
    c.width = src.width; c.height = src.height;
    c.getContext('2d')!.drawImage(src, 0, 0);
    n.image!.asset = this.addAsset(c);
    return c;
  }
  mkImage(c: HTMLCanvasElement, name = 'Image', w = c.width, h = c.height): PNode {
    return mkNode('image', name, { image: { asset: this.addAsset(c), w, h, crop: [0, 0, 0, 0], flt: defFilt() } });
  }
  usedAssets(): Set<string> {
    const s = new Set<string>();
    this.all().forEach(n => n.image && s.add(n.image.asset));
    return s;
  }

  /* ---------- editing operations ---------- */
  add(n: PNode, o: { parent?: string; index?: number; select?: boolean } = {}) {
    const list = o.parent ? this.get(o.parent)!.kids! : this.root;
    if (o.index === undefined) list.push(n); else list.splice(o.index, 0, n);
    this.touch();
    if (o.select !== false) { this.sel = [n.id]; this.emit('sel'); }
    this.emit('change');
    return n;
  }
  remove(ids: string[]) {
    for (const id of ids) {
      const e = this.find(id);
      if (e) { e.list.splice(e.list.indexOf(e.n), 1); this.touch(); }
    }
    this.sel = this.sel.filter(id => this.find(id));
    this.emit('sel'); this.emit('change');
  }
  /** order ids by z (bottom → top) within the document */
  ordered(ids: string[]): PNode[] {
    const order = new Map<string, number>();
    let c = 0;
    const walk = (l: PNode[]) => l.forEach(n => { order.set(n.id, c++); if (n.kids) walk(n.kids); });
    walk(this.root);
    return ids.map(i => this.get(i)!).filter(Boolean).sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  }
  /** keep only top-most selected nodes (drop descendants of selected groups) */
  topmost(ids: string[]): PNode[] {
    const set = new Set(ids);
    return this.ordered(ids).filter(n => { let e = this.find(n.id)!; while (e.p) { if (set.has(e.p.id)) return false; e = this.find(e.p.id)!; } return true; });
  }
  duplicate(ids: string[], off = 20): string[] {
    const out: string[] = [];
    for (const n of this.topmost(ids)) {
      const e = this.find(n.id)!;
      const c = deepClone(n);
      reId(c);
      c.name = n.name + ' copy';
      if (off) c.m = mul(T(off, off), c.m);
      e.list.splice(e.list.indexOf(n) + 1, 0, c);
      this.touch();
      out.push(c.id);
    }
    this.sel = out; this.emit('sel'); this.emit('change');
    return out;
  }
  group(ids: string[]): string | null {
    const ns = this.topmost(ids);
    if (!ns.length) return null;
    const first = this.find(ns[0].id)!;
    const same = ns.filter(n => this.find(n.id)!.list === first.list);
    const g = mkNode('group', 'Group', { kids: [], open: true });
    const idx = first.list.indexOf(same[same.length - 1]);
    for (const n of same) { const e = this.find(n.id)!; e.list.splice(e.list.indexOf(n), 1); this.touch(); }
    g.kids = same;
    first.list.splice(Math.min(idx - same.length + 1, first.list.length), 0, g);
    this.touch();
    this.sel = [g.id]; this.emit('sel'); this.emit('change');
    return g.id;
  }
  ungroup(ids: string[]) {
    const out: string[] = [];
    for (const n of this.ordered(ids)) {
      if (n.type !== 'group') { out.push(n.id); continue; }
      const e = this.find(n.id)!;
      const at = e.list.indexOf(n);
      n.kids!.forEach(k => { k.m = mul(n.m, k.m); k.opacity *= n.opacity; out.push(k.id); });
      e.list.splice(at, 1, ...n.kids!);
      this.touch();
    }
    this.sel = out; this.emit('sel'); this.emit('change');
  }
  arrange(ids: string[], mode: 'front' | 'back' | 'up' | 'down') {
    const ns = this.topmost(ids);
    const seq = mode === 'front' || mode === 'down' ? ns : [...ns].reverse();
    for (const n of mode === 'front' || mode === 'up' ? ns : [...ns].reverse()) {
      const e = this.find(n.id)!, i = e.list.indexOf(n);
      e.list.splice(i, 1);
      let j = mode === 'front' ? e.list.length : mode === 'back' ? 0 : mode === 'up' ? Math.min(e.list.length, i + 1) : Math.max(0, i - 1);
      e.list.splice(j, 0, n);
    }
    void seq;
    this.touch(); this.emit('change');
  }
  /** move node `id` relative to `target` (before/after/inside group) */
  moveTo(id: string, target: string, where: 'before' | 'after' | 'inside') {
    const e = this.find(id), t = this.find(target);
    if (!e || !t || id === target) return;
    // refuse to drop a node inside its own subtree
    let q: Entry | undefined = t;
    while (q) { if (q.n.id === id) return; q = q.p ? this.find(q.p.id) : undefined; }
    const W = this.worldM(id);
    e.list.splice(e.list.indexOf(e.n), 1);
    this.touch();
    let list: PNode[], at: number, pw: M;
    if (where === 'inside' && t.n.type === 'group') { list = t.n.kids!; at = list.length; pw = this.worldM(t.n.id); }
    else { list = t.list; at = list.indexOf(t.n) + (where === 'after' ? 1 : 0); pw = t.p ? this.worldM(t.p.id) : I; }
    list.splice(at, 0, e.n);
    e.n.m = mul(inv(pw), W);
    this.touch(); this.emit('change');
  }
  align(mode: 'l' | 'cx' | 'r' | 't' | 'cy' | 'b') {
    const ns = this.topmost(this.sel);
    if (!ns.length) return;
    const frame: Box = ns.length === 1 ? { x: 0, y: 0, w: this.w, h: this.h } : this.selBox(ns)!;
    for (const n of ns) {
      const b = this.worldBox(n);
      let dx = 0, dy = 0;
      if (mode === 'l') dx = frame.x - b.x;
      if (mode === 'cx') dx = frame.x + frame.w / 2 - (b.x + b.w / 2);
      if (mode === 'r') dx = frame.x + frame.w - (b.x + b.w);
      if (mode === 't') dy = frame.y - b.y;
      if (mode === 'cy') dy = frame.y + frame.h / 2 - (b.y + b.h / 2);
      if (mode === 'b') dy = frame.y + frame.h - (b.y + b.h);
      this.applyWorld(n, T(dx, dy), n.m);
    }
    this.commit();
  }
  distribute(axis: 'h' | 'v') {
    const ns = this.topmost(this.sel);
    if (ns.length < 3) return;
    const items = ns.map(n => ({ n, b: this.worldBox(n) })).sort((a, b) => (axis === 'h' ? a.b.x - b.b.x : a.b.y - b.b.y));
    const first = items[0].b, last = items[items.length - 1].b;
    const total = items.reduce((s, i) => s + (axis === 'h' ? i.b.w : i.b.h), 0);
    const span = axis === 'h' ? last.x + last.w - first.x : last.y + last.h - first.y;
    const gap = (span - total) / (items.length - 1);
    let pos = axis === 'h' ? first.x : first.y;
    for (const it of items) {
      const d = pos - (axis === 'h' ? it.b.x : it.b.y);
      this.applyWorld(it.n, axis === 'h' ? T(d, 0) : T(0, d), it.n.m);
      pos += (axis === 'h' ? it.b.w : it.b.h) + gap;
    }
    this.commit();
  }
  toPath(ids: string[]): number {
    let c = 0;
    for (const n of ids.map(i => this.get(i)).filter(Boolean) as PNode[]) {
      for (const l of this.leaves(n)) {
        if (l.type === 'shape' && l.shape!.kind !== 'path') {
          l.shape = { ...l.shape!, kind: 'path', subs: cloneSubs(shapeSubs(l.shape!)) };
          invalidate(l); c++;
        }
      }
    }
    this.changed();
    return c;
  }
  makeMask(ids: string[]) {
    const ns = this.ordered(ids);
    if (ns.length < 2) return false;
    const gid = this.group(ids);
    if (!gid) return false;
    const g = this.get(gid)!;
    g.mask = true; g.name = 'Clip group';
    this.changed();
    return true;
  }
  releaseMask(ids: string[]) {
    for (const n of ids.map(i => this.get(i)).filter(Boolean) as PNode[]) if (n.type === 'group') n.mask = false;
    this.changed();
  }
  flip(axis: 'h' | 'v') {
    const ns = this.topmost(this.sel).filter(n => !n.locked && n.visible);
    const b = this.selBox(ns);
    if (!b || !ns.length) return;
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const F: M = axis === 'h' ? [-1, 0, 0, 1, 2 * cx, 0] : [1, 0, 0, -1, 0, 2 * cy];
    ns.forEach(n => this.applyWorld(n, F, n.m));
    this.commit();
  }
  rotateSel(deg: number) {
    const ns = this.topmost(this.sel).filter(n => !n.locked && n.visible);
    const b = this.selBox(ns);
    if (!b || !ns.length) return;
    const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const Rm: M = [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy];
    ns.forEach(n => this.applyWorld(n, Rm, n.m));
    this.commit();
  }
  rotate90CW() { this.rotateSel(90); }
  rotate90CCW() { this.rotateSel(-90); }
  rotate180() { this.rotateSel(180); }
  /** nodes to pasteboard form (world matrices baked) */
  exportNodes(ids: string[]): PNode[] {
    return this.topmost(ids).map(n => { const c = deepClone(n); c.m = this.worldM(n.id); return c; });
  }
  importNodes(nodes: PNode[], off = 20): string[] {
    const ids: string[] = [];
    for (const n of nodes) {
      const c = deepClone(n); reId(c);
      c.m = mul(T(off, off), c.m);
      this.root.push(c); ids.push(c.id);
    }
    this.touch();
    this.sel = ids; this.emit('sel'); this.emit('change');
    return ids;
  }
  /** descendant shapes/text for style changes */
  styleTargets(ns = this.selNodes()): PNode[] { return ns.flatMap(n => this.leaves(n)).filter(n => n.type === 'shape' || n.type === 'text'); }
  /** bounding box of everything (visible) */
  contentBox(): Box | null {
    let u: Box | null = null;
    for (const n of this.root) if (n.visible) u = unionBox(u, this.worldBox(n));
    return u;
  }
}
export type { Sub };
export { localBox, aabbOf, boxCorners };
