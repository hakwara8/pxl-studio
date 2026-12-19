import type { PNode, Paint, Box, M, Sub } from './types';
import type { Doc } from './doc';
import { mkNode, mkShape, mkText, solid, nonePaint, hasFx } from './doc';
import { shapeSubs, subsToD, parseD, T, S, mul, I } from './geom';
import { localBox, textLayout, invalidate, aabbOf, boxCorners } from './layout';
import { fontData } from './fonts';
import { removeColor } from './pixel';

const NS = 'http://www.w3.org/2000/svg';
const f = (n: number) => String(Math.round(n * 1000) / 1000);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const mAttr = (m: M) => `matrix(${m.map(f).join(' ')})`;

const cx = document.createElement('canvas').getContext('2d')!;
function split(c: string): { hex: string; a: number } {
  cx.fillStyle = '#000000';
  cx.fillStyle = c;
  const v = cx.fillStyle as string;
  if (v.startsWith('#')) return { hex: v, a: 1 };
  const m = v.match(/[\d.]+/g) || ['0', '0', '0', '1'];
  return { hex: '#' + [0, 1, 2].map(i => Math.round(+m[i]).toString(16).padStart(2, '0')).join(''), a: m[3] === undefined ? 1 : +m[3] };
}

/* =============================== EXPORT =============================== */
class Ctx { defs: string[] = []; c = 0; fonts = new Set<string>(); id(p: string) { return p + ++this.c; } }

function paintAttr(cx: Ctx, kind: 'fill' | 'stroke', p: Paint, b: Box): string {
  if (p.type === 'none') return ` ${kind}="none"`;
  if (p.type === 'solid') {
    const { hex, a } = split(p.color);
    return ` ${kind}="${hex}"${a < 1 ? ` ${kind}-opacity="${f(a)}"` : ''}`;
  }
  const id = cx.id('g');
  const stops = p.stops.map(s => { const q = split(s.c); return `<stop offset="${f(s.o)}" stop-color="${q.hex}"${q.a < 1 ? ` stop-opacity="${f(q.a)}"` : ''}/>`; }).join('');
  const mx = b.x + b.w / 2, my = b.y + b.h / 2;
  if (p.type === 'linear') {
    const a = (p.angle * Math.PI) / 180, dx = Math.cos(a), dy = Math.sin(a), L = (Math.abs(b.w * dx) + Math.abs(b.h * dy)) / 2 || 1;
    cx.defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${f(mx - dx * L)}" y1="${f(my - dy * L)}" x2="${f(mx + dx * L)}" y2="${f(my + dy * L)}">${stops}</linearGradient>`);
  } else cx.defs.push(`<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${f(mx)}" cy="${f(my)}" r="${f(Math.hypot(b.w, b.h) / 2 || 1)}">${stops}</radialGradient>`);
  return ` ${kind}="url(#${id})"`;
}

function filterFor(cx: Ctx, n: PNode): string {
  const fx = n.fx;
  const id = cx.id('f');
  let h = '', base = 'SourceGraphic';
  if (fx.emboss > 0) {
    const e = fx.emboss;
    h += `<feFlood flood-color="#fff" flood-opacity=".85" result="wf"/><feComposite in="wf" in2="SourceAlpha" operator="in" result="wc"/><feOffset in="wc" dx="${-e}" dy="${-e}" result="hl"/><feFlood flood-color="#000" flood-opacity=".6" result="bf"/><feComposite in="bf" in2="SourceAlpha" operator="in" result="bc"/><feOffset in="bc" dx="${e}" dy="${e}" result="dk"/><feMerge result="emb"><feMergeNode in="dk"/><feMergeNode in="hl"/><feMergeNode in="SourceGraphic"/></feMerge>`;
    base = 'emb';
  }
  if (fx.extrude > 0) {
    const a = (fx.extrudeAngle * Math.PI) / 180, nn = Math.min(40, Math.max(1, Math.ceil(fx.extrude)));
    h += `<feFlood flood-color="${split(fx.extrudeColor).hex}" result="ecf"/><feComposite in="ecf" in2="SourceAlpha" operator="in" result="col"/>`;
    let nodes = '';
    for (let i = nn; i >= 1; i--) { const o = (i / nn) * fx.extrude; h += `<feOffset in="col" dx="${f(Math.cos(a) * o)}" dy="${f(Math.sin(a) * o)}" result="o${i}"/>`; nodes += `<feMergeNode in="o${i}"/>`; }
    h += `<feMerge result="ext">${nodes}<feMergeNode in="${base}"/></feMerge>`;
    base = 'ext';
  }
  if (fx.glow > 0) { h += `<feDropShadow in="${base}" dx="0" dy="0" stdDeviation="${f(fx.glow / 2)}" flood-color="${split(fx.glowColor).hex}" flood-opacity="1" result="glw"/>`; base = 'glw'; }
  if (fx.shadow > 0) h += `<feDropShadow in="${base}" dx="${f(fx.shadowX)}" dy="${f(fx.shadowY)}" stdDeviation="${f(fx.shadow / 2)}" flood-color="${split(fx.shadowColor).hex}" flood-opacity=".65"/>`;
  cx.defs.push(`<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="sRGB">${h}</filter>`);
  return id;
}

