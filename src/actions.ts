import type { PNode, M } from './types';
import { app } from './app';
import { mkNode, mkShape, solid, deepClone, defFilt } from './doc';
import { T, S, mul, I } from './geom';
import { importSVG, exportSVG } from './svgio';
import { parseCsh } from './csh';
import { saveProject, loadProject } from './pxl';
import { exportRaster, exportICO, exportPDF, exportPSD, importPSD, fileToCanvas, type RasterFmt } from './rasterio';
import { saveFile, pickFiles, extOf, baseName, F, type Filter } from './fileio';
import { registerFont, restoreFonts, registerUserFont, loadUserFonts, knownFontSources, fontMime } from './fonts';
import { removeColor, autoCropAlpha } from './pixel';
import { localBox, invalidate } from './layout';
import { renderToCanvas } from './render';
import { brushes, BRUSH_EXT } from './brushes';
import { getSettings, type CshImportMode } from './settings';
import { copyToBrushDir, copyToFontDir, copyToOrnamentDir, copyToVectorDir, readBrushDirFiles, readFontDirFiles, readVectorDirFiles, readDirFile, removeStoredFile, writeManagedFile, getVectorDir, FONT_DIR_EXTS, VECTOR_DIR_EXTS } from './storage';
import { addOrnament, loadOrnamentsFromDir, ignoreOrnamentSources } from './ornamentlib';
import { getEpsConverter, ghostscriptInstallHint, detectGhostscriptDetailed } from './eps';
import { isTauri } from './fileio';

const doc = () => app.doc;
const fit = () => requestAnimationFrame(() => app.vp.fit());
const IMG = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'jfif', 'ico'];
export const ACCEPT = '.pxl,.svg,.eps,.psd,.png,.jpg,.jpeg,.webp,.gif,.bmp,.avif,.ico,.abr,.csh,image/*';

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

/** Copy imported files into the managed folder first (best effort) and return their destination paths. */
async function archiveFiles(fs: File[], kind: 'brushes' | 'fonts' | 'ornaments' | 'vectors'): Promise<(string | undefined)[]> {
  const out: (string | undefined)[] = [];
  for (const f of fs) {
    try {
      const r = kind === 'brushes' ? await copyToBrushDir(f)
        : kind === 'fonts' ? await copyToFontDir(f)
        : kind === 'ornaments' ? await copyToOrnamentDir(f)
        : await copyToVectorDir(f);
      out.push(r.path);
    } catch (e) {
      console.warn(`storage: could not copy "${f.name}" to ${kind} folder`, e);
      out.push(undefined);
    }
  }
  return out;
}

export interface ImportOpts {
  /** Destination paths in the managed folder, aligned with the input files (used when copy=false). */
  sources?: (string | undefined)[];
  /** Set false when the caller already copied the files (e.g. settings import buttons). */
  copy?: boolean;
  /** Suppress toast notifications (inline status is shown instead). */
  silent?: boolean;
}

export async function importAbrFiles(fs: File[], opts: ImportOpts = {}) {
  if (!fs.length) return { added: 0, skipped: 0, persisted: true, errors: [] as string[] };
  const sources = opts.copy === false ? fs.map((_, i) => opts.sources?.[i]) : await archiveFiles(fs, 'brushes');
  const r = await brushes.addAbr(fs, sources);
  if (!opts.silent) {
    const parts: string[] = [];
    if (r.added) parts.push(`تمت إضافة ${r.added} فرشاة من ABR ✓`);
    if (r.skipped) parts.push(`تم تخطي ${r.skipped} فرشاة لا تحتوي على صورة نقطية (ديناميكية/غير مدعومة)`);
    if (!r.persisted) parts.push('تعذر حفظ بعض الفرش في IndexedDB');
    if (r.errors.length) {
      console.error('ABR import errors:', r.errors);
      parts.push('تعذر قراءة ملف ABR: ' + r.errors[0]);
    }
    if (!parts.length) parts.push('لا توجد فرش صالحة في ملف ABR');
    app.toast(parts.join(' — '), r.errors.length ? 6000 : 4500);
  } else if (r.errors.length) {
    console.error('ABR import errors:', r.errors);
  }
  return r;
}

