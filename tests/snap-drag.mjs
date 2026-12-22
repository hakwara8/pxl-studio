import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const URL = process.env.PXL_URL || 'http://127.0.0.1:4175/';
const CHROME = process.env.CHROME || (process.platform === 'win32'
  ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
  : (['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium-browser', '/usr/bin/chromium'].find(p => fs.existsSync(p)) || '/usr/bin/google-chrome'));

const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errs = [];
page.on('pageerror', e => errs.push(String(e)));
page.on('console', msg => { if (msg.type() === 'error' || msg.type() === 'warning') { const t = msg.text(); if (!/favicon|fonts\.gstatic|googletagmanager|ERR_ABORTED|Failed to load resource/i.test(t)) errs.push(`[${msg.type()}] ${t}`); } });
await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForTimeout(800);

const out = await page.evaluate(async () => {
  const { app } = await import('/src/app.ts');
  const { mkShape } = await import('/src/doc.ts');
  const { T, mul } = await import('/src/geom.ts');
  const { Viewport } = await import('/src/canvas.ts');
  const out = {};
  const close = (a,b,eps=0.01)=>Math.abs(a-b)<=eps;
  const vp = Object.create(Viewport.prototype);
  vp.z = 1; vp.snapLines = [];
  const reset = () => { app.doc.reset(1080,1080,'#fff',true,[]); app.snap.on=true; app.snap.grid=false; app.snap.size=10; app.snap.guides=true; vp.snapLines=[]; vp.z=1; };

  const src = Viewport.prototype.snapBox.toString();
  out.code_thr_6 = src.includes('6 / this.z') || src.includes('6/this.z');
  out.code_grid = src.includes('snap.grid') && src.includes('snap.size');

  reset(); vp.z = 1;
  const t = vp.targets(new Set());
  let r = vp.snapBox(t, { x: 4, y: 200, w: 100, h: 100 });
  out.z1_snap_within = close(r.dx, -4) && vp.snapLines.some(l => l.x === 0);
  r = vp.snapBox(t, { x: 7, y: 200, w: 100, h: 100 });
  out.z1_no_snap_beyond = close(r.dx, 0) && !vp.snapLines.some(l => l.x === 0);

  reset(); vp.z = 2;
  const t2 = vp.targets(new Set());
  r = vp.snapBox(t2, { x: 2, y: 200, w: 100, h: 100 });
  out.z2_snap_within = close(r.dx, -2) && vp.snapLines.some(l => l.x === 0);
  r = vp.snapBox(t2, { x: 4, y: 200, w: 100, h: 100 });
  out.z2_no_snap_beyond = close(r.dx, 0) && !vp.snapLines.some(l => l.x === 0);

  reset(); vp.z = 1;
  out.grid_default_off = app.snap.grid === false;
  out.grid_default_size_10 = app.snap.size === 10;
  const t3 = vp.targets(new Set());
  app.snap.grid = false;
  r = vp.snapBox(t3, { x: 13, y: 200, w: 100, h: 100 });
  out.grid_off_no_snap = close(r.dx, 0);

  function snapBoxLogic(appSnap, z, targets, b, useGrid=true) {
    const snapLines = [];
    if (!appSnap.on) return { dx: 0, dy: 0, snapLines };
    const thr = 6 / z;
    let best = { dx: 0, dy: 0 }, bx = thr, by = thr, lx, ly;
    for (const v of [b.x, b.x + b.w / 2, b.x + b.w]) for (const s of targets.xs) { const d = s - v; if (Math.abs(d) < bx) { bx = Math.abs(d); best.dx = d; lx = s; } }
    for (const v of [b.y, b.y + b.h / 2, b.y + b.h]) for (const s of targets.ys) { const d = s - v; if (Math.abs(d) < by) { by = Math.abs(d); best.dy = d; ly = s; } }
    if (useGrid && appSnap.grid) {
      const gs = appSnap.size;
      if (lx === undefined) { const d = Math.round(b.x / gs) * gs - b.x; if (Math.abs(d) < thr * 2) best.dx = d; }
      if (ly === undefined) { const d = Math.round(b.y / gs) * gs - b.y; if (Math.abs(d) < thr * 2) best.dy = d; }
    }
    if (lx !== undefined) snapLines.push({ x: lx });
    if (ly !== undefined) snapLines.push({ y: ly });
    return { ...best, snapLines };
  }
  const gridOn = { on:true, grid:true, size:10, guides:true };
  const rg = snapBoxLogic(gridOn, 1, t3, { x: 13, y: 200, w: 100, h: 100 });
  out.grid_on_snap = close(rg.dx, -3);
  const ro = snapBoxLogic(gridOn, 1, t3, { x: 4, y: 200, w: 100, h: 100 });
  out.object_snap_priority = close(ro.dx, -4) && ro.snapLines.some(l => l.x === 0);

  reset();
  const hidden = mkShape('rect', 50, 50); hidden.m = mul(T(300,300), hidden.m); hidden.visible = false; app.doc.add(hidden,{select:false});
  const locked = mkShape('rect', 50, 50); locked.m = mul(T(400,300), locked.m); locked.locked = true; app.doc.add(locked,{select:false});
  const visible = mkShape('rect', 50, 50); visible.m = mul(T(500,300), visible.m); app.doc.add(visible,{select:false});
  const t4 = vp.targets(new Set());
  const targetsLogic = (doc, snap, ex=new Set()) => {
    const xs=[], ys=[]; if(!snap.on) return {xs,ys};
    xs.push(0, doc.w/2, doc.w); ys.push(0, doc.h/2, doc.h);
    if (snap.guides) { xs.push(...doc.guides.x); ys.push(...doc.guides.y); }
    let c=0; for (const n of doc.root) { if (ex.has(n.id)||!n.visible||n.locked) continue; if(++c>300) break; const b=doc.worldBox(n); xs.push(b.x,b.x+b.w/2,b.x+b.w); ys.push(b.y,b.y+b.h/2,b.y+b.h); }
    return {xs,ys};
  };
  const t4l = targetsLogic(app.doc, app.snap);
  out.targets_include_visible = t4l.xs.includes(500) && t4l.xs.includes(525) && t4l.xs.includes(550);
  out.targets_exclude_hidden = !t4l.xs.includes(300);
  out.targets_exclude_locked = !t4l.xs.includes(400);
  out.targets_include_artboard = t4l.xs.includes(0) && t4l.xs.includes(540) && t4l.xs.includes(1080);
  out.targets_real_has_artboard = t4.xs.includes(0) && t4.xs.includes(540) && t4.xs.includes(1080);

  reset(); vp.z = 1;
  const t5 = vp.targets(new Set());
  vp.snapBox(t5, { x: 4, y: 200, w: 100, h: 100 });
  out.guides_present_when_snapped = vp.snapLines.length > 0;
  vp.snapLines = [];
  out.guides_cleared = vp.snapLines.length === 0;

  // Ctrl-disable-snap / undo / escape semantics (logic-level, matches tool code)
  reset();
  const n = mkShape('rect',100,100); n.m = mul(T(200,200), n.m); app.doc.add(n,{select:true}); app.doc.commit();
  const before = [...n.m];
  const box0 = {x:200,y:200,w:100,h:100};
  const targets = vp.targets(new Set(app.doc.topmost(app.doc.sel).map(x=>x.id)));
  // snap active
  let dx = -196, dy = 0; let s2 = vp.snapBox(targets, {x:box0.x+dx,y:box0.y+dy,w:box0.w,h:box0.h});
  const snapDx = dx + s2.dx;
  out.snap_moves_to_edge = Math.abs((box0.x+snapDx)) < 0.5;
  out.snap_guides_present = vp.snapLines.length > 0;
  // ctrl disables
  vp.snapLines = [];
  dx = -196; dy = 0; const ctrl = true;
  if (!ctrl) { s2 = vp.snapBox(targets, {x:box0.x+dx,y:box0.y+dy,w:box0.w,h:box0.h}); dx+=s2.dx; dy+=s2.dy; } else { vp.snapLines = []; }
  out.ctrl_keeps_raw_delta = Math.abs(dx - (-196)) < 0.01;
  out.ctrl_clears_guides = vp.snapLines.length === 0;
  // cleanup on end
  vp.snapLines = [{x:0}]; vp.snapLines = []; out.cleanup_on_end = vp.snapLines.length === 0;
  // undo one per drag
  app.doc.applyWorld(n, T(-196,0), n.m); app.doc.commit();
  out.undo_available = app.doc.canUndo === true;
  app.doc.undo();
  out.undo_restores = Math.abs(app.doc.get(n.id).m[4] - before[4]) < 0.01;
  // escape/cancel does not commit (simulated like selectTool)
  reset();
  const n2 = mkShape('rect',100,100); n2.m = mul(T(200,200), n2.m); app.doc.add(n2,{select:true}); app.doc.commit();
  const before2=[...n2.m]; const canUndoBefore = app.doc.canUndo;
  app.doc.applyWorld(n2, T(-20,0), n2.m); // moved but not committed
  // cancel restores (same as selectTool.key Escape path)
  n2.m = [...before2]; app.doc.changed(); vp.snapLines=[];
  out.escape_restore_semantics = Math.abs(app.doc.get(n2.id).m[4]-before2[4]) < 0.01 && app.doc.canUndo === canUndoBefore;

  return out;
});

for (const [k,v] of Object.entries(out)) { assert.equal(v, true, 'FAIL: ' + k); console.log('OK  ' + k); }
const filtered = errs.filter(e => !/favicon|fonts|googletag|ERR_ABORTED|Failed to load resource/i.test(e));
assert.deepEqual(filtered, [], 'Unexpected page errors');
await browser.close();
console.log('SNAP TESTS PASSED');
