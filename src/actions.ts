import type { PNode, M } from './types';
import { app } from './app';
import { mkNode, defFilt } from './doc';
import { T, S, mul, I } from './geom';
import { importSVG, exportSVG } from './svgio';
import { importEPS } from './epsio';
import { importCshFile } from './shapelib';
import { saveProject, loadProject } from './pxl';
import { exportRaster, exportICO, exportPDF, exportPSD, importPSD, fileToCanvas, type RasterFmt } from './rasterio';
import { saveFile, pickFiles, extOf, baseName, F, type Filter } from './fileio';
import { registerFont, restoreFonts } from './fonts';
import { removeColor, autoCropAlpha } from './pixel';
import { localBox } from './layout';
import { renderToCanvas } from './render';

const doc = () => app.doc;
const fit = () => requestAnimationFrame(() => app.vp.fit());
const IMG = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'jfif', 'ico'];
export const ACCEPT = '.pxl,.svg,.eps,.ps,.csh,.psd,.png,.jpg,.jpeg,.webp,.gif,.bmp,.avif,.ico,image/*';

const confirmDiscard = () => !doc().dirty || confirm('هناك تغييرات غير محفوظة. هل تريد المتابعة بدونها؟');

/* ---------------------------- document ---------------------------- */
export function newDocument(w: number, h: number, bg = '#ffffff', bgOn = true, name = 'Untitled') {
  if (!confirmDiscard()) return false;
  doc().reset(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)), bg, bgOn);
  doc().name = name;
  app.emit('docname');
  fit();
  return true;
}
export function resizeArtboard(w: number, h: number) {
  const d = doc();
  d.w = Math.max(1, Math.round(w)); d.h = Math.max(1, Math.round(h));
  d.commit();
  app.vp.invalidate();
  app.emit('doc');
}

/* ---------------------------- open / import ---------------------------- */
async function applyProject(buf: ArrayBuffer | Uint8Array, handle?: any, name?: string) {
  const L = await loadProject(buf);
  const d = doc();
  for (const [id, c] of L.assets) d.assets.set(id, { id, canvas: c });
  for (const f of L.fonts) d.fonts.set(f.name, f);
  d.reset(L.w, L.h, L.bg, L.bgOn, L.root);
  d.guides = L.guides;
  d.name = name || L.name;
  d.fileHandle = handle || null;
  d.touch();
  d.resetHistory();
  await restoreFonts(d);
  app.emit('docname');
  fit();
}

function placeImported(nodes: PNode[], w: number, h: number, fitFrac = 0.8) {
  const d = doc();
  const k = Math.min(1, (d.w * fitFrac) / Math.max(1, w), (d.h * fitFrac) / Math.max(1, h));
  const g = mkNode('group', 'Imported', { kids: nodes, open: false });
  g.m = mul(T((d.w - w * k) / 2, (d.h - h * k) / 2), S(k, k));
  d.add(g);
  d.commit();
}

