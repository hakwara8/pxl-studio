import './styles.css';
import { app } from './app';
import { Viewport } from './canvas';
import { TOOLS } from './tools';
import { h } from './util';
import { t } from './i18n';
import { buildMenu } from './ui/menu';
import { buildToolbar, buildStatus, buildToast, toolLabel, swapColors, resetColors } from './ui/toolbar';
import { buildBrushDock, buildOrnamentDock, buildSymbolDock, loadBrushPrefs } from './ui/docks';
import { buildProps } from './ui/props';
import { buildLayers } from './ui/layers';
import { buildRulers } from './ui/rulers';
import { initContextMenu } from './ui/ctxmenu';
import * as A from './actions';
import { finishEdit } from './tools_draw';
import { isTauri } from './fileio';
import { loadSettings, applyTheme } from './settings';

const root = document.getElementById('app')!;

/* -------- layout -------- */
const vp = new Viewport();
app.vp = vp;
vp.impl = TOOLS as any;

const menubar = buildMenu();
const toolbox = buildToolbar();
const { props: propsPanel, tool: toolOptsBody } = buildProps();
const layersPanel = buildLayers();
const status = buildStatus();
const toast = buildToast();
const { corner, top: rTop, left: rLeft } = buildRulers();
loadBrushPrefs();

const stage = h('div', { class: 'stage' });
stage.append(rTop, rLeft, corner, vp.el);

/** a docked tab group: buttons on top, one visible pane below */
function tabGroup(items: [string, string, HTMLElement][], cls = ''): { el: HTMLElement; show: (id: string) => void } {
  const bar = h('div', { class: 'tabs' });
  const body = h('div', { class: 'tab-body' });
  const btns = new Map<string, HTMLElement>(), panes = new Map<string, HTMLElement>();
  const show = (id: string) => { btns.forEach((b, k) => b.classList.toggle('on', k === id)); panes.forEach((p, k) => p.classList.toggle('on', k === id)); };
  for (const [id, label, el] of items) {
    const b = h('button', { type: 'button', class: 'tab' + (btns.size ? '' : ' on') }, t(label));
    b.onclick = () => show(id);
    const p = h('div', { class: 'tab-pane' + (panes.size ? '' : ' on') }, el);
    btns.set(id, b); panes.set(id, p); bar.append(b); body.append(p);
  }
  return { el: h('div', { class: 'dock-group ' + cls }, bar, body), show };
}

// left dock: toolbox + tool options
const toolTitle = h('div', { class: 'to-title' });
const syncToolTitle = () => { toolTitle.textContent = toolLabel(app.tool); };
app.on('tool', syncToolTitle);
syncToolTitle();
const dockLeft = h('div', { class: 'dock dock-left' }, toolbox, toolTitle, h('div', { class: 'tool-opts' }, toolOptsBody));

// right dock: brushes / ornaments / symbols on top, layers / properties below
const topGroup = tabGroup([['brushes', 'Brushes', buildBrushDock()], ['orn', 'Ornaments', buildOrnamentDock()], ['sym', 'Symbols', buildSymbolDock()]], 'dg-top');
const botGroup = tabGroup([['layers', 'Layers', layersPanel], ['props', 'Properties', propsPanel]], 'dg-bot');
app.on('tool', (tool: string) => {
  if (['rect', 'ellipse', 'star', 'line', 'pen', 'text', 'node'].includes(tool)) botGroup.show('props');
  if (tool === 'brush' || tool === 'eraser') topGroup.show('brushes');
});
const sidebar = h('div', { class: 'dock dock-right' }, topGroup.el, botGroup.el);

const docName = h('span', { class: 'doc-name' });
const syncName = () => { docName.textContent = app.doc.name + (app.doc.dirty ? ' •' : ''); };
app.on('docname', syncName);
app.doc.on('commit', syncName);
syncName();

const topbar = h('div', { class: 'topbar' }, menubar, h('span', { class: 'spacer' }), docName, h('span', { class: 'spacer' }));

root.append(
  h('div', { class: 'app-root' },
    topbar,
    h('div', { class: 'main' }, dockLeft, stage, sidebar),
    status,
  ),
  toast,
);

/* -------- initial doc -------- */
app.doc.reset(1080, 1080, '#ffffff', true);
app.doc.name = 'Untitled';
requestAnimationFrame(() => vp.fit());
window.addEventListener('resize', () => vp.resize());

/* -------- settings + managed libraries (brushes/fonts folders) -------- */
void loadSettings()
  .then(s => { applyTheme(s.theme); })
  .catch(e => console.warn('settings: load failed', e))
  .finally(() => { void A.bootstrapLibraries().catch(e => console.warn('libraries: bootstrap failed', e)); });