/** Import image/SVG/GBR/ABR brush files (copies the originals into AppData/brushes first). */
export async function importBrushFiles(fs: File[], opts: ImportOpts = {}) {
  const indexed = fs.map((f, i) => ({ f, i })).filter(({ f }) => BRUSH_EXT.includes(extOf(f.name)));
  const valid = indexed.map(x => x.f);
  if (!valid.length) {
    if (!opts.silent) app.toast('لا توجد فرشات صالحة (PNG / JPG / WebP / SVG / GBR / ABR)');
    return 0;
  }
  const sources = opts.copy === false
    ? indexed.map(({ i }) => opts.sources?.[i])
    : await archiveFiles(valid, 'brushes');
  const n = await brushes.add(valid, sources);
  if (!opts.silent) app.toast(n ? `تمت إضافة ${n} فرشاة ✓` : 'لا توجد فرشات صالحة (PNG / JPG / WebP / SVG / GBR / ABR)');
  return n;
}

export interface CshImportOpts extends ImportOpts {
  /** Override the configured destination mode (settings panel imports into the library only). */
  mode?: CshImportMode;
}

export interface CshImportResult {
  /** shapes added as document layers */
  layers: number;
  /** shapes stored in the persistent ornament library */
  library: number;
  skipped: number;
  errors: string[];
  files: number;
}

export async function importCshFiles(fs: File[], opts: CshImportOpts = {}): Promise<CshImportResult> {
  const result: CshImportResult = { layers: 0, library: 0, skipped: 0, errors: [], files: fs.length };
  if (!fs.length) return result;
  const d = doc();
  const mode: CshImportMode = opts.mode || getSettings().cshImportMode;
  const placement = getSettings().cshPlacement || 'grid';
  const toLibrary = mode === 'library' || mode === 'both';
  const toDocument = mode === 'document' || mode === 'both';
  // keep a copy of the source CSH in the managed ornaments folder (per import policy)
  const sources = opts.copy === false ? fs.map((_, i) => opts.sources?.[i]) : await archiveFiles(fs, 'ornaments');
  for (const [fi, f] of fs.entries()) {
    try {
      const parsed = await parseCsh(await f.arrayBuffer(), baseName(f.name));
      result.skipped += parsed.skipped.length;
      for (const s of parsed.skipped) console.info(`CSH: skipped "${s.name}" (${s.reason})`);
      for (const w of parsed.warnings) console.info(`CSH: ${w}`);
      const shapes = parsed.shapes;
      if (!shapes.length) continue;
      const fileSource = sources[fi] || `uploaded/${f.name}`;
      if (!toLibrary) {
        // document-only: archived source must not be auto-imported into the library on next start
        await ignoreOrnamentSources(shapes.map((_, si) => `${fileSource}#${si}`));
      }
      if (toLibrary) {
        for (let si = 0; si < shapes.length; si++) {
          const s = shapes[si];
          try {
            // addOrnament dedupes by source: re-importing refreshes the existing record instead of duplicating it
            await addOrnament({ name: s.name, source: `${fileSource}#${si}`, subs: s.subs });
            result.library++;
          } catch (e) {
            console.warn(`CSH: could not store ornament "${s.name}"`, e);
          }
        }
      }
      if (toDocument) {
        const ids: string[] = [];
        const makeShapeNode = (s: typeof shapes[number]) => {
          const n = mkShape('path', s.width, s.height);
          n.name = s.name;
          n.shape!.subs = s.subs;
          n.fill = app.fill.type !== 'none' ? deepClone(app.fill) : solid('#1a9ad6');
          invalidate(n);
          d.add(n, { select: false });
          ids.push(n.id);
          return n;
        };
        if (placement === 'original') {
          // place each shape at its CSH bounding-box offset with 1:1 dimensions
          for (const s of shapes) {
            const n = makeShapeNode(s);
            n.m = T(s.x || 0, s.y || 0);
          }
        } else {
          // arrange imported shapes in a centered grid scaled to fit 80% of the artboard
          const cols = Math.ceil(Math.sqrt(shapes.length));
          const rows = Math.ceil(shapes.length / cols);
          const maxW = Math.max(...shapes.map(s => s.width));
          const maxH = Math.max(...shapes.map(s => s.height));
          const gap = Math.max(16, Math.min(d.w, d.h) * 0.04);
          const availW = Math.max(1, d.w * 0.8 - gap * (cols - 1));
          const availH = Math.max(1, d.h * 0.8 - gap * (rows - 1));
          const k = Math.min(1, availW / (cols * maxW), availH / (rows * maxH));
          const totalW = cols * maxW * k + (cols - 1) * gap;
          const totalH = rows * maxH * k + (rows - 1) * gap;
          const x0 = (d.w - totalW) / 2, y0 = (d.h - totalH) / 2;
          shapes.forEach((s, i) => {
            const n = makeShapeNode(s);
            const col = i % cols, row = Math.floor(i / cols);
            const x = x0 + col * (maxW * k + gap) + (maxW * k - s.width * k) / 2;
            const y = y0 + row * (maxH * k + gap) + (maxH * k - s.height * k) / 2;
            n.m = mul(T(x, y), S(k, k));
          });
        }
        d.select(ids);
        d.commit();
        app.vp.invalidate();
        result.layers += shapes.length;
      }
    } catch (e: any) {
      console.error(`CSH: failed to parse "${f.name}"`, e);
      result.errors.push(`${f.name}: ${e?.message || e}`);
    }
  }
  if (!opts.silent) {
    const parts: string[] = [];
    if (result.layers) parts.push(`تمت إضافة ${result.layers} شكل من CSH ✓`);
    if (result.library) parts.push(`تم حفظ ${result.library} زخرفة في المكتبة ✓`);
    if (result.skipped) parts.push(`تم تخطي ${result.skipped} شكل/مسار غير مدعوم`);
    if (result.errors.length) {
      console.error('CSH import errors:', result.errors);
      parts.push('تعذر قراءة ملف CSH: ' + result.errors[0]);
    }
    if (!parts.length) parts.push('لا توجد أشكال صالحة في ملف CSH');
    app.toast(parts.join(' — '), result.errors.length || result.skipped ? 6000 : 4000);
  } else if (result.errors.length) {
    console.error('CSH import errors:', result.errors);
  }
  return result;
}

