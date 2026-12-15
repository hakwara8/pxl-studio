import type { ToolId } from '../types';
import { app } from '../app';
import { h, toHex } from '../util';
import { t } from '../i18n';
import { icon } from './icons';
import { registerSync } from './dom';

const TOOLS: [ToolId, string, string][] = [
  ['select', 'select', 'Select'], ['node', 'node', 'Node edit'], ['pen', 'pen', 'Pen'], ['text', 'text', 'Text'], ['zoom', 'zoom', 'Zoom'],
  ['rect', 'rect', 'Rectangle'], ['ellipse', 'ellipse', 'Ellipse'], ['star', 'star', 'Star'], ['line', 'line', 'Line'], ['hand', 'hand', 'Hand'],
  ['brush', 'brush', 'Brush'], ['eraser', 'eraser', 'Eraser'], ['wand', 'wand', 'Magic wand'], ['picker', 'picker', 'Color picker'],
];
export const toolLabel = (id: ToolId) => t(TOOLS.find(x => x[0] === id)?.[2] || id);

/** GIMP-style toolbox: icon grid + foreground/background colors */
export function buildToolbar(): HTMLElement {
  const grid = h('div', { class: 'tool-grid' });
  const btns = new Map<ToolId, HTMLButtonElement>();
  for (const [id, ic, label] of TOOLS) {
    const b = h('button', { type: 'button', class: 'tool-btn', title: `${t(label)} (${id[0].toUpperCase()})`, html: icon(ic, 19) });
    b.onclick = () => app.setTool(id);
    btns.set(id, b);
    grid.append(b);
  }
  const sync = () => btns.forEach((b, id) => b.classList.toggle('on', id === app.tool));
  app.on('tool', sync);
  registerSync(sync);
  sync();
  return h('div', { class: 'toolbox' }, grid, buildColorBox());
}

function buildColorBox(): HTMLElement {
  const fg = h('input', { type: 'color', class: 'cw fg', title: t('Foreground color') });
  const bg = h('input', { type: 'color', class: 'cw bg', title: t('Background color') });
  const swap = h('button', { type: 'button', class: 'cw-swap', title: t('Swap colors') + ' (X)', html: '⇄' });
  const reset = h('button', { type: 'button', class: 'cw-reset', title: t('Default colors') + ' (D)', html: '◩' });
  const sync = () => {
    if (document.activeElement !== fg) fg.value = toHex(app.brush.color);
    if (document.activeElement !== bg) bg.value = toHex(app.brush.bg);
  };
  const setFg = (c: string) => {
    app.brush.color = c;
    if (app.fill.type === 'solid') app.fill = { ...app.fill, color: c };
    app.emit('style');
  };
  fg.addEventListener('input', () => setFg(fg.value));
  bg.addEventListener('input', () => { app.brush.bg = bg.value; app.emit('style'); });
  swap.onclick = () => swapColors();
  reset.onclick = () => resetColors();
  app.on('style', sync);
  registerSync(sync);
  sync();
  return h('div', { class: 'colorbox' }, bg, fg, swap, reset);
}
export function swapColors() {
  const c = app.brush.color; app.brush.color = app.brush.bg; app.brush.bg = c;
  if (app.fill.type === 'solid') app.fill = { ...app.fill, color: app.brush.color };
  app.emit('style');
}
export function resetColors() {
  app.brush.color = '#000000'; app.brush.bg = '#ffffff';
  if (app.fill.type === 'solid') app.fill = { ...app.fill, color: '#000000' };
  app.emit('style');
}

export function buildStatus(): HTMLElement {
  const zoomOut = h('button', { type: 'button', class: 'st-btn', title: t('Zoom out') }, '－');
  const zoomIn = h('button', { type: 'button', class: 'st-btn', title: t('Zoom in') }, '＋');
  const zLabel = h('span', { class: 'st-zoom' }, '100%');
  const fitBtn = h('button', { type: 'button', class: 'st-btn', title: t('Fit to window'), html: icon('zoom', 14) });
  const docSize = h('span', { class: 'st-size' });
  const sel = h('span', { class: 'st-sel' });
  zoomOut.onclick = () => app.vp.zoomAt(0.8);
  zoomIn.onclick = () => app.vp.zoomAt(1.25);
  fitBtn.onclick = () => app.vp.fit();
  const sync = () => {
    zLabel.textContent = Math.round(app.vp.z * 100) + '%';
    docSize.textContent = `${app.doc.w} × ${app.doc.h}`;
    sel.textContent = app.doc.sel.length ? `${app.doc.sel.length} ${t('Selection')}` : '';
  };
  app.vp.on('view', sync);
  app.doc.on('sel', sync); app.doc.on('doc', sync);
  registerSync(sync);
  sync();
  return h('div', { class: 'statusbar' }, docSize, h('span', { class: 'sep' }), sel, h('span', { class: 'spacer' }), zoomOut, zLabel, zoomIn, fitBtn);
}

export function buildToast(): HTMLElement {
  const el = h('div', { class: 'toast', hidden: true });
  let timer = 0;
  app.on('toast', (msg: string, ms = 3200) => {
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(timer);
    timer = window.setTimeout(() => (el.hidden = true), ms);
  });
  return el;
}
