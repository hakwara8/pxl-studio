import type { PNode, Paint, Fx, M } from '../types';
import { app } from '../app';
import { h } from '../util';
import { t } from '../i18n';
import { solid, nonePaint, defFx, deepClone } from '../doc';
import { T, mul, about, R, rotOf } from '../geom';
import { row, section, num, slider, color, check, select, btn, seg, hint, registerSync, syncAll, type Ctl } from './dom';
import { fontList, loadSystemFonts, fontBus } from '../fonts';
import { nodeOps } from '../tools_draw';
import { wandOps } from '../tools_raster';
import * as A from '../actions';
import { booleanOp } from '../boolean';
import { toHex } from '../util';

const doc = () => app.doc;
const commit = () => app.doc.commit();
const targets = () => doc().styleTargets();
const selNodes = () => doc().selNodes();
const first = () => targets()[0];
const live = () => doc().changed();

/* ---------------------------------------------------------------- */
function paintEditor(kind: 'fill' | 'stroke'): HTMLElement {
  const get = (): Paint => (kind === 'fill' ? first()?.fill ?? app.fill : first()?.stroke.paint ?? app.stroke.paint);
  const set = (p: Paint) => {
    const clone = () => deepClone(p);
    if (kind === 'fill') { app.fill = clone(); targets().forEach(n => (n.fill = clone())); }
    else { app.stroke = { ...app.stroke, paint: clone() }; targets().forEach(n => (n.stroke.paint = clone())); }
    live();
  };
  const patch = (fn: (p: Paint) => void) => { const p = deepClone(get()); fn(p); set(p); };
  const box = h('div', { class: 'paint' });
  const stopsBox = h('div', { class: 'stops' });
  const typeSeg = seg([['none', 'None'], ['solid', 'Solid'], ['linear', 'Linear'], ['radial', 'Radial symmetry']], {
    get: () => get().type,
    set: v => patch(p => {
      p.type = v as any;
      if (v === 'solid' && !p.color) p.color = '#1a9ad6';
      if ((v === 'linear' || v === 'radial') && p.stops.length < 2) p.stops = [{ o: 0, c: '#ffffff' }, { o: 1, c: p.color || '#1a9ad6' }];
      if (v === 'linear' || v === 'radial') p.color = p.stops[0].c;
    }),
    commit,
  });
  const solidC = color({
    get: () => toHex(get().color), set: v => patch(p => { if (p.type === 'none') p.type = 'solid'; p.color = v; if (p.type !== 'solid') p.stops[0].c = v; }), commit,
  });
  const angle = num({ get: () => get().angle, set: v => patch(p => (p.angle = v)), commit, step: 15, w: 64 });
  const bar = h('div', { class: 'gbar' });
  let sig = '';
  const renderStops = () => {
    const p = get(), s = p.type + p.stops.length;
    const isG = p.type === 'linear' || p.type === 'radial';
    stopsBox.style.display = isG ? '' : 'none';
    angleRow.style.display = p.type === 'linear' ? '' : 'none';
    solidRow.style.display = p.type === 'solid' ? '' : 'none';
    if (!isG) { sig = ''; return; }
    bar.style.background = `linear-gradient(90deg, ${[...p.stops].sort((a, b) => a.o - b.o).map(x => `${x.c} ${x.o * 100}%`).join(',')})`;
    if (s === sig) {
      p.stops.forEach((st, i) => {
        const c = stopsBox.querySelectorAll<HTMLInputElement>('input[type=color]')[i];
        const o = stopsBox.querySelectorAll<HTMLInputElement>('input[type=number]')[i];
        if (c && document.activeElement !== c) c.value = toHex(st.c);
        if (o && document.activeElement !== o) o.value = String(Math.round(st.o * 100));
      });
      return;
    }
    sig = s;
    stopsBox.querySelectorAll('.stop').forEach(e => e.remove());
    p.stops.forEach((st, i) => {
      const c = h('input', { type: 'color', value: toHex(st.c) });
      const o = h('input', { type: 'number', min: 0, max: 100, value: Math.round(st.o * 100), class: 'mini' });
      c.oninput = () => patch(q => (q.stops[i].c = c.value));
      c.onchange = commit;
      o.oninput = () => patch(q => (q.stops[i].o = Math.min(1, Math.max(0, +o.value / 100))));
      o.onchange = commit;
      const del = btn('', () => { patch(q => { if (q.stops.length > 2) q.stops.splice(i, 1); }); commit(); }, { icon: 'trash', title: 'Delete' });
      stopsBox.insertBefore(h('div', { class: 'stop' }, c, o, h('span', {}, '%'), del), addBtn);
    });
  };
  const addBtn = btn('Add stop', () => { patch(p => p.stops.push({ o: 0.5, c: '#888888' })); commit(); }, { icon: 'plus' });
  stopsBox.append(bar, addBtn);
  const solidRow = row(null, solidC);
  const angleRow = row('Angle', angle);
  box.append(typeSeg.el, solidRow, angleRow, stopsBox);
  registerSync(renderStops);
  return box;
}