export async function importCshDialog() {
  const fs = await pickFiles('.csh', true);
  if (fs.length) await importCshFiles(fs);
}

function importSvgText(svgText: string, name: string, mode: 'open' | 'import') {
  const r = importSVG(svgText);
  const d = doc();
  if (mode === 'open') {
    if (!confirmDiscard()) return r;
    d.reset(r.w, r.h, '#ffffff', false, r.nodes);
    d.name = name;
    app.emit('docname'); fit();
  } else {
    placeImported(r.nodes, r.w, r.h);
  }
  if (r.lossy.length) app.toast('تم الاستيراد، بعض الميزات لم تُدعم: ' + r.lossy.join('، '), 6000);
  return r;
}

async function tempSvgPath(name: string, ext = '.svg'): Promise<string> {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const safe = name.replace(/[^a-zA-Z0-9._-]+/g, '_') || 'vector';
  const dir = await getVectorDir(); // AppData-scoped (Tauri fs scope) / virtual FS in browser
  if (isTauri()) {
    const P: any = await import('@tauri-apps/api/path');
    return await P.join(dir, `.tmp-${id}-${safe}${ext}`);
  }
  return `${dir}/.tmp-${id}-${safe}${ext}`;
}

export interface EpsImportOpts extends ImportOpts {
  mode?: 'open' | 'import';
  signal?: AbortSignal;
  timeoutMs?: number;
}

export async function importEpsFiles(fs: File[], opts: EpsImportOpts = {}): Promise<{ imported: number; errors: string[] }> {
  const out = { imported: 0, errors: [] as string[] };
  if (!fs.length) return out;
  if (!isTauri()) {
    const msg = 'استيراد EPS يتطلب تطبيق سطح المكتب مع تثبيت Ghostscript.';
    if (!opts.silent) app.toast(msg, 6000);
    out.errors.push(msg);
    return out;
  }

  const converter = getEpsConverter();
  const detection = await detectGhostscriptDetailed({ persist: true });
  if (!detection.found || !detection.path) {
    let msg: string;
    if (detection.status === 'FOUND_BUT_EXECUTION_DENIED') {
      msg = `تم العثور على Ghostscript لكن تم رفض تشغيله بواسطة النظام أو صلاحيات التطبيق. ${detection.message}`;
    } else if (detection.status === 'FOUND_BUT_FAILED_TO_START' || detection.status === 'FOUND_BUT_VERSION_PROBE_FAILED') {
      msg = `تم العثور على Ghostscript لكن تعذر تشغيله. ${detection.message}`;
    } else {
      msg = `تعذر العثور على Ghostscript. ثبّت Ghostscript ثم حاول مرة أخرى. ${ghostscriptInstallHint()}`;
    }
    if (!opts.silent) app.toast(msg, 7000);
    out.errors.push(msg);
    return out;
  }
  const detected = { path: detection.path, source: detection.source };

  const sources = opts.copy === false ? fs.map((_, i) => opts.sources?.[i]) : await archiveFiles(fs, 'vectors');
  for (const [i, f] of fs.entries()) {
    const label = f.name || 'vector.eps';
    let svgPath: string | null = null;
    try {
      // ensure original is in vector folder (required by flow)
      let srcPath = sources[i];
      if (!srcPath) {
        const copied = await copyToVectorDir(f);
        srcPath = copied.path;
      }
      // Temp SVG must be inside an AppData-scoped directory so plugin-fs can read it back.
      svgPath = await tempSvgPath(baseName(label), '.svg');
      const res = await converter.convert({
        inputPath: srcPath,
        outputSvgPath: svgPath,
        originalName: label,
        gsPath: detected.path,
        timeoutMs: opts.timeoutMs ?? 45_000,
        signal: opts.signal,
      });
      if (!res.ok) {
        throw new Error(res.error.message || 'فشل تحويل EPS.');
      }
      const svgText = res.svgText || '';
      if (!svgText.trim()) throw new Error('Ghostscript produced an empty SVG file.');
      const imported = importSvgText(svgText, baseName(label), opts.mode || 'import');
      if (!imported.nodes.length) {
        throw new Error('تم تحويل EPS لكن لم ينتج عنه أي عناصر فيكتور مدعومة.');
      }
      out.imported++;
    } catch (e: any) {
      console.error('EPS import failed:', label, e);
      const msg = `${label}: ${e?.message || e}`;
      out.errors.push(msg);
      if (!opts.silent) app.toast(`تعذر استيراد EPS (${label}): ${e?.message || e}`, 7000);
    } finally {
      if (svgPath) { try { await removeStoredFile(svgPath); } catch { /* ignore cleanup */ } }
    }
  }
  if (!opts.silent && out.imported) app.toast(`تم استيراد ${out.imported} ملف EPS ✓`);
  return out;
}

