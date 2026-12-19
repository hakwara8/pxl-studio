import type { BN, Sub } from './types';
import { bn } from './geom';

/** One shape of a Photoshop custom-shape library, in zero-based local pixels. */
export interface CshShape { name: string; w: number; h: number; subs: Sub[] }

const FIX = 16777216; // signed 8.24 fixed point

/**
 * Photoshop .csh reader (container "cush" v1 + v2).
 *  v2: u32 count, then per shape: name (u32 UTF-16 length + units, padded to 4), u32 version, u32 length,
 *      body = u8 idLen + id + int32 top,left,bottom,right + 26-byte path records.
 *  v1: u32 reserved, u32 count, then records of keyed blocks name/rect/data.
 * Path records: selector u16 + 24 bytes; 0/3 = subpath length, 1/2/4/5 = bezier knot (3 points, vertical then horizontal).
 */
export function parseCSH(buf: ArrayBuffer): CshShape[] {
  const dv = new DataView(buf), n = buf.byteLength;
  const ascii = (o: number, l: number) => String.fromCharCode(...new Uint8Array(buf, o, l));
  if (n < 12 || ascii(0, 4) !== 'cush') throw new Error('ليس ملف .csh صالحاً');
  const ver = dv.getUint32(4);
  const out: CshShape[] = [];
  const units = (o: number, count: number) => {
    let s = '';
    for (let i = 0; i < count; i++) s += String.fromCharCode(dv.getUint16(o + i * 2));
    return s.replace(/\0+$/, '');
  };

  try {
    if (ver === 1) {
      let o = 16; // signature, version, reserved, count
      const count = dv.getUint32(12);
      for (let i = 0; i < count && o + 4 <= n; i++) {
        const len = dv.getUint32(o); o += 4;
        const end = Math.min(n, o + len);
        let name = '', rect: number[] | null = null, data: Uint8Array | null = null;
        while (o + 8 <= end) {
          const key = ascii(o, 4), blen = dv.getUint32(o + 4);
          const b = o + 8;
          if (key === 'name') name = units(b + 4, dv.getUint32(b));
          else if (key === 'rect') rect = [dv.getInt32(b), dv.getInt32(b + 4), dv.getInt32(b + 8), dv.getInt32(b + 12)];
          else if (key === 'data') data = new Uint8Array(buf, b, Math.min(blen, end - b));
          o = b + blen;
          if (o < end) o += (4 - (o % 4)) % 4;
        }
        o = end;
        if (rect && data) push(out, name, rect, data);
      }
    } else {
      const count = dv.getUint32(8);
      let o = 12;
      for (let i = 0; i < count && o + 4 <= n; i++) {
        const nameLen = dv.getUint32(o); o += 4;
        if (nameLen > 4096 || o + nameLen * 2 > n) break;
        const name = units(o, nameLen);
        o += nameLen * 2;
        o += (4 - (o % 4)) % 4;
        o += 4; // shape-record version
        const dlen = dv.getUint32(o); o += 4;
        if (o + dlen > n || dlen < 17) break;
        const end = o + dlen;
        const idLen = dv.getUint8(o);
        const r = o + 1 + idLen;
        const rect = [dv.getInt32(r), dv.getInt32(r + 4), dv.getInt32(r + 8), dv.getInt32(r + 12)];
        const ps = r + 16, plen = end - ps;
        push(out, name, rect, new Uint8Array(buf, ps, plen - (plen % 26)));
        o = end;
      }
    }
  } catch { /* tolerant: keep whatever was read */ }
  if (!out.length) throw new Error('لم أجد أشكالاً داخل ملف .csh');
  return out;
}

function push(out: CshShape[], name: string, rect: number[], data: Uint8Array) {
  const [top, left, bottom, right] = rect;
  const w = Math.abs(right - left) || 100, h = Math.abs(bottom - top) || 100;
  const subs = decodePath(data, w, h);
  if (subs.length) out.push({ name: name || `Shape ${out.length + 1}`, w, h, subs });
}

function decodePath(b: Uint8Array, w: number, h: number): Sub[] {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const recs = Math.floor(b.byteLength / 26);
  const subs: Sub[] = [], ops: number[] = [];
  const pt = (o: number) => ({ y: (dv.getInt32(o) / FIX) * h, x: (dv.getInt32(o + 4) / FIX) * w });
  for (let i = 0; i < recs; i++) {
    const o = i * 26, sel = dv.getUint16(o);
    if (sel !== 0 && sel !== 3) continue;
    const knots = dv.getUint16(o + 2), op = dv.getInt16(o + 4);
    const nodes: BN[] = [];
    for (let k = 0; k < knots && i + 1 < recs; k++) {
      const ko = (i + 1) * 26, ks = dv.getUint16(ko);
      if (ks !== 1 && ks !== 2 && ks !== 4 && ks !== 5) break;
      i++;
      const a = pt(ko + 10), inn = pt(ko + 2), out = pt(ko + 18);
      const node = bn(a.x, a.y, inn.x - a.x, inn.y - a.y, out.x - a.x, out.y - a.y);
      if (ks === 1 || ks === 4) node.sm = true;
      nodes.push(node);
    }
    if (nodes.length) { subs.push({ closed: sel === 0, n: nodes }); ops.push(op); }
  }
  // Photoshop "subtract" contours become holes: give them the opposite winding of the first contour
  const area = (s: Sub) => s.n.reduce((acc, p, i) => { const q = s.n[(i + 1) % s.n.length]; return acc + (p.x * q.y - q.x * p.y); }, 0);
  const a0 = subs.length ? Math.sign(area(subs[0])) || 1 : 1;
  subs.forEach((s, i) => {
    if (i === 0) return;
    const want = ops[i] === 2 ? -a0 : a0, have = Math.sign(area(s)) || want;
    if (have !== want) {
      s.n.reverse();
      s.n.forEach(p => { [p.ix, p.ox] = [p.ox, p.ix]; [p.iy, p.oy] = [p.oy, p.iy]; });
    }
  });
  return subs;
}
