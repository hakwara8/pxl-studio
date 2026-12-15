export type M = [number, number, number, number, number, number];
export type Kind = 'rect' | 'ellipse' | 'star' | 'path';
export interface Stop { o: number; c: string }
export interface Paint { type: 'none' | 'solid' | 'linear' | 'radial'; color: string; stops: Stop[]; angle: number }
export interface StrokeS { paint: Paint; width: number; cap: 'butt' | 'round' | 'square'; join: 'miter' | 'round' | 'bevel'; dash: number }
/** node: x,y position; ix,iy = in-handle offset; ox,oy = out-handle offset; sm = smooth */
export interface BN { x: number; y: number; ix: number; iy: number; ox: number; oy: number; sm?: boolean }
export interface Sub { closed: boolean; n: BN[] }
export interface Fx {
  shadow: number; shadowColor: string; shadowX: number; shadowY: number;
  glow: number; glowColor: string;
  extrude: number; extrudeColor: string; extrudeAngle: number;
  emboss: number; reflect: number;
}
export interface ShapeD { kind: Kind; w: number; h: number; r: number; n: number; inner: number; subs: Sub[] }
export interface TextD { s: string; font: string; size: number; bold: boolean; italic: boolean; align: 'left' | 'center' | 'right'; lh: number; ls: number }
export interface Filt { b: number; c: number; s: number; h: number; bl: number; gray: number; sepia: number; inv: number }
export interface ImageD { asset: string; w: number; h: number; crop: [number, number, number, number]; flt: Filt }
export interface PNode {
  id: string; type: 'shape' | 'text' | 'image' | 'group'; name: string;
  visible: boolean; locked: boolean; open?: boolean;
  m: M; opacity: number; blend: string;
  fill: Paint; stroke: StrokeS; fx: Fx;
  shape?: ShapeD; text?: TextD; image?: ImageD;
  kids?: PNode[]; mask?: boolean;
  [k: string]: any; // runtime caches start with "_" and are never serialized
}
export interface Box { x: number; y: number; w: number; h: number }
export type ToolId = 'select' | 'node' | 'pen' | 'rect' | 'ellipse' | 'star' | 'line' | 'text' | 'brush' | 'eraser' | 'wand' | 'picker' | 'hand' | 'zoom';