/* -------- keyboard -------- */
function isEditable(el: Element | null) {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT' || (el as HTMLElement).isContentEditable) return true;
  // Only text-like inputs capture keys. Sliders, checkboxes and color pickers must not block Delete / shortcuts.
  if (tag === 'INPUT') return !['range', 'checkbox', 'radio', 'color', 'button', 'file'].includes((el as HTMLInputElement).type);
  return false;
}
/** Shortcut key that works on any layout: Latin keys use e.key (AZERTY safe); Arabic etc. fall back to the physical key. */
function shortcutKey(e: KeyboardEvent): string {
  const k = e.key.toLowerCase();
  if (k.length !== 1 || /[a-z0-9=+\-\[\]]/.test(k)) return k;
  if (/^Key[A-Z]$/.test(e.code)) return e.code.slice(3).toLowerCase();
  if (/^Digit\d$/.test(e.code)) return e.code.slice(5);
  return ({ Equal: '=', Minus: '-', BracketLeft: '[', BracketRight: ']' } as Record<string, string>)[e.code] ?? k;
}
window.addEventListener('keydown', e => {
  if (isEditable(document.activeElement)) return;
  const tool = TOOLS[app.tool];
  if (tool.key && tool.key(e)) { e.preventDefault(); return; }
  const k = shortcutKey(e);
  if (e.key === ' ') { vp.spaceDown = true; vp.updateCursor(); e.preventDefault(); return; }
  if (e.ctrlKey || e.metaKey) {
    if (k === 'z') { e.preventDefault(); e.shiftKey ? app.doc.redo() : app.doc.undo(); return; }
    if (k === 'y') { e.preventDefault(); app.doc.redo(); return; }
    if (k === 'c') { if (app.copy()) e.preventDefault(); return; }
    if (k === 'v') { e.preventDefault(); app.paste(); return; }
    if (k === 'x') { if (app.doc.sel.length) { app.copy(); app.doc.remove(app.doc.sel); app.doc.commit(); e.preventDefault(); } return; }
    if (k === 'd') { if (app.doc.sel.length) { e.preventDefault(); app.doc.duplicate(app.doc.sel); app.doc.commit(); } return; }
    if (k === 'a') { e.preventDefault(); app.doc.select(app.doc.root.map(n => n.id)); return; }
    if (k === 'g') { e.preventDefault(); if (e.shiftKey) { app.doc.ungroup(app.doc.sel); } else { app.doc.group(app.doc.sel); } app.doc.commit(); return; }
    if (k === 's') { e.preventDefault(); A.saveDoc(e.shiftKey); return; }
    if (k === 'o') { e.preventDefault(); A.openDialog('open'); return; }
    if (k === 'n') { e.preventDefault(); import('./ui/menu').then(m => m.presetDialog()); return; }
    if (k === 'e') { e.preventDefault(); import('./ui/menu').then(m => m.exportDialog()); return; }
    if (k === '=' || k === '+') { e.preventDefault(); vp.zoomAt(1.25); return; }
    if (k === '-') { e.preventDefault(); vp.zoomAt(0.8); return; }
    if (k === '0') { e.preventDefault(); vp.setZoom(1); return; }
    if (k === '1') { e.preventDefault(); vp.fit(); return; }
    if (k === ',') { e.preventDefault(); import('./ui/settings').then(m => m.openSettings()); return; }
    if (e.altKey && k === 'arrowright') { e.preventDefault(); app.doc.rotate90CW(); return; }
    if (e.altKey && k === 'arrowleft') { e.preventDefault(); app.doc.rotate90CCW(); return; }
    if (e.altKey && k === 'arrowdown') { e.preventDefault(); app.doc.rotate180(); return; }
    if (e.shiftKey && k === 'h') { e.preventDefault(); app.doc.flip('h'); return; }
    if (e.shiftKey && k === 'f') { e.preventDefault(); app.doc.flip('v'); return; }
    return;
  }
  if (k === ']') { if (app.doc.sel.length) { app.doc.arrange(app.doc.sel, e.shiftKey ? 'up' : 'front'); app.doc.commit(); } return; }
  if (k === '[') { if (app.doc.sel.length) { app.doc.arrange(app.doc.sel, e.shiftKey ? 'down' : 'back'); app.doc.commit(); } return; }
  const shortcuts: Record<string, any> = { v: 'select', a: 'node', p: 'pen', r: 'rect', o: 'ellipse', u: 'star', l: 'line', t: 'text', b: 'brush', e: 'eraser', n: 'node', w: 'wand', i: 'picker', h: 'hand', z: 'zoom' };
  if (k === 'x' && !e.shiftKey) { swapColors(); return; }
  if (k === 'd' && !e.shiftKey) { resetColors(); return; }
  if (shortcuts[k]) { app.setTool(shortcuts[k]); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { if (app.doc.sel.length) { app.doc.remove(app.doc.sel); app.doc.commit(); e.preventDefault(); } return; }
  if (e.key === 'Escape') { finishEdit(); app.doc.select([]); return; }
});
window.addEventListener('keyup', e => { if (e.key === ' ') { vp.spaceDown = false; vp.updateCursor(); } });

/* -------- drag & drop files -------- */
['dragover', 'drop'].forEach(ev => window.addEventListener(ev, e => e.preventDefault()));
window.addEventListener('drop', async e => {
  const files = [...(e.dataTransfer?.files || [])];
  if (files.length) await A.handleFiles(files);
});

/* -------- paste images from clipboard -------- */
window.addEventListener('paste', async e => {
  if (isEditable(document.activeElement)) return;
  const items = [...(e.clipboardData?.items || [])];
  const imgs = items.filter(i => i.type.startsWith('image/'));
  if (imgs.length) {
    e.preventDefault();
    for (const it of imgs) { const f = it.getAsFile(); if (f) await A.handleFiles([f]); }
    return;
  }
  if (app.clip) { app.paste(); }
});

/* -------- unsaved changes warning (browser only) -------- */
if (!isTauri()) {
  window.addEventListener('beforeunload', e => {
    if (app.doc.dirty) { e.preventDefault(); e.returnValue = ''; }
  });
}

/* -------- menu-driven theme sync for canvas colors -------- */
app.on('theme', () => vp.invalidate());
window.addEventListener('naqsh:theme', () => vp.invalidate());

/* -------- initial tool -------- */
app.setTool('select');
initContextMenu();
vp.resize();
app.toast('مرحباً بك في نقش ✨');
