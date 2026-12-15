import type { PNode } from '../types';
import { app } from '../app';
import { h } from '../util';
import { t } from '../i18n';
import { icon } from './icons';
import { registerSync, btn } from './dom';
import { newPaintLayer } from '../tools_raster';

const doc = () => app.doc;
const nameOf = (n: PNode) => n.name || (n.type === 'text' ? 'Text' : n.type === 'image' ? 'Image' : n.type === 'group' ? 'Group' : 'Shape');
const iconFor = (n: PNode) => (n.type === 'text' ? 'text' : n.type === 'image' ? 'image' : n.type === 'group' ? 'folder' : 'shape');

let dragId: string | null = null;
let dragOver: { id: string; where: 'before' | 'after' | 'inside' } | null = null;

function rowFor(n: PNode, depth: number): HTMLElement {
  const sel = doc().sel.includes(n.id);
  const row = h('div', { class: 'ly-row' + (sel ? ' sel' : ''), style: { paddingInlineStart: 6 + depth * 16 + 'px' }, draggable: true });
  const isGroup = n.type === 'group';
  const toggle = isGroup
    ? h('button', { class: 'ly-toggle', type: 'button', html: icon('chevron', 12) })
    : h('span', { class: 'ly-toggle sp' });
  if (isGroup) {
    toggle.classList.toggle('closed', !n.open);
    toggle.onclick = e => { e.stopPropagation(); n.open = !n.open; rebuild(); };
  }
  const vis = h('button', { class: 'ly-ic', type: 'button', html: icon(n.visible ? 'eye' : 'eyeoff', 15), title: t('Visible') });
  vis.onclick = e => { e.stopPropagation(); n.visible = !n.visible; doc().changed(); doc().commit(); };
  const lock = h('button', { class: 'ly-ic', type: 'button', html: icon(n.locked ? 'lock' : 'unlock', 14), title: t('Lock') });
  lock.classList.toggle('on', !!n.locked);
  lock.onclick = e => { e.stopPropagation(); n.locked = !n.locked; doc().commit(); rebuild(); };
  const typeIc = h('span', { class: 'ly-type', html: icon(iconFor(n), 14) });
  const nameEl = h('span', { class: 'ly-name' }, nameOf(n));
  const nameInput = h('input', { class: 'ly-name-edit', value: nameOf(n) });
  nameInput.style.display = 'none';
  nameEl.ondblclick = e => {
    e.stopPropagation();
    nameEl.style.display = 'none';
    nameInput.style.display = '';
    nameInput.value = n.name || '';
    nameInput.focus(); nameInput.select();
  };
  const commitName = () => {
    n.name = nameInput.value.trim() || nameOf(n);
    nameInput.style.display = 'none';
    nameEl.style.display = '';
    nameEl.textContent = n.name;
    doc().commit();
  };
  nameInput.onblur = commitName;
  nameInput.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') commitName(); if (e.key === 'Escape') { nameInput.style.display = 'none'; nameEl.style.display = ''; } };
  const maskBadge = n.mask ? h('span', { class: 'ly-badge', title: t('Clip group') }, '✂') : null;
  row.append(toggle, vis, lock, typeIc, nameEl, nameInput, ...(maskBadge ? [maskBadge] : []));

  row.onclick = e => {
    const d = doc();
    if (e.shiftKey) { const has = d.sel.includes(n.id); d.select(has ? d.sel.filter(x => x !== n.id) : [...d.sel, n.id]); }
    else if (e.ctrlKey || e.metaKey) { const has = d.sel.includes(n.id); d.select(has ? d.sel.filter(x => x !== n.id) : [...d.sel, n.id]); }
    else d.select([n.id]);
  };
  row.ondragstart = e => { dragId = n.id; e.dataTransfer!.effectAllowed = 'move'; row.classList.add('dragging'); };
  row.ondragend = () => { dragId = null; dragOver = null; row.classList.remove('dragging'); rebuild(); };
  row.ondragover = e => {
    if (!dragId || dragId === n.id) return;
    e.preventDefault();
    const r = row.getBoundingClientRect(), frac = (e.clientY - r.top) / r.height;
    const where = isGroup && frac > 0.25 && frac < 0.75 ? 'inside' : frac < 0.5 ? 'before' : 'after';
    dragOver = { id: n.id, where };
    row.classList.remove('drop-before', 'drop-after', 'drop-inside');
    row.classList.add('drop-' + where);
  };
  row.ondragleave = () => row.classList.remove('drop-before', 'drop-after', 'drop-inside');
  row.ondrop = e => {
    e.preventDefault();
    row.classList.remove('drop-before', 'drop-after', 'drop-inside');
    if (dragId && dragOver && dragOver.id === n.id) {
      doc().moveTo(dragId, n.id, dragOver.where);
      doc().commit();
    }
    dragId = null; dragOver = null;
  };
  return row;
}

function buildTree(list: PNode[], depth: number, out: HTMLElement[]) {
  for (let i = list.length - 1; i >= 0; i--) {
    const n = list[i];
    out.push(rowFor(n, depth));
    if (n.type === 'group' && n.open && n.kids) buildTree(n.kids, depth + 1, out);
  }
}

let container: HTMLElement;
function rebuild() {
  const d = doc();
  const rows: HTMLElement[] = [];
  buildTree(d.root, 0, rows);
  container.replaceChildren(...(rows.length ? rows : [h('div', { class: 'ly-empty' }, t('Empty document'))]));
}

export function buildLayers(): HTMLElement {
  container = h('div', { class: 'ly-list' });
  const d = doc();
  d.on('change', rebuild); d.on('sel', rebuild); d.on('commit', rebuild); d.on('doc', rebuild);
  rebuild();
  registerSync(rebuild);
  const d2 = () => doc();
  const run = (fn: () => void) => () => { fn(); d2().commit(); };
  const bar = h('div', { class: 'ly-bar' },
    btn('', () => { const n = newPaintLayer(); d2().select([n.id]); d2().commit(); }, { icon: 'plus', title: 'New paint layer', cls: 'ico' }),
    btn('', run(() => { if (d2().sel.length > 1) d2().group(d2().sel); }), { icon: 'folder', title: 'Group', cls: 'ico' }),
    btn('⧉', run(() => d2().sel.length && d2().duplicate(d2().sel)), { title: 'Duplicate', raw: true, cls: 'ico' }),
    btn('↑', run(() => d2().sel.length && d2().arrange(d2().sel, 'up')), { title: 'Bring forward', raw: true, cls: 'ico' }),
    btn('↓', run(() => d2().sel.length && d2().arrange(d2().sel, 'down')), { title: 'Send backward', raw: true, cls: 'ico' }),
    btn('', run(() => d2().sel.length && d2().remove(d2().sel)), { icon: 'trash', title: 'Delete', cls: 'ico danger' }),
  );
  return h('div', { class: 'layers' }, container, bar);
}
