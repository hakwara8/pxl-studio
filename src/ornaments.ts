import type { BN, Sub } from './types';
import { app } from './app';
import { mkShape, mkText, solid, nonePaint, defStroke } from './doc';
import { localBox } from './layout';
import { bn, shapeSubs, xformSubs, T, S, R, mul, about, subsBox, pathOf } from './geom';

export interface Part { subs: Sub[]; line?: boolean }
export interface Orn { id: string; name: string; w: number; h: number; build: () => Part[]; corner?: boolean }

const GOLD = '#d4af37', DARK = '#7a5a00';
const poly = (pts: [number, number][]): Sub => ({ closed: true, n: pts.map(([x, y]) => bn(x, y)) });
const circle = (cx: number, cy: number, r: number): Sub =>
  xformSubs(shapeSubs({ kind: 'ellipse', w: 2 * r, h: 2 * r, r: 0, n: 0, inner: 0, subs: [] }), T(cx - r, cy - r))[0];
const star = (cx: number, cy: number, R_: number, n: number, inner: number): Sub =>
  poly(Array.from({ length: n * 2 }, (_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI) / n, r = i % 2 ? R_ * inner : R_;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as [number, number];
  }));
/** n rounded lobes (petals when depth is small, scallops when close to 1) */
function lobes(cx: number, cy: number, R_: number, n: number, depth: number): Sub {
  const step = (2 * Math.PI) / n, hl = R_ * step * 0.3, nodes: BN[] = [];
  for (let k = 0; k < n; k++) {
    const th = -Math.PI / 2 + k * step, tx = -Math.sin(th), ty = Math.cos(th);
    nodes.push({ ...bn(cx + R_ * Math.cos(th), cy + R_ * Math.sin(th), -tx * hl, -ty * hl, tx * hl, ty * hl), sm: true });
    const ph = th + step / 2, r = R_ * depth;
    nodes.push(bn(cx + r * Math.cos(ph), cy + r * Math.sin(ph)));
  }
  return { closed: true, n: nodes };
}
const chamfer = (x: number, y: number, w: number, h: number, c: number): Sub =>
  poly([[x + c, y], [x + w - c, y], [x + w, y + c], [x + w, y + h - c], [x + w - c, y + h], [x + c, y + h], [x, y + h - c], [x, y + c]]);
const K = 0.5523;

