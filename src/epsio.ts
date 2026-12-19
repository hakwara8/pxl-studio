import type { M as Mat, PNode, Sub, BN } from './types';
import { mkShape, solid, nonePaint } from './doc';
import { bn } from './geom';
import { invalidate } from './layout';

export interface EpsResult { nodes: PNode[]; w: number; h: number; lossy: string[] }

/* ------------------------------------------------------------------ tokenizer */
type Tok = number | { n: string; lit: boolean } | { proc: Tok[] } | { s: string };
const WS = /[\s\0]/, DELIM = /[()<>\[\]{}\/%]/;

function tokenize(src: string): Tok[] {
  let i = 0;
  const n = src.length;
  const stack: Tok[][] = [[]];
  const out = () => stack[stack.length - 1];
  while (i < n) {
    const c = src[i];
    if (WS.test(c)) { i++; continue; }
    if (c === '%') {
      let e = src.indexOf('\n', i); if (e < 0) e = n;
      const line = src.slice(i, e);
      const m = /^%%Begin(?:Binary|Data):\s*(\d+)\s*(\w*)\s*(\w*)/.exec(line);
      i = e + 1;
      if (m && /binary|bytes/i.test(m[2] + ' ' + m[3] + (m[0].includes('Binary') ? 'binary' : ''))) i += parseInt(m[1], 10);
      continue;
    }
    if (c === '(') {
      let d = 1, j = i + 1, s = '';
      while (j < n && d > 0) {
        const ch = src[j];
        if (ch === '\\') { s += src[j + 1] ?? ''; j += 2; continue; }
        if (ch === '(') d++; else if (ch === ')') { d--; if (!d) break; }
        s += ch; j++;
      }
      out().push({ s }); i = j + 1; continue;
    }
    if (c === '<') {
      if (src[i + 1] === '<') { out().push({ n: '<<', lit: false }); i += 2; continue; }
      if (src[i + 1] === '~') { const e = src.indexOf('~>', i + 2); i = e < 0 ? n : e + 2; out().push({ s: '' }); continue; }
      const e = src.indexOf('>', i + 1); i = e < 0 ? n : e + 1; out().push({ s: '' }); continue;
    }
    if (c === '>') { if (src[i + 1] === '>') { out().push({ n: '>>', lit: false }); i += 2; } else i++; continue; }
    if (c === '[' || c === ']') { out().push({ n: c, lit: false }); i++; continue; }
    if (c === '{') { stack.push([]); i++; continue; }
    if (c === '}') { if (stack.length > 1) { const body = stack.pop()!; out().push({ proc: body }); } i++; continue; }
    if (c === ')') { i++; continue; }
    if (c === '/') {
      let j = i + 1;
      if (src[j] === '/') j++;
      const st = j;
      while (j < n && !WS.test(src[j]) && !DELIM.test(src[j])) j++;
      out().push({ n: src.slice(st, j), lit: true }); i = j; continue;
    }
    let j = i;
    while (j < n && !WS.test(src[j]) && !DELIM.test(src[j])) j++;
    if (j === i) { i++; continue; }
    const w = src.slice(i, j);
    i = j;
    if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(w)) out().push(parseFloat(w));
    else if (/^\d+#[0-9a-zA-Z]+$/.test(w)) { const [r, v] = w.split('#'); out().push(parseInt(v, +r)); }
    else out().push({ n: w, lit: false });
  }
  while (stack.length > 1) { const b = stack.pop()!; stack[stack.length - 1].push({ proc: b }); }
  return stack[0];
}

/* ------------------------------------------------------------------ interpreter */
type Val = number | boolean | string | { mark: true } | { name: string } | { proc: Tok[] } | Val[] | Map<string, Val> | null;
interface GS { ctm: Mat; path: Sub[]; cur: { x: number; y: number } | null; start: { x: number; y: number } | null; fill: string; stroke: string; lw: number; cap: 'butt' | 'round' | 'square'; join: 'miter' | 'round' | 'bevel'; dash: number[] }
const MARK = { mark: true as const };
class Exit extends Error {}
class Stop extends Error {}