export async function openFile(f: File, mode: 'open' | 'import' = 'open', handle?: any) {
  const ext = extOf(f.name), d = doc();
  try {
    if (ext === 'pxl') {
      if (mode === 'import') { app.toast('استعمل «فتح» لملفات .pxl'); return; }
      if (!confirmDiscard()) return;
      await applyProject(await f.arrayBuffer(), handle, baseName(f.name));
      return;
    }
    if (ext === 'svg' || f.type === 'image/svg+xml') {
      const r = importSVG(await f.text());
      if (mode === 'open') {
        if (!confirmDiscard()) return;
        d.reset(r.w, r.h, '#ffffff', false, r.nodes);
        d.name = baseName(f.name);
        app.emit('docname'); fit();
      } else placeImported(r.nodes, r.w, r.h);
      if (r.lossy.length) app.toast('تم الاستيراد، بعض الميزات لم تُدعم: ' + r.lossy.join('، '), 6000);
      return;
    }
    if (ext === 'eps' || ext === 'ps') {
      const r = importEPS(await f.arrayBuffer());
      if (mode === 'open') {
        if (!confirmDiscard()) return;
        d.reset(r.w, r.h, '#ffffff', false, r.nodes);
        d.name = baseName(f.name);
        app.emit('docname'); fit();
      } else placeImported(r.nodes, r.w, r.h);
      if (r.lossy.length) app.toast('تم الاستيراد، بعض الميزات لم تُدعم: ' + r.lossy.join('، '), 6000);
      return;
    }
    if (ext === 'csh') { await importCshFile(f); return; }
    if (ext === 'ai') { app.toast('ملفات .ai غير مدعومة مباشرة. احفظها من Illustrator بصيغة SVG أو EPS ثم افتحها هنا.', 6000); return; }
    if (ext === 'psd') {
      const r = await importPSD(d, await f.arrayBuffer());
      if (mode === 'open') {
        if (!confirmDiscard()) return;
        d.reset(r.w, r.h, '#ffffff', false, r.nodes);
        d.name = baseName(f.name);
        app.emit('docname'); fit();
      } else placeImported(r.nodes, r.w, r.h);
      return;
    }
    const c = await fileToCanvas(f);
    if (mode === 'open') {
      if (!confirmDiscard()) return;
      d.reset(c.width, c.height, '#ffffff', false);
      const n = d.mkImage(c, baseName(f.name));
      d.root.push(n); d.touch(); d.resetHistory();
      d.name = baseName(f.name);
      app.emit('docname'); fit();
    } else addImageCanvas(c, baseName(f.name));
  } catch (e: any) {
    console.error(e);
    app.toast('تعذر فتح الملف: ' + (e?.message || f.name), 5000);
  }
}
export function addImageCanvas(c: HTMLCanvasElement, name = 'Image') {
  const d = doc(), n = d.mkImage(c, name);
  const k = Math.min(1, (d.w * 0.7) / c.width, (d.h * 0.7) / c.height);
  n.image!.w = c.width * k; n.image!.h = c.height * k;
  n.m = T((d.w - n.image!.w) / 2, (d.h - n.image!.h) / 2);
  d.add(n); d.commit();
  return n;
}
export async function openDialog(mode: 'open' | 'import' = 'open') {
  const fs = await pickFiles(ACCEPT, mode === 'import');
  for (const f of fs) await openFile(f, mode);
}
export async function addFontFiles(fs: File[]) {
  for (const f of fs) {
    const name = baseName(f.name), ext = extOf(f.name);
    try { await registerFont(doc(), name, await f.arrayBuffer(), ext); app.toast('تمت إضافة الخط: ' + name); app.txt.font = name; app.emit('style'); }
    catch { app.toast('الخط غير صالح: ' + f.name); }
  }
}
export async function handleFiles(fs: File[]) {
  const fonts = fs.filter(f => ['ttf', 'otf', 'woff', 'woff2'].includes(extOf(f.name)));
  if (fonts.length) await addFontFiles(fonts);
  const rest = fs.filter(f => !fonts.includes(f));
  const first = !doc().root.length && !doc().dirty;
  for (const [i, f] of rest.entries()) await openFile(f, first && i === 0 ? 'open' : 'import');
}

/* ---------------------------- save / export ---------------------------- */
export async function saveDoc(as = false) {
  const d = doc();
  app.busy = true; app.emit('busy');
  try {
    const bytes = await saveProject(d);
    const r = await saveFile(d.name + '.pxl', new Blob([bytes as BlobPart], { type: 'application/zip' }), F.pxl, as ? undefined : d.fileHandle);
    if (r.ok) {
      d.fileHandle = r.handle ?? d.fileHandle;
      if (r.name) d.name = baseName(r.name);
      d.dirty = false;
      app.emit('docname');
      app.toast('تم حفظ المشروع ✓');
    }
  } catch (e: any) { app.toast('فشل الحفظ: ' + (e?.message || ''), 5000); }
  finally { app.busy = false; app.emit('busy'); }
}

