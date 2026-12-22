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
  const { selectTool, hitHandle, frame } = await import('/src/tools_select.ts');
  const { Viewport } = await import('/src/canvas.ts');
  const out = {};
  const close = (a,b,eps=0.5)=>Math.abs(a-b)<=eps;
  const matClose=(a,b,eps=0.01)=>!!a&&!!b&&a.length===6&&b.length===6&&a.every((v,i)=>Math.abs(v-b[i])<=eps);

  const vp = Object.create(Viewport.prototype);
  vp.z=1; vp.px=100; vp.py=80; vp.snapLines=[]; vp.ov={style:{}}; vp.dpr=1;
  vp.toScreen = function(x,y){ return {x:this.px + x*this.z, y:this.py + y*this.z}; };
  vp.toDoc = function(sx,sy){ return {x:(sx-this.px)/this.z, y:(sy-this.py)/this.z}; };
  vp.updateCursor = function(){}; vp.viewChanged = function(){};
  vp.targets = function(){ return {xs:[],ys:[]}; };
  vp.snapBox = function(){ this.snapLines=[]; return {dx:0,dy:0}; };
  const oldVp = app.vp; app.vp = vp;

  function reset(){ app.doc.reset(1080,1080,'#fff',true,[]); app.snap.on=true; app.snap.grid=false; app.snap.size=10; app.snap.guides=true; vp.z=1; vp.px=100; vp.py=80; vp.snapLines=[]; }
  function fire(type,x,y,opts={}){
    const sp = vp.toScreen(x,y);
    const e = { x, y, sx:sp.x, sy:sp.y, dx:0, dy:0, ctrl:!!opts.ctrl, shift:!!opts.shift, alt:!!opts.alt, button:0, buttons: type==='up'?0:1 };
    if(type==='down') selectTool.down(e); else if(type==='move') selectTool.move(e); else if(type==='up') selectTool.up(e);
  }
  function rotHandleScreen(){
    const f = frame(); if(!f) return null;
    const fp = (fx,fy)=>{ const p={ x: f.M[0]*(f.b.x+f.b.w*fx)+f.M[2]*(f.b.y+f.b.h*fy)+f.M[4], y: f.M[1]*(f.b.x+f.b.w*fx)+f.M[3]*(f.b.y+f.b.h*fy)+f.M[5] }; return vp.toScreen(p.x,p.y); };
    const top=fp(0.5,0), bot=fp(0.5,1); let ux=top.x-bot.x, uy=top.y-bot.y; const l=Math.hypot(ux,uy); if(l<1e-6){ux=0;uy=-1;} else {ux/=l;uy/=l;}
    return {x: top.x+ux*24, y: top.y+uy*24};
  }
  function centerOf(id){ const b=app.doc.selBox(app.doc.topmost([id])); return {x:b.x+b.w/2, y:b.y+b.h/2, b}; }
  function mOf(id){ const n=app.doc.get(id); return n?[...n.m]:null; }

  // priority + hit area at zoom 0.5/1/2
  reset();
  const n = mkShape('rect',100,100); n.m=mul(T(200,200),n.m); app.doc.add(n,{select:true});
  const f0 = frame();
  const topMid = {x: f0.M[0]*(f0.b.x+f0.b.w*0.5)+f0.M[2]*(f0.b.y+f0.b.h*0)+f0.M[4], y: f0.M[1]*(f0.b.x+f0.b.w*0.5)+f0.M[3]*(f0.b.y+f0.b.h*0)+f0.M[5]};
  const tmScreen = vp.toScreen(topMid.x, topMid.y);
  out.resize_priority_over_rot = hitHandle(vp, f0, tmScreen.x, tmScreen.y) === 'n';
  const rh = rotHandleScreen();
  out.rot_hit_center = hitHandle(vp, f0, rh.x, rh.y) === 'rot';
  out.rot_hit_9px = hitHandle(vp, f0, rh.x + 9, rh.y) === 'rot';
  out.rot_miss_11px = hitHandle(vp, f0, rh.x + 11, rh.y) !== 'rot';

  for (const z of [0.5, 1, 2]) {
    vp.z = z;
    const fz = frame();
    const fpz = (fx,fy)=>{ const p={ x: fz.M[0]*(fz.b.x+fz.b.w*fx)+fz.M[2]*(fz.b.y+fz.b.h*fy)+fz.M[4], y: fz.M[1]*(fz.b.x+fz.b.w*fx)+fz.M[3]*(fz.b.y+fz.b.h*fy)+fz.M[5] }; return vp.toScreen(p.x,p.y); };
    const top=fpz(0.5,0), bot=fpz(0.5,1); let ux=top.x-bot.x, uy=top.y-bot.y; const l=Math.hypot(ux,uy); if(l<1e-6){ux=0;uy=-1;} else {ux/=l;uy/=l;}
    const rhz = {x: top.x+ux*24, y: top.y+uy*24};
    out['rot_hit_z_'+String(z).replace('.','_')] = hitHandle(vp, fz, rhz.x+9, rhz.y) === 'rot';
  }
  vp.z = 1;

  // exact 90deg rotation around center + undo/redo
  reset();
  const r1 = mkShape('rect',100,60); r1.m=mul(T(100,200), r1.m); app.doc.add(r1,{select:true}); app.doc.commit();
  const c0 = centerOf(r1.id); const m0 = mOf(r1.id);
  const rh0 = rotHandleScreen();
  const startDoc = vp.toDoc(rh0.x, rh0.y);
  fire('down', startDoc.x, startDoc.y, {});
  const a0 = Math.atan2(startDoc.y - c0.y, startDoc.x - c0.x);
  const rad = Math.hypot(startDoc.x-c0.x, startDoc.y-c0.y);
  const a1 = a0 + Math.PI/2;
  const end = {x: c0.x + Math.cos(a1)*rad, y: c0.y + Math.sin(a1)*rad};
  fire('move', end.x, end.y, {});
  fire('up', end.x, end.y, {});
  const c1 = centerOf(r1.id);
  const b1 = app.doc.selBox(app.doc.topmost([r1.id]));
  out.rot90_center = close(c0.x,c1.x,0.5) && close(c0.y,c1.y,0.5);
  out.rot90_swap = close(b1.w, c0.b.h,0.5) && close(b1.h, c0.b.w,0.5);
  app.doc.undo(); out.rot90_undo = matClose(mOf(r1.id), m0);
  app.doc.redo(); out.rot90_redo = !matClose(mOf(r1.id), m0);

  // Shift snapping 15deg incl 7.5 boundary (integrated)
  reset();
  const r2 = mkShape('rect',100,60); r2.m=mul(T(100,200), r2.m); app.doc.add(r2,{select:true}); app.doc.commit();
  const c2 = centerOf(r2.id);
  const rh2 = rotHandleScreen(); const start2 = vp.toDoc(rh2.x, rh2.y);
  const a0b = Math.atan2(start2.y - c2.y, start2.x - c2.x);
  const rad2 = Math.hypot(start2.x-c2.x, start2.y-c2.y);
  function rotBy(deg, shift){
    const a=a0b + (deg*Math.PI/180);
    const e={x:c2.x+Math.cos(a)*rad2, y:c2.y+Math.sin(a)*rad2};
    fire('down',start2.x,start2.y,{});
    fire('move',e.x,e.y,{shift});
    const m=mOf(r2.id);
    fire('up',e.x,e.y,{shift});
    return m;
  }
  const m14 = rotBy(14,true);
  app.doc.undo();
  const m15 = rotBy(15,true);
  app.doc.undo();
  const m16 = rotBy(16,true);
  app.doc.undo();
  const m7 = rotBy(7.5,true);
  app.doc.undo();
  const mFree14 = rotBy(14,false); // no shift
  app.doc.undo();
  out.snap_14_15_16_same = matClose(m14,m15) && matClose(m15,m16);
  out.snap_7_5_boundary = matClose(m7,m15); // symmetric rounding => 15
  out.no_shift_differs = !matClose(mFree14,m15); // free rotation not snapped

  // Escape cancels rotation
  reset();
  const r3 = mkShape('rect',100,60); r3.m=mul(T(100,200), r3.m); app.doc.add(r3,{select:true}); app.doc.commit();
  const m3 = mOf(r3.id);
  const rh3 = rotHandleScreen(); const start3 = vp.toDoc(rh3.x, rh3.y);
  const c3 = centerOf(r3.id); const a0c=Math.atan2(start3.y-c3.y,start3.x-c3.x); const rad3=Math.hypot(start3.x-c3.x,start3.y-c3.y);
  const ae={x:c3.x+Math.cos(a0c+Math.PI/4)*rad3,y:c3.y+Math.sin(a0c+Math.PI/4)*rad3};
  const canUndoBefore = app.doc.canUndo;
  fire('down',start3.x,start3.y,{}); fire('move',ae.x,ae.y,{});
  const during=mOf(r3.id);
  const escHandled = selectTool.key({key:'Escape',shiftKey:false,ctrlKey:false,metaKey:false,altKey:false,preventDefault(){}});
  out.esc_handled = escHandled===true;
  out.esc_changed = !matClose(during,m3);
  out.esc_restored = matClose(mOf(r3.id), m3);
  out.esc_no_undo = app.doc.canUndo===canUndoBefore;

  // Multi-selection center
  reset();
  const a = mkShape('rect',100,60); a.m=mul(T(0,0),a.m);
  const b = mkShape('rect',100,60); b.m=mul(T(200,0),b.m);
  app.doc.add(a); app.doc.add(b,{select:false}); app.doc.select([a.id,b.id]); app.doc.commit();
  const bb0 = app.doc.selBox(app.doc.topmost([a.id,b.id])); const cc0={x:bb0.x+bb0.w/2,y:bb0.y+bb0.h/2};
  const ma0=mOf(a.id), mb0=mOf(b.id);
  const rhm = rotHandleScreen(); const sm=vp.toDoc(rhm.x,rhm.y);
  const a0m=Math.atan2(sm.y-cc0.y,sm.x-cc0.x); const radM=Math.hypot(sm.x-cc0.x,sm.y-cc0.y);
  const em={x:cc0.x+Math.cos(a0m+Math.PI/2)*radM, y:cc0.y+Math.sin(a0m+Math.PI/2)*radM};
  fire('down',sm.x,sm.y,{}); fire('move',em.x,em.y,{}); fire('up',em.x,em.y,{});
  const bb1=app.doc.selBox(app.doc.topmost([a.id,b.id])); const cc1={x:bb1.x+bb1.w/2,y:bb1.y+bb1.h/2};
  out.multi_center = close(cc0.x,cc1.x,0.5) && close(cc0.y,cc1.y,0.5);
  app.doc.undo(); out.multi_undo = matClose(mOf(a.id),ma0) && matClose(mOf(b.id),mb0);

  // Group
  reset();
  const ga=mkShape('rect',80,40); ga.m=mul(T(10,10),ga.m);
  const gb=mkShape('rect',80,40); gb.m=mul(T(120,10),gb.m);
  app.doc.add(ga); app.doc.add(gb); app.doc.select([ga.id,gb.id]); app.doc.group(app.doc.sel); app.doc.commit();
  const gid=app.doc.sel[0]; const gbb0=app.doc.selBox(app.doc.topmost([gid])); const gc0={x:gbb0.x+gbb0.w/2,y:gbb0.y+gbb0.h/2}; const gm0=mOf(gid);
  const rhg=rotHandleScreen(); const sg=vp.toDoc(rhg.x,rhg.y);
  const a0g=Math.atan2(sg.y-gc0.y,sg.x-gc0.x); const radg=Math.hypot(sg.x-gc0.x,sg.y-gc0.y);
  const eg={x:gc0.x+Math.cos(a0g+Math.PI/2)*radg,y:gc0.y+Math.sin(a0g+Math.PI/2)*radg};
  fire('down',sg.x,sg.y,{}); fire('move',eg.x,eg.y,{}); fire('up',eg.x,eg.y,{});
  const gbb1=app.doc.selBox(app.doc.topmost([gid])); const gc1={x:gbb1.x+gbb1.w/2,y:gbb1.y+gbb1.h/2};
  out.group_center = close(gc0.x,gc1.x,0.5) && close(gc0.y,gc1.y,0.5);
  app.doc.undo(); out.group_undo = matClose(mOf(gid), gm0);

  app.vp = oldVp;
  return out;
});

for (const [k,v] of Object.entries(out)) { assert.equal(v, true, 'FAIL: ' + k); console.log('OK  ' + k); }
const filtered = errs.filter(e => !/favicon|fonts|googletag|ERR_ABORTED|Failed to load resource/i.test(e));
assert.deepEqual(filtered, [], 'Unexpected page errors');
await browser.close();
console.log('ROTATE HANDLE TESTS PASSED');