export const ORNAMENTS: Orn[] = [
  { id: 'star8', name: 'خاتم سليماني (8)', w: 400, h: 400, build: () => [{ subs: [star(200, 200, 190, 8, 0.7654)] }] },
  { id: 'star6', name: 'نجمة سداسية (6)', w: 400, h: 400, build: () => [{ subs: [star(200, 200, 190, 6, 0.5774)] }] },
  { id: 'star10', name: 'نجمة 10', w: 400, h: 400, build: () => [{ subs: [star(200, 200, 190, 10, 0.7265)] }, { subs: [circle(200, 200, 46)], line: true }] },
  { id: 'star12', name: 'نجمة 12', w: 400, h: 400, build: () => [{ subs: [star(200, 200, 190, 12, 0.8165)] }] },
  { id: 'star16', name: 'نجمة 16', w: 400, h: 400, build: () => [{ subs: [star(200, 200, 190, 16, 0.9)] }] },
  { id: 'rose6', name: 'وردة هندسية 6', w: 400, h: 400, build: () => [{ subs: [lobes(200, 200, 190, 6, 0.28)] }, { subs: [star(200, 200, 70, 6, 0.5774)], line: true }] },
  { id: 'rose10', name: 'وردة هندسية 10', w: 400, h: 400, build: () => [{ subs: [lobes(200, 200, 190, 10, 0.3)] }, { subs: [star(200, 200, 78, 10, 0.7265)], line: true }] },
  { id: 'rub', name: 'رُبع الحزب ۞', w: 400, h: 400, build: () => [{ subs: [star(200, 200, 190, 8, 0.7654)] }, { subs: [circle(200, 200, 52)], line: true }] },
  { id: 'rose8', name: 'وردة 8 بتلات', w: 400, h: 400, build: () => [{ subs: [lobes(200, 200, 190, 8, 0.22)] }, { subs: [circle(200, 200, 38)], line: true }] },
  { id: 'rose12', name: 'وردة 12 بتلة', w: 400, h: 400, build: () => [{ subs: [lobes(200, 200, 190, 12, 0.3)] }, { subs: [circle(200, 200, 42)], line: true }] },
  { id: 'ayah', name: 'علامة آية ۝', w: 400, h: 400, build: () => [{ subs: [lobes(200, 200, 190, 18, 0.9)] }, { subs: [circle(200, 200, 140)], line: true }] },
  { id: 'frame', name: 'إطار مزدوج', w: 420, h: 580, build: () => [{ subs: [chamfer(0, 0, 420, 580, 70)], line: true }, { subs: [chamfer(24, 24, 372, 532, 52)], line: true }] },
  {
    id: 'arch', name: 'قوس محراب', w: 300, h: 460, build: () => {
      const a = 200;
      return [{ subs: [{ closed: true, n: [bn(0, 460), bn(0, a, 0, 0, 0, -a * 0.55), bn(150, 0, -22, 8, 0, 0), bn(300, a, 0, -a * 0.55, 0, 0), bn(300, 460)] }] }];
    },
  },
  {
    id: 'cart', name: 'إطار عنوان سورة', w: 700, h: 200, build: () => [
      { subs: shapeSubs({ kind: 'rect', w: 520, h: 120, r: 14, n: 0, inner: 0, subs: [] }).map(s => xformSubs([s], T(90, 40))[0]) },
      { subs: [circle(90, 100, 62)] }, { subs: [circle(610, 100, 62)] },
      { subs: [circle(90, 100, 40)], line: true }, { subs: [circle(610, 100, 40)], line: true },
    ],
  },
  {
    id: 'div', name: 'فاصل زخرفي', w: 600, h: 120, build: () => [
      { subs: [{ closed: false, n: [bn(0, 60), bn(250, 60)] }], line: true }, { subs: [{ closed: false, n: [bn(350, 60), bn(600, 60)] }], line: true },
      { subs: [poly([[300, 20], [340, 60], [300, 100], [260, 60]])] }, { subs: [circle(234, 60, 7)] }, { subs: [circle(366, 60, 7)] },
    ],
  },
  {
    id: 'corner1', name: 'زاوية مقوّسة (4 زوايا)', w: 320, h: 320, corner: true, build: () => {
      const q = (o: number): Sub => ({ closed: false, n: [bn(o, 320), bn(o, 80 + o, 0, 0, 0, -45), bn(80 + o, o, -45, 0, 0, 0), bn(320, o)] });
      return [{ subs: [q(0)], line: true }, { subs: [q(26)], line: true }, { subs: [circle(40, 40, 14)] }];
    },
  },
  {
    id: 'corner2', name: 'زاوية مشطوفة (4 زوايا)', w: 320, h: 320, corner: true, build: () => [
      { subs: [{ closed: false, n: [bn(0, 320), bn(0, 70), bn(70, 0), bn(320, 0)] }], line: true },
      { subs: [{ closed: false, n: [bn(26, 320), bn(26, 82), bn(82, 26), bn(320, 26)] }], line: true },
      { subs: [poly([[40, 8], [72, 40], [40, 72], [8, 40]])] },
    ],
  },
];

/** small canvas preview of an ornament */
export function previewOrn(o: Orn, px = 54): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = c.height = px;
  const g = c.getContext('2d')!;
  const k = (px - 8) / Math.max(o.w, o.h);
  g.translate((px - o.w * k) / 2, (px - o.h * k) / 2); g.scale(k, k);
  g.fillStyle = GOLD; g.strokeStyle = DARK; g.lineWidth = 2 / k; g.lineJoin = 'round';
  for (const p of o.build()) {
    const path = pathOf(p.subs);
    if (!p.line) g.fill(path);
    g.stroke(path);
  }
  return c;
}

