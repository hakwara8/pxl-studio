import { app } from '../app';
import { h } from '../util';
import { t, lang, setLang } from '../i18n';
import { icon } from './icons';
import * as A from '../actions';
import { booleanOp } from '../boolean';
import { modal, row, num, color, check, btn } from './dom';
import { pickFiles } from '../fileio';
import { getSettings, saveSettings } from '../settings';

const doc = () => app.doc;

interface Item { label?: string; fn?: () => void; key?: string; sep?: boolean; sub?: Item[]; check?: () => boolean; enabled?: () => boolean }

function presetDialog() {
  const PRESETS: [string, number, number][] = [
    ['Square', 1080, 1080], ['Story', 1080, 1920], ['Landscape', 1920, 1080],
    ['A4 (96dpi)', 794, 1123], ['Icon 512', 512, 512], ['Icon 1024', 1024, 1024],
  ];
  let w = 1080, h = 1080, bg = '#ffffff', tr = false, nm = 'Untitled';
  const nameI = h2('input', { value: nm });
  const wI = num({ get: () => w, set: v => (w = v), min: 1, max: 20000, w: 90 });
  const hI = num({ get: () => h, set: v => (h = v), min: 1, max: 20000, w: 90 });
  const bgI = color({ get: () => bg, set: v => (bg = v) });
  const trI = check('Transparent', { get: () => tr, set: v => (tr = v) });
  const presetRow = h2('div', { class: 'preset-grid' });
  PRESETS.forEach(([label, pw, ph]) => {
    const b = btn(label, () => { w = pw; h = ph; wI.sync(); hI.sync(); });
    presetRow.append(b);
  });
  const body = h2('div', {}, presetRow, row('Name', nameI), row('Width', wI, h2('label', { class: 'l2' }, t('Height')), hI), row('Background', bgI, trI));
  modal('New document', body, [
    { label: 'Cancel', fn: () => {} },
    { label: 'Create', primary: true, fn: () => { A.newDocument(w, h, bg, !tr, (nameI as HTMLInputElement).value || 'Untitled'); } },
  ]);
}
function h2(tag: any, attrs: any = {}, ...kids: any[]) { return h(tag, attrs, ...kids); }

function canvasSizeDialog() {
  let w = doc().w, h3 = doc().h;
  const wI = num({ get: () => w, set: v => (w = v), min: 1, max: 20000, w: 90 });
  const hI = num({ get: () => h3, set: v => (h3 = v), min: 1, max: 20000, w: 90 });
  modal('Canvas size…', h2('div', {}, row('Width', wI, h2('label', { class: 'l2' }, t('Height')), hI)), [
    { label: 'Cancel', fn: () => {} },
    { label: 'Apply', primary: true, fn: () => A.resizeArtboard(w, h3) },
  ]);
}

function exportDialog() {
  const o = A.defaultExport();
  const fmtRow = h2('select', {}, ...['png', 'jpg', 'webp', 'svg', 'pdf', 'ico', 'psd'].map(f => h2('option', { value: f }, f.toUpperCase())));
  fmtRow.value = o.fmt;
  const scaleI = num({ get: () => o.scale, set: v => (o.scale = v), min: 0.1, max: 8, step: 0.5, w: 70 });
  const qI = num({ get: () => Math.round(o.quality * 100), set: v => (o.quality = v / 100), min: 1, max: 100, w: 70 });
  const selOnly = check('Selection only', { get: () => o.selection, set: v => (o.selection = v) });
  const trans = check('Transparent background', { get: () => o.transparent, set: v => (o.transparent = v) });
  const embed = check('Embed fonts', { get: () => o.embedFonts, set: v => (o.embedFonts = v) });
  const scaleRow = row('Scale', scaleI);
  const qRow = row('Quality', qI);
  const updateVis = () => {
    const raster = ['png', 'jpg', 'webp'].includes(fmtRow.value);
    scaleRow.style.display = raster || fmtRow.value === 'pdf' ? '' : 'none';
    qRow.style.display = fmtRow.value === 'jpg' || fmtRow.value === 'webp' ? '' : 'none';
    trans.el.style.display = fmtRow.value === 'jpg' ? 'none' : '';
  };
  fmtRow.onchange = updateVis;
  updateVis();
  const body = h2('div', {}, row('Format', fmtRow), scaleRow, qRow, row(null, selOnly), row(null, trans), row(null, embed));
  modal('Export…', body, [
    { label: 'Cancel', fn: () => {} },
    { label: 'Export', primary: true, fn: () => { o.fmt = fmtRow.value as any; A.exportDoc(o); } },
  ]);
}

