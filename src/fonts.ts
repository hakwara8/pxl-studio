import type { Doc } from './doc';
import { bumpFonts } from './layout';
import { Emitter } from './util';

export const fontBus = new Emitter();
export const BASE_FONTS = ['Tahoma', 'Arial', 'Segoe UI', 'Times New Roman', 'Georgia', 'Verdana', 'Traditional Arabic', 'Simplified Arabic', 'Sakkal Majalla', 'Courier New', 'Impact', 'sans-serif', 'serif', 'monospace'];
const localFonts = new Map<string, any>();
export const userFonts = new Set<string>();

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
  doc.all().forEach(n => n.text && set.add(n.text.font));
  return [...set].sort((a, b) => a.localeCompare(b));
}

export async function registerFont(doc: Doc, name: string, data: ArrayBuffer, ext: string) {
  const mime = ext === 'otf' ? 'font/otf' : ext === 'woff' ? 'font/woff' : ext === 'woff2' ? 'font/woff2' : 'font/ttf';
  const ff = new FontFace(name, data.slice(0));
  await ff.load();
  document.fonts.add(ff);
  doc.fonts.set(name, { name, data, mime, ext });
  bumpFonts();
  fontBus.emit('change');
}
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
  const l = localFonts.get(name);
  if (l) { try { const b = await l.blob(); return { b64: b64(await b.arrayBuffer()), mime: b.type || 'font/ttf' }; } catch { /* ignore */ } }
  return null;
}
export async function ensureFont(name: string) {
  try { await document.fonts.load(`16px "${name}"`); } catch { /* ignore */ }
}
