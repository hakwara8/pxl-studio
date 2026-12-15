import type { Abr, Brush } from '@yft-design/psd-lib';
import type { AbrImportMode } from './settings';

export interface ParseAbrOptions {
  /** how computed (synthetic) brushes are imported: elliptical mask, plain circle, or skipped */
  computedMode?: AbrImportMode;
}

/** A Photoshop brush converted to the data Naqsh needs to build a brush tip. */
export interface AbrTipData {
  name: string;
  group?: string[];
  /** 8-bit grayscale alpha mask (w*h) of a sampled or synthesized brush */
  alpha?: Uint8Array;
  width?: number;
  height?: number;
  /** 0..100 — hardness of computed brushes (also baked into the synthesized mask) */
  hardness: number;
  /** spacing as a percentage of the tip diameter (1..200) */
  spacing: number;
  /** degrees, 0..360 */
  angle: number;
  /** percentage, 5..100 */
  roundness: number;
  /** tip diameter in pixels */
  size: number;
  /**
   * true when the mask already contains the brush angle/ellipse shape (computed
   * brushes). Stamping must not apply angle/roundness a second time.
   */
  baked?: boolean;
}

export interface SkippedAbrBrush {
  name: string;
  reason: string;
}

export interface ParsedAbr {
  tips: AbrTipData[];
  skipped: SkippedAbrBrush[];
}

export interface ComputedTipParams {
  /** diameter in pixels (w = h = ceil(diameterPx)) */
  diameterPx: number;
  /** hardness percentage, 0..100 */
  hardnessPct: number;
  /** rotation in degrees */
  angleDeg: number;
  /** roundness percentage, 5..100 (100 = circle, 5 = very flat ellipse) */
  roundnessPct: number;
}

