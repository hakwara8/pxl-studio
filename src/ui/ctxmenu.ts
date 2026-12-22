import { app } from '../app';
import { h } from '../util';
import { t } from '../i18n';
import * as A from '../actions';
import { hitDeep, hitRoot } from '../layout';

interface Item { label?: string; fn?: () => void; sep?: boolean; dis?: boolean; key?: string }

let pop: HTMLElement | null = null;
export function closeCtx() { pop?.remove(); pop = null; }

function show(x: number, y: number, items: Item[]) {
  closeCtx();
  const el = h('div', { class: 'menu-pop ctx' });
  for (const it of items) {
    if (it.sep) { el.append(h('div', { class: 'menu-sep' })); continue; }
    const b = h('button', {
      type: 'button', class: 'menu-item' + (it.dis ? ' dis' : ''),
      html: `<span class="mi-ck"></span><span class="mi-l">${t(it.label!)}</span><span class="mi-k">${it.key || ''}</span>`,
    });
    b.addEventListener('click', () => { if (it.dis) return; closeCtx(); it.fn?.(); });
    el.append(b);
  }
  document.body.append(el);
  pop = el;
  const r = el.getBoundingClientRect();
  el.style.left = Math.max(4, Math.min(x, window.innerWidth - r.width - 4)) + 'px';
  el.style.top = Math.max(4, Math.min(y, window.innerHeight - r.height - 4)) + 'px';
}

export function initContextMenu() {
  const ov = app.vp.ov;
  ov.addEventListener('contextmenu', e => {
    e.preventDefault();
    const d = app.doc, pe = app.vp.ev(e), tol = 5 / app.vp.z;
    const root = hitRoot(d.root, pe.x, pe.y, tol);
    if (!root) d.select([]);
    else if (!d.sel.includes(root.id)) d.select([root.id]);
    const leaf = root ? hitDeep(d.root, pe.x, pe.y, tol) : null;
    const has = d.sel.length > 0;
    const run = (fn: () => void) => () => { fn(); d.commit(); };
    const items: Item[] = [
      { label: 'Cut', key: 'Ctrl+X', dis: !has, fn: run(() => { app.copy(); d.remove(d.sel); }) },
      { label: 'Copy', key: 'Ctrl+C', dis: !has, fn: () => { app.copy(); } },
      { label: 'Paste', key: 'Ctrl+V', dis: !app.clip, fn: () => { app.paste(); } },
      { label: 'Duplicate', key: 'Ctrl+D', dis: !has, fn: run(() => d.duplicate(d.sel)) },
      { label: 'Delete', key: 'Delete', dis: !has, fn: run(() => d.remove(d.sel)) },
      { sep: true },
      { label: 'Group', key: 'Ctrl+G', dis: d.sel.length < 2, fn: run(() => d.group(d.sel)) },
      { label: 'Ungroup', key: 'Ctrl+Shift+G', dis: !d.sel.some(id => d.get(id)?.type === 'group'), fn: run(() => d.ungroup(d.sel)) },
      { sep: true },
      { label: 'Bring to front', key: ']', dis: !has, fn: run(() => d.arrange(d.sel, 'front')) },
      { label: 'Bring forward', dis: !has, fn: run(() => d.arrange(d.sel, 'up')) },
      { label: 'Send backward', dis: !has, fn: run(() => d.arrange(d.sel, 'down')) },
      { label: 'Send to back', key: '[', dis: !has, fn: run(() => d.arrange(d.sel, 'back')) },
      { sep: true },
      { label: 'Flip horizontal', dis: !has, fn: run(() => d.flip('h')) },
      { label: 'Flip vertical', dis: !has, fn: run(() => d.flip('v')) },
      { label: 'Rotate 90° CW', dis: !has, fn: run(() => d.rotate90CW()) },
      { label: 'Rotate 90° CCW', dis: !has, fn: run(() => d.rotate90CCW()) },
      { label: 'Rotate 180°', dis: !has, fn: run(() => d.rotate180()) },
      { label: 'Convert to path', dis: !has, fn: run(() => d.toPath(d.sel)) },
      { sep: true },
      { label: 'Select all', key: 'Ctrl+A', fn: () => d.select(d.root.map(n => n.id)) },
    ];
    // right-click on an image pixel: offer to remove exactly that color everywhere
    if (leaf && leaf.type === 'image') {
      const s = A.sampleImage(leaf, pe.x, pe.y);
      if (s) {
        items.push({ sep: true }, {
          label: 'Remove this color from image',
          fn: () => { d.select([leaf.id]); app.remove.key = A.rgbToHex(s.rgb); A.removeBg('key', undefined, s.rgb); app.emit('style'); },
        });
      }
    }
    show(e.clientX, e.clientY, items);
  });
  window.addEventListener('pointerdown', e => { if (pop && !pop.contains(e.target as Node)) closeCtx(); }, true);
  window.addEventListener('keydown', e => { if (e.key === 'Escape') closeCtx(); }, true);
  window.addEventListener('blur', closeCtx);
  window.addEventListener('resize', closeCtx);
  window.addEventListener('wheel', closeCtx, { passive: true });
}