/* ---------------------------------------------------------------- */
function transformSection() {
  let lock = true;
  const box = () => doc().selBox();
  const nodes = () => doc().topmost(doc().sel);
  const X = num({ get: () => box()?.x, set: v => { const b = box(); if (!b) return; const dx = v - b.x; nodes().forEach(n => doc().applyWorld(n, T(dx, 0), n.m)); live(); }, commit, step: 1, w: 74 });
  const Y = num({ get: () => box()?.y, set: v => { const b = box(); if (!b) return; const dy = v - b.y; nodes().forEach(n => doc().applyWorld(n, T(0, dy), n.m)); live(); }, commit, step: 1, w: 74 });
  const scaleTo = (sx: number, sy: number) => {
    const b = box(); if (!b) return;
    nodes().forEach(n => doc().applyWorld(n, [sx, 0, 0, sy, b.x * (1 - sx), b.y * (1 - sy)], n.m));
    live();
  };
  const Wc = num({ get: () => box()?.w, set: v => { const b = box(); if (!b || b.w < 1e-6 || v <= 0) return; const k = v / b.w; scaleTo(k, lock ? k : 1); }, commit, min: 0.1, w: 74 });
  const Hc = num({ get: () => box()?.h, set: v => { const b = box(); if (!b || b.h < 1e-6 || v <= 0) return; const k = v / b.h; scaleTo(lock ? k : 1, k); }, commit, min: 0.1, w: 74 });
  const rot = num({
    get: () => { const n = nodes(); return n.length === 1 ? (rotOf(doc().worldM(n[0].id)) * 180) / Math.PI : undefined; },
    set: v => {
      const n = nodes(), b = box();
      if (n.length !== 1 || !b) return;
      const cur = rotOf(doc().worldM(n[0].id)), d = (v * Math.PI) / 180 - cur;
      const W = about(b.x + b.w / 2, b.y + b.h / 2, R(d));
      doc().applyWorld(n[0], W, n[0].m);
      live();
    }, commit, step: 1, w: 74,
  });
  const lk = check('Lock ratio', { get: () => lock, set: v => (lock = v) });
  return section('Transform', [
    row('X', X, h('label', { class: 'l2' }, 'Y'), Y),
    row('Width', Wc, h('label', { class: 'l2' }, t('Height')), Hc),
    row('Rotation', rot, lk),
    row(null,
      btn('⇋', () => doc().flip('h'), { title: t('Flip horizontal'), raw: true, cls: 'ico' }),
      btn('⇅', () => doc().flip('v'), { title: t('Flip vertical'), raw: true, cls: 'ico' }),
      btn('⟳', () => doc().rotate90CW(), { title: t('Rotate 90° CW'), raw: true, cls: 'ico' }),
      btn('⟲', () => doc().rotate90CCW(), { title: t('Rotate 90° CCW'), raw: true, cls: 'ico' }),
      btn('180°', () => doc().rotate180(), { title: t('Rotate 180°'), raw: true, cls: 'ico sm' }),
    ),
  ], { id: 'transform' });
}