const mulM = (a: Mat, b: Mat): Mat => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const hex = (r: number, g: number, b: number) => '#' + [r, g, b].map(v => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
const cmyk = (c: number, m: number, y: number, k: number) => hex((1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k));
function hsb(h: number, s: number, v: number) {
  const f = (n: number) => { const k = (n + h * 6) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return hex(f(5), f(3), f(1));
}

class Interp {
  st: Val[] = [];
  user = new Map<string, Val>();
  dicts: Map<string, Val>[] = [this.user];
  gs: GS = { ctm: [1, 0, 0, 1, 0, 0], path: [], cur: null, start: null, fill: '#000000', stroke: '#000000', lw: 1, cap: 'butt', join: 'miter', dash: [] };
  gstack: GS[] = [];
  nodes: PNode[] = [];
  lossy = new Set<string>();
  steps = 0;
  last: { node: PNode; sig: string } | null = null;
  evenodd = false;
  ai = false;
  builtins = new Map<string, () => void>();

  constructor() { this.defineBuiltins(); }

  pop(): Val { return this.st.length ? this.st.pop()! : 0; }
  num(): number { const v = this.pop(); return typeof v === 'number' ? v : typeof v === 'boolean' ? +v : 0; }
  push(v: Val) { this.st.push(v); }
  cloneGS(): GS { return { ...this.gs, ctm: [...this.gs.ctm] as Mat, path: JSON.parse(JSON.stringify(this.gs.path)), cur: this.gs.cur && { ...this.gs.cur }, start: this.gs.start && { ...this.gs.start }, dash: [...this.gs.dash] }; }

  run(toks: Tok[]) { for (const t of toks) this.step(t); }

  step(t: Tok) {
    if (++this.steps > 6_000_000) throw new Error('الملف معقد جداً');
    if (typeof t === 'number') { this.push(t); return; }
    if ('s' in t) { this.push(t.s); return; }
    if ('proc' in t) { this.push({ proc: t.proc }); return; }
    if (t.lit) { this.push({ name: t.n }); return; }
    this.exec(t.n);
  }

  lookup(name: string): Val | undefined {
    for (let i = this.dicts.length - 1; i >= 0; i--) if (this.dicts[i].has(name)) return this.dicts[i].get(name);
    return undefined;
  }

  exec(name: string) {
    const v = this.lookup(name);
    if (v !== undefined) {
      if (v && typeof v === 'object' && 'proc' in v) this.run(v.proc); else this.push(v);
      return;
    }
    const b = this.builtins.get(name);
    if (b) b();
    // unknown operators are ignored on purpose: we only care about geometry
  }

  runVal(v: Val) { if (v && typeof v === 'object' && 'proc' in v) this.run(v.proc); else if (v && typeof v === 'object' && 'name' in v) this.exec(v.name); }

  /* ---- path building (device space) ---- */
  dev(x: number, y: number) { const m = this.gs.ctm; return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] }; }
  user_(x: number, y: number) {
    const [a, b, c, d, e, f] = this.gs.ctm, det = a * d - b * c || 1;
    return { x: (d * (x - e) - c * (y - f)) / det, y: (-b * (x - e) + a * (y - f)) / det };
  }
  curSub(): Sub | null { const p = this.gs.path; return p.length ? p[p.length - 1] : null; }
  moveto(x: number, y: number) {
    const p = this.dev(x, y);
    this.gs.path.push({ closed: false, n: [bn(p.x, p.y)] });
    this.gs.cur = { x, y }; this.gs.start = { x, y };
  }
  lineto(x: number, y: number) {
    if (!this.gs.cur) { this.moveto(x, y); return; }
    const s = this.curSub(); if (!s || s.closed) { this.moveto(this.gs.cur.x, this.gs.cur.y); }
    const p = this.dev(x, y); this.curSub()!.n.push(bn(p.x, p.y));
    this.gs.cur = { x, y };
  }
  curveto(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) {
    if (!this.gs.cur) this.moveto(x1, y1);
    let s = this.curSub(); if (!s || s.closed) { this.moveto(this.gs.cur!.x, this.gs.cur!.y); s = this.curSub(); }
    const a = s!.n[s!.n.length - 1], c1 = this.dev(x1, y1), c2 = this.dev(x2, y2), e = this.dev(x3, y3);
    a.ox = c1.x - a.x; a.oy = c1.y - a.y;
    s!.n.push(bn(e.x, e.y, c2.x - e.x, c2.y - e.y));
    this.gs.cur = { x: x3, y: y3 };
  }
  closepath() {
    const s = this.curSub();
    if (!s || s.closed || !s.n.length) return;
    const a = s.n[0], b = s.n[s.n.length - 1];
    if (s.n.length > 1 && Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) { a.ix = b.ix; a.iy = b.iy; s.n.pop(); }
    s.closed = true;
    if (this.gs.start) this.gs.cur = { ...this.gs.start };
  }
  arc(cx: number, cy: number, r: number, a1: number, a2: number, ccw: boolean) {
    let t0 = (a1 * Math.PI) / 180, t1 = (a2 * Math.PI) / 180;
    if (ccw) { while (t1 < t0) t1 += 2 * Math.PI; } else { while (t1 > t0) t1 -= 2 * Math.PI; }
    const sx = cx + r * Math.cos(t0), sy = cy + r * Math.sin(t0);
    if (this.gs.cur) this.lineto(sx, sy); else this.moveto(sx, sy);
    const segs = Math.max(1, Math.ceil(Math.abs(t1 - t0) / (Math.PI / 2) - 1e-9)), dt = (t1 - t0) / segs, k = (4 / 3) * Math.tan(dt / 4);
    for (let i = 0; i < segs; i++) {
      const a = t0 + i * dt, b = a + dt;
      this.curveto(cx + r * (Math.cos(a) - k * Math.sin(a)), cy + r * (Math.sin(a) + k * Math.cos(a)), cx + r * (Math.cos(b) + k * Math.sin(b)), cy + r * (Math.sin(b) - k * Math.cos(b)), cx + r * Math.cos(b), cy + r * Math.sin(b));
    }
  }

  /* ---- painting ---- */
  sig() { return JSON.stringify(this.gs.path.map(s => s.n.map(p => [p.x, p.y, p.ix, p.iy, p.ox, p.oy]))); }
  paint(kind: 'fill' | 'stroke') {
    const g = this.gs;
    const subs = g.path.filter(s => s.n.length > 1 || (kind === 'fill' && s.closed));
    if (!subs.length) return;
    const sig = this.sig();
    if (kind === 'stroke' && this.last && this.last.sig === sig && this.last.node.stroke.paint.type === 'none') {
      this.applyStroke(this.last.node);
      return;
    }
    const n = mkShape('path', 0, 0);
    n.shape!.subs = JSON.parse(JSON.stringify(subs));
    n.name = kind === 'fill' ? 'Fill' : 'Stroke';
    if (kind === 'fill') { n.fill = solid(g.fill); n.stroke.paint = nonePaint(); (n as any).__eo = this.evenodd; this.last = { node: n, sig }; }
    else { n.fill = nonePaint(); this.applyStroke(n); this.last = null; }
    this.nodes.push(n);
  }
  applyStroke(n: PNode) {
    const g = this.gs, m = g.ctm, sc = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
    n.stroke.paint = solid(g.stroke);
    n.stroke.width = Math.max(0.01, g.lw * sc);
    n.stroke.cap = g.cap; n.stroke.join = g.join;
    if (g.dash.length) n.stroke.dash = (g.dash[0] * sc) / Math.max(0.01, n.stroke.width);
  }

  /* ---- operators ---- */
  defineBuiltins() {
    const B = this.builtins, st = this.st;
    const def = (names: string, fn: () => void) => names.split(' ').forEach(n => B.set(n, fn));
    const bin = (f: (a: number, b: number) => number) => () => { const b = this.num(), a = this.num(); this.push(f(a, b)); };
    const un = (f: (a: number) => number) => () => this.push(f(this.num()));

    // stack
    def('pop', () => { this.pop(); });
    def('exch', () => { const b = this.pop(), a = this.pop(); this.push(b); this.push(a); });
    def('dup', () => { const a = this.pop(); this.push(a); this.push(a); });
    def('copy', () => { const n = this.num(); if (n > 0 && n <= st.length) st.push(...st.slice(-n)); });
    def('index', () => { const n = this.num(); this.push(st[st.length - 1 - n] ?? 0); });
    def('clear', () => { st.length = 0; });
    def('count', () => this.push(st.length));
    def('roll', () => {
      const j = this.num(), n = this.num();
      if (n <= 0 || n > st.length) return;
      const a = st.splice(st.length - n, n), k = ((j % n) + n) % n;
      st.push(...a.slice(n - k), ...a.slice(0, n - k));
    });
    def('mark', () => this.push(MARK));
    def('[', () => this.push(MARK));
    def(']', () => { const a: Val[] = []; while (st.length) { const v = st.pop()!; if (v === MARK) break; a.unshift(v); } this.push(a); });
    def('<<', () => this.push(MARK));
    def('>>', () => { const a: Val[] = []; while (st.length) { const v = st.pop()!; if (v === MARK) break; a.unshift(v); } const m = new Map<string, Val>(); for (let i = 0; i + 1 < a.length; i += 2) { const k = a[i]; if (k && typeof k === 'object' && 'name' in k) m.set(k.name, a[i + 1]); } this.push(m); });
    def('cleartomark', () => { while (st.length && st.pop() !== MARK); });
    def('counttomark', () => { let c = 0; for (let i = st.length - 1; i >= 0 && st[i] !== MARK; i--) c++; this.push(c); });
    // math & logic
    def('add', bin((a, b) => a + b)); def('sub', bin((a, b) => a - b)); def('mul', bin((a, b) => a * b));
    def('div', bin((a, b) => (b ? a / b : 0))); def('idiv', bin((a, b) => (b ? Math.trunc(a / b) : 0))); def('mod', bin((a, b) => (b ? a % b : 0)));
    def('neg', un(a => -a)); def('abs', un(Math.abs)); def('sqrt', un(Math.sqrt)); def('ln', un(Math.log)); def('log', un(Math.log10));
    def('sin', un(a => Math.sin((a * Math.PI) / 180))); def('cos', un(a => Math.cos((a * Math.PI) / 180)));
    def('atan', bin((a, b) => { let d = (Math.atan2(a, b) * 180) / Math.PI; if (d < 0) d += 360; return d; }));
    def('exp', bin(Math.pow)); def('truncate cvi', un(Math.trunc)); def('round', un(a => Math.floor(a + 0.5))); def('floor', un(Math.floor)); def('ceiling', un(Math.ceil)); def('cvr', un(a => a));
    def('max', bin(Math.max)); def('min', bin(Math.min));
    const cmp = (f: (a: number, b: number) => boolean) => () => { const b = this.pop(), a = this.pop(); this.push(typeof a === 'number' && typeof b === 'number' ? f(a, b) : f(0, 0) && a === b); };
    def('lt', cmp((a, b) => a < b)); def('gt', cmp((a, b) => a > b)); def('le', cmp((a, b) => a <= b)); def('ge', cmp((a, b) => a >= b));
    def('eq', () => { const b = this.pop(), a = this.pop(); this.push(a === b); }); def('ne', () => { const b = this.pop(), a = this.pop(); this.push(a !== b); });
    def('and', () => { const b = this.pop(), a = this.pop(); this.push(typeof a === 'boolean' ? a && !!b : (a as number) & (b as number)); });
    def('or', () => { const b = this.pop(), a = this.pop(); this.push(typeof a === 'boolean' ? a || !!b : (a as number) | (b as number)); });
    def('not', () => { const a = this.pop(); this.push(typeof a === 'boolean' ? !a : ~(a as number)); });
    def('true', () => this.push(true)); def('false', () => this.push(false));
    // control
    def('if', () => { const p = this.pop(), c = this.pop(); if (c) this.runVal(p); });
    def('ifelse', () => { const e = this.pop(), p = this.pop(), c = this.pop(); this.runVal(c ? p : e); });
    def('exec', () => this.runVal(this.pop()));
    def('repeat', () => { const p = this.pop(), n = this.num(); try { for (let i = 0; i < n && i < 100000; i++) this.runVal(p); } catch (e) { if (!(e instanceof Exit)) throw e; } });
    def('for', () => { const p = this.pop(), lim = this.num(), inc = this.num(), ini = this.num(); try { for (let v = ini, k = 0; (inc > 0 ? v <= lim : v >= lim) && k < 100000; v += inc, k++) { this.push(v); this.runVal(p); } } catch (e) { if (!(e instanceof Exit)) throw e; } });
    def('loop', () => { const p = this.pop(); try { for (let k = 0; k < 100000; k++) this.runVal(p); } catch (e) { if (!(e instanceof Exit)) throw e; } });
    def('exit', () => { throw new Exit(); });
    def('forall', () => { const p = this.pop(), a = this.pop(); if (Array.isArray(a)) try { for (const v of a) { this.push(v); this.runVal(p); } } catch (e) { if (!(e instanceof Exit)) throw e; } });
    def('stopped', () => { const p = this.pop(); try { this.runVal(p); this.push(false); } catch (e) { if (e instanceof Stop) this.push(true); else throw e; } });
    def('stop', () => { throw new Stop(); });
    def('bind', () => {}); def('readonly executeonly noaccess', () => {});
    def('quit', () => { throw new Stop(); });
    // dictionaries / arrays
    def('def', () => { const v = this.pop(), k = this.pop(); if (k && typeof k === 'object' && 'name' in k) this.dicts[this.dicts.length - 1].set(k.name, v); });
    def('store', () => { const v = this.pop(), k = this.pop(); if (k && typeof k === 'object' && 'name' in k) { for (let i = this.dicts.length - 1; i >= 0; i--) if (this.dicts[i].has(k.name)) { this.dicts[i].set(k.name, v); return; } this.dicts[this.dicts.length - 1].set(k.name, v); } });
    def('load', () => { const k = this.pop(); if (k && typeof k === 'object' && 'name' in k) { const v = this.lookup(k.name); this.push(v !== undefined ? v : { proc: [{ n: k.name, lit: false }] }); } });
    def('known', () => { const k = this.pop(), d = this.pop(); this.push(d instanceof Map && !!k && typeof k === 'object' && 'name' in k && d.has(k.name)); });
    def('where', () => { const k = this.pop(); this.push(false); void k; });
    def('dict', () => { this.pop(); this.push(new Map()); });
    def('userdict', () => this.push(this.user)); def('systemdict globaldict currentdict', () => this.push(this.dicts[this.dicts.length - 1]));
    def('begin', () => { const d = this.pop(); if (d instanceof Map) this.dicts.push(d); });
    def('end', () => { if (this.dicts.length > 1) this.dicts.pop(); });
    def('array', () => { const n = this.num(); this.push(new Array(Math.max(0, n)).fill(0)); });
    def('length', () => { const a = this.pop(); this.push(Array.isArray(a) ? a.length : typeof a === 'string' ? a.length : a instanceof Map ? a.size : 0); });
    def('get', () => { const i = this.pop(), a = this.pop(); if (Array.isArray(a)) this.push(a[i as number] ?? 0); else if (a instanceof Map && i && typeof i === 'object' && 'name' in i) this.push(a.get(i.name) ?? 0); else this.push(0); });
    def('put', () => { const v = this.pop(), i = this.pop(), a = this.pop(); if (Array.isArray(a)) a[i as number] = v; else if (a instanceof Map && i && typeof i === 'object' && 'name' in i) a.set(i.name, v); });
    def('aload', () => { const a = this.pop(); if (Array.isArray(a)) { st.push(...a); this.push(a); } });
    def('astore', () => { const a = this.pop(); if (Array.isArray(a)) { for (let i = a.length - 1; i >= 0; i--) a[i] = this.pop(); this.push(a); } });
    def('save', () => { this.gstack.push(this.cloneGS()); this.push(0); });
    def('restore', () => { this.pop(); const g = this.gstack.pop(); if (g) this.gs = g; });
    // graphics state
    def('gsave q', () => { this.gstack.push(this.cloneGS()); });
    def('grestore Q', () => { const g = this.gstack.pop(); if (g) this.gs = g; });
    def('matrix', () => this.push([1, 0, 0, 1, 0, 0]));
    def('currentmatrix', () => { const a = this.pop(); if (Array.isArray(a)) { a.splice(0, 6, ...this.gs.ctm); this.push(a); } });
    def('setmatrix', () => { const a = this.pop(); if (Array.isArray(a) && a.length >= 6) this.gs.ctm = a.slice(0, 6) as Mat; });
    def('initmatrix', () => { this.gs.ctm = [1, 0, 0, 1, 0, 0]; });
    const concat = (m: Mat) => { this.gs.ctm = mulM(this.gs.ctm, m); };
    def('translate', () => { const y = this.num(), x = this.num(); concat([1, 0, 0, 1, x, y]); });
    def('scale', () => { const y = this.num(), x = this.num(); concat([x, 0, 0, y, 0, 0]); });
    def('rotate', () => { const a = (this.num() * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); concat([c, s, -s, c, 0, 0]); });
    def('concat', () => { const a = this.pop(); if (Array.isArray(a) && a.length >= 6) concat(a.slice(0, 6).map(Number) as Mat); });
    def('setlinewidth w', () => { this.gs.lw = this.num(); });
    def('setlinecap J', () => { this.gs.cap = (['butt', 'round', 'square'] as const)[this.num()] || 'butt'; });
    def('setlinejoin j', () => { this.gs.join = (['miter', 'round', 'bevel'] as const)[this.num()] || 'miter'; });
    def('setmiterlimit M setflat i setoverprint O R', () => { this.pop(); });
    def('setdash d', () => { this.num(); const a = this.pop(); this.gs.dash = Array.isArray(a) ? a.map(Number).filter(x => x > 0) : []; });
    const both = (c: string) => { this.gs.fill = c; this.gs.stroke = c; };
    def('setgray', () => { const g = this.num(); both(hex(g, g, g)); });
    def('setrgbcolor', () => { const b = this.num(), g = this.num(), r = this.num(); both(hex(r, g, b)); });
    def('setcmykcolor', () => { const k = this.num(), y = this.num(), m = this.num(), c = this.num(); both(cmyk(c, m, y, k)); });
    def('sethsbcolor', () => { const v = this.num(), s = this.num(), h = this.num(); both(hsb(h, s, v)); });
    // path
    def('newpath n np', () => { this.gs.path = []; this.gs.cur = null; this.gs.start = null; });
    def('moveto m mo', () => { const y = this.num(), x = this.num(); this.moveto(x, y); });
    def('lineto l li', () => { const y = this.num(), x = this.num(); this.lineto(x, y); });
    def('rmoveto', () => { const dy = this.num(), dx = this.num(), c = this.gs.cur || { x: 0, y: 0 }; this.moveto(c.x + dx, c.y + dy); });
    def('rlineto', () => { const dy = this.num(), dx = this.num(), c = this.gs.cur || { x: 0, y: 0 }; this.lineto(c.x + dx, c.y + dy); });
    def('curveto c cv', () => { const y3 = this.num(), x3 = this.num(), y2 = this.num(), x2 = this.num(), y1 = this.num(), x1 = this.num(); this.curveto(x1, y1, x2, y2, x3, y3); });
    def('rcurveto', () => { const c = this.gs.cur || { x: 0, y: 0 }, y3 = this.num(), x3 = this.num(), y2 = this.num(), x2 = this.num(), y1 = this.num(), x1 = this.num(); this.curveto(c.x + x1, c.y + y1, c.x + x2, c.y + y2, c.x + x3, c.y + y3); });
    def('v', () => { const y3 = this.num(), x3 = this.num(), y2 = this.num(), x2 = this.num(), c = this.gs.cur || { x: x2, y: y2 }; this.curveto(c.x, c.y, x2, y2, x3, y3); });
    def('y', () => { const y3 = this.num(), x3 = this.num(), y1 = this.num(), x1 = this.num(); this.curveto(x1, y1, x3, y3, x3, y3); });
    def('closepath h cp', () => this.closepath());
    def('currentpoint', () => { const c = this.gs.cur || { x: 0, y: 0 }; this.push(c.x); this.push(c.y); });
    def('arc', () => { const a2 = this.num(), a1 = this.num(), r = this.num(), y = this.num(), x = this.num(); this.arc(x, y, r, a1, a2, true); });
    def('arcn', () => { const a2 = this.num(), a1 = this.num(), r = this.num(), y = this.num(), x = this.num(); this.arc(x, y, r, a1, a2, false); });
    const rect = (then: () => void) => () => { const h = this.num(), w = this.num(), y = this.num(), x = this.num(); this.gs.path = []; this.moveto(x, y); this.lineto(x + w, y); this.lineto(x + w, y + h); this.lineto(x, y + h); this.closepath(); then(); this.gs.path = []; };
    def('rectfill', rect(() => this.paint('fill'))); def('rectstroke', rect(() => this.paint('stroke')));
    def('clip eoclip rectclip initclip clippath W W*', () => { this.lossy.add('القص (clip)'); });
    // Adobe PDF-engine (AGM) short names, used by Illustrator CS+ EPS files
    def('clp', () => { this.lossy.add('القص (clip)'); this.gs.path = []; this.gs.cur = null; });
    def('cmyk', () => { const k = this.num(), y = this.num(), m = this.num(), c = this.num(); both(cmyk(c, m, y, k)); });
    def('rgb', () => { const b = this.num(), g = this.num(), r = this.num(); both(hex(r, g, b)); });
    def('gry', () => { const g = this.num(); both(hex(g, g, g)); });
    def('ct', () => { const a = this.pop(); if (Array.isArray(a) && a.length >= 6) concat(a.slice(0, 6).map(Number) as Mat); });
    def('pgsv', () => { this.gstack.push(this.cloneGS()); });
    def('pgrs', () => { const g = this.gstack.pop(); if (g) this.gs = g; });
    def('sop', () => { this.pop(); });
    def('sh shfill', () => { this.lossy.add('التدرجات'); });
    const clear = () => { this.gs.path = []; this.gs.cur = null; };
    def('fill', () => { this.evenodd = false; this.paint('fill'); clear(); });
    def('eofill', () => { this.evenodd = true; this.paint('fill'); this.evenodd = false; clear(); });
    def('stroke', () => { this.paint('stroke'); clear(); });
    def('image imagemask colorimage', () => { this.lossy.add('الصور النقطية'); });
    def('show ashow widthshow awidthshow kshow xshow yshow xyshow findfont scalefont setfont selectfont makefont', () => { this.lossy.add('النصوص'); });

    /* Adobe Illustrator short operators (used when the prolog is skipped or not redefined) */
    const AI: [string, () => void][] = [
      ['f', () => { this.closepath(); this.paint('fill'); clear(); }], ['F', () => { this.paint('fill'); clear(); }],
      ['s', () => { this.closepath(); this.paint('stroke'); clear(); }], ['S', () => { this.paint('stroke'); clear(); }],
      ['b', () => { this.closepath(); this.paint('fill'); this.paint('stroke'); clear(); }], ['B', () => { this.paint('fill'); this.paint('stroke'); clear(); }],
      ['N', clear],
      ['g', () => { const g = this.num(); this.gs.fill = hex(g, g, g); }], ['G', () => { const g = this.num(); this.gs.stroke = hex(g, g, g); }],
      ['k', () => { const k = this.num(), y = this.num(), m = this.num(), c = this.num(); this.gs.fill = cmyk(c, m, y, k); }],
      ['K', () => { const k = this.num(), y = this.num(), m = this.num(), c = this.num(); this.gs.stroke = cmyk(c, m, y, k); }],
      ['Xa', () => { const b = this.num(), g = this.num(), r = this.num(); this.gs.fill = hex(r, g, b); }],
      ['XA', () => { const b = this.num(), g = this.num(), r = this.num(); this.gs.stroke = hex(r, g, b); }],
      ['Xk', () => { const k = this.num(), y = this.num(), m = this.num(), c = this.num(); this.gs.fill = cmyk(c, m, y, k); }],
      ['XK', () => { const k = this.num(), y = this.num(), m = this.num(), c = this.num(); this.gs.stroke = cmyk(c, m, y, k); }],
      ['D', () => { this.evenodd = this.num() === 1; }],
    ];
    for (const [n, fn] of AI) if (!B.has(n)) B.set(n, fn);
    // in Illustrator files lowercase/uppercase w/j/J/M/d/i/O/R keep their PS meaning defined above
  }
}

