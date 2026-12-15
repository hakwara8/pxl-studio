import type { Sub } from './types';
import { Emitter, uid } from './util';
import { parseCsh } from './csh';
import { readOrnamentDirFiles } from './storage';
import { app } from './app';
import { mkShape, solid, deepClone } from './doc';
import { subsBox, cloneSubs, pathOf, T, S, mul } from './geom';
import { invalidate } from './layout';

/** Persistent imported ornament (one Photoshop CSH shape, stored as vector subpaths). */
export interface OrnamentRec {
  id: string;
  name: string;
  /** origin key: managed-folder file path + shape index (used for folder auto-load dedupe) */
  source: string;
  subs: Sub[];
  createdAt: number;
}

export interface AddOrnamentInput {
  id?: string;
  name: string;
  source?: string;
  subs: Sub[];
  createdAt?: number;
  /** clear the deletion tombstone for this source (manual re-import) */
  revive?: boolean;
}

export const ornamentBus = new Emitter();

const DB = 'pxl-ornaments';
const DB_VERSION = 2;
const STORE = 'ornaments';
/** Persistent store of source keys intentionally kept out of the library (deleted/ignored). keyPath: 'source' */
const DELETED_STORE = 'deleted';
/** Legacy localStorage key from older builds; migrated into DELETED_STORE on first open. */
const LEGACY_TOMB_KEY = 'pxl.ornaments.deleted.v1';

interface TombstoneRec { source: string; deletedAt: number }

function openRaw(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const rq = indexedDB.open(DB, DB_VERSION);
    rq.onupgradeneeded = () => {
      const db = rq.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(DELETED_STORE)) db.createObjectStore(DELETED_STORE, { keyPath: 'source' });
    };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
}

async function migrateLegacyTombstones(db: IDBDatabase): Promise<void> {
  let list: string[] = [];
  try {
    const raw = localStorage.getItem(LEGACY_TOMB_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) list = parsed.filter((x: unknown): x is string => typeof x === 'string' && !!x);
  } catch { return; }
  if (list.length) {
    await new Promise<void>((res, rej) => {
      const tx = db.transaction(DELETED_STORE, 'readwrite');
      const st = tx.objectStore(DELETED_STORE);
      const now = Date.now();
      for (const source of list) st.put({ source, deletedAt: now } as TombstoneRec);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
      tx.onabort = () => rej(tx.error);
    });
  }
  try { localStorage.removeItem(LEGACY_TOMB_KEY); } catch { /* ignore */ }
}

let legacyMigration: Promise<void> | null = null;
async function dbOpen(): Promise<IDBDatabase> {
  const db = await openRaw();
  if (!legacyMigration) {
    legacyMigration = migrateLegacyTombstones(db).catch(e => {
      console.warn('ornaments: legacy tombstone migration failed', e);
    });
  }
  await legacyMigration;
  return db;
}

async function dbDoStore<T>(storeName: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await dbOpen();
  return new Promise((res, rej) => {
    const tx = db.transaction(storeName, mode);
    const rq = fn(tx.objectStore(storeName));
    let out: T;
    rq.onsuccess = () => { out = rq.result; };
    tx.oncomplete = () => res(out);
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error);
  });
}
async function dbDo<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return dbDoStore<T>(STORE, mode, fn);
}

/** Source keys that must never be auto-(re)added to the library (persisted in IndexedDB). */
async function readTombstones(): Promise<Set<string>> {
  try {
    const keys = await dbDoStore<IDBValidKey[]>(DELETED_STORE, 'readonly', s => s.getAllKeys());
    return new Set(keys.filter((k): k is string => typeof k === 'string'));
  } catch (e) {
    console.warn('ornaments: could not read deleted sources', e);
    return new Set();
  }
}
async function tombstoneSource(source: string): Promise<void> {
  if (!source) return;
  try {
    await dbDoStore(DELETED_STORE, 'readwrite', s => s.put({ source, deletedAt: Date.now() } as TombstoneRec));
  } catch (e) { console.warn('ornaments: could not save deleted source', e); }
}
async function reviveSource(source: string): Promise<void> {
  if (!source) return;
  try {
    await dbDoStore(DELETED_STORE, 'readwrite', s => s.delete(source));
  } catch (e) { console.warn('ornaments: could not clear deleted source', e); }
}

/** Remember source keys as intentionally not-in-library (e.g. document-only CSH import). */
export async function ignoreOrnamentSources(sources: string[]): Promise<void> {
  const list = [...new Set(sources.filter(Boolean))];
  if (!list.length) return;
  try {
    const db = await dbOpen();
    const now = Date.now();
    await new Promise<void>((res, rej) => {
      const tx = db.transaction(DELETED_STORE, 'readwrite');
      const st = tx.objectStore(DELETED_STORE);
      for (const source of list) st.put({ source, deletedAt: now } as TombstoneRec);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
      tx.onabort = () => rej(tx.error);
    });
  } catch (e) { console.warn('ornaments: could not ignore sources', e); }
}

/** All ornaments in the persistent library, oldest first. */
export async function listOrnaments(): Promise<OrnamentRec[]> {
  try {
    const recs = await dbDo<OrnamentRec[]>('readonly', s => s.getAll());
    return recs.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  } catch (e) {
    console.warn('ornaments: could not list library', e);
    return [];
  }
}

