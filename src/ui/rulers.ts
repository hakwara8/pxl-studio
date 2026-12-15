import { app } from '../app';
import { h } from '../util';

function niceStep(pxPerUnit: number): number {
  const target = 70;
  const raw = target / pxPerUnit;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  const step = n < 2 ? 1 : n < 5 ? 2 : 5;
  return step * mag;
}

export function buildRulers(): { corner: HTMLElement; top: HTMLCanvasElement; left: HTMLCanvasElement } {
  const top = h('canvas', { class: 'ruler-top' });
  const left = h('canvas', { class: 'ruler-left' });
  const corner = h('div', { class: 'ruler-corner' });
  let hoverX: number | null = null, hoverY: number | null = null;

  function draw() {
    const vp = app.vp, dpr = window.devicePixelRatio || 1;
    for (const [cv, horiz] of [[top, true], [left, false]] as const) {
      const r = cv.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
      const g = cv.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--cd') || '#fff';
      g.fillRect(0, 0, r.width, r.height);
      g.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--bd') || '#ccc';
      g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--fg') || '#000';
      g.font = '9px sans-serif';
      g.lineWidth = 1;
      const step = niceStep(vp.z);
      const off = horiz ? vp.px : vp.py;
      const n0 = Math.floor(-off / vp.z / step) - 1, n1 = Math.ceil((((horiz ? vp.w : vp.h) - off) / vp.z) / step) + 1;
      g.beginPath();
      for (let i = n0; i <= n1; i++) {
        const v = i * step, s = off + v * vp.z;
        const major = i % 5 === 0;
        if (horiz) { g.moveTo(s + 0.5, major ? 8 : 14); g.lineTo(s + 0.5, 20); } else { g.moveTo(major ? 8 : 14, s + 0.5); g.lineTo(20, s + 0.5); }
        if (major) {
          g.save();
          if (horiz) g.fillText(String(Math.round(v)), s + 3, 10);
          else { g.translate(10, s - 3); g.rotate(-Math.PI / 2); g.fillText(String(Math.round(v)), 0, 0); }
          g.restore();
        }
      }
      g.stroke();
      // hover indicator
      const hv = horiz ? hoverX : hoverY;
      if (hv !== null) {
        g.strokeStyle = '#ff2d9a'; g.beginPath();
        if (horiz) { g.moveTo(hv + 0.5, 0); g.lineTo(hv + 0.5, 20); } else { g.moveTo(0, hv + 0.5); g.lineTo(20, hv + 0.5); }
        g.stroke();
      }
    }
  }
  app.vp.on('view', draw);
  app.doc.on('change', draw);
  app.vp.on('pointer', (e: any) => { hoverX = e.sx; hoverY = e.sy; draw(); });
  new ResizeObserver(draw).observe(top);
  new ResizeObserver(draw).observe(left);

  // drag guides out of rulers
  const dragGuide = (horiz: boolean) => (e: PointerEvent) => {
    e.preventDefault();
    const vp = app.vp;
    const arr = horiz ? vp.el.ownerDocument.defaultView : null; void arr;
    const move = (ev: PointerEvent) => {
      const r = vp.ov.getBoundingClientRect();
      const sx = ev.clientX - r.left, sy = ev.clientY - r.top;
      const p = vp.toDoc(sx, sy);
      app.show.guides = true;
      (app.vp as any)._tempGuide = horiz ? { y: p.y } : { x: p.x };
      vp.invalidate();
    };
    const up = (ev: PointerEvent) => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      const r = vp.ov.getBoundingClientRect();
      if (ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom) {
        const p = vp.toDoc(ev.clientX - r.left, ev.clientY - r.top);
        if (horiz) app.doc.guides.y.push(Math.round(p.y)); else app.doc.guides.x.push(Math.round(p.x));
        app.doc.commit();
      }
      delete (app.vp as any)._tempGuide;
      vp.invalidate();
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  };
  top.addEventListener('pointerdown', dragGuide(true));
  left.addEventListener('pointerdown', dragGuide(false));
  requestAnimationFrame(draw);
  return { corner, top, left };
}
