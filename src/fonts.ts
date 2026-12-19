import type { Doc } from './doc';
import { bumpFonts } from './layout';
import { Emitter } from './util';

export const fontBus = new Emitter();
export const BASE_FONTS = ['Tahoma', 'Arial', 'Segoe UI', 'Times New Roman', 'Georgia', 'Verdana', 'Traditional Arabic', 'Simplified Arabic', 'Sakkal Majalla', 'Courier New', 'Impact', 'sans-serif', 'serif', 'monospace'];
const localFonts = new Map<string, any>();
export const userFonts = new Set<string>();

/** user fonts loaded from the persistent font library (AppData/fonts + IndexedDB pxl-fonts) */
export interface UserFontRec { name: string; data: ArrayBuffer; mime: string; ext: string; source?: string; added?: number }
const userFontData = new Map<string, UserFontRec>();
const fontSources = new Set<string>();

export const fontMime = (ext: string) =>
  ext === 'otf' ? 'font/otf' : ext === 'woff' ? 'font/woff' : ext === 'woff2' ? 'font/woff2' : 'font/ttf';

export const b64 = (ab: ArrayBuffer) => {
  let s = '';
  const u = new Uint8Array(ab);
  for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768) as any);
  return btoa(s);
};

export function fontList(doc: Doc): string[] {
  const set = new Set<string>(BASE_FONTS);
  doc.fonts.forEach((_, k) => set.add(k));
  localFonts.forEach((_, k) => set.add(k));
  userFonts.forEach(k => set.add(k));
  userFontData.forEach((_, k) => set.add(k));
  doc.all().forEach(n => n.text && set.add(n.text.font));
  return [...set].sort((a, b) => a.localeCompare(b));
}

export async function registerFont(doc: Doc, name: string, data: ArrayBuffer, ext: string) {
  const mime = fontMime(ext);
  const ff = new FontFace(name, data.slice(0));
  await ff.load();
  document.fonts.add(ff);
  doc.fonts.set(name, { name, data, mime, ext });
  bumpFonts();
  fontBus.emit('change');
}

/* ---------------- persistent user font library (IndexedDB pxl-fonts/fonts) ---------------- */
const FDB = 'pxl-fonts';
const FSTORE = 'fonts';
function fdbOpen(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const rq = indexedDB.open(FDB, 1);
    rq.onupgradeneeded = () => {
      if (!rq.result.objectStoreNames.contains(FSTORE)) rq.result.createObjectStore(FSTORE, { keyPath: 'name' });
    };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
}
async function fdbDo<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await fdbOpen();
  return new Promise((res, rej) => {
    const rq = fn(db.transaction(FSTORE, mode).objectStore(FSTORE));
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
}

/**
 * Register a font in the running app and (by default) persist it in the font library.
 * Keeps the data available for text rendering, font dropdowns and SVG/PSD font embedding.
 */
export async function registerUserFont(name: string, data: ArrayBuffer, ext: string, opts: { source?: string; persist?: boolean } = {}) {
  const mime = fontMime(ext);
  const copy = data.slice(0);
  const ff = new FontFace(name, copy.slice(0));
  await ff.load();
  document.fonts.add(ff);
  const rec: UserFontRec = { name, data: copy, mime, ext, source: opts.source, added: Date.now() };
  userFonts.add(name);
  userFontData.set(name, rec);
  if (opts.source) fontSources.add(opts.source);
  if (opts.persist !== false) {
    try { await fdbDo('readwrite', s => s.put(rec)); }
    catch (e) { console.warn('fonts: could not persist font to IndexedDB', e); }
  }
  bumpFonts();
  fontBus.emit('change');
}

/** Load and register all fonts stored in the persistent font library. */
export async function loadUserFonts(): Promise<number> {
  let n = 0;
  try {
    const recs = await fdbDo<UserFontRec[]>('readonly', s => s.getAll());
    for (const r of recs) {
      try {
        if (r.source) fontSources.add(r.source);
        await registerUserFont(r.name, r.data, r.ext, { source: r.source, persist: false });
        n++;
      } catch (e) { console.warn(`fonts: could not load stored font "${r.name}"`, e); }
    }
  } catch { /* IndexedDB unavailable */ }
  return n;
}

/** Source paths already imported from the managed fonts folder. */
export function knownFontSources(): Set<string> { return new Set(fontSources); }

/** Look up stored user font data (for embedding into exports). */
export function getUserFont(name: string): UserFontRec | null { return userFontData.get(name) || null; }

/** re-register fonts that came inside a .pxl */
export async function restoreFonts(doc: Doc) {
  for (const f of doc.fonts.values()) {
    try { const ff = new FontFace(f.name, f.data.slice(0)); await ff.load(); document.fonts.add(ff); } catch { /* ignore */ }
  }
  bumpFonts();
  fontBus.emit('change');
}
export async function loadSystemFonts(): Promise<number> {
  const q = (window as any).queryLocalFonts;
  if (!q) throw new Error('unsupported');
  const arr = await q.call(window);
  for (const d of arr) if (!localFonts.has(d.family) || /^regular$/i.test(d.style)) localFonts.set(d.family, d);
  fontBus.emit('change');
  return localFonts.size;
}
export async function fontData(doc: Doc, name: string): Promise<{ b64: string; mime: string } | null> {
  const f = doc.fonts.get(name);
  if (f) return { b64: b64(f.data), mime: f.mime };
  const u = userFontData.get(name);
  if (u) return { b64: b64(u.data), mime: u.mime };
  const l = localFonts.get(name);
  if (l) { try { const b = await l.blob(); return { b64: b64(await b.arrayBuffer()), mime: b.type || 'font/ttf' }; } catch { /* ignore */ } }
  return null;
}
export async function ensureFont(name: string) {
  try { await document.fonts.load(`16px "${name}"`); } catch { /* ignore */ }
}
