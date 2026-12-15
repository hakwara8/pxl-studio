import { isTauri } from './fileio';
import { getSettings, saveSettings } from './settings';

export const BRUSH_DIR_EXTS = ['abr', 'gbr', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg'];
export const FONT_DIR_EXTS = ['ttf', 'otf', 'woff', 'woff2'];
export const ORNAMENT_DIR_EXTS = ['csh'];
export const VECTOR_DIR_EXTS = ['eps', 'svg'];
export const FALLBACK_APPDATA = 'AppData';

type DirKind = 'brushes' | 'fonts' | 'ornaments' | 'vectors';

export interface DirFile { name: string; path: string; size?: number }

const ext = (n: string) => (n.split('.').pop() || '').toLowerCase();
const mimeOf = (name: string) => {
  const e = ext(name);
  if (e === 'png') return 'image/png';
  if (e === 'jpg' || e === 'jpeg') return 'image/jpeg';
  if (e === 'webp') return 'image/webp';
  if (e === 'gif') return 'image/gif';
  if (e === 'bmp') return 'image/bmp';
  if (e === 'svg') return 'image/svg+xml';
  if (e === 'abr') return 'application/octet-stream';
  if (e === 'gbr') return 'application/octet-stream';
  if (e === 'csh') return 'application/octet-stream';
  if (e === 'ttf') return 'font/ttf';
  if (e === 'otf') return 'font/otf';
  if (e === 'woff') return 'font/woff';
  if (e === 'woff2') return 'font/woff2';
  return 'application/octet-stream';
};

/* ------------------------------------------------------------------ */
/* Tauri fs/path glue                                                  */
/* ------------------------------------------------------------------ */
let fsMod: typeof import('@tauri-apps/plugin-fs') | null = null;
let pathMod: typeof import('@tauri-apps/api/path') | null = null;
async function FS() { return (fsMod ??= await import('@tauri-apps/plugin-fs')); }
async function Path() { return (pathMod ??= await import('@tauri-apps/api/path')); }

/* ------------------------------------------------------------------ */
/* Browser fallback virtual filesystem (IndexedDB: pxl-fs/files)       */
/* Stores { path, name, dir, data: ArrayBuffer, size, mtime }          */
/* ------------------------------------------------------------------ */
interface VFile { path: string; name: string; dir: string; data: ArrayBuffer; size: number; mtime: number }
const VDB = 'pxl-fs';
const VSTORE = 'files';

function vOpen(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const rq = indexedDB.open(VDB, 1);
    rq.onupgradeneeded = () => {
      if (!rq.result.objectStoreNames.contains(VSTORE)) rq.result.createObjectStore(VSTORE, { keyPath: 'path' });
    };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
}
async function vDo<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await vOpen();
  return new Promise((res, rej) => {
    const tx = db.transaction(VSTORE, mode);
    const rq = fn(tx.objectStore(VSTORE));
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
}
async function vWrite(dir: string, name: string, data: ArrayBuffer): Promise<string> {
  const path = `${dir}/${name}`;
  const rec: VFile = { path, name, dir, data, size: data.byteLength, mtime: Date.now() };
  await vDo('readwrite', s => s.put(rec));
  return path;
}
async function vList(dir: string): Promise<DirFile[]> {
  const all = await vDo<VFile[]>('readonly', s => s.getAll());
  return all.filter(f => f.dir === dir).map(f => ({ name: f.name, path: f.path, size: f.size }));
}
async function vRead(path: string): Promise<ArrayBuffer | null> {
  const rec = await vDo<VFile | undefined>('readonly', s => s.get(path));
  return rec ? rec.data : null;
}
async function vRemove(path: string): Promise<void> {
  await vDo('readwrite', s => s.delete(path));
}

function dirKey(kind: DirKind): 'brushDir' | 'fontDir' | 'ornamentDir' | 'vectorDir' {
  return kind === 'brushes' ? 'brushDir' : kind === 'fonts' ? 'fontDir' : kind === 'ornaments' ? 'ornamentDir' : 'vectorDir';
}

/** Returns AppData/brushes (creates it if needed). Honors a custom path in settings. */
export async function getBrushDir(): Promise<string> { return getDir('brushes'); }
/** Returns AppData/fonts (creates it if needed). Honors a custom path in settings. */
export async function getFontDir(): Promise<string> { return getDir('fonts'); }
/** Returns AppData/ornaments (creates it if needed). Honors a custom path in settings. */
export async function getOrnamentDir(): Promise<string> { return getDir('ornaments'); }
/** Returns AppData/vector (creates it if needed). Honors a custom path in settings. */
export async function getVectorDir(): Promise<string> { return getDir('vectors'); }

const DIR_NAME: Record<DirKind, string> = { brushes: 'brushes', fonts: 'fonts', ornaments: 'ornaments', vectors: 'vector' };

async function getDir(kind: DirKind): Promise<string> {
  const s = getSettings();
  const key = dirKey(kind);
  const saved = (s[key] || '').trim();
  const folder = DIR_NAME[kind];
  if (isTauri()) {
    const P = await Path();
    let dir = saved;
    if (!dir) dir = await P.join(await P.appDataDir(), folder);
    try {
      const fs = await FS();
      if (!(await fs.exists(dir))) await fs.mkdir(dir, { recursive: true });
    } catch (e) {
      console.warn(`storage: could not create ${dir}`, e);
    }
    if (saved !== dir) { try { await saveSettings({ [key]: dir } as any); } catch { /* ignore */ } }
    return dir;
  }
  const dir = saved || `${FALLBACK_APPDATA}/${folder}`;
  if (saved !== dir) { try { await saveSettings({ [key]: dir } as any); } catch { /* ignore */ } }
  return dir;
}

function safeName(name: string, fallback = 'file') {
  const n = (name || '').replace(/[\\/]/g, '_').replace(/[\0<>:"|?*]/g, '_').trim();
  return n || fallback;
}

/** Copy a user-selected file into the brush folder (AppData/brushes). */
export async function copyToBrushDir(file: File): Promise<DirFile> { return copyToDir(file, 'brushes'); }
/** Copy a user-selected file into the font folder (AppData/fonts). */
export async function copyToFontDir(file: File): Promise<DirFile> { return copyToDir(file, 'fonts'); }
/** Copy a user-selected file into the ornament folder (AppData/ornaments). */
export async function copyToOrnamentDir(file: File): Promise<DirFile> { return copyToDir(file, 'ornaments'); }
/** Copy a user-selected file into the vector folder (AppData/vector). */
export async function copyToVectorDir(file: File): Promise<DirFile> { return copyToDir(file, 'vectors'); }

async function copyToDir(file: File, kind: DirKind): Promise<DirFile> {
  const dir = kind === 'brushes' ? await getBrushDir() : kind === 'fonts' ? await getFontDir() : kind === 'ornaments' ? await getOrnamentDir() : await getVectorDir();
  const fallback = kind === 'brushes' ? 'brush.png' : kind === 'fonts' ? 'font.ttf' : kind === 'ornaments' ? 'ornament.csh' : 'vector.svg';
  const name = safeName(file.name, fallback);
  const buf = await file.arrayBuffer();
  if (isTauri()) {
    const P = await Path();
    const fs = await FS();
    const path = await P.join(dir, name);
    await fs.writeFile(path, new Uint8Array(buf));
    return { name, path, size: buf.byteLength };
  }
  const path = await vWrite(dir, name, buf);
  return { name, path, size: buf.byteLength };
}

/** List brush files (.abr/.gbr/.png and other supported image brush formats) in the brush folder. */
export async function listBrushFiles(): Promise<DirFile[]> { return listDir('brushes', BRUSH_DIR_EXTS); }
/** List font files (.ttf/.otf/.woff/.woff2) in the font folder. */
export async function listFontFiles(): Promise<DirFile[]> { return listDir('fonts', FONT_DIR_EXTS); }
/** List Photoshop shape files (.csh) in the ornament folder. */
export async function listOrnamentFiles(): Promise<DirFile[]> { return listDir('ornaments', ORNAMENT_DIR_EXTS); }
/** List vector files (.eps/.svg) in the vector folder. */
export async function listVectorFiles(): Promise<DirFile[]> { return listDir('vectors', VECTOR_DIR_EXTS); }

async function listDir(kind: DirKind, exts: string[]): Promise<DirFile[]> {
  const dir = kind === 'brushes' ? await getBrushDir() : kind === 'fonts' ? await getFontDir() : kind === 'ornaments' ? await getOrnamentDir() : await getVectorDir();
  if (isTauri()) {
    try {
      const P = await Path();
      const fs = await FS();
      const entries = await fs.readDir(dir);
      const out: DirFile[] = [];
      for (const e of entries) {
        if (e.isDirectory) continue;
        const name = e.name || '';
        if (!exts.includes(ext(name))) continue;
        out.push({ name, path: await P.join(dir, name) });
      }
      return out.sort((a, b) => a.name.localeCompare(b.name));
    } catch (e) {
      console.warn(`storage: could not list ${dir}`, e);
      return [];
    }
  }
  try {
    return (await vList(dir)).filter(f => exts.includes(ext(f.name))).sort((a, b) => a.name.localeCompare(b.name));
  } catch (e) {
    console.warn('storage: could not list virtual dir', e);
    return [];
  }
}

/** Read a file from the brush/font folder back as a browser File. */
/** Write bytes to a managed/temp file path (Tauri) or virtual FS (browser fallback). */
export async function writeManagedFile(path: string, data: Uint8Array | ArrayBuffer): Promise<void> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (isTauri()) {
    const fs = await FS();
    // ensure parent dir exists best-effort
    try {
      const P = await Path();
      const sep = path.includes('\\') ? '\\' : '/';
      const parent = path.slice(0, path.lastIndexOf(sep));
      if (parent && !(await fs.exists(parent))) await fs.mkdir(parent, { recursive: true });
      void P;
    } catch { /* ignore */ }
    await fs.writeFile(path, bytes);
    return;
  }
  const name = path.split(/[\\/]/).pop() || 'file';
  const dir = path.slice(0, Math.max(0, path.length - name.length - 1)) || FALLBACK_APPDATA;
  await vWrite(dir, name, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
}

export async function readDirFile(path: string, name: string): Promise<File> {
  let data: ArrayBuffer | null = null;
  if (isTauri()) {
    const fs = await FS();
    const bytes = await fs.readFile(path);
    data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  } else {
    data = await vRead(path);
  }
  if (!data) throw new Error(`file not found: ${path}`);
  return new File([data], name, { type: mimeOf(name) });
}

async function readDirFiles(list: DirFile[]): Promise<{ file: File; path: string }[]> {
  const out: { file: File; path: string }[] = [];
  for (const f of list) {
    try { out.push({ file: await readDirFile(f.path, f.name), path: f.path }); }
    catch (e) { console.warn(`storage: cannot read ${f.path}`, e); }
  }
  return out;
}
export async function readBrushDirFiles(): Promise<{ file: File; path: string }[]> {
  return readDirFiles(await listBrushFiles());
}
export async function readFontDirFiles(): Promise<{ file: File; path: string }[]> {
  return readDirFiles(await listFontFiles());
}
export async function readOrnamentDirFiles(): Promise<{ file: File; path: string }[]> {
  return readDirFiles(await listOrnamentFiles());
}
export async function readVectorDirFiles(): Promise<{ file: File; path: string }[]> {
  return readDirFiles(await listVectorFiles());
}

/** Remove a file from a managed folder (used when an imported file turns out to be invalid). */
export async function removeStoredFile(path: string): Promise<void> {
  try {
    if (isTauri()) { const fs = await FS(); await fs.remove(path); }
    else await vRemove(path);
  } catch (e) { console.warn(`storage: cannot remove ${path}`, e); }
}

/** Open a folder in the OS file manager (Tauri opener) or return false in the browser. */
export async function openFolder(dir: string): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    const opener: any = await import('@tauri-apps/plugin-opener');
    if (opener.openPath) { await opener.openPath(dir); return true; }
    if (opener.revealItemInDir) { await opener.revealItemInDir(dir); return true; }
  } catch (e) {
    console.warn('storage: openFolder failed', e);
  }
  return false;
}