/* ------------------------------------------------------------------ importer */
export function importEPS(buf: ArrayBuffer): EpsResult {
  let bytes = new Uint8Array(buf);
  // DOS EPS binary header (C5 D0 D3 C6): PostScript section offset/length
  if (bytes.length > 30 && bytes[0] === 0xc5 && bytes[1] === 0xd0 && bytes[2] === 0xd3 && bytes[3] === 0xc6) {
    const dv = new DataView(buf), off = dv.getUint32(4, true), len = dv.getUint32(8, true);
    if (off && len && off + len <= bytes.length) bytes = bytes.subarray(off, off + len);
  }
  const src = new TextDecoder('latin1').decode(bytes);
  if (!/^%!/.test(src.trimStart().slice(0, 4)) && !src.slice(0, 2000).includes('%!PS')) throw new Error('ليس ملف EPS/PostScript صالحاً');

  // bounding box: last numeric (HiRes preferred) entry — "(atend)" files put it in the trailer
  const bbRe = /%%(HiRes)?BoundingBox:\s*([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g;
  let bb: number[] | null = null, hi: number[] | null = null, m: RegExpExecArray | null;
  while ((m = bbRe.exec(src))) { const v = [m[2], m[3], m[4], m[5]].map(Number); if (m[1]) hi = v; else bb = v; }
  const box = hi || bb;

  const ip = new Interp();
  ip.ai = /%%Creator:\s*Adobe Illustrator|^%AI\d?_/m.test(src.slice(0, 20000));
  let body = src;
  if (ip.ai) {
    const e = Math.max(src.indexOf('%%EndSetup'), src.indexOf('%%EndProlog'));
    if (e > 0) body = src.slice(e);
  }
  let toks: Tok[];
  try { toks = tokenize(body); } catch { throw new Error('تعذر قراءة ملف EPS'); }
  try { ip.run(toks); } catch (e) { if (!(e instanceof Stop) && !(e instanceof Exit)) { if (!ip.nodes.length) throw e; ip.lossy.add('جزء من الملف لم يُقرأ'); } }

  const nodes = ip.nodes;
  if (!nodes.length) throw new Error('لم أجد مسارات فيكتور داخل هذا الـ EPS (قد يكون صورة نقطية أو ملفاً مضغوطاً). جرّب حفظه كـ SVG من البرنامج الأصلي.');

  // page space (y up) -> document space (y down, origin at the bounding box corner)
  let llx = 0, lly = 0, urx = 0, ury = 0;
  if (box && box[2] > box[0] && box[3] > box[1]) [llx, lly, urx, ury] = box;
  else {
    llx = lly = Infinity; urx = ury = -Infinity;
    for (const n of nodes) for (const s of n.shape!.subs) for (const p of s.n) { llx = Math.min(llx, p.x); urx = Math.max(urx, p.x); lly = Math.min(lly, p.y); ury = Math.max(ury, p.y); }
  }
  const w = Math.max(1, Math.round(urx - llx)), h = Math.max(1, Math.round(ury - lly));
  for (const n of nodes) {
    for (const s of n.shape!.subs) for (const p of s.n as BN[]) { p.x -= llx; p.y = ury - p.y; p.iy = -p.iy; p.oy = -p.oy; }
    invalidate(n);
  }
  return { nodes, w, h, lossy: [...ip.lossy] };
}