export interface ExportOpts {
  fmt: 'svg' | 'png' | 'jpg' | 'webp' | 'pdf' | 'ico' | 'psd';
  scale: number; quality: number; selection: boolean; transparent: boolean; embedFonts: boolean;
}
export const defaultExport = (): ExportOpts => ({ fmt: 'png', scale: 1, quality: 0.92, selection: false, transparent: false, embedFonts: true });

export async function exportDoc(o: ExportOpts) {
  const d = doc();
  app.busy = true; app.emit('busy');
  try {
    let nodes: PNode[] | undefined, box: any;
    if (o.selection && d.sel.length) {
      nodes = d.exportNodes(d.sel);
      const b = d.selBox()!;
      const pad = 2;
      box = { x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 };
    }
    let blob: Blob, filter: Filter;
    switch (o.fmt) {
      case 'svg': blob = new Blob([await exportSVG(d, { embedFonts: o.embedFonts, nodes, box, bg: !o.transparent })], { type: 'image/svg+xml' }); filter = F.svg; break;
      case 'pdf': blob = await exportPDF(d, Math.max(1, o.scale)); filter = F.pdf; break;
      case 'ico': blob = await exportICO(d); filter = F.ico; break;
      case 'psd': blob = await exportPSD(d); filter = F.psd; break;
      default:
        blob = await exportRaster(d, { fmt: o.fmt as RasterFmt, scale: o.scale, quality: o.quality, nodes, box, transparent: o.transparent });
        filter = (F as any)[o.fmt];
    }
    const r = await saveFile(`${d.name}.${o.fmt}`, blob, filter);
    if (r.ok) app.toast('تم التصدير ✓');
  } catch (e: any) { console.error(e); app.toast('فشل التصدير: ' + (e?.message || ''), 5000); }
  finally { app.busy = false; app.emit('busy'); }
}
export async function copyAsPNG() {
  const d = doc();
  const nodes = d.sel.length ? d.exportNodes(d.sel) : undefined;
  const b = d.sel.length ? d.selBox()! : undefined;
  const blob = await exportRaster(d, { fmt: 'png', scale: 1, quality: 1, nodes, box: b, transparent: !!nodes });
  try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); app.toast('تم النسخ كصورة'); }
  catch { app.toast('المتصفح لا يسمح بالنسخ كصورة'); }
}