function imageURL(doc: Doc, n: PNode): string {
  const im = n.image!, a = doc.assets.get(im.asset)!.canvas, [cl, ct, cr, cb] = im.crop;
  const sx = a.width * cl, sy = a.height * ct, sw = Math.max(1, a.width * (1 - cl - cr)), sh = Math.max(1, a.height * (1 - ct - cb));
  if (!cl && !ct && !cr && !cb) return a.toDataURL('image/png');
  const c = document.createElement('canvas'); c.width = Math.round(sw); c.height = Math.round(sh);
  c.getContext('2d')!.drawImage(a, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}

function nodeSVG(doc: Doc, cx: Ctx, n: PNode): string {
  if (!n.visible) return '';
  const b = localBox(n);
  let body = '';
  const common = (extra = '') => {
    let a = ` transform="${mAttr(n.m)}"`;
    if (n.opacity < 1) a += ` opacity="${f(n.opacity)}"`;
    if (n.blend !== 'source-over') a += ` style="mix-blend-mode:${n.blend === 'lighter' ? 'plus-lighter' : n.blend}"`;
    if (n.name) a += ` data-name="${esc(n.name)}"`;
    return a + extra;
  };
  const strokeAttr = () => {
    const s = n.stroke;
    if (s.paint.type === 'none' || s.width <= 0) return ' stroke="none"';
    return paintAttr(cx, 'stroke', s.paint, b) + ` stroke-width="${f(s.width)}" stroke-linecap="${s.cap}" stroke-linejoin="${s.join}"` + (s.dash > 0 ? ` stroke-dasharray="${f(s.dash * s.width)}"` : '');
  };
  let fxId = '';
  if (hasFx(n.fx) && (n.fx.shadow || n.fx.glow || n.fx.extrude || n.fx.emboss)) fxId = filterFor(cx, n);
  const flt = fxId ? ` filter="url(#${fxId})"` : '';
  let el = '';
  if (n.type === 'shape') {
    const s = n.shape!;
    const fill = paintAttr(cx, 'fill', n.fill, b), st = strokeAttr();
    if (s.kind === 'rect') el = `<rect width="${f(s.w)}" height="${f(s.h)}"${s.r > 0 ? ` rx="${f(Math.min(s.r, s.w / 2, s.h / 2))}"` : ''}${fill}${st}${common(flt)}/>`;
    else if (s.kind === 'ellipse') el = `<ellipse cx="${f(s.w / 2)}" cy="${f(s.h / 2)}" rx="${f(s.w / 2)}" ry="${f(s.h / 2)}"${fill}${st}${common(flt)}/>`;
    else el = `<path d="${subsToD(shapeSubs(s))}" fill-rule="evenodd"${fill}${st}${common(flt)}/>`;
  } else if (n.type === 'text') {
    const t = n.text!, L = textLayout(n);
    cx.fonts.add(t.font);
    const anchor = t.align === 'left' ? 'start' : t.align === 'center' ? 'middle' : 'end';
    const spans = L.lines.map((ln, i) => `<tspan x="0" y="${f(i * t.size * t.lh + (t.size * t.lh - t.size) / 2)}">${esc(ln) || ' '}</tspan>`).join('');
    const fill = paintAttr(cx, 'fill', n.fill, b), st = strokeAttr();
    const rtl = /[֐-ࣿ]/.test(t.s);
    el = `<text font-family="'${esc(t.font)}', sans-serif" font-size="${t.size}"${t.bold ? ' font-weight="700"' : ''}${t.italic ? ' font-style="italic"' : ''}${t.ls ? ` letter-spacing="${t.ls}"` : ''} text-anchor="${anchor}" dominant-baseline="text-before-edge"${rtl ? ' direction="rtl" unicode-bidi="plaintext"' : ' xml:space="preserve"'} style="white-space:pre"${fill}${st}${n.stroke.paint.type !== 'none' ? ' paint-order="stroke"' : ''}${common(flt)}>${spans}</text>`;
  } else if (n.type === 'image') {
    const im = n.image!;
    const fl = im.flt;
    const css = `brightness(${fl.b}%) contrast(${fl.c}%) saturate(${fl.s}%) hue-rotate(${fl.h}deg) grayscale(${fl.gray}%) sepia(${fl.sepia}%) invert(${fl.inv}%)${fl.bl ? ` blur(${fl.bl}px)` : ''}`;
    const isDef = fl.b === 100 && fl.c === 100 && fl.s === 100 && !fl.h && !fl.gray && !fl.sepia && !fl.inv && !fl.bl;
    el = `<image width="${f(im.w)}" height="${f(im.h)}" preserveAspectRatio="none" href="${imageURL(doc, n)}"${isDef ? '' : ` style="filter:${css}"`}${common(flt)}/>`;
  } else {
    const kids = n.kids!;
    let inner = '';
    let clip = '';
    if (n.mask && kids.length > 1) {
      const mk = kids[kids.length - 1];
      const cid = cx.id('c');
      if (mk.type === 'shape') {
        cx.defs.push(`<clipPath id="${cid}"><path transform="${mAttr(mk.m)}" d="${subsToD(shapeSubs(mk.shape!))}"/></clipPath>`);
        clip = ` clip-path="url(#${cid})"`;
      }
      inner = kids.slice(0, -1).map(k => nodeSVG(doc, cx, k)).join('');
    } else inner = kids.map(k => nodeSVG(doc, cx, k)).join('');
    el = clip ? `<g${common(flt)}><g${clip}>${inner}</g></g>` : `<g${common(flt)}>${inner}</g>`;
  }
  body = el;
  if (n.fx.reflect > 0 && n.type !== 'group') {
    const id = cx.id('rm'), gid = cx.id('rg'), bottom = b.y + b.h;
    cx.defs.push(`<linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="0" y1="${f(bottom)}" x2="0" y2="${f(bottom - Math.max(1, b.h * 0.7))}"><stop offset="0" stop-color="#fff" stop-opacity="${f((n.fx.reflect / 100) * 0.65)}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient><mask id="${id}" maskUnits="userSpaceOnUse" x="${f(b.x - 50)}" y="${f(b.y - 50)}" width="${f(b.w + 100)}" height="${f(b.h + 100)}"><rect x="${f(b.x - 50)}" y="${f(b.y - 50)}" width="${f(b.w + 100)}" height="${f(b.h + 100)}" fill="url(#${gid})"/></mask>`);
    const rm = mul(n.m, [1, 0, 0, -1, 0, 2 * bottom]);
    const refl = el.replace(/transform="[^"]*"/, `transform="${mAttr(rm)}"`).replace(/ filter="[^"]*"/, '');
    body = `<g mask="url(#${id})" style="pointer-events:none">${refl}</g>` + el;
  }
  return body;
}

export async function exportSVG(doc: Doc, o: { embedFonts?: boolean; nodes?: PNode[]; box?: Box; bg?: boolean } = {}): Promise<string> {
  const cx2 = new Ctx();
  const box = o.box || { x: 0, y: 0, w: doc.w, h: doc.h };
  const list = o.nodes || doc.root;
  const body = list.map(n => nodeSVG(doc, cx2, n)).join('');
  let style = '';
  if (o.embedFonts !== false) {
    for (const name of cx2.fonts) {
      const d = await fontData(doc, name);
      if (d) style += `@font-face{font-family:"${name}";src:url(data:${d.mime};base64,${d.b64})}`;
    }
  }
  const bg = o.bg !== false && doc.bgOn ? `<rect x="${f(box.x)}" y="${f(box.y)}" width="${f(box.w)}" height="${f(box.h)}" fill="${doc.bg}"/>` : '';
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="${NS}" width="${f(box.w)}" height="${f(box.h)}" viewBox="${f(box.x)} ${f(box.y)} ${f(box.w)} ${f(box.h)}">` +
    `<defs>${style ? `<style>${style}</style>` : ''}${cx2.defs.join('')}</defs>${bg}${body}</svg>`;
}

/* =============================== IMPORT =============================== */
export interface SvgImport { nodes: PNode[]; w: number; h: number; lossy: string[]; }

function lenOf(v: string | null, fallback: number) { const x = parseFloat(v || ''); return isFinite(x) ? x : fallback; }

function colorWithAlpha(c: string, a: number): string {
  if (a >= 1) return c;
  const q = split(c);
  const r = parseInt(q.hex.slice(1, 3), 16), g = parseInt(q.hex.slice(3, 5), 16), b = parseInt(q.hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${f(q.a * a)})`;
}

function gradStops(el: Element, svg: Element): { o: number; c: string }[] {
  let cur: Element | null = el;
  for (let k = 0; k < 8 && cur; k++) {
    const st = cur.querySelectorAll(':scope > stop');
    if (st.length) {
      return [...st].map(s => {
        const cs = getComputedStyle(s);
        let o = (s as any).getAttribute('offset') || '0';
        o = o.endsWith('%') ? parseFloat(o) / 100 : parseFloat(o);
        return { o: Math.min(1, Math.max(0, isNaN(o) ? 0 : o)), c: colorWithAlpha(cs.stopColor || '#000', parseFloat(cs.stopOpacity || '1')) };
      });
    }
    const href = cur.getAttribute('href') || cur.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
    cur = href && href.startsWith('#') ? svg.querySelector(`[id="${CSS.escape(href.slice(1))}"]`) : null;
  }
  return [{ o: 0, c: '#000' }, { o: 1, c: '#fff' }];
}

function paintFrom(val: string, op: number, svg: Element, lossy: string[]): Paint {
  if (!val || val === 'none') return nonePaint();
  const m = val.match(/url\(["']?#([^"')]+)["']?\)/);
  if (m) {
    const g = svg.querySelector(`[id="${CSS.escape(m[1])}"]`);
    if (g && /gradient/i.test(g.tagName)) {
      const stops = gradStops(g, svg);
      const p = solid('#000'); p.stops = stops;
      if (/radial/i.test(g.tagName)) { p.type = 'radial'; }
      else {
        p.type = 'linear';
        const pf = (k: string, d: number) => { const s = g.getAttribute(k); return s === null ? d : s.endsWith('%') ? parseFloat(s) / 100 : parseFloat(s); };
        const dx = pf('x2', 1) - pf('x1', 0), dy = pf('y2', 0) - pf('y1', 0);
        p.angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      }
      p.color = stops[0].c;
      return p;
    }
    lossy.push('pattern/paint server');
    return solid('#888888');
  }
  return solid(colorWithAlpha(val, op));
}

function matOf(e: Element): M {
  const t = (e as SVGGraphicsElement).transform;
  if (t && t.baseVal && t.baseVal.numberOfItems) {
    const c = t.baseVal.consolidate();
    if (c) return [c.matrix.a, c.matrix.b, c.matrix.c, c.matrix.d, c.matrix.e, c.matrix.f];
  }
  return [1, 0, 0, 1, 0, 0];
}

function styleNode(n: PNode, e: Element, svg: Element, lossy: string[]) {
  const cs = getComputedStyle(e);
  n.fill = paintFrom(cs.fill, parseFloat(cs.fillOpacity || '1'), svg, lossy);
  n.stroke.paint = paintFrom(cs.stroke, parseFloat(cs.strokeOpacity || '1'), svg, lossy);
  n.stroke.width = parseFloat(cs.strokeWidth) || 0;
  if (!n.stroke.width) n.stroke.paint = nonePaint();
  n.stroke.cap = (['butt', 'round', 'square'].includes(cs.strokeLinecap) ? cs.strokeLinecap : 'butt') as any;
  n.stroke.join = (['miter', 'round', 'bevel'].includes(cs.strokeLinejoin) ? cs.strokeLinejoin : 'miter') as any;
  const da = parseFloat((cs.strokeDasharray || '').split(/[ ,]+/)[0]);
  if (isFinite(da) && da > 0 && n.stroke.width) n.stroke.dash = da / n.stroke.width;
  n.opacity = parseFloat(cs.opacity || '1');
  if (cs.visibility === 'hidden' || cs.display === 'none') n.visible = false;
  if (cs.mixBlendMode && cs.mixBlendMode !== 'normal') n.blend = cs.mixBlendMode === 'plus-lighter' ? 'lighter' : cs.mixBlendMode;
}

function pathNode(subs: Sub[], name: string): PNode {
  const n = mkShape('path', 0, 0);
  n.shape!.subs = subs; n.name = name;
  invalidate(n);
  return n;
}

function convert(e: Element, svg: Element, lossy: string[], _fromUse?: boolean): PNode | null {
  const tag = e.tagName.toLowerCase().replace(/^svg:/, '');
  if (['defs', 'style', 'title', 'desc', 'metadata', 'clippath', 'mask', 'lineargradient', 'radialgradient', 'filter', 'pattern', 'symbol', 'marker', 'script', 'foreignobject'].includes(tag)) return null;
  const m = matOf(e);
  if (e.hasAttribute('clip-path') || e.hasAttribute('mask')) lossy.push('clip-path/mask');
  if (e.hasAttribute('filter')) lossy.push('filter');
  let n: PNode | null = null;
  const num = (k: string, d = 0) => lenOf(e.getAttribute(k), d);
  switch (tag) {
    case 'use': {
      const href = e.getAttribute('href') || e.getAttribute('xlink:href') || '';
      const ref = href.startsWith('#') ? svg.querySelector('#' + CSS.escape(href.slice(1))) : null;
      if (!ref) { lossy.push('use'); return null; }
      const g = mkNode('group', e.id || 'Use', { kids: [], open: false });
      const kids = ref.tagName.toLowerCase().replace(/^svg:/, '') === 'symbol' ? Array.from(ref.children) : [ref];
      for (const c of kids) {
        const tag2 = c.tagName.toLowerCase().replace(/^svg:/, '');
        const k = convert(c, svg, lossy, tag2 === 'symbol' ? undefined : true);
        if (k) g.kids!.push(k);
      }
      if (!g.kids!.length) return null;
      g.m = mul(m, T(num('x'), num('y')));
      return g;
    }
    case 'g': case 'a': case 'switch': {
      const g = mkNode('group', e.id || 'Group', { kids: [], open: false });
      for (const c of e.children) { const k = convert(c, svg, lossy); if (k) g.kids!.push(k); }
      if (!g.kids!.length) return null;
      g.m = m;
      const cs = getComputedStyle(e);
      g.opacity = parseFloat(cs.opacity || '1');
      if (cs.display === 'none') g.visible = false;
      return g;
    }
    case 'use': {
      const href = e.getAttribute('href') || e.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
      const t = href && href.startsWith('#') ? svg.querySelector(`[id="${CSS.escape(href.slice(1))}"]`) : null;
      if (!t) return null;
      const k = convert(t, svg, lossy);
      if (!k) return null;
      const g = mkNode('group', 'Use', { kids: [k] });
      g.m = mul(m, T(num('x'), num('y')));
      return g;
    }
    case 'rect': {
      const w = num('width'), h = num('height');
      if (w <= 0 || h <= 0) return null;
      n = mkShape('rect', w, h);
      n.shape!.r = Math.max(num('rx'), num('ry'));
      n.m = mul(m, T(num('x'), num('y')));
      break;
    }
    case 'circle': { const r = num('r'); n = mkShape('ellipse', r * 2, r * 2); n.m = mul(m, T(num('cx') - r, num('cy') - r)); break; }
    case 'ellipse': { const rx = num('rx'), ry = num('ry'); n = mkShape('ellipse', rx * 2, ry * 2); n.m = mul(m, T(num('cx') - rx, num('cy') - ry)); break; }
    case 'line': {
      n = pathNode([{ closed: false, n: [{ x: num('x1'), y: num('y1'), ix: 0, iy: 0, ox: 0, oy: 0 }, { x: num('x2'), y: num('y2'), ix: 0, iy: 0, ox: 0, oy: 0 }] }], 'Line');
      n.m = m; break;
    }
    case 'polyline': case 'polygon': {
      const v = (e.getAttribute('points') || '').trim().split(/[\s,]+/).map(parseFloat).filter(x => !isNaN(x));
      const pts: Sub['n'] = [];
      for (let i = 0; i + 1 < v.length; i += 2) pts.push({ x: v[i], y: v[i + 1], ix: 0, iy: 0, ox: 0, oy: 0 });
      if (pts.length < 2) return null;
      n = pathNode([{ closed: tag === 'polygon', n: pts }], tag === 'polygon' ? 'Polygon' : 'Polyline');
      n.m = m; break;
    }
    case 'path': {
      const subs = parseD(e.getAttribute('d') || '');
      if (!subs.length) return null;
      n = pathNode(subs, e.id || 'Path');
      n.m = m; break;
    }
    case 'text': {
      const cs = getComputedStyle(e);
      const size = parseFloat(cs.fontSize) || 16;
      const tspans = [...e.querySelectorAll(':scope > tspan')];
      const lines = tspans.length ? tspans.map(t => t.textContent || '') : [(e.textContent || '').trim()];
      const first = tspans[0] || e;
      const x = lenOf(first.getAttribute('x') || e.getAttribute('x'), 0), y = lenOf(first.getAttribute('y') || e.getAttribute('y'), 0);
      const t = mkText(lines.join('\n'), (cs.fontFamily.split(',')[0] || 'Arial').replace(/["']/g, '').trim(), size);
      t.text!.bold = +cs.fontWeight >= 600 || cs.fontWeight === 'bold';
      t.text!.italic = cs.fontStyle === 'italic';
      const ta = cs.textAnchor;
      t.text!.align = ta === 'middle' ? 'center' : ta === 'end' ? 'right' : 'left';
      t.m = mul(m, T(x, y - size * 0.95));
      n = t;
      break;
    }
    case 'image': {
      lossy.push('embedded image (kept as reference)');
      return null;
    }
    default: return null;
  }
  styleNode(n, e, svg, lossy);
  if (n.type === 'shape' && n.shape!.kind !== 'path' && n.shape!.kind !== 'rect' && n.shape!.kind !== 'ellipse') return null;
  return n;
}

export function importSVG(text: string): SvgImport {
  const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = parsed.documentElement;
  if (root.tagName.toLowerCase() !== 'svg' || parsed.querySelector('parsererror')) throw new Error('bad svg');
  // mount hidden so computed styles (classes, inheritance) resolve
  const holder = document.createElement('div');
  holder.style.cssText = 'position:absolute;left:-99999px;top:0;width:0;height:0;overflow:hidden;pointer-events:none';
  const svg = document.importNode(root, true) as unknown as SVGSVGElement;
  holder.appendChild(svg);
  document.body.appendChild(holder);
  try {
    const vb = svg.viewBox?.baseVal;
    let w = vb && vb.width ? vb.width : lenOf(svg.getAttribute('width'), 0);
    let h = vb && vb.height ? vb.height : lenOf(svg.getAttribute('height'), 0);
    if (!w || !h) { try { const b = svg.getBBox(); w = w || b.x + b.width; h = h || b.y + b.height; } catch { /* ignore */ } }
    w = w || 1000; h = h || 1000;
    const lossy: string[] = [];
    const nodes: PNode[] = [];
    for (const c of svg.children) { const k = convert(c, svg, lossy); if (k) nodes.push(k); }
    // viewBox origin / non-uniform scaling to artboard
    const tx = vb ? -vb.x : 0, ty = vb ? -vb.y : 0;
    const sw = lenOf(svg.getAttribute('width'), vb ? vb.width : w), sh = lenOf(svg.getAttribute('height'), vb ? vb.height : h);
    const k = vb && vb.width && !/%/.test(svg.getAttribute('width') || '') && sw ? sw / vb.width : 1;
    const base = mul(S(k, k), T(tx, ty));
    const finalW = vb && vb.width ? vb.width * k : w, finalH = vb && vb.height ? (vb.height * (sh && vb.height ? sh / vb.height : k)) : h;
    if (tx || ty || k !== 1) nodes.forEach(n => { n.m = mul(base, n.m); });
    return { nodes, w: Math.round(finalW), h: Math.round(finalH), lossy: [...new Set(lossy)] };
  } finally { holder.remove(); }
}
export { removeColor, aabbOf, boxCorners, I };
