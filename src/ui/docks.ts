import { app } from '../app';
import { h } from '../util';
import { t } from '../i18n';
import { icon } from './icons';
import { btn, num, check, select, slider, registerSync, syncAll, row } from './dom';
import { BRUSH_EXT, brushes, thumb, type Tip } from '../brushes';
import { importAbrFiles, importCshFiles, importBrushFiles } from '../actions';
import { ORNAMENTS, SYMBOL_GROUPS, circularText, insertOrnament, insertSymbol, mirrorCopy, previewOrn, radialArray, toArabicDigits } from '../ornaments';
import { listOrnaments, removeOrnament, insertOrnamentRecord, previewOrnamentRec, ornamentBus, type OrnamentRec } from '../ornamentlib';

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
  if (d.size !== undefined) b.size = Math.max(1, Math.min(600, Math.round(d.size)));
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
    const fs = [...(input.files || [])];
    input.value = '';
    if (fs.length) await importBrushFiles(fs);
  };
  const accept = BRUSH_EXT.map(e => '.' + e).join(',');
  const filesIn = h('input', { type: 'file', multiple: true, accept, hidden: true });
  const dirIn = h('input', { type: 'file', multiple: true, hidden: true });
  dirIn.setAttribute('webkitdirectory', '');
  filesIn.addEventListener('change', () => addFiles(filesIn));
  dirIn.addEventListener('change', () => addFiles(dirIn));
  const abrIn = h('input', { type: 'file', multiple: true, accept: '.abr', hidden: true });
  abrIn.addEventListener('change', async () => {
    const fs = [...(abrIn.files || [])];
    abrIn.value = '';
    if (fs.length) await importAbrFiles(fs);
  });
  const cshIn = h('input', { type: 'file', multiple: true, accept: '.csh', hidden: true });
  cshIn.addEventListener('change', async () => {
    const fs = [...(cshIn.files || [])];
    cshIn.value = '';
    if (fs.length) await importCshFiles(fs);
  });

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
      btn('ABR', () => abrIn.click(), { title: 'Import Photoshop brushes (.abr)', cls: 'ico abr-import' }),
      btn('CSH', () => cshIn.click(), { title: 'Import Photoshop shapes (.csh)', cls: 'ico csh-import' }),
      del, inv.el, filesIn, dirIn, abrIn, cshIn,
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

  /* ---- imported ornaments library (IndexedDB pxl-ornaments) ---- */
  const importedList = h('div', { class: 'oi-list ornament-imported-list' });
  const renderImported = async () => {
    let items: OrnamentRec[] = [];
    try { items = await listOrnaments(); } catch { /* ignore */ }
    importedList.replaceChildren();
    if (!items.length) {
      importedList.append(h('div', { class: 'oi-empty' }, t('No imported ornaments yet.')));
      return;
    }
    for (const rec of items) {
      const add = () => {
        const n = insertOrnamentRecord(rec);
        if (n) app.toast(t('Ornament added to artboard'));
      };
      const thumbBtn = h('button', { type: 'button', class: 'orn-thumb', title: t('Add to artboard') });
      thumbBtn.append(previewOrnamentRec(rec, 36));
      thumbBtn.onclick = add;
      const addBtn = h('button', { type: 'button', class: 'orn-add', title: t('Add to artboard'), html: icon('plus', 14) });
      addBtn.onclick = add;
      const delBtn = h('button', { type: 'button', class: 'orn-del', title: t('Delete ornament'), html: icon('trash', 14) });
      delBtn.onclick = async () => {
        delBtn.disabled = true;
        try { await removeOrnament(rec.id); } finally { delBtn.disabled = false; }
      };
      const item = h('div', { class: 'orn-item', 'data-ornament-id': rec.id, 'data-source': rec.source },
        thumbBtn,
        h('span', { class: 'orn-name', title: rec.name }, rec.name),
        addBtn, delBtn,
      );
      importedList.append(item);
    }
  };
  ornamentBus.on('change', () => { void renderImported(); });
  void renderImported();

  const pat = { count: 8, pivot: 'doc', mirror: false };
  const circ = { text: '', radius: Math.round(Math.min(app.doc.w, app.doc.h) * 0.35), size: 70, dir: 'auto' as 'auto' | 'cw' | 'ccw', start: -90 };
  const txtIn = h('input', { type: 'text', class: 'circ-text', placeholder: t('Text on circle'), dir: 'auto' });
  txtIn.addEventListener('input', () => (circ.text = txtIn.value));
  return h('div', { class: 'orn-dock' },
    h('div', { class: 'sub' }, t('Imported ornaments')), importedList,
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