/** four mirrored copies at the artboard corners (frames) */
function insertCorners(o: Orn) {
  const d = app.doc, margin = Math.min(d.w, d.h) * 0.04, k = (Math.min(d.w, d.h) * 0.2) / Math.max(o.w, o.h);
  const all: string[] = [];
  const spots: [number, number, number, number][] = [[1, 1, margin, margin], [-1, 1, d.w - margin, margin], [1, -1, margin, d.h - margin], [-1, -1, d.w - margin, d.h - margin]];
  for (const [sx, sy, px, py] of spots) {
    for (const p of o.build()) {
      const n = mkShape('path', o.w, o.h);
      n.shape!.subs = p.subs; n.name = o.name;
      n.fill = p.line ? nonePaint() : solid(GOLD);
      n.stroke = { ...defStroke(), paint: solid(DARK), width: p.line ? 5 : 3, join: 'round', cap: 'round' };
      n.m = mul(T(px, py), S(k * sx, k * sy));
      d.add(n); all.push(n.id);
    }
  }
  const gid = d.group(all);
  if (gid) { const g = d.get(gid); if (g) g.name = o.name; d.select([gid]); }
  app.commit();
}

export function insertOrnament(o: Orn) {
  if (o.corner) { insertCorners(o); return; }
  const d = app.doc, parts = o.build(), ids: string[] = [];
  const k = Math.min(1, (Math.min(d.w, d.h) * 0.5) / Math.max(o.w, o.h));
  for (const p of parts) {
    const n = mkShape('path', o.w, o.h);
    n.shape!.subs = p.subs;
    n.name = o.name;
    n.fill = p.line ? nonePaint() : solid(GOLD);
    n.stroke = { ...defStroke(), paint: solid(DARK), width: p.line ? 5 : 3, join: 'round', cap: 'round' };
    n.m = mul(T(d.w / 2, d.h / 2), mul(S(k, k), T(-o.w / 2, -o.h / 2)));
    d.add(n);
    ids.push(n.id);
  }
  if (ids.length > 1) { const gid = d.group(ids); if (gid) { const g = d.get(gid); if (g) g.name = o.name; d.select([gid]); } }
  else d.select(ids);
  app.commit();
}

/** repeat the selection N times around a pivot (rosettes, kaleidoscope patterns) */
export function radialArray(count: number, pivot: 'doc' | 'sel', mirror: boolean): boolean {
  const d = app.doc, ns = d.topmost(d.sel);
  if (!ns.length) { app.toast('حدد عنصراً أولاً'); return false; }
  const b = d.selBox(ns)!;
  const px = pivot === 'doc' ? d.w / 2 : b.x + b.w / 2, py = pivot === 'doc' ? d.h / 2 : b.y + b.h / 2;
  const src = ns.map(n => n.id), all = [...src], N = Math.max(2, Math.min(64, Math.round(count)));
  for (let k = 0; k < N; k++) {
    const rot = about(px, py, R((2 * Math.PI * k) / N));
    if (k > 0) {
      for (const id of d.duplicate(src, 0)) { const n = d.get(id)!; d.applyWorld(n, rot, n.m); all.push(id); }
    }
    if (mirror) {
      const F = mul(rot, [-1, 0, 0, 1, 2 * px, 0]);
      for (const id of d.duplicate(src, 0)) { const n = d.get(id)!; d.applyWorld(n, F, n.m); all.push(id); }
    }
  }
  const gid = d.group(all);
  if (gid) { const g = d.get(gid); if (g) g.name = 'Pattern'; d.select([gid]); }
  app.commit();
  return true;
}

/** mirrored copy across the artboard's vertical / horizontal center line */
export function mirrorCopy(axis: 'h' | 'v'): boolean {
  const d = app.doc, ns = d.topmost(d.sel);
  if (!ns.length) { app.toast('حدد عنصراً أولاً'); return false; }
  const F: [number, number, number, number, number, number] = axis === 'h' ? [-1, 0, 0, 1, d.w, 0] : [1, 0, 0, -1, 0, d.h];
  const ids = d.duplicate(ns.map(n => n.id), 0);
  for (const id of ids) { const n = d.get(id)!; d.applyWorld(n, F, n.m); }
  app.commit();
  return true;
}

