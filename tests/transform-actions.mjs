import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const URL = process.env.PXL_URL || 'http://127.0.0.1:4175/';
const CHROME = process.env.CHROME || (process.platform === 'win32'
  ? 'C:\\\\Program Files\\\\Google\\\\Chrome\\\\Application\\\\chrome.exe'
  : (['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium-browser', '/usr/bin/chromium'].find(p => fs.existsSync(p)) || '/usr/bin/google-chrome'));

const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errs = [];
page.on('pageerror', e => errs.push(String(e)));
page.on('console', msg => { if (msg.type() === 'error' || msg.type() === 'warning') { const t = msg.text(); if (!/favicon|fonts\\.gstatic|googletagmanager|ERR_ABORTED|Failed to load resource/i.test(t)) errs.push([] ); } });
await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForTimeout(800);

const out = await page.evaluate(async () => {
  const { app } = await import('/src/app.ts');
  const { mkShape, mkText } = await import('/src/doc.ts');
  const { T, mul, I:ID, R, S, ap } = await import('/src/geom.ts');
  const out = {};
  const close = (a,b,eps=0.01)=>Math.abs(a-b)<=eps;
  const matClose = (a,b,eps=0.01)=>!!a&&!!b&&a.length===6&&b.length===6&&a.every((v,i)=>close(v,b[i],eps));
  const bboxOf = (ids)=>app.doc.selBox(app.doc.topmost(ids));
  const reset = ()=>app.doc.reset(1080,1080,'#fff',true,[]);
  const mOf = (id)=>{ const n=app.doc.get(id); return n ? [...n.m] : null; };

  // Matrix identity/composition
  const R90 = R(Math.PI/2), Rm90 = R(-Math.PI/2), R180 = R(Math.PI), Sx=S(-1,1), Sy=S(1,-1);
  out.identity = matClose(mul(ID,R90), R90) && matClose(mul(R90,ID), R90);
  out.compose90 = matClose(mul(R90,R90), R180);
  out.compose90m90 = matClose(mul(R90,Rm90), ID);
  out.flipCompose = matClose(mul(Sx,Sx), ID) && matClose(mul(Sy,Sy), ID);
  const p={x:2,y:3}; const p1=ap(mul(T(10,0),R(Math.PI/2)),p.x,p.y); const pr=ap(R(Math.PI/2),p.x,p.y); const p2=ap(T(10,0),pr.x,pr.y);
  out.composeOrder = close(p1.x,p2.x) && close(p1.y,p2.y);

  // Rotate 90 CW
  reset(); let n = mkShape('rect',100,60); n.m = mul(T(100,200), n.m); app.doc.add(n,{select:true}); app.doc.commit();
  let b0=bboxOf([n.id]), m0=mOf(n.id); app.doc.rotate90CW(); let b1=bboxOf([n.id]), m1=mOf(n.id);
  out.rotCW_center = close((b0.x+b0.w/2),(b1.x+b1.w/2)) && close((b0.y+b0.h/2),(b1.y+b1.h/2));
  out.rotCW_swap = close(b1.w,b0.h) && close(b1.h,b0.w);
  out.rotCW_changed = JSON.stringify(m0)!==JSON.stringify(m1);
  app.doc.undo(); out.rotCW_undo = matClose(mOf(n.id), m0);
  app.doc.redo(); out.rotCW_redo = matClose(mOf(n.id), m1);

  // Rotate 90 CCW
  reset(); n = mkShape('rect',100,60); n.m = mul(T(100,200), n.m); app.doc.add(n,{select:true}); app.doc.commit();
  b0=bboxOf([n.id]); m0=mOf(n.id); app.doc.rotate90CCW(); b1=bboxOf([n.id]); m1=mOf(n.id);
  out.rotCCW_center = close((b0.x+b0.w/2),(b1.x+b1.w/2)) && close((b0.y+b0.h/2),(b1.y+b1.h/2));
  out.rotCCW_swap = close(b1.w,b0.h) && close(b1.h,b0.w);
  app.doc.undo(); out.rotCCW_undo = matClose(mOf(n.id), m0);
  app.doc.redo(); out.rotCCW_redo = matClose(mOf(n.id), m1);

  // Rotate 180
  reset(); n = mkShape('rect',100,60); n.m = mul(T(100,200), n.m); app.doc.add(n,{select:true}); app.doc.commit();
  b0=bboxOf([n.id]); m0=mOf(n.id); app.doc.rotate180(); b1=bboxOf([n.id]); m1=mOf(n.id);
  out.rot180_center = close((b0.x+b0.w/2),(b1.x+b1.w/2)) && close((b0.y+b0.h/2),(b1.y+b1.h/2));
  out.rot180_size = close(b1.w,b0.w) && close(b1.h,b0.h);
  app.doc.undo(); out.rot180_undo = matClose(mOf(n.id), m0);
  app.doc.redo(); out.rot180_redo = matClose(mOf(n.id), m1);

  // Flip H
  reset(); n = mkShape('rect',100,60); n.m = mul(T(100,200), n.m); app.doc.add(n,{select:true}); app.doc.commit();
  b0=bboxOf([n.id]); m0=mOf(n.id); app.doc.flip('h'); b1=bboxOf([n.id]); m1=mOf(n.id);
  out.flipH_center = close((b0.x+b0.w/2),(b1.x+b1.w/2)) && close((b0.y+b0.h/2),(b1.y+b1.h/2));
  out.flipH_size = close(b1.w,b0.w) && close(b1.h,b0.h);
  out.flipH_changed = JSON.stringify(m0)!==JSON.stringify(m1);
  app.doc.undo(); out.flipH_undo = matClose(mOf(n.id), m0);
  app.doc.redo(); out.flipH_redo = matClose(mOf(n.id), m1);

  // Flip V
  reset(); n = mkShape('rect',100,60); n.m = mul(T(100,200), n.m); app.doc.add(n,{select:true}); app.doc.commit();
  b0=bboxOf([n.id]); m0=mOf(n.id); app.doc.flip('v'); b1=bboxOf([n.id]); m1=mOf(n.id);
  out.flipV_center = close((b0.x+b0.w/2),(b1.x+b1.w/2)) && close((b0.y+b0.h/2),(b1.y+b1.h/2));
  out.flipV_size = close(b1.w,b0.w) && close(b1.h,b0.h);
  app.doc.undo(); out.flipV_undo = matClose(mOf(n.id), m0);
  app.doc.redo(); out.flipV_redo = matClose(mOf(n.id), m1);

  // Composition with existing transform
  reset(); n = mkShape('rect',100,60); n.m = mul(T(200,200), mul(R(Math.PI/6), mul(S(1.5,1.5), n.m))); app.doc.add(n,{select:true}); app.doc.commit();
  m0=mOf(n.id); app.doc.rotate90CW(); m1=mOf(n.id);
  out.compose_preserved = JSON.stringify(m1)!==JSON.stringify(m0) && JSON.stringify(m1)!==JSON.stringify(R(Math.PI/2));
  app.doc.undo(); out.compose_undo = matClose(mOf(n.id), m0);
  app.doc.redo(); out.compose_redo = matClose(mOf(n.id), m1);

  // Multi-selection
  reset(); const a = mkShape('rect',100,60); a.m=mul(T(0,0),a.m); const b = mkShape('rect',100,60); b.m=mul(T(200,0),b.m);
  app.doc.add(a); app.doc.add(b,{select:false}); app.doc.select([a.id,b.id]); app.doc.commit();
  b0=bboxOf([a.id,b.id]); const ma0=mOf(a.id), mb0=mOf(b.id);
  app.doc.rotate90CW(); b1=bboxOf([a.id,b.id]);
  out.multi_center = close((b0.x+b0.w/2),(b1.x+b1.w/2)) && close((b0.y+b0.h/2),(b1.y+b1.h/2));
  out.multi_changed = JSON.stringify(ma0)!==JSON.stringify(mOf(a.id));
  app.doc.undo(); out.multi_undo = matClose(mOf(a.id),ma0) && matClose(mOf(b.id),mb0);

  // Group
  reset(); const ga=mkShape('rect',80,40); ga.m=mul(T(10,10),ga.m); const gb=mkShape('rect',80,40); gb.m=mul(T(120,10),gb.m);
  app.doc.add(ga); app.doc.add(gb); app.doc.select([ga.id,gb.id]); app.doc.group(app.doc.sel); app.doc.commit();
  const gid=app.doc.sel[0]; const gb0=bboxOf([gid]); const gm0=mOf(gid);
  app.doc.rotate90CW(); const gb1=bboxOf([gid]); const gm1=mOf(gid);
  out.group_center = close((gb0.x+gb0.w/2),(gb1.x+gb1.w/2)) && close((gb0.y+gb0.h/2),(gb1.y+gb1.h/2));
  app.doc.undo(); out.group_undo = matClose(mOf(gid), gm0);
  app.doc.redo(); out.group_redo = matClose(mOf(gid), gm1);
  app.doc.flip('h'); const gmH=mOf(gid); app.doc.undo(); out.group_flipH_undo = matClose(mOf(gid), gm1);
  app.doc.flip('v'); app.doc.undo(); out.group_flipV_undo = matClose(mOf(gid), gm1);

  // Text
  reset(); const tn=mkText('Hello','Arial',48); tn.m=mul(T(50,80),tn.m); app.doc.add(tn,{select:true}); app.doc.commit();
  const tm0=mOf(tn.id); const tb0=bboxOf([tn.id]); app.doc.rotate90CW(); const tb1=bboxOf([tn.id]);
  out.text_center = tb0&&tb1 ? (close((tb0.x+tb0.w/2),(tb1.x+tb1.w/2)) && close((tb0.y+tb0.h/2),(tb1.y+tb1.h/2))) : false;
  app.doc.undo(); out.text_undo = matClose(mOf(tn.id), tm0);

  // Image (raster)
  reset(); const c=document.createElement('canvas'); c.width=120; c.height=80; const ctx=c.getContext('2d'); ctx.fillStyle='#f00'; ctx.fillRect(0,0,120,80);
  const img=app.doc.mkImage(c,'Img',120,80); img.m=mul(T(30,40),img.m); app.doc.add(img,{select:true}); app.doc.commit();
  const im0=mOf(img.id); const ib0=bboxOf([img.id]); app.doc.flip('h'); const ib1=bboxOf([img.id]);
  out.image_center = close((ib0.x+ib0.w/2),(ib1.x+ib1.w/2)) && close((ib0.y+ib0.h/2),(ib1.y+ib1.h/2));
  app.doc.undo(); out.image_undo = matClose(mOf(img.id), im0);

  // SVG export preserves transforms
  reset(); const sx1=mkShape('rect',100,60); sx1.m=mul(T(100,200),sx1.m); app.doc.add(sx1,{select:true}); app.doc.commit(); app.doc.rotate90CW();
  const { exportSVG } = await import('/src/svgio.ts');
  const svg = await exportSVG(app.doc);
  out.svg_has_transform = /transform=/.test(svg);
  out.svg_has_matrix_or_rotate = /matrix\(|rotate\(/.test(svg);
  out.svg_has_rect = /<rect/.test(svg);

  // chained flip+rotate undo/redo
  reset(); const rc=mkShape('rect',100,60); rc.m=mul(T(10,20),rc.m); app.doc.add(rc,{select:true}); app.doc.commit();
  const s0=mOf(rc.id); app.doc.flip('h'); const s1=mOf(rc.id); app.doc.rotate90CW(); const s2=mOf(rc.id);
  out.chain_changed1 = !matClose(s0,s1); out.chain_changed2 = !matClose(s1,s2);
  app.doc.undo(); out.chain_undo1 = matClose(mOf(rc.id), s1);
  app.doc.undo(); out.chain_undo2 = matClose(mOf(rc.id), s0);
  app.doc.redo(); out.chain_redo1 = matClose(mOf(rc.id), s1);
  app.doc.redo(); out.chain_redo2 = matClose(mOf(rc.id), s2);

  return out;
});

for (const [k,v] of Object.entries(out)) { assert.equal(v, true, 'FAIL: ' + k); console.log('OK  ' + k); }
const filtered = errs.filter(e => !/favicon|fonts|googletag|ERR_ABORTED|Failed to load resource/i.test(e));
assert.deepEqual(filtered, [], 'Unexpected page errors');
await browser.close();
console.log('TRANSFORM TESTS PASSED');