/** Find an existing library record with the same source key (dedupe by source). */
export async function findOrnamentBySource(source: string): Promise<OrnamentRec | undefined> {
  if (!source) return undefined;
  try {
    const all = await dbDo<OrnamentRec[]>('readonly', s => s.getAll());
    return all.find(o => o.source === source);
  } catch { return undefined; }
}

/** Add one ornament shape to the persistent library (reuses the existing record when source matches). */
export async function addOrnament(input: AddOrnamentInput): Promise<OrnamentRec> {
  const source = input.source || '';
  const existing = !input.id && source ? await findOrnamentBySource(source) : undefined;
  const rec: OrnamentRec = {
    id: input.id || existing?.id || 'o' + uid(),
    name: input.name || existing?.name || 'Ornament',
    source,
    subs: cloneSubs(input.subs || []),
    createdAt: existing?.createdAt ?? input.createdAt ?? Date.now(),
  };
  if (source && input.revive !== false) await reviveSource(source);
  await dbDo('readwrite', s => s.put(rec));
  ornamentBus.emit('change', rec);
  return rec;
}

/** Delete an ornament from the library and remember its source so folder scans don't re-add it. */
export async function removeOrnament(id: string): Promise<void> {
  let rec: OrnamentRec | undefined;
  try { rec = await dbDo<OrnamentRec | undefined>('readonly', s => s.get(id)); } catch { /* ignore */ }
  if (rec?.source) await tombstoneSource(rec.source);
  try { await dbDo('readwrite', s => s.delete(id)); } catch (e) { console.warn('ornaments: could not delete', e); }
  ornamentBus.emit('change');
}

/**
 * Scan the managed ornament folder (AppData/ornaments) and import every shape from
 * new .csh files into the library. Already-known shapes (same source key) and deleted
 * shapes (tombstoned) are skipped.
 */
export async function loadOrnamentsFromDir(): Promise<{ added: number; skipped: number; errors: string[]; files: number }> {
  const entries = await readOrnamentDirFiles();
  let existing: OrnamentRec[] = [];
  try { existing = await listOrnaments(); } catch { /* ignore */ }
  const known = new Set(existing.map(o => o.source).filter(Boolean));
  const deleted = await readTombstones();
  let added = 0, skipped = 0;
  const errors: string[] = [];
  const newRecs: OrnamentRec[] = [];
  const now = Date.now();
  for (const { file, path } of entries) {
    const fallback = file.name.replace(/\.[^.]+$/, '');
    try {
      const parsed = await parseCsh(await file.arrayBuffer(), fallback);
      skipped += parsed.skipped.length;
      for (let i = 0; i < parsed.shapes.length; i++) {
        const s = parsed.shapes[i];
        const source = `${path}#${i}`;
        if (known.has(source) || deleted.has(source)) continue;
        known.add(source);
        newRecs.push({
          id: 'o' + uid(),
          name: s.name,
          source,
          subs: cloneSubs(s.subs),
          createdAt: now + newRecs.length,
        });
      }
    } catch (e: any) {
      console.warn(`Ornaments: failed to parse "${file.name}"`, e);
      errors.push(`${file.name}: ${e?.message || e}`);
      skipped++;
    }
  }
  if (newRecs.length) {
    try {
      const db = await dbOpen();
      await new Promise<void>((res, rej) => {
        const tx = db.transaction(STORE, 'readwrite');
        const store = tx.objectStore(STORE);
        for (const rec of newRecs) store.put(rec);
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
      added = newRecs.length;
      ornamentBus.emit('change');
    } catch (e) {
      console.warn('ornaments: could not save folder ornaments', e);
      errors.push(String((e as any)?.message || e));
    }
  }
  return { added, skipped, errors, files: entries.length };
}

/** Draw a small preview canvas of a stored ornament. */
export function previewOrnamentRec(rec: OrnamentRec, px = 44): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const g = c.getContext('2d')!;
  const box = subsBox(rec.subs);
  const w = Math.max(1, box.w), h = Math.max(1, box.h);
  const k = (px - 8) / Math.max(w, h);
  g.translate((px - w * k) / 2 - box.x * k, (px - h * k) / 2 - box.y * k);
  g.scale(k, k);
  const path = pathOf(rec.subs);
  g.fillStyle = '#1a9ad6';
  g.strokeStyle = '#0f5f84';
  g.lineWidth = 2 / k;
  g.lineJoin = 'round';
  g.fill(path);
  g.stroke(path);
  return c;
}

/** Insert a stored ornament into the current document as an editable shape layer. */
export function insertOrnamentRecord(rec: OrnamentRec): any | null {
  const d = app.doc;
  if (!rec.subs.length) return null;
  const box = subsBox(rec.subs);
  const w = Math.max(1, box.w), h = Math.max(1, box.h);
  const n = mkShape('path', w, h);
  n.name = rec.name;
  n.shape!.subs = cloneSubs(rec.subs);
  n.fill = app.fill.type !== 'none' ? deepClone(app.fill) : solid('#1a9ad6');
  invalidate(n);
  const k = Math.min(1, (Math.min(d.w, d.h) * 0.5) / Math.max(w, h));
  const cx = box.x + w / 2, cy = box.y + h / 2;
  n.m = mul(T(d.w / 2, d.h / 2), mul(S(k, k), T(-cx, -cy)));
  d.add(n);
  d.commit();
  app.vp?.invalidate();
  return n;
}
