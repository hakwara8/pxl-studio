import type { Doc } from './doc';
import type { PNode, Box } from './types';
import { renderToCanvas } from './render';
import { mkNode, defFilt } from './doc';
import { T } from './geom';

export type RasterFmt = 'png' | 'jpg' | 'webp';
export const MIME: Record<RasterFmt, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

export const toBlob = (c: HTMLCanvasElement, type = 'image/png', q?: number) =>
  new Promise<Blob>((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('export failed'))), type, q));

function flatten(c: HTMLCanvasElement, color: string) {
  const o = document.createElement('canvas');
  o.width = c.width; o.height = c.height;
  const g = o.getContext('2d')!;
  g.fillStyle = color; g.fillRect(0, 0, o.width, o.height);
  g.drawImage(c, 0, 0);
  return o;
}

export interface RasterOpts { fmt: RasterFmt; scale: number; quality: number; box?: Box; nodes?: PNode[]; jpgBg?: string; transparent?: boolean }
export async function exportRaster(doc: Doc, o: RasterOpts): Promise<Blob> {
  let c = renderToCanvas(doc, o.scale, { box: o.box, nodes: o.nodes, bg: o.transparent ? false : true });
  if (o.fmt === 'jpg') c = flatten(c, o.jpgBg || (doc.bgOn ? doc.bg : '#ffffff'));
  return toBlob(c, MIME[o.fmt], o.fmt === 'png' ? undefined : o.quality);
}

/** ICO with PNG-compressed entries */
export async function exportICO(doc: Doc, sizes = [16, 32, 48, 64, 128, 256]): Promise<Blob> {
  const src = renderToCanvas(doc, 1);
  const imgs: Uint8Array[] = [];
  for (const s of sizes) {
    const c = document.createElement('canvas');
    c.width = c.height = s;
    const g = c.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    const k = Math.min(s / src.width, s / src.height);
    g.drawImage(src, (s - src.width * k) / 2, (s - src.height * k) / 2, src.width * k, src.height * k);
    imgs.push(new Uint8Array(await (await toBlob(c)).arrayBuffer()));
  }
  const head = 6 + 16 * sizes.length;
  const total = head + imgs.reduce((a, b) => a + b.length, 0);
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint16(0, 0, true); dv.setUint16(2, 1, true); dv.setUint16(4, sizes.length, true);
  let off = head;
  sizes.forEach((s, i) => {
    const p = 6 + i * 16;
    out[p] = s >= 256 ? 0 : s; out[p + 1] = s >= 256 ? 0 : s; out[p + 2] = 0; out[p + 3] = 0;
    dv.setUint16(p + 4, 1, true); dv.setUint16(p + 6, 32, true);
    dv.setUint32(p + 8, imgs[i].length, true); dv.setUint32(p + 12, off, true);
    out.set(imgs[i], off); off += imgs[i].length;
  });
  return new Blob([out], { type: 'image/x-icon' });
}

export async function exportPDF(doc: Doc, scale = 2): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const c = renderToCanvas(doc, scale);
  const pdf = new jsPDF({ orientation: doc.w >= doc.h ? 'l' : 'p', unit: 'px', format: [doc.w, doc.h], hotfixes: ['px_scaling'], compress: true });
  pdf.addImage(c.toDataURL('image/png'), 'PNG', 0, 0, doc.w, doc.h, undefined, 'FAST');
  return pdf.output('blob');
}

const BM: Record<string, string> = { 'source-over': 'normal', multiply: 'multiply', screen: 'screen', overlay: 'overlay', darken: 'darken', lighten: 'lighten', 'color-dodge': 'color dodge', 'color-burn': 'color burn', 'hard-light': 'hard light', 'soft-light': 'soft light', difference: 'difference', exclusion: 'exclusion', hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity' };
const BMR = Object.fromEntries(Object.entries(BM).map(([k, v]) => [v, k]));

export async function exportPSD(doc: Doc): Promise<Blob> {
  const { writePsd } = await import('ag-psd');
  const children: any[] = [];
  for (const n of doc.root) {
    const b = doc.worldBox(n);
    const pad = 4 + (n.stroke?.width || 0);
    const box = { x: Math.floor(b.x - pad), y: Math.floor(b.y - pad), w: Math.ceil(b.w + pad * 2), h: Math.ceil(b.h + pad * 2) };
    if (box.w < 1 || box.h < 1 || box.w * box.h > 3e7) continue;
    const c = renderToCanvas(doc, 1, { bg: false, box, nodes: [{ ...n, opacity: 1, blend: 'source-over' } as PNode] });
    children.push({ name: n.name, left: box.x, top: box.y, canvas: c, opacity: n.opacity, hidden: !n.visible, blendMode: BM[n.blend] || 'normal' });
  }
  const buf = writePsd({ width: doc.w, height: doc.h, children, canvas: renderToCanvas(doc, 1) } as any);
  return new Blob([buf], { type: 'image/vnd.adobe.photoshop' });
}

export async function importPSD(doc: Doc, buf: ArrayBuffer): Promise<{ w: number; h: number; nodes: PNode[] }> {
  const { readPsd } = await import('ag-psd');
  const psd = readPsd(buf, { skipThumbnail: true, useImageData: false } as any);
  const conv = (l: any): PNode | null => {
    if (l.children) {
      const kids = l.children.map(conv).filter(Boolean) as PNode[];
      if (!kids.length) return null;
      const g = mkNode('group', l.name || 'Group', { kids, open: false });
      g.opacity = l.opacity ?? 1; g.visible = !l.hidden;
      return g;
    }
    if (!l.canvas || !l.canvas.width || !l.canvas.height) return null;
    const n = doc.mkImage(l.canvas, l.name || 'Layer');
    n.m = T(l.left || 0, l.top || 0);
    n.opacity = l.opacity ?? 1; n.visible = !l.hidden;
    n.blend = BMR[l.blendMode] || 'source-over';
    n.image!.flt = defFilt();
    return n;
  };
  const nodes = (psd.children || []).map(conv).filter(Boolean) as PNode[];
  if (!nodes.length && psd.canvas) { nodes.push(doc.mkImage(psd.canvas as HTMLCanvasElement, 'Image')); }
  return { w: psd.width, h: psd.height, nodes };
}

export async function fileToCanvas(f: Blob): Promise<HTMLCanvasElement> {
  let bmp: ImageBitmap | HTMLImageElement;
  try { bmp = await createImageBitmap(f, { imageOrientation: 'from-image' } as any); }
  catch {
    const u = URL.createObjectURL(f);
    try { const im = new Image(); im.src = u; await im.decode(); bmp = im; } finally { setTimeout(() => URL.revokeObjectURL(u), 5000); }
  }
  const w = (bmp as any).naturalWidth || bmp.width, h = (bmp as any).naturalHeight || bmp.height;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d')!.drawImage(bmp as any, 0, 0);
  return c;
}