export async function importEpsDialog() {
  const fs = await pickFiles('.eps', true);
  if (fs.length) await importEpsFiles(fs, { mode: 'import' });
}

export async function openFile(f: File, mode: 'open' | 'import' = 'open', handle?: any) {
  const ext = extOf(f.name), d = doc();
  try {
    if (ext === 'abr') { await importAbrFiles([f]); return; }
    if (ext === 'csh') { await importCshFiles([f]); return; }
    if (ext === 'eps') { await importEpsFiles([f], { mode }); return; }
    if (ext === 'pxl') {
      if (mode === 'import') { app.toast('استعمل «فتح» لملفات .pxl'); return; }
      if (!confirmDiscard()) return;
      await applyProject(await f.arrayBuffer(), handle, baseName(f.name));
      return;
    }
    if (ext === 'svg' || f.type === 'image/svg+xml') {
      importSvgText(await f.text(), baseName(f.name), mode);
      return;
    }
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
export async function addFontFiles(fs: File[], opts: ImportOpts = {}): Promise<number> {
  let added = 0;
  for (const [fi, f] of fs.entries()) {
    const name = baseName(f.name), ext = extOf(f.name);
    if (!FONT_DIR_EXTS.includes(ext)) continue;
    let dest: { path: string } | null = null;
    if (opts.copy === false) {
      const p = opts.sources?.[fi];
      if (p) dest = { path: p };
    } else {
      try { dest = await copyToFontDir(f); }
      catch (e) { console.warn(`storage: could not copy font "${f.name}" to fonts folder`, e); }
    }
    try {
      const buf = await f.arrayBuffer();
      await registerUserFont(name, buf, ext, { source: dest?.path });
      doc().fonts.set(name, { name, data: buf.slice(0), mime: fontMime(ext), ext });
      added++;
      if (!opts.silent) app.toast('تمت إضافة الخط: ' + name);
      app.txt.font = name;
      app.emit('style');
    } catch {
      if (dest) await removeStoredFile(dest.path);
      if (!opts.silent) app.toast('الخط غير صالح: ' + f.name);
    }
  }
  return added;
}

/* ---------------- managed folders: auto-load & reload ---------------- */
export async function syncBrushFolder(notify = true) {
  const entries = await readBrushDirFiles();
  const r = await brushes.addFromFolder(entries);
  const files = entries.length;
  const total = brushes.tips.filter(t => t.user).length;
  if (notify) {
    const parts: string[] = [];
    if (r.added) parts.push(`تم تحميل ${r.added} فرشاة من مجلد الفرش ✓`);
    else parts.push('مجلد الفرش محدّث');
    if (r.skipped) parts.push(`تم تخطي ${r.skipped}`);
    if (r.errors.length) parts.push('تعذر قراءة: ' + r.errors[0]);
    app.toast(parts.join(' — '), 3500);
  }
  if (r.errors.length) console.error('Brush folder errors:', r.errors);
  return { added: r.added, skipped: r.skipped, errors: r.errors, files, total };
}

export async function syncFontFolder(notify = true) {
  const entries = await readFontDirFiles();
  const known = knownFontSources();
  let added = 0, skipped = 0;
  const errors: string[] = [];
  for (const { file, path } of entries) {
    if (known.has(path)) continue;
    const ext = extOf(file.name);
    if (!FONT_DIR_EXTS.includes(ext)) { skipped++; continue; }
    const name = baseName(file.name);
    try {
      const buf = await file.arrayBuffer();
      await registerUserFont(name, buf, ext, { source: path });
      if (!doc().fonts.has(name)) doc().fonts.set(name, { name, data: buf.slice(0), mime: fontMime(ext), ext });
      added++;
    } catch (e: any) {
      console.warn(`Font folder: could not load "${file.name}"`, e);
      errors.push(`${file.name}: ${e?.message || e}`);
      skipped++;
    }
  }
  if (added) app.emit('style');
  if (notify) {
    const parts: string[] = [];
    if (added) parts.push(`تم تحميل ${added} خط من مجلد الخطوط ✓`);
    else parts.push('مجلد الخطوط محدّث');
    if (skipped) parts.push(`تم تخطي ${skipped}`);
    app.toast(parts.join(' — '), 3500);
  }
  return { added, skipped, errors, files: entries.length };
}

export async function syncOrnamentFolder(notify = true) {
  const r = await loadOrnamentsFromDir();
  if (notify) {
    const parts: string[] = [];
    if (r.added) parts.push(`تم تحميل ${r.added} زخرفة من مجلد الزخارف ✓`);
    else parts.push('مجلد الزخارف محدّث');
    if (r.skipped) parts.push(`تم تخطي ${r.skipped}`);
    if (r.errors.length) parts.push('تعذر قراءة: ' + r.errors[0]);
    app.toast(parts.join(' — '), 3500);
  }
  if (r.errors.length) console.error('Ornament folder errors:', r.errors);
  return r;
}

export async function syncVectorFolder(notify = true) {
  const entries = await readVectorDirFiles();
  if (notify) {
    app.toast(entries.length ? `مجلد المتجهات يحتوي ${entries.length} ملف` : 'مجلد المتجهات محدّث', 3000);
  }
  return { files: entries.length, entries };
}

export async function reloadBrushLibrary() { return syncBrushFolder(true); }
export async function reloadFontLibrary() { return syncFontFolder(true); }
export async function reloadOrnamentLibrary() { return syncOrnamentFolder(true); }
export async function reloadVectorLibrary() { return syncVectorFolder(true); }

/** Startup: restore persistent libraries and load any new files from the managed folders. */
export async function bootstrapLibraries() {
  try { await loadUserFonts(); } catch (e) { console.warn('fonts: load library failed', e); }
  let brush = { added: 0, skipped: 0, errors: [] as string[], files: 0, total: 0 };
  let font = { added: 0, skipped: 0, errors: [] as string[], files: 0 };
  let ornaments = { added: 0, skipped: 0, errors: [] as string[], files: 0 };
  let vectors = { files: 0 } as { files: number };
  try { brush = await syncBrushFolder(false); } catch (e) { console.warn('brushes: folder sync failed', e); }
  try { font = await syncFontFolder(false); } catch (e) { console.warn('fonts: folder sync failed', e); }
  try { ornaments = await loadOrnamentsFromDir(); } catch (e) { console.warn('ornaments: folder sync failed', e); }
  try { await getVectorDir(); const v = await readVectorDirFiles(); vectors = { files: v.length }; } catch (e) { console.warn('vectors: folder scan failed', e); }
  if (brush.added || font.added || ornaments.added) {
    console.info(`Folders: loaded ${brush.added} brushes, ${font.added} fonts and ${ornaments.added} ornaments; vectors: ${vectors.files}`);
  }
  return { brush, font, ornaments, vectors };
}

export async function handleFiles(fs: File[]) {
  const abrs = fs.filter(f => extOf(f.name) === 'abr');
  if (abrs.length) await importAbrFiles(abrs);
  const cshs = fs.filter(f => extOf(f.name) === 'csh');
  if (cshs.length) await importCshFiles(cshs);
  const gbrs = fs.filter(f => extOf(f.name) === 'gbr');
  if (gbrs.length) await importBrushFiles(gbrs);
  fs = fs.filter(f => !['abr', 'csh', 'gbr'].includes(extOf(f.name)));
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