/* ---------------------------- image operations ---------------------------- */
export function selImage(): PNode | null {
  const d = doc();
  if (d.sel.length !== 1) return null;
  const n = d.get(d.sel[0]);
  return n && n.type === 'image' ? n : null;
}
export function hexToRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
export const rgbToHex = (c: ArrayLike<number>) => '#' + [c[0], c[1], c[2]].map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
/** pixel of an image node under a document-space point (respects transform + crop) */
export function sampleImage(n: PNode, x: number, y: number): { px: number; py: number; rgb: [number, number, number] } | null {
  const src = doc().assets.get(n.image!.asset)?.canvas;
  if (!src) return null;
  const W = doc().worldM(n.id), d = (W[0] * W[3] - W[1] * W[2]) || 1;
  const dx = x - W[4], dy = y - W[5];
  const lx = (W[3] * dx - W[2] * dy) / d, ly = (-W[1] * dx + W[0] * dy) / d;
  const [cl, ct, cr, cb] = n.image!.crop;
  const px = Math.floor(src.width * cl + (lx / n.image!.w) * src.width * (1 - cl - cr));
  const py = Math.floor(src.height * ct + (ly / n.image!.h) * src.height * (1 - ct - cb));
  if (px < 0 || py < 0 || px >= src.width || py >= src.height) return null;
  const c = src.getContext('2d', { willReadFrequently: true })!.getImageData(px, py, 1, 1).data;
  return { px, py, rgb: [c[0], c[1], c[2]] };
}
export function removeBg(mode: 'bg' | 'green' | 'color' | 'key', seed?: [number, number], key?: [number, number, number]) {
  const n = selImage();
  if (!n) { app.toast('حدد صورة أولاً'); return null; }
  const c = doc().cloneAsset(n);
  const keyOut = removeColor(c, { mode, tol: app.remove.tol, soft: app.remove.soft, contiguous: app.wand.contiguous, seed, key });
  delete n._fc;
  doc().changed(); // repaint the viewport before recording the history step
  doc().commit();
  return keyOut;
}
/** non-destructive crop by fractions of the *currently visible* region */
export function cropImage(l: number, t: number, r: number, b: number) {
  const n = selImage();
  if (!n) return false;
  if (l + r >= 0.95 || t + b >= 0.95) { app.toast('القص كبير جداً'); return false; }
  const im = n.image!, [CL, CT, CR, CB] = im.crop, vw = 1 - CL - CR, vh = 1 - CT - CB;
  im.crop = [CL + l * vw, CT + t * vh, CR + r * vw, CB + b * vh];
  const ow = im.w, oh = im.h;
  im.w = ow * (1 - l - r); im.h = oh * (1 - t - b);
  n.m = mul(n.m, T(ow * l, oh * t));
  doc().commit();
  return true;
}
export function resetCrop() {
  const n = selImage();
  if (!n) return;
  const im = n.image!, [CL, CT, CR, CB] = im.crop, vw = 1 - CL - CR, vh = 1 - CT - CB;
  const fw = im.w / vw, fh = im.h / vh;
  n.m = mul(n.m, T(-fw * CL, -fh * CT));
  im.w = fw; im.h = fh; im.crop = [0, 0, 0, 0];
  doc().commit();
}
export function autoCrop() {
  const n = selImage();
  if (!n) return;
  const src = doc().assets.get(n.image!.asset)!.canvas;
  const b = autoCropAlpha(src);
  if (!b) return;
  resetCrop();
  const im = n.image!;
  const l = b.x / src.width, t = b.y / src.height, r = 1 - (b.x + b.w) / src.width, bt = 1 - (b.y + b.h) / src.height;
  cropImage(l, t, r, bt);
  void im;
}
/** artboard takes the size of the selected image (or of all content) */
export function artboardToSelection() {
  const d = doc();
  const b = d.sel.length ? d.selBox() : d.contentBox();
  if (!b || b.w < 1 || b.h < 1) return;
  const dx = -b.x, dy = -b.y;
  d.root.forEach(n => { n.m = mul(T(dx, dy), n.m); });
  d.w = Math.round(b.w); d.h = Math.round(b.h);
  d.commit(); fit(); app.emit('doc');
}
export function resetFilters() {
  const n = selImage();
  if (!n) return;
  n.image!.flt = defFilt();
  delete n._fc;
  doc().commit();
}
/** merge the selection (or everything) into one raster layer */
export function rasterizeSelection() {
  const d = doc();
  const ids = d.sel.length ? d.sel : d.root.map(n => n.id);
  if (!ids.length) return;
  const nodes = d.exportNodes(ids);
  const b = d.sel.length ? d.selBox()! : { x: 0, y: 0, w: d.w, h: d.h };
  const pad = 4;
  const box = { x: Math.floor(b.x - pad), y: Math.floor(b.y - pad), w: Math.ceil(b.w + pad * 2), h: Math.ceil(b.h + pad * 2) };
  const scale = Math.min(2, 4096 / Math.max(box.w, box.h));
  const c = renderToCanvas(d, scale, { bg: false, box, nodes: nodes });
  const n = d.mkImage(c, 'Rasterized', box.w, box.h);
  n.m = T(box.x, box.y);
  const first = d.ordered(ids)[0];
  const at = d.root.indexOf(d.topmost([first.id])[0]);
  d.remove(ids);
  d.add(n, { index: at < 0 ? undefined : Math.min(at, d.root.length) });
  d.commit();
}
export function textToAlign(a: 'left' | 'center' | 'right') {
  app.txt.align = a;
  app.styleSel(n => { if (n.text) n.text.align = a; });
  doc().commit();
}
export { localBox, I };
export const setM = (n: PNode, m: M) => { n.m = m; };
