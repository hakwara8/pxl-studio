import JSZip from 'jszip';
import type { Doc } from './doc';
import { renderToCanvas } from './render';
import type { PNode } from './types';

export const PXL_VERSION = 1;
const rep = (k: string, v: any) => (k[0] === '_' ? undefined : v);
const blobOf = (c: HTMLCanvasElement, type = 'image/png', q?: number) =>
  new Promise<Blob>((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('toBlob failed'))), type, q));

/** .pxl = ZIP { manifest.json, document.json, assets/*.png, fonts/*, thumbnail.png } */
export async function saveProject(doc: Doc): Promise<Uint8Array> {
  const zip = new JSZip();
  const used = doc.usedAssets();
  const fontNames = new Set<string>();
  doc.all().forEach(n => n.text && fontNames.add(n.text.font));
  const fonts = [...doc.fonts.values()].filter(f => fontNames.has(f.name));
  zip.file('manifest.json', JSON.stringify({
    app: 'Naqsh', format: 'pxl', version: PXL_VERSION, saved: new Date().toISOString(),
    width: doc.w, height: doc.h, assets: used.size, fonts: fonts.map(f => f.name),
  }, null, 2));
  zip.file('document.json', JSON.stringify({
    name: doc.name, w: doc.w, h: doc.h, bg: doc.bg, bgOn: doc.bgOn, guides: doc.guides, root: doc.root,
    fonts: fonts.map(f => ({ name: f.name, file: `fonts/${encodeURIComponent(f.name)}.${f.ext}`, mime: f.mime, ext: f.ext })),
  }, rep));
  for (const id of used) {
    const a = doc.assets.get(id);
    if (a) zip.file(`assets/${id}.png`, await blobOf(a.canvas));
  }
  for (const f of fonts) zip.file(`fonts/${encodeURIComponent(f.name)}.${f.ext}`, f.data);
  try {
    const k = Math.min(1, 256 / Math.max(doc.w, doc.h));
    zip.file('thumbnail.png', await blobOf(renderToCanvas(doc, k)));
  } catch { /* thumbnail is optional */ }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

export interface Loaded {
  name: string; w: number; h: number; bg: string; bgOn: boolean; guides: { x: number[]; y: number[] };
  root: PNode[]; assets: Map<string, HTMLCanvasElement>; fonts: { name: string; data: ArrayBuffer; mime: string; ext: string }[];
}
export async function loadProject(buf: ArrayBuffer | Uint8Array): Promise<Loaded> {
  const zip = await JSZip.loadAsync(buf);
  const mf = zip.file('manifest.json'), dj = zip.file('document.json');
  if (!mf || !dj) throw new Error('ملف .pxl غير صالح');
  const man = JSON.parse(await mf.async('string'));
  if (man.format !== 'pxl') throw new Error('ملف .pxl غير صالح');
  if (man.version > PXL_VERSION) throw new Error('هذا الملف أنشئ بإصدار أحدث من البرنامج');
  const d = JSON.parse(await dj.async('string'));
  const assets = new Map<string, HTMLCanvasElement>();
  for (const name of Object.keys(zip.files)) {
    const m = name.match(/^assets\/(.+)\.png$/);
    if (!m) continue;
    const blob = new Blob([await zip.files[name].async('arraybuffer')], { type: 'image/png' });
    const bmp = await createImageBitmap(blob);
    const c = document.createElement('canvas');
    c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d')!.drawImage(bmp, 0, 0);
    assets.set(m[1], c);
  }
  const fonts: Loaded['fonts'] = [];
  for (const f of d.fonts || []) {
    const z = zip.file(f.file);
    if (z) fonts.push({ name: f.name, data: await z.async('arraybuffer'), mime: f.mime, ext: f.ext });
  }
  return { name: d.name || 'Untitled', w: d.w, h: d.h, bg: d.bg, bgOn: d.bgOn, guides: d.guides || { x: [], y: [] }, root: d.root, assets, fonts };
}
