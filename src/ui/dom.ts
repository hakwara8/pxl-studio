import { h } from '../util';
import { t } from '../i18n';
import { icon } from './icons';

export interface Ctl { el: HTMLElement; sync: () => void }
const syncs: (() => void)[] = [];
export const registerSync = (f: () => void) => syncs.push(f);
export const syncAll = () => syncs.forEach(f => f());

const focused = (el: HTMLElement) => document.activeElement === el;

export function row(label: string | null, ...els: (Node | Ctl | null)[]): HTMLElement {
  const r = h('div', { class: 'r' });
  if (label) r.append(h('label', {}, t(label)));
  for (const e of els) if (e) r.append((e as Ctl).el || (e as Node));
  return r;
}
export function section(title: string, body: HTMLElement[], opts: { open?: boolean; id?: string } = {}): HTMLElement & { show: (v: boolean) => void } {
  const head = h('button', { class: 'sec-h', type: 'button', html: `${icon('chevron', 14)}<span>${t(title)}</span>` });
  const content = h('div', { class: 'sec-b' }, ...body);
  const el = h('section', { class: 'sec' + (opts.open === false ? ' closed' : ''), 'data-id': opts.id }, head, content) as any;
  head.onclick = () => el.classList.toggle('closed');
  el.show = (v: boolean) => { el.style.display = v ? '' : 'none'; };
  return el;
}

interface NumO { get: () => number | undefined; set: (v: number) => void; commit?: () => void; min?: number; max?: number; step?: number; w?: number; title?: string; round?: number }
export function num(o: NumO): Ctl {
  const i = h('input', { type: 'number', step: o.step ?? 1, title: o.title });
  if (o.min !== undefined) i.min = String(o.min);
  if (o.max !== undefined) i.max = String(o.max);
  if (o.w) i.style.width = o.w + 'px';
  const sync = () => {
    if (focused(i)) return;
    const v = o.get();
    i.value = v === undefined || isNaN(v) ? '' : String(Math.round(v * 100) / 100);
  };
  i.addEventListener('input', () => { if (i.value === '' || isNaN(+i.value)) return; o.set(+i.value); });
  i.addEventListener('change', () => { if (i.value !== '' && !isNaN(+i.value)) o.set(+i.value); o.commit?.(); sync(); });
  registerSync(sync);
  return { el: i, sync };
}
interface SlO extends NumO { }
export function slider(o: SlO): Ctl {
  const r = h('input', { type: 'range', min: o.min ?? 0, max: o.max ?? 100, step: o.step ?? 1 });
  const n = h('input', { type: 'number', min: o.min ?? 0, max: o.max ?? 100, step: o.step ?? 1, class: 'mini' });
  const wrap = h('span', { class: 'slider' }, r, n);
  const sync = () => {
    const v = o.get();
    const s = v === undefined || isNaN(v) ? '' : String(Math.round(v * 100) / 100);
    if (!focused(r)) r.value = s || String(o.min ?? 0);
    if (!focused(n)) n.value = s;
  };
  r.addEventListener('input', () => { n.value = r.value; o.set(+r.value); });
  n.addEventListener('input', () => { if (n.value !== '' && !isNaN(+n.value)) { r.value = n.value; o.set(+n.value); } });
  const done = () => { o.commit?.(); sync(); };
  r.addEventListener('change', done); n.addEventListener('change', done);
  registerSync(sync);
  return { el: wrap, sync };
}
export function color(o: { get: () => string | undefined; set: (v: string) => void; commit?: () => void; title?: string }): Ctl {
  const i = h('input', { type: 'color', title: o.title });
  const sync = () => { if (!focused(i)) i.value = o.get() || '#000000'; };
  i.addEventListener('input', () => o.set(i.value));
  i.addEventListener('change', () => { o.set(i.value); o.commit?.(); });
  registerSync(sync);
  return { el: i, sync };
}
export function check(label: string, o: { get: () => boolean | undefined; set: (v: boolean) => void; commit?: () => void }): Ctl {
  const i = h('input', { type: 'checkbox' });
  const el = h('label', { class: 'chk' }, i, h('span', {}, t(label)));
  const sync = () => { i.checked = !!o.get(); };
  i.addEventListener('change', () => { o.set(i.checked); o.commit?.(); });
  registerSync(sync);
  return { el, sync };
}
export function select(opts: [string, string][], o: { get: () => string | undefined; set: (v: string) => void; commit?: () => void; w?: number; raw?: boolean }): Ctl & { setOptions: (x: [string, string][]) => void } {
  const s = h('select', {});
  const fill = (list: [string, string][]) => {
    const cur = s.value;
    s.innerHTML = '';
    for (const [v, l] of list) s.append(h('option', { value: v }, o.raw ? l : t(l)));
    s.value = cur;
  };
  fill(opts);
  if (o.w) s.style.width = o.w + 'px';
  const sync = () => {
    if (focused(s)) return;
    const v = o.get();
    if (v !== undefined && ![...s.options].some(x => x.value === v)) s.append(h('option', { value: v }, v));
    s.value = v ?? s.options[0]?.value ?? '';
  };
  s.addEventListener('change', () => { o.set(s.value); o.commit?.(); });
  registerSync(sync);
  return { el: s, sync, setOptions: fill };
}
export function btn(label: string, fn: () => void, o: { icon?: string; title?: string; cls?: string; raw?: boolean } = {}): HTMLButtonElement {
  const b = h('button', { type: 'button', class: 'btn ' + (o.cls || ''), title: o.title ? t(o.title) : o.raw ? label : t(label), html: (o.icon ? icon(o.icon, 16) : '') + (label ? `<span>${o.raw ? label : t(label)}</span>` : '') });
  b.addEventListener('click', e => { e.preventDefault(); fn(); });
  return b;
}
export function seg(opts: [string, string][], o: { get: () => string | undefined; set: (v: string) => void; commit?: () => void }): Ctl {
  const wrap = h('span', { class: 'seg' });
  const bs = opts.map(([v, l]) => {
    const b = h('button', { type: 'button', 'data-v': v, title: t(l), html: l.startsWith('<') ? l : `<span>${t(l)}</span>` });
    b.addEventListener('click', () => { o.set(v); o.commit?.(); sync(); });
    wrap.append(b);
    return b;
  });
  const sync = () => { const c = o.get(); bs.forEach(b => b.classList.toggle('on', b.dataset.v === c)); };
  registerSync(sync);
  return { el: wrap, sync };
}
export function hint(text: string) { return h('div', { class: 'hint' }, t(text)); }

/* ---------------- modal ---------------- */
export function modal(title: string, body: HTMLElement, buttons: { label: string; primary?: boolean; fn: () => boolean | void | Promise<boolean | void> }[]) {
  const back = h('div', { class: 'modal-back' });
  const box = h('div', { class: 'modal', role: 'dialog' });
  const close = () => back.remove();
  const foot = h('div', { class: 'modal-f' });
  for (const b of buttons) {
    const el = h('button', { type: 'button', class: 'btn' + (b.primary ? ' primary' : '') }, t(b.label));
    el.onclick = async () => { const r = await b.fn(); if (r !== false) close(); };
    foot.append(el);
  }
  box.append(h('div', { class: 'modal-h' }, h('b', {}, t(title))), h('div', { class: 'modal-b' }, body), foot);
  back.append(box);
  back.addEventListener('pointerdown', e => { if (e.target === back) close(); });
  back.addEventListener('keydown', e => { if (e.key === 'Escape') close(); e.stopPropagation(); });
  document.body.append(back);
  (box.querySelector('input,select,button.primary') as HTMLElement | null)?.focus();
  return close;
}
