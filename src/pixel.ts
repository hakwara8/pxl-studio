import type { Filt } from './types';

const clamp8 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);
export const defaultFilt = (f: Filt) => f.b === 100 && f.c === 100 && f.s === 100 && f.h === 0 && f.bl === 0 && !f.gray && !f.sepia && !f.inv;
export const filterStr = (f: Filt) =>
  defaultFilt(f) ? '' :
  `brightness(${f.b}%) contrast(${f.c}%) saturate(${f.s}%) hue-rotate(${f.h}deg) grayscale(${f.gray}%) sepia(${f.sepia}%) invert(${f.inv}%) blur(${f.bl}px)`;
export const supportsCtxFilter = (() => {
  try { return 'filter' in CanvasRenderingContext2D.prototype && typeof document.createElement('canvas').getContext('2d')!.filter === 'string'; } catch { return false; }
})();

/** CPU fallback for ctx.filter (WebKit / WKWebView) */
export function cpuFilter(src: HTMLCanvasElement | ImageBitmap, f: Filt, scale = 1): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  const g = c.getContext('2d')!;
  g.drawImage(src, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height), a = d.data;
  const br = f.b / 100, co = f.c / 100, sa = f.s / 100, gr = f.gray / 100, se = f.sepia / 100, iv = f.inv / 100;
  const hr = (f.h * Math.PI) / 180, cs = Math.cos(hr), sn = Math.sin(hr);
  const hm = [
    0.213 + cs * 0.787 - sn * 0.213, 0.715 - cs * 0.715 - sn * 0.715, 0.072 - cs * 0.072 + sn * 0.928,
    0.213 - cs * 0.213 + sn * 0.143, 0.715 + cs * 0.285 + sn * 0.140, 0.072 - cs * 0.072 - sn * 0.283,
    0.213 - cs * 0.213 - sn * 0.787, 0.715 - cs * 0.715 + sn * 0.715, 0.072 + cs * 0.928 + sn * 0.072,
  ];
  for (let i = 0; i < a.length; i += 4) {
    let r = a[i], gg = a[i + 1], b = a[i + 2];
    r *= br; gg *= br; b *= br;
    r = (r - 128) * co + 128; gg = (gg - 128) * co + 128; b = (b - 128) * co + 128;
    if (sa !== 1) { const l = 0.2126 * r + 0.7152 * gg + 0.0722 * b; r = l + (r - l) * sa; gg = l + (gg - l) * sa; b = l + (b - l) * sa; }
    if (f.h) { const nr = hm[0] * r + hm[1] * gg + hm[2] * b, ng = hm[3] * r + hm[4] * gg + hm[5] * b, nb = hm[6] * r + hm[7] * gg + hm[8] * b; r = nr; gg = ng; b = nb; }
    if (gr) { const l = 0.2126 * r + 0.7152 * gg + 0.0722 * b; r += (l - r) * gr; gg += (l - gg) * gr; b += (l - b) * gr; }
    if (se) {
      const nr = 0.393 * r + 0.769 * gg + 0.189 * b, ng = 0.349 * r + 0.686 * gg + 0.168 * b, nb = 0.272 * r + 0.534 * gg + 0.131 * b;
      r += (nr - r) * se; gg += (ng - gg) * se; b += (nb - b) * se;
    }
    if (iv) { r += (255 - 2 * r) * iv; gg += (255 - 2 * gg) * iv; b += (255 - 2 * b) * iv; }
    a[i] = clamp8(r); a[i + 1] = clamp8(gg); a[i + 2] = clamp8(b);
  }
  g.putImageData(d, 0, 0);
  if (f.bl > 0) boxBlur(c, Math.max(1, Math.round(f.bl * scale)));
  return c;
}

export function boxBlur(c: HTMLCanvasElement, r: number) {
  const g = c.getContext('2d')!, w = c.width, h = c.height, d = g.getImageData(0, 0, w, h), s = d.data;
  const tmp = new Uint8ClampedArray(s.length);
  const pass = (from: Uint8ClampedArray, to: Uint8ClampedArray, horiz: boolean) => {
    const len = horiz ? w : h, lines = horiz ? h : w, st = horiz ? 4 : w * 4, ls = horiz ? w * 4 : 4, win = r * 2 + 1;
    for (let l = 0; l < lines; l++) {
      for (let ch = 0; ch < 4; ch++) {
        const base = l * ls + ch;
        let sum = 0;
        for (let k = -r; k <= r; k++) sum += from[base + Math.min(len - 1, Math.max(0, k)) * st];
        for (let i = 0; i < len; i++) {
          to[base + i * st] = sum / win;
          sum += from[base + Math.min(len - 1, i + r + 1) * st] - from[base + Math.max(0, i - r) * st];
        }
      }
    }
  };
  for (let k = 0; k < 2; k++) { pass(s, tmp, true); pass(tmp, s, false); }
  g.putImageData(d, 0, 0);
}