/* ---------------- Quranic / calligraphy symbols ---------------- */
export const SYMBOL_GROUPS: { title: string; items: [string, string][] }[] = [
  { title: 'علامات القرآن', items: [['۝', 'نهاية الآية'], ['۞', 'رُبع الحزب'], ['۩', 'سجدة'], ['﴿', 'قوس مزخرف'], ['﴾', 'قوس مزخرف'], ['﷽', 'البسملة'], ['ﷲ', 'لفظ الجلالة'], ['ﷺ', 'صلى الله عليه وسلم'], ['ﷻ', 'جل جلاله'], ['ـ', 'تطويل (كشيدة)']] },
  { title: 'علامات الوقف', items: [['ۖ', 'صلى'], ['ۗ', 'قلى'], ['ۘ', 'م'], ['ۙ', 'لا'], ['ۚ', 'ج'], ['ۛ', 'معانقة'], ['ۜ', 'س']] },
  { title: 'التشكيل', items: [['َ', 'فتحة'], ['ِ', 'كسرة'], ['ُ', 'ضمة'], ['ً', 'تنوين فتح'], ['ٍ', 'تنوين كسر'], ['ٌ', 'تنوين ضم'], ['ْ', 'سكون'], ['ّ', 'شدة'], ['ٰ', 'ألف خنجرية'], ['ٓ', 'مدة']] },
  { title: 'قرآنية إضافية', items: [['ۡ', 'سكون قرآني'], ['ۢ', 'إقلاب'], ['ۣ', 'إسكان'], ['ۥ', 'واو صغيرة'], ['ۦ', 'ياء صغيرة'], ['ٖ', 'كسرة قائمة'], ['ٗ', 'ضمة مقلوبة'], ['ٔ', 'همزة فوق'], ['ٕ', 'همزة تحت']] },
];
export const toArabicDigits = (n: string) => n.replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[+d]);

/** Insert into the active text editor; else append to the selected text; else create a new text layer. */
export function insertSymbol(ch: string) {
  const ae = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
  if (ae && (ae.tagName === 'TEXTAREA' || (ae.tagName === 'INPUT' && ae.type === 'text'))) {
    ae.setRangeText(ch, ae.selectionStart ?? ae.value.length, ae.selectionEnd ?? ae.value.length, 'end');
    ae.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  const d = app.doc, n = d.sel.length === 1 ? d.get(d.sel[0]) : null;
  if (n && n.type === 'text') { n.text!.s += ch; delete n._fc; d.changed(); app.commit(); return; }
  const t = mkText(ch, app.txt.font, 160);
  t.fill = solid(app.brush.color);
  const w = 160;
  t.m = T(d.w / 2 - w / 2, d.h / 2 - w / 2);
  d.add(t, { select: true });
  app.commit();
}

/* ---------------- text on a circle ---------------- */
const ARABIC = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
export interface CircOpts { text: string; radius: number; size: number; dir: 'auto' | 'cw' | 'ccw'; start: number }

/**
 * Arabic joins letters, so each WORD stays whole and is rotated onto the circle;
 * scripts without joining are split per character for a smoother curve.
 */
export function circularText(o: CircOpts): boolean {
  const d = app.doc, raw = o.text.trim();
  if (!raw) { app.toast('اكتب النص أولاً'); return false; }
  const rtl = ARABIC.test(raw);
  const units: string[] = [];
  raw.split(/\s+/).forEach((w, i) => {
    if (i) units.push(' ');
    if (ARABIC.test(w)) units.push(w); else units.push(...Array.from(w));
  });
  const nodes = units.map(u => (u === ' ' ? null : mkText(u, app.txt.font, o.size)));
  const widths = units.map((u, i) => (u === ' ' ? o.size * 0.3 : localBox(nodes[i]!).w));
  const total = widths.reduce((a, b) => a + b, 0);
  const cw = o.dir === 'cw' || (o.dir === 'auto' && !rtl) ? 1 : -1;
  const cx = d.w / 2, cy = d.h / 2, a0 = (o.start * Math.PI) / 180;
  const ids: string[] = [];
  let cum = 0;
  units.forEach((_, i) => {
    const w = widths[i], mid = cum + w / 2 - total / 2;
    cum += w;
    const n = nodes[i];
    if (!n) return;
    const phi = a0 + (cw * mid) / o.radius, b = localBox(n);
    n.fill = solid(app.brush.color);
    n.m = mul(T(cx + o.radius * Math.cos(phi), cy + o.radius * Math.sin(phi)), mul(R(phi + Math.PI / 2), T(-b.w / 2, -b.h)));
    d.add(n); ids.push(n.id);
  });
  if (ids.length > 1) { const gid = d.group(ids); if (gid) { const g = d.get(gid); if (g) g.name = 'Circular text'; d.select([gid]); } }
  else if (ids.length) d.select(ids);
  app.commit();
  return true;
}