export interface SynthesizedTip {
  /** 8-bit grayscale alpha mask, length w*h */
  alpha: Uint8Array;
  w: number;
  h: number;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** Keep synthesized masks memory-safe; larger brushes keep their size metadata and the mask is downsampled on save. */
const MAX_COMPUTED_MASK = 1024;

/**
 * Synthesize an elliptical Photoshop "computed" brush tip.
 *
 * - diameterPx -> mask size (w = h = ceil(diameterPx), capped for safety)
 * - roundnessPct -> minor/major axis ratio (a = R, b = R * roundness/100)
 * - angleDeg -> rotates the ellipse in screen space (clockwise, y down)
 * - hardnessPct -> normalized core radius; 100% gives a hard antialiased-free edge,
 *   lower values fade from the core to 0 at the ellipse boundary using smoothstep.
 */
export function synthesizeComputedTip(params: ComputedTipParams): SynthesizedTip {
  const diameter = clamp(Math.ceil(num(params.diameterPx, 1)), 1, MAX_COMPUTED_MASK);
  const hardness = clamp(num(params.hardnessPct, 50), 0, 100) / 100;
  const ratio = clamp(num(params.roundnessPct, 100), 5, 100) / 100;
  const angle = (num(params.angleDeg, 0) * Math.PI) / 180;
  const w = diameter, h = diameter;
  const alpha = new Uint8Array(w * h);
  const c = diameter / 2;
  const a = Math.max(0.5, c);
  const b = Math.max(0.5, c * ratio);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const hard = hardness >= 0.999;

  for (let y = 0; y < h; y++) {
    const dy = y + 0.5 - c;
    for (let x = 0; x < w; x++) {
      const dx = x + 0.5 - c;
      // rotate pixel into ellipse-aligned space (positive angle = clockwise on screen)
      const ex = dx * cos + dy * sin;
      const ey = -dx * sin + dy * cos;
      const d = Math.hypot(ex / a, ey / b);
      let v: number;
      if (d >= 1) v = 0;
      else if (hard || d <= hardness) v = 255;
      else {
        const t = (d - hardness) / (1 - hardness);
        // smoothstep falloff from the solid core to 0 at the ellipse edge
        const s = t * t * (3 - 2 * t);
        v = Math.round(255 * (1 - s));
      }
      alpha[y * w + x] = v;
    }
  }
  return { alpha, w, h };
}

function normAngle(a: number): number {
  const r = Math.round(a % 360);
  return r < 0 ? r + 360 : r;
}

function spacingPct(shape: Brush['shape'], brush: Brush): number {
  // spacingOn === false means Photoshop stamps continuously (effectively 1%)
  if (shape.spacingOn === false) return 1;
  const raw = typeof shape.spacing === 'number' ? shape.spacing : brush.spacing;
  return clamp(Math.round(num(raw, 0.25) * 100), 1, 200);
}

/**
 * Parse a Photoshop .abr file with @yft-design/psd-lib.
 *
 * The library exposes `readAbr(buffer: ArrayBufferView, options?): Abr` from its
 * package root. It requires an ArrayBufferView (e.g. Uint8Array), NOT a raw
 * ArrayBuffer, because it reads `buffer.byteOffset` / `buffer.byteLength`.
 *
 * `Abr` contains:
 *   - brushes: Brush[]  — presets (name, shape, spacing, group, ...)
 *   - samples: SampleInfo[] — decoded bitmaps: { id, bounds: {x,y,w,h}, alpha: Uint8Array }
 *   - patterns: PatternInfo[]
 *
 * For a sampled brush, `brush.shape.sampledData` is the id of its entry in `samples`.
 */
export async function parseAbr(buffer: ArrayBuffer, fallbackName = 'ABR', options: ParseAbrOptions = {}): Promise<ParsedAbr> {
  const { readAbr } = await import('@yft-design/psd-lib');
  const abr = readAbr(new Uint8Array(buffer)) as Abr;
  const samples = new Map(abr.samples.map(s => [s.id, s]));
  const tips: AbrTipData[] = [];
  const skipped: SkippedAbrBrush[] = [];

  abr.brushes.forEach((brush, i) => {
    const shape = brush.shape;
    const shapeName = shape.type === 'sampled' ? shape.name : '';
    const baseName = (brush.name || shapeName || '').trim();
    const name = baseName || `${fallbackName} ${i + 1}`;
    const common = {
      name,
      group: brush.group,
      angle: normAngle(num(shape.angle, 0)),
      roundness: shape.type === 'computed' || shape.type === 'sampled'
        ? clamp(Math.round(num(shape.roundness, 1) * 100), 5, 100)
        : 100,
      spacing: spacingPct(shape, brush),
      size: Math.max(1, Math.round(num(shape.size, 1))),
    };

    if (shape.type === 'sampled') {
      const sample = samples.get(shape.sampledData);
      if (!sample) { skipped.push({ name, reason: 'missing sampled bitmap' }); return; }
      const { w, h } = sample.bounds;
      if (w <= 0 || h <= 0 || sample.alpha.length < w * h) {
        skipped.push({ name, reason: 'invalid bitmap bounds' });
        return;
      }
      const alpha = sample.alpha.subarray(0, w * h);
      let nonEmpty = false;
      for (let k = 0; k < alpha.length; k++) if (alpha[k]) { nonEmpty = true; break; }
      if (!nonEmpty) { skipped.push({ name, reason: 'empty bitmap' }); return; }
      tips.push({ ...common, alpha, width: w, height: h, hardness: 100 });
      return;
    }

    if (shape.type === 'computed') {
      const mode = options.computedMode ?? 'ellipse';
      if (mode === 'skip') {
        skipped.push({ name, reason: 'computed brush skipped by import settings' });
        return;
      }
      // Computed brushes have no bitmap; synthesize an elliptical tip from diameter,
      // hardness, angle and roundness, preserving the falloff curve instead of a plain circle.
      const hardnessPct = clamp(Math.round(num(shape.hardness, 0.5) * 100), 0, 100);
      const roundnessPct = mode === 'circle' ? 100 : common.roundness;
      const angleDeg = mode === 'circle' ? 0 : common.angle;
      const tip = synthesizeComputedTip({
        diameterPx: common.size,
        hardnessPct,
        angleDeg,
        roundnessPct,
      });
      tips.push({
        ...common,
        angle: angleDeg,
        roundness: roundnessPct,
        alpha: tip.alpha,
        width: tip.w,
        height: tip.h,
        hardness: hardnessPct,
        baked: true,
      });
      return;
    }

    // 'tips' / 'dynamic' brushes rely on Photoshop's physics / erodible-tip engine and have no bitmap.
    skipped.push({ name, reason: `no bitmap (${shape.type} brush)` });
  });

  return { tips, skipped };
}
