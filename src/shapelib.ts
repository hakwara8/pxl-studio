import { Emitter, uid } from './util';
import type { Sub } from './types';
import { app } from './app';
import { mkShape, solid } from './doc';
import { mul, S, T } from './geom';
import { parseCSH } from './cshio';

export interface LibShape { id: string; name: string; set: string; w: number; h: number; subs: Sub[] }

const dbp = (): Promise<IDBDatabase> => new Promise((res, rej) => {
  const rq = indexedDB.open('pxl-shapes', 1);
  rq.onupgradeneeded = () => rq.result.createObjectStore('shapes', { keyPath: 'id' });
  rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error);
});
const tx = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> => {
  const db = await dbp();
  return new Promise((res, rej) => {
    const t = db.transaction('shapes', mode);
    const rq = fn(t.objectStore('shapes'));
    t.oncomplete = () => res(rq ? (rq as IDBRequest<T>).result : undefined);
    t.onerror = () => rej(t.error);
  });
};

/** Custom shapes imported from Photoshop .csh libraries (kept between sessions). */
class ShapeLib extends Emitter {
  shapes: LibShape[] = [];
  ready: Promise<void> | null = null;
  init() {
    return (this.ready ??= (async () => {
      try { this.shapes = ((await tx<LibShape[]>('readonly', s => s.getAll())) || []).sort((a, b) => a.set.localeCompare(b.set)); this.emit('change'); } catch { /* storage unavailable */ }
    })());
  }
  sets() { return [...new Set(this.shapes.map(s => s.set))]; }
  async addSet(set: string, shapes: { name: string; w: number; h: number; subs: Sub[] }[]) {
    const recs: LibShape[] = shapes.map(s => ({ id: 's' + uid(), set, ...s }));
    this.shapes.push(...recs);
    try { await tx('readwrite', s => { recs.forEach(r => s.put(r)); }); } catch { /* not persisted */ }
    this.emit('change');
    return recs.length;
  }
  async removeSet(set: string) {
    const ids = this.shapes.filter(s => s.set === set).map(s => s.id);
    this.shapes = this.shapes.filter(s => s.set !== set);
    try { await tx('readwrite', s => { ids.forEach(i => s.delete(i)); }); } catch { /* ignore */ }
    this.emit('change');
  }
}
export const shapeLib = new ShapeLib();

export async function importCshFile(f: File): Promise<number> {
  const shapes = parseCSH(await f.arrayBuffer());
  const set = f.name.replace(/\.csh$/i, '');
  const n = await shapeLib.addSet(set, shapes);
  app.toast(`تم استيراد ${n} شكل من «${set}» — تبويب الزخارف`, 5000);
  app.emit('dock', 'orn');
  return n;
}

export function insertShape(s: LibShape) {
  const d = app.doc;
  const n = mkShape('path', s.w, s.h);
  n.shape!.subs = JSON.parse(JSON.stringify(s.subs));
  n.name = s.name;
  n.fill = solid(app.brush.color);
  const k = Math.min(1, (Math.min(d.w, d.h) * 0.4) / Math.max(s.w, s.h));
  n.m = mul(T(d.w / 2, d.h / 2), mul(S(k, k), T(-s.w / 2, -s.h / 2)));
  d.add(n);
  d.select([n.id]);
  app.commit();
}