/* ---------------- colour removal / selection ---------------- */
export interface RemoveOpts {
  mode: 'bg' | 'green' | 'color' | 'key';
  tol: number; soft: number; contiguous: boolean;
  seed?: [number, number]; key?: [number, number, number];
}
function flood(a: Uint8ClampedArray, w: number, h: number, seeds: number[], key: number[], lim: number) {
  const n = w * h, mask = new Uint8Array(n), stack = new Int32Array(n);
  let sp = 0;
  const dist = (i: number) => Math.hypot(a[i] - key[0], a[i + 1] - key[1], a[i + 2] - key[2]);
  for (const p of seeds) if (!mask[p]) { mask[p] = 1; stack[sp++] = p; }
  while (sp) {
    const p = stack[--sp], x = p % w, y = (p / w) | 0;
    if (x + 1 < w) { const q = p + 1; if (!mask[q] && dist(q * 4) <= lim) { mask[q] = 1; stack[sp++] = q; } }
    if (x > 0) { const q = p - 1; if (!mask[q] && dist(q * 4) <= lim) { mask[q] = 1; stack[sp++] = q; } }
    if (y + 1 < h) { const q = p + w; if (!mask[q] && dist(q * 4) <= lim) { mask[q] = 1; stack[sp++] = q; } }
    if (y > 0) { const q = p - w; if (!mask[q] && dist(q * 4) <= lim) { mask[q] = 1; stack[sp++] = q; } }
  }
  return mask;
}

export function removeColor(c: HTMLCanvasElement, o: RemoveOpts): [number, number, number] {
  const g = c.getContext('2d', { willReadFrequently: true })!, w = c.width, h = c.height, n = w * h;
  const d = g.getImageData(0, 0, w, h), a = d.data;
  let key: number[] = o.key || [0, 255, 0], seeds: number[] = [], cont = o.contiguous;
  if (o.mode === 'bg') {
    seeds = [0, w - 1, n - w, n - 1];
    key = [0, 1, 2].map(k => seeds.reduce((s, p) => s + a[p * 4 + k], 0) / 4);
    cont = true;
  } else if (o.mode === 'key') {
    key = o.key || key;
    cont = false; // a chosen color is removed everywhere, not only from connected areas
  } else if (o.mode === 'color') {
    const [sx, sy] = o.seed || [0, 0];
    const p = Math.min(h - 1, Math.max(0, sy)) * w + Math.min(w - 1, Math.max(0, sx));
    seeds = [p];
    key = [a[p * 4], a[p * 4 + 1], a[p * 4 + 2]];
  }
  const dist = (i: number) => Math.hypot(a[i] - key[0], a[i + 1] - key[1], a[i + 2] - key[2]);
  const mask = cont && o.mode !== 'green' ? flood(a, w, h, seeds, key, o.tol + o.soft) : null;
  const k0 = Math.max(5, 70 - o.tol * 0.6), z = Math.max(1, o.soft * 0.4);
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    if (mask && !mask[p]) continue;
    let al: number;
    if (o.mode === 'green') {
      const k = a[i + 1] - Math.max(a[i], a[i + 2]);
      al = k >= k0 ? 0 : k <= k0 - z ? 1 : (k0 - k) / z;
      if (al > 0 && k > 0) a[i + 1] = Math.max(a[i], a[i + 2]); // spill suppression
    } else {
      const dd = dist(i);
      al = dd <= o.tol ? 0 : dd >= o.tol + o.soft ? 1 : (dd - o.tol) / o.soft;
    }
    if (al < 1) a[i + 3] *= al;
  }
  g.putImageData(d, 0, 0);
  return key as [number, number, number];
}

/** Magic wand: returns a 0/1 mask (w*h) of pixels similar to the seed */
export function wandMask(c: HTMLCanvasElement, sx: number, sy: number, tol: number, contiguous: boolean): Uint8Array {
  const g = c.getContext('2d', { willReadFrequently: true })!, w = c.width, h = c.height;
  const a = g.getImageData(0, 0, w, h).data;
  const p = sy * w + sx, key = [a[p * 4], a[p * 4 + 1], a[p * 4 + 2]];
  if (contiguous) return flood(a, w, h, [p], key, tol);
  const m = new Uint8Array(w * h);
  for (let i = 0; i < m.length; i++) m[i] = Math.hypot(a[i * 4] - key[0], a[i * 4 + 1] - key[1], a[i * 4 + 2] - key[2]) <= tol ? 1 : 0;
  return m;
}
/** Convert a selection mask to a canvas (opaque where selected) */
export function maskToCanvas(m: Uint8Array, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d')!, d = g.createImageData(w, h);
  for (let i = 0; i < m.length; i++) if (m[i]) { d.data[i * 4 + 3] = 255; d.data[i * 4] = 26; d.data[i * 4 + 1] = 154; d.data[i * 4 + 2] = 214; }
  g.putImageData(d, 0, 0);
  return c;
}
export function deleteMasked(c: HTMLCanvasElement, m: Uint8Array) {
  const g = c.getContext('2d', { willReadFrequently: true })!, d = g.getImageData(0, 0, c.width, c.height);
  for (let i = 0; i < m.length; i++) if (m[i]) d.data[i * 4 + 3] = 0;
  g.putImageData(d, 0, 0);
}
export function autoCropAlpha(c: HTMLCanvasElement): { x: number; y: number; w: number; h: number } | null {
  const g = c.getContext('2d', { willReadFrequently: true })!, w = c.width, h = c.height, a = g.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (a[(y * w + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