/* ---------------------------------------------------------------- */
function actionsSection() {
  const d = () => doc();
  const run = (fn: () => void) => () => { if (!d().sel.length) return; fn(); d().commit(); };
  const b = (label: string, fn: () => void, txt: string, cls = 'ico') => btn(txt, run(fn), { title: label, raw: true, cls });
  return section('Actions', [
    row(null,
      b('Delete', () => d().remove(d().sel), '🗑', 'ico danger'), b('Duplicate', () => d().duplicate(d().sel), '⧉'),
      b('Group', () => d().group(d().sel), '▤'), b('Ungroup', () => d().ungroup(d().sel), '▥'),
      btn('⎘', () => { app.copy(); }, { title: 'Copy', raw: true, cls: 'ico' }), btn('📋', () => app.paste(), { title: 'Paste', raw: true, cls: 'ico' })),
    row(null,
      b('Bring to front', () => d().arrange(d().sel, 'front'), '⇑'), b('Bring forward', () => d().arrange(d().sel, 'up'), '↑'),
      b('Send backward', () => d().arrange(d().sel, 'down'), '↓'), b('Send to back', () => d().arrange(d().sel, 'back'), '⇓')),
  ], { id: 'actions' });
}

/* ---------------------------------------------------------------- */
function alignSection() {
  const d = () => doc();
  const b = (label: string, fn: () => void, txt: string) => btn(txt, fn, { title: label, raw: true, cls: 'ico' });
  return section('Align', [
    row(null, b('Align left', () => d().align('l'), '⇤'), b('Align center', () => d().align('cx'), '↔'), b('Align right', () => d().align('r'), '⇥'),
      b('Align top', () => d().align('t'), '⤒'), b('Align middle', () => d().align('cy'), '↕'), b('Align bottom', () => d().align('b'), '⤓')),
    row(null, b('Distribute horizontally', () => d().distribute('h'), '⇹'), b('Distribute vertically', () => d().distribute('v'), '⇳'),
      b('Flip horizontal', () => d().flip('h'), '⇋'), b('Flip vertical', () => d().flip('v'), '⇅'), b('Rotate 90° CW', () => d().rotate90CW(), '⟳'), b('Rotate 90° CCW', () => d().rotate90CCW(), '⟲'), b('Rotate 180°', () => d().rotate180(), '180')),
  ], { id: 'align', open: false });
}

