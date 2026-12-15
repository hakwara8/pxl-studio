import type { PNode, Paint, StrokeS, ToolId } from './types';
import { Doc, solid, nonePaint, defStroke, deepClone } from './doc';
import { Emitter } from './util';
import type { Viewport } from './canvas';

export interface Sel2 { id: string; mask: Uint8Array; w: number; h: number }

export class App extends Emitter {
  doc = new Doc();
  vp!: Viewport;
  tool: ToolId = 'select';
  fill: Paint = solid('#1a9ad6');
  stroke: StrokeS = { ...defStroke(), paint: nonePaint(), width: 4 };
  txt = { font: 'Tahoma', size: 90, bold: false, italic: false, align: 'left' as 'left' | 'center' | 'right' };
  brush = {
    size: 28, hardness: 70, opacity: 100, color: '#111111', bg: '#ffffff', erase: false,
    tip: 'round', spacing: 8, angle: 0, roundness: 100, follow: false, scatter: 0, smooth: 0,
  };
  /** symmetry painting: mirror / radial copies around the artboard center */
  sym = { mode: 'off' as 'off' | 'h' | 'v' | 'hv' | 'radial', n: 6, mirror: false };
  wand = { tol: 32, contiguous: true };
  remove = { tol: 40, soft: 20, key: '#ffffff' };
  shape = { n: 5, inner: 0.45, r: 0 };
  snap = { on: true, grid: false, size: 20, guides: true };
  show = { grid: false, rulers: true, guides: true };
  clip: PNode[] | null = null;
  /** magic-wand selection (pixel mask in image coordinates) */
  pix: Sel2 | null = null;
  /** selected node indices while node-editing: key `${sub}:${idx}` */
  nodeSel = new Set<string>();
  editing: string | null = null; // text node being edited inline
  busy = false;

  setTool(t: ToolId) {
    if (this.tool === t) return;
    const old = this.tool;
    this.tool = t;
    this.emit('tool', t, old);
  }
  toast(msg: string, ms = 3200) { this.emit('toast', msg, ms); }
  /** structural change that should be recorded in undo history */
  commit() { this.doc.commit(); }
  /** copy / paste */
  copy() {
    if (!this.doc.sel.length) return false;
    this.clip = this.doc.exportNodes(this.doc.sel);
    try { localStorage.setItem('pxl.clip', JSON.stringify(this.clip, (k, v) => (k[0] === '_' ? undefined : v))); } catch { /* ignore */ }
    return true;
  }
  paste() {
    const src = this.clip;
    if (!src || !src.length) return false;
    // images reference assets by id — only valid in this session, so clipboard stays in-memory
    this.doc.importNodes(deepClone(src), 20);
    this.commit();
    return true;
  }
  /** apply fn to the style targets of the selection (or to defaults if nothing selected) */
  styleSel(fn: (n: PNode) => void) {
    const t = this.doc.styleTargets();
    t.forEach(fn);
    if (t.length) this.doc.changed();
  }
}
export const app = new App();