function shortcutsDialog() {
  const rows: [string, string][] = [
    ['Ctrl+Z / Ctrl+Shift+Z', 'تراجع / إعادة'], ['Ctrl+C / Ctrl+V', 'نسخ / لصق'], ['Ctrl+D', 'تكرار'],
    ['Delete', 'حذف'], ['Ctrl+G / Ctrl+Shift+G', 'تجميع / فك التجميع'], ['Ctrl+A', 'تحديد الكل'],
    ['Space (سحب)', 'تحريك اللوحة'], ['عجلة الفأرة', 'تكبير/تصغير'], ['Enter', 'إنهاء القلم / النص'],
    ['Escape', 'إلغاء / إلغاء التحديد'], ['الأسهم', 'إزاحة دقيقة (+Shift: أكبر)'], ['P / V / T / R / O', 'أدوات سريعة'],
  ];
  const body = h2('table', { class: 'shortcuts' }, ...rows.map(([k, v]) => h2('tr', {}, h2('td', {}, h2('kbd', {}, k)), h2('td', {}, v))));
  modal('Keyboard shortcuts', body, [{ label: 'Close', primary: true, fn: () => {} }]);
}

const items = (): Item[][] => [
  [
    { label: 'New…', fn: presetDialog, key: 'Ctrl+N' },
    { label: 'Open…', fn: () => A.openDialog('open'), key: 'Ctrl+O' },
    { label: 'Import…', fn: () => A.openDialog('import'), key: 'Ctrl+I' },
    { label: 'Import Photoshop shapes (.csh)…', fn: () => A.importCshDialog() },
    { label: 'Import EPS…', fn: () => A.importEpsDialog() },
    { sep: true },
    { label: 'Save', fn: () => A.saveDoc(false), key: 'Ctrl+S' },
    { label: 'Save as…', fn: () => A.saveDoc(true), key: 'Ctrl+Shift+S' },
    { label: 'Export…', fn: exportDialog, key: 'Ctrl+E' },
    { sep: true },
    { label: 'Quick export PNG', fn: () => A.exportDoc({ ...A.defaultExport(), fmt: 'png' }) },
    { label: 'Quick export SVG', fn: () => A.exportDoc({ ...A.defaultExport(), fmt: 'svg' }) },
    { label: 'Copy as PNG', fn: () => A.copyAsPNG() },
  ],
  [
    { label: 'Undo', fn: () => doc().undo(), key: 'Ctrl+Z', enabled: () => doc().canUndo },
    { label: 'Redo', fn: () => doc().redo(), key: 'Ctrl+Shift+Z', enabled: () => doc().canRedo },
    { sep: true },
    { label: 'Copy', fn: () => app.copy(), key: 'Ctrl+C', enabled: () => doc().sel.length > 0 },
    { label: 'Paste', fn: () => app.paste(), key: 'Ctrl+V', enabled: () => !!app.clip },
    { label: 'Duplicate', fn: () => { doc().duplicate(doc().sel); doc().commit(); }, key: 'Ctrl+D', enabled: () => doc().sel.length > 0 },
    { label: 'Delete', fn: () => { doc().remove(doc().sel); doc().commit(); }, key: 'Delete', enabled: () => doc().sel.length > 0 },
    { sep: true },
    { label: 'Select all', fn: () => doc().select(doc().root.map(n => n.id)), key: 'Ctrl+A' },
    { label: 'Deselect', fn: () => doc().select([]), key: 'Esc' },
  ],
  [
    { label: 'Group', fn: () => { doc().group(doc().sel); doc().commit(); }, key: 'Ctrl+G', enabled: () => doc().sel.length > 1 },
    { label: 'Ungroup', fn: () => { doc().ungroup(doc().sel); doc().commit(); }, key: 'Ctrl+Shift+G', enabled: () => doc().sel.some(id => doc().get(id)?.type === 'group') },
    { label: 'Clip with top shape', fn: () => { doc().makeMask(doc().sel); doc().commit(); }, enabled: () => doc().sel.length > 1 },
    { label: 'Release clip', fn: () => { doc().releaseMask(doc().sel); doc().commit(); } },
    { sep: true },
    { label: 'Convert to path', fn: () => { doc().toPath(doc().sel); doc().commit(); }, enabled: () => doc().sel.length > 0 },
    { label: 'Rasterize', fn: () => A.rasterizeSelection(), enabled: () => doc().sel.length > 0 },
    { sep: true },
    { label: 'Union', fn: () => booleanOp('unite'), enabled: () => doc().sel.length > 1 },
    { label: 'Subtract', fn: () => booleanOp('subtract'), enabled: () => doc().sel.length > 1 },
    { label: 'Intersect', fn: () => booleanOp('intersect'), enabled: () => doc().sel.length > 1 },
    { label: 'Exclude', fn: () => booleanOp('exclude'), enabled: () => doc().sel.length > 1 },
  ],
  [
    { label: 'Bring to front', fn: () => { doc().arrange(doc().sel, 'front'); doc().commit(); }, key: ']' },
    { label: 'Bring forward', fn: () => { doc().arrange(doc().sel, 'up'); doc().commit(); } },
    { label: 'Send backward', fn: () => { doc().arrange(doc().sel, 'down'); doc().commit(); } },
    { label: 'Send to back', fn: () => { doc().arrange(doc().sel, 'back'); doc().commit(); }, key: '[' },
    { sep: true },
    { label: 'Align left', fn: () => doc().align('l') }, { label: 'Align center', fn: () => doc().align('cx') }, { label: 'Align right', fn: () => doc().align('r') },
    { label: 'Align top', fn: () => doc().align('t') }, { label: 'Align middle', fn: () => doc().align('cy') }, { label: 'Align bottom', fn: () => doc().align('b') },
    { sep: true },
    { label: 'Distribute horizontally', fn: () => doc().distribute('h') }, { label: 'Distribute vertically', fn: () => doc().distribute('v') },
    { label: 'Flip horizontal', fn: () => doc().flip('h'), key: 'Ctrl+Shift+H' }, { label: 'Flip vertical', fn: () => doc().flip('v'), key: 'Ctrl+Shift+F' },
    { label: 'Rotate 90° CW', fn: () => doc().rotate90CW(), key: 'Ctrl+Alt+→' }, { label: 'Rotate 90° CCW', fn: () => doc().rotate90CCW(), key: 'Ctrl+Alt+←' }, { label: 'Rotate 180°', fn: () => doc().rotate180(), key: 'Ctrl+Alt+↓' },
  ],
  [
    { label: 'Zoom in', fn: () => app.vp.zoomAt(1.25), key: 'Ctrl+=' },
    { label: 'Zoom out', fn: () => app.vp.zoomAt(0.8), key: 'Ctrl+-' },
    { label: 'Actual size (100%)', fn: () => app.vp.setZoom(1), key: 'Ctrl+0' },
    { label: 'Fit to window', fn: () => app.vp.fit(), key: 'Ctrl+1' },
    { label: 'Zoom to selection', fn: () => { const b = doc().selBox(); if (b) app.vp.fitBox(b); } },
    { sep: true },
    { label: 'Show grid', fn: () => (app.show.grid = !app.show.grid), check: () => app.show.grid },
    { label: 'Snap to objects', fn: () => (app.snap.on = !app.snap.on), check: () => app.snap.on },
    { label: 'Snap to grid', fn: () => (app.snap.grid = !app.snap.grid), check: () => app.snap.grid },
    { label: 'Show rulers', fn: () => { app.show.rulers = !app.show.rulers; app.emit('rulers'); }, check: () => app.show.rulers },
    { label: 'Clear guides', fn: () => { doc().guides = { x: [], y: [] }; app.vp.invalidate(); } },
    { sep: true },
    { label: 'Canvas size…', fn: canvasSizeDialog },
    { label: 'Artboard = selection', fn: () => A.artboardToSelection() },
    { sep: true },
    { label: 'Dark / light theme', fn: () => toggleTheme() },
    { label: lang === 'ar' ? 'English' : 'العربية', fn: () => setLang(lang === 'ar' ? 'en' : 'ar') },
  ],
  [
    { label: 'Settings…', fn: () => import('./settings').then(m => m.openSettings()), key: 'Ctrl+,' },
    { sep: true },
    { label: 'Keyboard shortcuts', fn: shortcutsDialog },
    { label: 'About', fn: () => modal('About', h2('div', {}, h2('p', {}, 'نقش (Naqsh) — محرر فيكتور وصور احترافي.'), h2('p', {}, 'SVG · PNG · WebP · JPG · PDF · ICO · PSD · .pxl')), [{ label: 'Close', primary: true, fn: () => {} }]) },
  ],
];
const TITLES = ['File', 'Edit', 'Object', 'Arrange', 'View', 'Help'];

