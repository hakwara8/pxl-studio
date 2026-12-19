import { app } from '../app';
import { h } from '../util';
import { t } from '../i18n';
import { icon } from './icons';
import { btn, num, check, select, slider, registerSync, syncAll, row } from './dom';
import { BRUSH_EXT, brushes, thumb, type Tip } from '../brushes';
import { importCshFile, insertShape, shapeLib } from '../shapelib';
import { pathOf, subsBox } from '../geom';
import { ORNAMENTS, SYMBOL_GROUPS, circularText, insertOrnament, insertSymbol, mirrorCopy, previewOrn, radialArray, toArabicDigits } from '../ornaments';

/* ---- persist brush settings between sessions ---- */
const KEY = 'pxl.brush.v1';
export function loadBrushPrefs() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (v?.brush) Object.assign(app.brush, v.brush);
    if (v?.sym) Object.assign(app.sym, v.sym);
  } catch { /* ignore */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ brush: app.brush, sym: app.sym })); } catch { /* ignore */ } };
  window.addEventListener('beforeunload', save);
  document.addEventListener('visibilitychange', save);
}

export function pickTip(tip: Tip) {
  const b = app.brush, d = tip.def;
  b.tip = tip.id;
  b.spacing = d.spacing; b.angle = d.angle ?? 0; b.roundness = d.roundness ?? 100; b.follow = !!d.follow; b.scatter = d.scatter ?? 0;
  if (app.tool !== 'brush' && app.tool !== 'eraser') app.setTool('brush');
  syncAll();
}

/* ---------------- Brushes dock ---------------- */
export function buildBrushDock(): HTMLElement {
  const grid = h('div', { class: 'bd-grid' });
  const filter = h('input', { type: 'text', class: 'bd-filter', placeholder: t('Filter') });
  const nameEl = h('div', { class: 'bd-name' });
  const cells = new Map<string, HTMLButtonElement>();

  const mark = () => {
    cells.forEach((c, id) => c.classList.toggle('on', id === app.brush.tip));
    const cur = brushes.get(app.brush.tip);
    nameEl.textContent = cur.name + (cur.user ? ' •' : '');
  };
  const render = () => {
    const q = filter.value.trim().toLowerCase();
    cells.clear();
    grid.replaceChildren(...brushes.tips.filter(x => !q || x.name.toLowerCase().includes(q)).map(tip => {
      const b = h('button', { type: 'button', class: 'bt', title: tip.name });
      b.append(thumb(tip, 44, app.brush.hardness));
      b.onclick = () => pickTip(tip);
      cells.set(tip.id, b);
      return b;
    }));
    mark();
  };
  filter.addEventListener('input', render);
  brushes.on('change', render);
  registerSync(mark);
  brushes.init().then(render);

  const addFiles = async (input: HTMLInputElement) => {
    const n = await brushes.add([...(input.files || [])]);
    input.value = '';
    app.toast(n ? `تمت إضافة ${n} فرشاة ✓` : 'لا توجد فرشات صالحة (PNG / JPG / WebP / SVG / GBR)');
  };
  const accept = BRUSH_EXT.map(e => '.' + e).join(',');
  const filesIn = h('input', { type: 'file', multiple: true, accept, hidden: true });
  const dirIn = h('input', { type: 'file', multiple: true, hidden: true });
  dirIn.setAttribute('webkitdirectory', '');
  filesIn.addEventListener('change', () => addFiles(filesIn));
  dirIn.addEventListener('change', () => addFiles(dirIn));

  const del = btn('', () => {
    const cur = brushes.get(app.brush.tip);
    if (!cur.user) { app.toast('يمكن حذف الفرشات المضافة فقط'); return; }
    brushes.remove(cur.id); pickTip(brushes.tips[0]);
  }, { icon: 'trash', title: 'Delete brush', cls: 'ico' });
  const inv = check('Invert', {
    get: () => brushes.get(app.brush.tip).invert, set: v => { brushes.setInvert(app.brush.tip, v); },
  });

  const spacing = slider({ get: () => app.brush.spacing, min: 1, max: 200, set: v => (app.brush.spacing = v) });
  return h('div', { class: 'brush-dock' },
    filter, grid, nameEl,
    row('Brush spacing', spacing),
    h('div', { class: 'bd-btns' },
      btn('', () => filesIn.click(), { icon: 'plus', title: 'Import brushes (images / SVG / GBR)', cls: 'ico' }),
      btn('', () => dirIn.click(), { icon: 'folder', title: 'Import a brushes folder', cls: 'ico' }),
      del, inv.el, filesIn, dirIn,
    ),
    h('div', { class: 'hint' }, t('Brush hint')),
  );
}

