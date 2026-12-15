export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
let uc = 0;
export const uid = () => 'n' + (++uc).toString(36) + Math.random().toString(36).slice(2, 6);

export class Emitter {
  private m = new Map<string, Set<(...a: any[]) => void>>();
  on(k: string, f: (...a: any[]) => void) {
    if (!this.m.has(k)) this.m.set(k, new Set());
    this.m.get(k)!.add(f);
    return () => this.m.get(k)!.delete(f);
  }
  emit(k: string, ...a: any[]) { this.m.get(k)?.forEach(f => f(...a)); }
}

type Kid = Node | string | null | false | undefined;
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, any> = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const k in attrs) {
    const v = attrs[k];
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') (e as any)[k] = v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c !== null && c !== false && c !== undefined) e.append(c as any);
  return e;
}

const cc = document.createElement('canvas').getContext('2d')!;
/** Normalize any CSS color to #rrggbb (alpha ignored) */
export function toHex(c: string): string {
  if (!c || c === 'none' || c === 'transparent') return '#000000';
  cc.fillStyle = '#000000';
  cc.fillStyle = c;
  const v = cc.fillStyle as string;
  if (v.startsWith('#')) return v.length === 4 ? '#' + [...v.slice(1)].map(x => x + x).join('') : v.slice(0, 7);
  const m = v.match(/[\d.]+/g);
  return m ? '#' + [0, 1, 2].map(i => Math.round(+m[i]).toString(16).padStart(2, '0')).join('') : '#000000';
}
export const dl = (a: number, b: number) => Math.hypot(a, b);
export const deg = (r: number) => (r * 180) / Math.PI;
export const rad = (d: number) => (d * Math.PI) / 180;
export const r3 = (n: number) => Math.round(n * 1000) / 1000;