export async function toggleTheme() {
  const cur = getSettings().theme;
  const sysDark = matchMedia('(prefers-color-scheme: dark)').matches;
  const effective = cur === 'system' ? (sysDark ? 'dark' : 'light') : cur;
  const next = effective === 'dark' ? 'light' : 'dark';
  await saveSettings({ theme: next });
  app.emit('theme');
}
(() => {
  const th = getSettings().theme;
  if (th === 'dark' || th === 'light') document.documentElement.setAttribute('data-theme', th);
  else document.documentElement.removeAttribute('data-theme');
})();

export function buildMenu(): HTMLElement {
  const bar = h('div', { class: 'menubar' });
  TITLES.forEach((title, mi) => {
    const btnEl = h('button', { class: 'menu-btn', type: 'button' }, t(title));
    const pop = h('div', { class: 'menu-pop' });
    const close = () => { pop.remove(); document.removeEventListener('pointerdown', onDoc); };
    const onDoc = (e: Event) => { if (!pop.contains(e.target as Node) && e.target !== btnEl) close(); };
    const build = () => {
      pop.innerHTML = '';
      for (const it of items()[mi]) {
        if (it.sep) { pop.append(h('div', { class: 'menu-sep' })); continue; }
        const dis = it.enabled && !it.enabled();
        const mi2 = h('button', { type: 'button', class: 'menu-item' + (dis ? ' dis' : ''), html: `<span class="mi-ck">${it.check?.() ? '✓' : ''}</span><span class="mi-l">${t(it.label!)}</span><span class="mi-k">${it.key || ''}</span>` });
        mi2.onclick = () => { if (!dis) { it.fn?.(); close(); } };
        pop.append(mi2);
      }
    };
    btnEl.onclick = e => {
      e.stopPropagation();
      const already = btnEl.classList.contains('open');
      document.querySelectorAll('.menu-pop').forEach(p => p.remove());
      document.querySelectorAll('.menu-btn').forEach(b => b.classList.remove('open'));
      if (already) return;
      build();
      btnEl.classList.add('open');
      btnEl.after(pop);
      const r = btnEl.getBoundingClientRect();
      pop.style.left = Math.min(r.left, window.innerWidth - 240) + 'px'; pop.style.top = r.bottom + 'px';
      document.addEventListener('pointerdown', onDoc);
    };
    bar.append(btnEl);
  });
  return bar;
}
export { exportDialog, presetDialog };