/* ---------------------------------------------------------------- */
const BLENDS: [string, string][] = ['source-over', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'].map(b => [b, b === 'source-over' ? 'normal' : b]);

function appearanceSection() {
  const sw = slider({
    get: () => first()?.stroke.width ?? app.stroke.width, min: 0, max: 100, step: 0.5,
    set: v => { app.stroke = { ...app.stroke, width: v }; targets().forEach(n => (n.stroke.width = v)); live(); }, commit,
  });
  const st = (k: 'cap' | 'join') => select(
    k === 'cap' ? [['butt', 'butt'], ['round', 'round'], ['square', 'square']] : [['miter', 'miter'], ['round', 'round'], ['bevel', 'bevel']],
    { raw: true, get: () => first()?.stroke[k] ?? app.stroke[k], set: v => { (app.stroke as any)[k] = v; targets().forEach(n => ((n.stroke as any)[k] = v)); live(); }, commit, w: 90 });
  const dash = slider({ get: () => first()?.stroke.dash ?? 0, min: 0, max: 8, step: 0.25, set: v => { targets().forEach(n => (n.stroke.dash = v)); live(); }, commit });
  const op = slider({ get: () => (selNodes()[0] ? selNodes()[0].opacity * 100 : 100), min: 0, max: 100, set: v => { selNodes().forEach(n => (n.opacity = v / 100)); live(); }, commit });
  const bl = select(BLENDS, { raw: true, get: () => selNodes()[0]?.blend, set: v => { selNodes().forEach(n => (n.blend = v)); live(); }, commit, w: 120 });
  return section('Appearance', [
    h('div', { class: 'sub' }, t('Fill')), paintEditor('fill'),
    h('div', { class: 'sub' }, t('Stroke')), paintEditor('stroke'),
    row('Width', sw), row('Cap', st('cap'), h('label', { class: 'l2' }, t('Join')), st('join')), row('Dash', dash),
    row('Opacity', op), row('Blend', bl),
  ], { id: 'appearance' });
}

/* ---------------------------------------------------------------- */
function shapeSection() {
  const shapes = () => targets().filter(n => n.type === 'shape');
  const rad = slider({ get: () => shapes().find(n => n.shape!.kind === 'rect')?.shape!.r ?? app.shape.r, min: 0, max: 400, set: v => { app.shape.r = v; shapes().forEach(n => { if (n.shape!.kind === 'rect') { n.shape!.r = v; delete n._p; delete n._bb; } }); live(); }, commit });
  const pts = num({ get: () => shapes().find(n => n.shape!.kind === 'star')?.shape!.n ?? app.shape.n, min: 3, max: 60, set: v => { app.shape.n = v; shapes().forEach(n => { if (n.shape!.kind === 'star') { n.shape!.n = v; delete n._p; delete n._bb; } }); live(); }, commit, w: 64 });
  const inner = slider({ get: () => (shapes().find(n => n.shape!.kind === 'star')?.shape!.inner ?? app.shape.inner) * 100, min: 5, max: 100, set: v => { app.shape.inner = v / 100; shapes().forEach(n => { if (n.shape!.kind === 'star') { n.shape!.inner = v / 100; delete n._p; delete n._bb; } }); live(); }, commit });
  return section('Shape', [row('Radius', rad), row('Points', pts), row('Inner ratio', inner), row(null, btn('Convert to path', () => { doc().toPath(doc().sel); commit(); }))], { id: 'shape' });
}

/* ---------------------------------------------------------------- */
function textSection() {
  const tx = () => targets().filter(n => n.type === 'text');
  const firstT = () => tx()[0]?.text;
  const setT = (fn: (n: PNode) => void) => { tx().forEach(fn); live(); };
  const fonts = select([], { raw: true, w: 150, get: () => firstT()?.font ?? app.txt.font, set: v => { app.txt.font = v; setT(n => (n.text!.font = v)); }, commit });
  const refresh = () => fonts.setOptions(fontList(doc()).map(f => [f, f]));
  refresh(); fontBus.on('change', refresh); doc().on('doc', refresh);
  const sz = num({ get: () => firstT()?.size ?? app.txt.size, min: 1, max: 4000, w: 70, set: v => { app.txt.size = v; setT(n => (n.text!.size = v)); }, commit });
  const bold = check('Bold', { get: () => firstT()?.bold ?? app.txt.bold, set: v => { app.txt.bold = v; setT(n => (n.text!.bold = v)); }, commit });
  const ital = check('Italic', { get: () => firstT()?.italic ?? app.txt.italic, set: v => { app.txt.italic = v; setT(n => (n.text!.italic = v)); }, commit });
  const al = seg([['left', '⇤'], ['center', '↔'], ['right', '⇥']], { get: () => firstT()?.align ?? app.txt.align, set: v => { app.txt.align = v as any; setT(n => (n.text!.align = v as any)); }, commit });
  const lh = num({ get: () => firstT()?.lh ?? 1.25, step: 0.05, min: 0.5, max: 4, w: 64, set: v => setT(n => (n.text!.lh = v)), commit });
  const ls = num({ get: () => firstT()?.ls ?? 0, step: 0.5, w: 64, set: v => setT(n => (n.text!.ls = v)), commit });
  const ta = h('textarea', { class: 'txt', rows: 3, dir: 'auto' });
  ta.addEventListener('input', () => { const n = tx()[0]; if (!n) return; n.text!.s = ta.value; n.name = ta.value.slice(0, 20) || 'Text'; live(); });
  ta.addEventListener('change', commit);
  registerSync(() => { if (document.activeElement !== ta) ta.value = firstT()?.s ?? ''; });
  const files = btn('Add font…', async () => { const fs = await (await import('../fileio')).pickFiles('.ttf,.otf,.woff,.woff2', true); await A.addFontFiles(fs); });
  const sys = btn('System fonts', async () => { try { const n = await loadSystemFonts(); app.toast(`${n}`); } catch { app.toast('هذا المتصفح لا يدعم خطوط الجهاز'); } });
  return section('Text', [ta, row('Font', fonts), row('Size', sz, al), row(null, bold, ital), row('Line height', lh), row('Brush spacing', ls), row(null, files, sys)], { id: 'text' });
}

/* ---------------------------------------------------------------- */
function fxSection() {
  const nd = () => selNodes();
  const f = <K extends keyof Fx>(k: K) => (nd()[0]?.fx[k] ?? defFx()[k]) as any;
  const setF = <K extends keyof Fx>(k: K, v: Fx[K]) => { nd().forEach(n => (n.fx[k] = v)); live(); };
  const S = (label: string, k: keyof Fx, max: number, step = 1) => row(label, slider({ get: () => f(k), set: v => setF(k, v as any), commit, min: 0, max, step }));
  const C = (k: keyof Fx) => color({ get: () => toHex(f(k)), set: v => setF(k, v as any), commit });
  const N = (k: keyof Fx) => num({ get: () => f(k), set: v => setF(k, v as any), commit, w: 62, min: -500, max: 500 });
  const preset = (name: string) => {
    const ns = nd();
    if (!ns.length) { app.toast('حدد عنصراً أولاً'); return; }
    for (const n of ns) {
      n.fx = defFx();
      const leaves = doc().leaves(n).filter(l => l.type === 'shape' || l.type === 'text');
      if (name === 'gold') {
        const p = solid('#b8860b'); p.type = 'linear'; p.angle = 90; p.stops = [{ o: 0, c: '#fff3b0' }, { o: 1, c: '#b8860b' }];
        leaves.forEach(l => (l.fill = deepClone(p)));
        Object.assign(n.fx, { extrude: 8, extrudeColor: '#5a3c00', extrudeAngle: 45, shadow: 14, shadowX: 4, shadowY: 4 });
      } else if (name === 'neon') {
        leaves.forEach(l => (l.fill = solid('#ffffff')));
        Object.assign(n.fx, { glow: 36, glowColor: '#00e5ff' });
      } else if (name === '3d') {
        Object.assign(n.fx, { extrude: 24, extrudeColor: '#3b2f7a', extrudeAngle: 45, shadow: 16, shadowX: 6, shadowY: 6 });
      }
    }
    live(); commit(); syncAll();
  };
  return section('Effects', [
    row('Presets', btn('Gold', () => preset('gold')), btn('Neon', () => preset('neon')), btn('3D', () => preset('3d')), btn('Clear', () => preset('clear'))),
    S('Shadow', 'shadow', 100), row(null, C('shadowColor'), h('label', { class: 'l2' }, 'X'), N('shadowX'), h('label', { class: 'l2' }, 'Y'), N('shadowY')),
    S('Glow', 'glow', 100), row(null, C('glowColor')),
    S('3D depth', 'extrude', 120), row(null, C('extrudeColor'), h('label', { class: 'l2' }, t('Angle')), N('extrudeAngle')),
    S('Emboss', 'emboss', 12, 0.5), S('Reflection', 'reflect', 100),
  ], { id: 'fx', open: false });
}

/* ---------------------------------------------------------------- */
function imageSection() {
  const im = () => A.selImage();
  const F = (label: string, k: 'b' | 'c' | 's' | 'h' | 'bl' | 'gray' | 'sepia' | 'inv', min: number, max: number) =>
    row(label, slider({ get: () => im()?.image!.flt[k], min, max, set: v => { const n = im(); if (n) { n.image!.flt[k] = v; delete n._fc; live(); } }, commit }));
  const crop = { l: 0, t: 0, r: 0, b: 0 };
  const CI = (k: keyof typeof crop, label: string) => num({ get: () => crop[k], set: v => (crop[k] = v), min: 0, max: 90, w: 56, title: t(label) });
  const tol = slider({ get: () => app.remove.tol, min: 0, max: 200, set: v => (app.remove.tol = v) });
  const soft = slider({ get: () => app.remove.soft, min: 1, max: 100, set: v => (app.remove.soft = v) });
  const cont = check('Contiguous only', { get: () => app.wand.contiguous, set: v => (app.wand.contiguous = v) });
  const swatch = h('span', { class: 'swatch' });
  const keyC = color({ get: () => app.remove.key, set: v => (app.remove.key = v) });
  let picking = false;
  const pickBtn = btn('Pick color to remove', () => { if (!im()) { app.toast('حدد صورة أولاً'); return; } picking = true; app.toast('اضغط على اللون الذي تريد حذفه من الصورة'); });
  document.addEventListener('pointerdown', e => {
    if (!picking) return;
    const ov = app.vp.ov;
    if (e.target !== ov) return;
    picking = false;
    e.stopPropagation(); e.preventDefault();
    const pe = app.vp.ev(e);
    const n = im();
    if (!n) return;
    const src = doc().assets.get(n.image!.asset)!.canvas;
    const W = doc().worldM(n.id);
    const d = (W[0] * W[3] - W[1] * W[2]) || 1;
    const x = pe.x - W[4], y = pe.y - W[5];
    const lx = (W[3] * x - W[2] * y) / d, ly = (-W[1] * x + W[0] * y) / d;
    const [cl, ct, cr, cb] = n.image!.crop;
    const px = Math.floor(src.width * cl + (lx / n.image!.w) * src.width * (1 - cl - cr)), py = Math.floor(src.height * ct + (ly / n.image!.h) * src.height * (1 - ct - cb));
    if (px < 0 || py < 0 || px >= src.width || py >= src.height) { app.toast('خارج الصورة'); return; }
    const c = src.getContext('2d')!.getImageData(px, py, 1, 1).data;
    swatch.style.background = `rgb(${c[0]},${c[1]},${c[2]})`;
    app.remove.key = A.rgbToHex(c); keyC.sync();
    A.removeBg('color', [px, py]);
  }, true);
  return section('Image', [
    F('Brightness', 'b', 0, 200), F('Contrast', 'c', 0, 200), F('Saturation', 's', 0, 300), F('Hue', 'h', -180, 180), F('Blur', 'bl', 0, 40),
    F('Grayscale', 'gray', 0, 100), F('Sepia', 'sepia', 0, 100), F('Invert', 'inv', 0, 100),
    row(null, btn('Reset filters', () => A.resetFilters())),
    h('div', { class: 'sub' }, t('Remove background')),
    row('Tolerance', tol), row('Softness', soft), row(null, cont),
    row(null, btn('Remove background', () => A.removeBg('bg')), btn('Remove green screen', () => A.removeBg('green'))),
    row(null, pickBtn, swatch),
    h('div', { class: 'sub' }, t('Remove a specific color')),
    row('Color', keyC, btn('Remove this color', () => A.removeBg('key', undefined, A.hexToRgb(app.remove.key)))),
    h('div', { class: 'sub' }, t('Crop') + ' %'),
    row(null, CI('l', 'Left'), CI('r', 'Right'), CI('t', 'Top'), CI('b', 'Bottom')),
    row(null, btn('Apply crop', () => { if (A.cropImage(crop.l / 100, crop.t / 100, crop.r / 100, crop.b / 100)) { crop.l = crop.t = crop.r = crop.b = 0; syncAll(); } }), btn('Reset crop', () => A.resetCrop()), btn('Auto crop', () => A.autoCrop())),
    row(null, btn('Artboard = selection', () => A.artboardToSelection())),
  ], { id: 'image' });
}

/* ---------------------------------------------------------------- */
function nodeSection() {
  return section('Nodes', [
    hint('Alt+click: add node • double-click node: smooth/corner • Delete: remove'),
    row(null, btn('Smooth', () => nodeOps.smooth(true)), btn('Corner', () => nodeOps.smooth(false))),
    row(null, btn('Delete nodes', () => nodeOps.del()), btn('Add midpoints', () => nodeOps.subdivide())),
    row(null, btn('Close path', () => nodeOps.close(true)), btn('Open path', () => nodeOps.close(false))),
    row(null, btn('Select all nodes', () => nodeOps.selectAll())),
  ], { id: 'nodes' });
}
function brushSection() {
  const redraw = () => app.vp.invalidate();
  const B = app.brush, Y = app.sym;
  return section('Brush', [
    row('Size', slider({ get: () => B.size, min: 1, max: 600, set: v => (B.size = v) })),
    row('Opacity', slider({ get: () => B.opacity, min: 1, max: 100, set: v => (B.opacity = v) })),
    row('Hardness', slider({ get: () => B.hardness, min: 0, max: 100, set: v => (B.hardness = v) })),
    row('Brush spacing', slider({ get: () => B.spacing, min: 1, max: 200, set: v => (B.spacing = v) })),
    row('Angle', slider({ get: () => B.angle, min: 0, max: 360, set: v => (B.angle = v) })),
    row('Roundness', slider({ get: () => B.roundness, min: 5, max: 100, set: v => (B.roundness = v) })),
    row('Scatter', slider({ get: () => B.scatter, min: 0, max: 100, set: v => (B.scatter = v) })),
    row('Smoothing', slider({ get: () => B.smooth, min: 0, max: 95, set: v => (B.smooth = v) })),
    row(null, check('Follow stroke direction', { get: () => B.follow, set: v => (B.follow = v) })),
    row(null, check('Erase mode', { get: () => B.erase, set: v => (B.erase = v) })),
    h('div', { class: 'sub' }, t('Symmetry')),
    row('Mode', select([['off', 'Off'], ['h', 'Mirror ↔'], ['v', 'Mirror ↕'], ['hv', 'Both axes'], ['radial', 'Radial symmetry']], { get: () => Y.mode, set: v => { Y.mode = v as typeof Y.mode; redraw(); } })),
    row('Count', slider({ get: () => Y.n, min: 2, max: 32, set: v => { Y.n = v; redraw(); } })),
    row(null, check('Kaleidoscope (mirror)', { get: () => Y.mirror, set: v => { Y.mirror = v; redraw(); } })),
    hint('Symmetry hint'),
  ], { id: 'brush' });
}
function wandSection() {
  return section('Magic wand', [
    row('Tolerance', slider({ get: () => app.wand.tol, min: 0, max: 200, set: v => (app.wand.tol = v) })),
    row(null, check('Contiguous only', { get: () => app.wand.contiguous, set: v => (app.wand.contiguous = v) })),
    row(null, btn('Delete pixels', () => wandOps.del()), btn('Invert selection', () => wandOps.invert())),
    row(null, btn('Cut to new layer', () => wandOps.toLayer()), btn('Deselect', () => wandOps.clear())),
  ], { id: 'wand' });
}
function booleanSection() {
  return section('Boolean operations', [
    row(null, btn('Union', () => booleanOp('unite')), btn('Subtract', () => booleanOp('subtract'))),
    row(null, btn('Intersect', () => booleanOp('intersect')), btn('Exclude', () => booleanOp('exclude'))),
    row(null, btn('Clip with top shape', () => { doc().makeMask(doc().sel); commit(); }), btn('Release clip', () => { doc().releaseMask(doc().sel); commit(); })),
  ], { id: 'bool' });
}
function documentSection() {
  const wI = num({ get: () => doc().w, min: 1, max: 20000, w: 80, set: () => { }, commit: () => { } });
  const hI = num({ get: () => doc().h, min: 1, max: 20000, w: 80, set: () => { }, commit: () => { } });
  let w = doc().w, hh = doc().h;
  const W = num({ get: () => doc().w, min: 1, max: 20000, w: 80, set: v => (w = v), commit: () => A.resizeArtboard(w, hh) });
  const H = num({ get: () => doc().h, min: 1, max: 20000, w: 80, set: v => (hh = v), commit: () => A.resizeArtboard(w, hh) });
  doc().on('doc', () => { w = doc().w; hh = doc().h; });
  doc().on('commit', () => { w = doc().w; hh = doc().h; });
  void wI; void hI;
  return section('Document', [
    row('Width', W, h('label', { class: 'l2' }, t('Height')), H),
    row('Background', color({ get: () => doc().bg, set: v => { doc().bg = v; live(); }, commit }), check('Transparent', { get: () => !doc().bgOn, set: v => { doc().bgOn = !v; live(); }, commit })),
    row(null, check('Show grid', { get: () => app.show.grid, set: v => { app.show.grid = v; app.vp.invalidate(); } }), check('Snap to grid', { get: () => app.snap.grid, set: v => (app.snap.grid = v) })),
    row('Grid size', num({ get: () => app.snap.size, min: 2, max: 500, w: 64, set: v => { app.snap.size = v; app.vp.invalidate(); } })),
    row(null, check('Snap to objects', { get: () => app.snap.on, set: v => (app.snap.on = v) })),
  ], { id: 'doc' });
}

/* ---------------------------------------------------------------- */
export function buildProps(): { props: HTMLElement; tool: HTMLElement } {
  const root = h('div', { class: 'props' });
  const toolRoot = h('div', { class: 'props tool-opts-body' });
  const secs = {
    doc: documentSection(), actions: actionsSection(), transform: transformSection(), align: alignSection(), bool: booleanSection(), appearance: appearanceSection(),
    shape: shapeSection(), text: textSection(), fx: fxSection(), image: imageSection(), nodes: nodeSection(), brush: brushSection(), wand: wandSection(),
  };
  const { nodes: sNodes, brush: sBrush, wand: sWand, ...objectSecs } = secs;
  root.append(...Object.values(objectSecs));
  const toolHint = h('div', { class: 'hint tool-hint' }, t('Tool options hint'));
  toolRoot.append(toolHint, sNodes, sBrush, sWand);
  const vis = () => {
    const d = doc(), ns = d.selNodes(), has = ns.length > 0, tg = d.styleTargets(), tool = app.tool;
    const kinds = new Set(d.sel.flatMap(id => { const n = d.get(id); return n ? d.leaves(n).map(l => l.type) : []; }));
    const shapes = tg.filter(n => n.type === 'shape');
    secs.doc.show(!has && !['brush', 'eraser', 'wand'].includes(tool));
    secs.actions.show(has);
    secs.transform.show(has);
    secs.align.show(has);
    secs.bool.show(d.sel.length >= 2 || (d.sel.length === 1 && d.get(d.sel[0])?.type === 'group'));
    secs.appearance.show(has && tg.length > 0 || ['rect', 'ellipse', 'star', 'line', 'pen', 'text'].includes(tool));
    secs.shape.show(shapes.some(n => ['rect', 'star'].includes(n.shape!.kind)) || tool === 'rect' || tool === 'star');
    secs.text.show(kinds.has('text') || tool === 'text');
    secs.fx.show(has);
    secs.image.show(d.sel.length === 1 && d.get(d.sel[0])?.type === 'image');
    secs.nodes.show(tool === 'node');
    secs.brush.show(tool === 'brush' || tool === 'eraser');
    secs.wand.show(tool === 'wand');
    toolHint.style.display = ['rect', 'ellipse', 'star', 'line', 'pen', 'text', 'select'].includes(tool) ? '' : 'none';
    syncAll();
  };
  doc().on('sel', vis); doc().on('doc', vis); app.on('tool', vis); app.on('style', syncAll);
  doc().on('commit', syncAll);
  doc().on('change', () => syncAll());
  vis();
  return { props: root, tool: toolRoot };
}
export { mul, T, nonePaint };
export type { M, Ctl };