/* ---------------- Ornaments dock ---------------- */
export function buildOrnamentDock(): HTMLElement {
  const grid = h('div', { class: 'od-grid' });
  for (const o of ORNAMENTS) {
    const b = h('button', { type: 'button', class: 'ot', title: o.name });
    b.append(previewOrn(o));
    b.onclick = () => insertOrnament(o);
    grid.append(b);
  }
  const pat = { count: 8, pivot: 'doc', mirror: false };
  const circ = { text: '', radius: Math.round(Math.min(app.doc.w, app.doc.h) * 0.35), size: 70, dir: 'auto' as 'auto' | 'cw' | 'ccw', start: -90 };
  const txtIn = h('input', { type: 'text', class: 'circ-text', placeholder: t('Text on circle'), dir: 'auto' });
  txtIn.addEventListener('input', () => (circ.text = txtIn.value));
  return h('div', { class: 'orn-dock' },
    h('div', { class: 'sub' }, t('Ornaments')), grid,
    h('div', { class: 'sub' }, t('Radial pattern')),
    row('Count', num({ get: () => pat.count, min: 2, max: 64, w: 64, set: v => (pat.count = v) })),
    row('Pivot', select([['doc', 'Artboard center'], ['sel', 'Selection center']], { get: () => pat.pivot, set: v => (pat.pivot = v) })),
    row(null, check('Mirror each copy', { get: () => pat.mirror, set: v => (pat.mirror = v) })),
    row(null, btn('Repeat around center', () => radialArray(pat.count, pat.pivot as 'doc' | 'sel', pat.mirror))),
    row(null, btn('Mirror copy ↔', () => mirrorCopy('h')), btn('Mirror copy ↕', () => mirrorCopy('v'))),
    h('div', { class: 'sub' }, t('Circular text')),
    txtIn,
    row('Circle radius', num({ get: () => circ.radius, min: 20, max: 5000, w: 70, set: v => (circ.radius = v) })),
    row('Size', num({ get: () => circ.size, min: 6, max: 1000, w: 70, set: v => (circ.size = v) })),
    row('Start angle', num({ get: () => circ.start, min: -360, max: 360, w: 70, set: v => (circ.start = v) })),
    row('Direction', select([['auto', 'Auto'], ['cw', 'Clockwise'], ['ccw', 'Counter-clockwise']], { get: () => circ.dir, set: v => (circ.dir = v as typeof circ.dir) })),
    row(null, btn('Insert circular text', () => { circularText(circ); })),
    h('div', { class: 'hint' }, t('Circular text hint')),
    csDock(),
  );
}

/* ---------------- Symbols dock ---------------- */
export function buildSymbolDock(): HTMLElement {
  const root = h('div', { class: 'sym-dock' });
  // keep keyboard focus in the text editor while clicking symbols
  root.addEventListener('mousedown', e => { if ((e.target as HTMLElement).closest('.sy')) e.preventDefault(); });
  for (const g of SYMBOL_GROUPS) {
    const box = h('div', { class: 'sy-grid' });
    for (const [ch, label] of g.items) {
      const b = h('button', { type: 'button', class: 'sy', title: label }, ch.length === 1 && /[\u064B-\u065F\u0670\u06D6-\u06ED]/.test(ch) ? '\u25CC' + ch : ch);
      b.onclick = () => insertSymbol(ch);
      box.append(b);
    }
    root.append(h('div', { class: 'sub' }, g.title), box);
  }
  const numIn = h('input', { type: 'number', min: 1, max: 286, value: 1, class: 'mini' });
  root.append(
    h('div', { class: 'sub' }, t('Ayah number')),
    h('div', { class: 'r' }, numIn, btn('Insert ۝ + number', () => insertSymbol('۝' + toArabicDigits(String(numIn.value || 1))))),
    h('div', { class: 'hint' }, t('Symbols hint')),
  );
  return root;
}

export { icon };

/* ---------------- custom shapes from Photoshop .csh libraries ---------------- */
function csDock(): HTMLElement {
  const grid = h('div', { class: 'cs-grid' });
  const setSel = h('select', { class: 'cs-set' }) as HTMLSelectElement;
  const q = h('input', { type: 'text', class: 'bd-filter', placeholder: t('Search shapes by name') }) as HTMLInputElement;
  const count = h('div', { class: 'cs-count' });
  const render = () => {
    const sets = shapeLib.sets(), cur = setSel.value;
    setSel.replaceChildren(h('option', { value: '' }, t('All sets')), ...sets.map(s => h('option', { value: s }, s)));
    setSel.value = sets.includes(cur) ? cur : '';
    const needle = q.value.trim().toLowerCase();
    const all = shapeLib.shapes.filter(s => (!setSel.value || s.set === setSel.value) && (!needle || s.name.toLowerCase().includes(needle)));
    const list = all.slice(0, 600);
    count.textContent = shapeLib.shapes.length ? `${all.length} / ${shapeLib.shapes.length}` + (all.length > list.length ? ' (أول 600)' : '') : '';
    grid.replaceChildren(...list.map(s => {
      const b = h('button', { type: 'button', class: 'cs', title: s.name });
      const c = document.createElement('canvas'); c.width = c.height = 52;
      const g = c.getContext('2d')!, k = 44 / Math.max(s.w, s.h);
      g.fillStyle = '#fff'; g.fillRect(0, 0, 52, 52);
      g.translate((52 - s.w * k) / 2, (52 - s.h * k) / 2); g.scale(k, k); g.fillStyle = '#111';
      g.fill(pathOf(s.subs));
      b.append(c);
      b.onclick = () => insertShape(s);
      return b;
    }));
  };
  setSel.addEventListener('change', render);
  q.addEventListener('input', render);
  shapeLib.on('change', render);
  shapeLib.init().then(render);
  const fin = h('input', { type: 'file', multiple: true, accept: '.csh', hidden: true });
  fin.addEventListener('change', async () => {
    for (const f of [...(fin.files || [])]) { try { await importCshFile(f); } catch (e: any) { app.toast('تعذر قراءة ' + f.name + ': ' + (e?.message || ''), 5000); } }
    fin.value = '';
  });
  return h('div', { class: 'cs-dock' },
    h('div', { class: 'sub' }, t('Custom shapes (.csh)')),
    h('div', { class: 'bd-btns' },
      btn('', () => fin.click(), { icon: 'plus', title: 'Import .csh shapes', cls: 'ico' }),
      setSel,
      btn('', () => { if (setSel.value && confirm('حذف المجموعة «' + setSel.value + '»؟')) shapeLib.removeSet(setSel.value); }, { icon: 'trash', title: 'Delete set', cls: 'ico' }),
      fin),
    q, count, grid,
    h('div', { class: 'hint' }, t('Custom shapes hint')),
  );
}
void subsBox;
