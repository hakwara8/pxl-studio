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
  const out = {};
  const matClose = (a,b,eps=0.01)=>!!a&&!!b&&a.length===6&&b.length===6&&a.every((v,i)=>Math.abs(v-b[i])<=eps);
  const mOf = (id)=>{ const n=app.doc.get(id); return n ? [...n.m] : null; };
  const reset = ()=>app.doc.reset(1080,1080,'#fff',true,[]);

  // hidden selected must not rotate/flip
  reset();
  const h = mkShape('rect',100,60); h.m=mul(T(100,100), h.m); h.visible=false; app.doc.add(h,{select:true}); app.doc.commit();
  const hm0=mOf(h.id);
  const canBefore = app.doc.canUndo;
  app.doc.rotate90CW(); out.hidden_rotate_noop = matClose(mOf(h.id), hm0);
  out.hidden_rotate_no_undo = app.doc.canUndo === canBefore; // no-op should not create undo entry
  app.doc.flip('h'); out.hidden_flip_noop = matClose(mOf(h.id), hm0);

  // locked selected must not rotate/flip
  reset();
  const l = mkShape('rect',100,60); l.m=mul(T(100,100), l.m); l.locked=true; app.doc.add(l,{select:true}); app.doc.commit();
  const lm0=mOf(l.id);
  const canBeforeL = app.doc.canUndo;
  app.doc.rotate90CW(); out.locked_rotate_noop = matClose(mOf(l.id), lm0);
  out.locked_rotate_no_undo = app.doc.canUndo === canBeforeL;
  app.doc.flip('v'); out.locked_flip_noop = matClose(mOf(l.id), lm0);

  // visible unlocked still rotates/flips
  reset();
  const v = mkShape('rect',100,60); v.m=mul(T(100,100), v.m); app.doc.add(v,{select:true}); app.doc.commit();
  const vm0=mOf(v.id);
  app.doc.rotate90CW(); const vm1=mOf(v.id); out.visible_rotate_changed = !matClose(vm1, vm0);
  app.doc.undo(); out.visible_rotate_undo = matClose(mOf(v.id), vm0);
  app.doc.redo(); out.visible_rotate_redo = matClose(mOf(v.id), vm1);
  app.doc.flip('h'); const vm2=mOf(v.id); out.visible_flip_changed = !matClose(vm2, vm1);
  app.doc.undo(); out.visible_flip_undo = matClose(mOf(v.id), vm1);
  app.doc.redo(); out.visible_flip_redo = matClose(mOf(v.id), vm2);

  // multi-selection: hidden + visible => only visible transforms
  reset();
  const hv = mkShape('rect',100,60); hv.m=mul(T(0,0), hv.m); hv.visible=false;
  const vv = mkShape('rect',100,60); vv.m=mul(T(200,0), vv.m);
  app.doc.add(hv); app.doc.add(vv,{select:false}); app.doc.select([hv.id,vv.id]); app.doc.commit();
  const hv0=mOf(hv.id), vv0=mOf(vv.id);
  app.doc.rotate90CW();
  out.mixed_hidden_unchanged = matClose(mOf(hv.id), hv0);
  out.mixed_visible_changed = !matClose(mOf(vv.id), vv0);
  app.doc.undo();
  out.mixed_undo_hidden = matClose(mOf(hv.id), hv0);
  out.mixed_undo_visible = matClose(mOf(vv.id), vv0);
  app.doc.redo();
  out.mixed_redo_hidden = matClose(mOf(hv.id), hv0);
  out.mixed_redo_visible = !matClose(mOf(vv.id), vv0);

  // mixed locked + visible
  reset();
  const lv = mkShape('rect',100,60); lv.m=mul(T(0,0), lv.m); lv.locked=true;
  const vv2 = mkShape('rect',100,60); vv2.m=mul(T(200,0), vv2.m);
  app.doc.add(lv); app.doc.add(vv2,{select:false}); app.doc.select([lv.id,vv2.id]); app.doc.commit();
  const lv0=mOf(lv.id), vv20=mOf(vv2.id);
  app.doc.flip('h');
  out.mixed_locked_unchanged = matClose(mOf(lv.id), lv0);
  out.mixed_visible_flipped = !matClose(mOf(vv2.id), vv20);

  return out;
});

for (const [k,v] of Object.entries(out)) { assert.equal(v, true, 'FAIL: ' + k); console.log('OK  ' + k); }
const filtered = errs.filter(e => !/favicon|fonts|googletag|ERR_ABORTED|Failed to load resource/i.test(e));
assert.deepEqual(filtered, [], 'Unexpected page errors');
await browser.close();
console.log('TRANSFORM VISIBILITY TESTS PASSED');
