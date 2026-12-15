import type { Csh, BezierPath } from '@yft-design/psd-lib';
import type { BN, Sub } from './types';
import { bn } from './geom';

/** One Photoshop custom shape converted to Naqsh path data (local coordinates 0..width/height). */
export interface CshShapeData {
  name: string;
  id: string;
  width: number;
  height: number;
  /** original bounding-box offset in the CSH file (0 when unavailable) */
  x: number;
  y: number;
  subs: Sub[];
}

export interface SkippedCshShape {
  name: string;
  reason: string;
}

export interface ParsedCsh {
  shapes: CshShapeData[];
  skipped: SkippedCshShape[];
  /** non-fatal notes (e.g. approximated boolean subpaths) */
  warnings: string[];
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Best-effort scan of the CSH header to recover each shape's original bounding-box
 * offset (x1, y1). The library's readCsh reads and discards these values, exposing
 * only width/height. Any parse problem simply yields zero offsets.
 */
function readOffsets(buffer: ArrayBuffer): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  try {
    const dv = new DataView(buffer);
    if (dv.byteLength < 12) return out;
    if (dv.getUint32(0) !== 0x63757368) return out; // 'cush'
    if (dv.getUint32(4) !== 2) return out;
    const count = dv.getUint32(8);
    let o = 12;
    for (let i = 0; i < count; i++) {
      if (o + 4 > dv.byteLength) break;
      const chars = dv.getUint32(o); o += 4 + chars * 2;
      while (o % 4) o++;
      if (o + 8 > dv.byteLength) break;
      if (dv.getUint32(o) !== 1) break;
      o += 4;
      const size = dv.getUint32(o); o += 4;
      const end = Math.min(dv.byteLength, o + size);
      if (o + 1 > dv.byteLength) break;
      const idLen = dv.getUint8(o);
      o += 1 + idLen;
      if (o + 16 > dv.byteLength) break;
      const y1 = dv.getUint32(o), x1 = dv.getUint32(o + 4), y2 = dv.getUint32(o + 8), x2 = dv.getUint32(o + 12);
      if (x2 >= x1 && y2 >= y1) out.push({ x: x1, y: y1 });
      else out.push({ x: 0, y: 0 });
      o = end;
    }
  } catch { /* offsets unavailable */ }
  return out;
}

/**
 * Convert one PSD/CSH Bezier path to a Naqsh subpath.
 *
 * `BezierKnot.points` is `[x0, y0, x1, y1, x2, y2]`:
 *   - (x0, y0) = preceding (incoming) control point
 *   - (x1, y1) = anchor point
 *   - (x2, y2) = leaving (outgoing) control point
 *
 * Naqsh stores the anchor position plus handles as offsets from the anchor.
 */
function convertPath(path: BezierPath): Sub | null {
  const knots = Array.isArray(path.knots) ? path.knots : [];
  const n: BN[] = [];
  for (const k of knots) {
    const p = k?.points;
    if (!Array.isArray(p) || p.length < 6 || !p.slice(0, 6).every(finite)) return null;
    const [x0, y0, x1, y1, x2, y2] = p;
    const node = bn(x1, y1, x0 - x1, y0 - y1, x2 - x1, y2 - y1);
    if (k.linked) node.sm = true;
    n.push(node);
  }
  if (n.length < 2) return null;
  return { closed: !path.open, n };
}

/**
 * Parse a Photoshop .csh (Custom Shapes) file with @yft-design/psd-lib.
 *
 * The library exposes `readCsh(buffer: ArrayBufferView, options?): Csh`.
 * `Csh.shapes` items are `LayerVectorMask & { name, id, width, height }` where
 * `paths` are `BezierPath[]` with knots in shape-local pixel coordinates
 * (already scaled by width/height by the library).
 *
 * Unsupported/malformed paths are skipped with a reason instead of failing the
 * whole file. Parser-level failures (wrong signature/version, unsupported vmsk
 * record) propagate to the caller as an Error.
 */
export async function parseCsh(buffer: ArrayBuffer, fallbackName = 'CSH'): Promise<ParsedCsh> {
  const { readCsh } = await import('@yft-design/psd-lib');
  const csh = readCsh(new Uint8Array(buffer)) as Csh;
  const offsets = readOffsets(buffer);
  const shapes: CshShapeData[] = [];
  const skipped: SkippedCshShape[] = [];
  const warnings: string[] = [];

  (csh.shapes || []).forEach((shape, i) => {
    const rawName = (shape.name || '').trim();
    const name = rawName || `${fallbackName} ${i + 1}`;
    const width = Number(shape.width), height = Number(shape.height);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      skipped.push({ name, reason: `invalid bounds (${shape.width}×${shape.height})` });
      return;
    }
    if (width * height > 1e6) {
      skipped.push({ name, reason: `implausible bounds (${width}×${height})` });
      return;
    }
    const paths = Array.isArray(shape.paths) ? shape.paths : [];
    const subs: Sub[] = [];
    let badPaths = 0;
    for (const p of paths) {
      const sub = convertPath(p);
      if (!sub) { badPaths++; continue; }
      subs.push(sub);
    }
    if (!subs.length) {
      skipped.push({ name, reason: paths.length ? 'no valid Bezier paths' : 'empty shape (no paths)' });
      return;
    }
    if (badPaths) {
      warnings.push(`"${name}": ${badPaths} invalid path(s) skipped`);
    }
    if (paths.some(p => p.operation && p.operation !== 'combine')) {
      warnings.push(`"${name}": compound boolean path operations are approximated as subpaths`);
    }
    const off = offsets[i] || { x: 0, y: 0 };
    shapes.push({ name, id: shape.id || `shape${i}`, width, height, x: off.x, y: off.y, subs });
  });

  return { shapes, skipped, warnings };
}
