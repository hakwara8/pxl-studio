import assert from 'node:assert/strict';

// Pure logic tests for COMMIT 4 rotation handle math (no DOM/module-instance issues)

function close(a,b,eps=0.01){ return Math.abs(a-b) <= eps; }
function matClose(a,b,eps=0.01){ return a.length===6&&b.length===6&&a.every((v,i)=>close(v,b[i],eps)); }

// --- 7.5 degree boundary (symmetric rounding as implemented) ---
function snapAngle(a){
  const step = Math.PI / 12; // 15deg
  const sign = a < 0 ? -1 : 1;
  return sign * Math.round(Math.abs(a) / step + 1e-8) * step;
}
const d2r = d => d*Math.PI/180;
const r2d = r => r*180/Math.PI;
assert.ok(close(r2d(snapAngle(d2r(7.5))), 15), '7.5 -> 15');
assert.ok(close(r2d(snapAngle(d2r(-7.5))), -15), '-7.5 -> -15 (symmetric)');
assert.ok(close(r2d(snapAngle(d2r(7.4))), 0), '7.4 -> 0');
assert.ok(close(r2d(snapAngle(d2r(7.6))), 15), '7.6 -> 15');
assert.ok(close(r2d(snapAngle(d2r(14))), 15), '14 -> 15');
assert.ok(close(r2d(snapAngle(d2r(16))), 15), '16 -> 15');
assert.ok(close(r2d(snapAngle(d2r(22.4))), 15), '22.4 -> 15');
assert.ok(close(r2d(snapAngle(d2r(22.6))), 30), '22.6 -> 30');
assert.ok(close(r2d(snapAngle(d2r(0))), 0), '0 -> 0');
assert.ok(close(r2d(snapAngle(d2r(90))), 90), '90 -> 90');
console.log('OK  snap boundary');

// --- hit area / priority math (mirrors hitHandle) ---
function hitHandleLogic(sx,sy, resizePoints, rotPt){
  let best=null, bd=9;
  for (const [k,p] of Object.entries(resizePoints)) {
    const d = Math.max(Math.abs(p.x-sx), Math.abs(p.y-sy));
    if (d < bd) { bd=d; best=k; }
  }
  if (best) return best; // resize priority
  if (Math.hypot(sx-rotPt.x, sy-rotPt.y) <= 10) return 'rot';
  return null;
}
const resizePts = { n: {x:100,y:50} };
const rotPt = {x:100,y:20};
assert.equal(hitHandleLogic(100,50,resizePts,rotPt), 'n', 'resize wins over nearby');
assert.equal(hitHandleLogic(100,20,resizePts,rotPt), 'rot', 'rot hit center');
assert.equal(hitHandleLogic(109,20,resizePts,rotPt), 'rot', 'rot hit within 10px');
assert.equal(hitHandleLogic(111,20,resizePts,rotPt), null, 'rot miss beyond 10px');
assert.equal(hitHandleLogic(100,29,resizePts,rotPt), 'rot', 'rot hit 9px away');
console.log('OK  hit area/priority');

// --- rotation about center preserves center and swaps bbox at 90deg ---
function mul(a,b){ return [a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1], a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3], a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5]]; }
function T(x,y){ return [1,0,0,1,x,y]; }
function R(a){ const c=Math.cos(a),s=Math.sin(a); return [c,s,-s,c,0,0]; }
function about(px,py,m){ return mul(T(px,py), mul(m, T(-px,-py))); }
function ap(m,x,y){ return {x:m[0]*x+m[2]*y+m[4], y:m[1]*x+m[3]*y+m[5]}; }
const box={x:100,y:200,w:100,h:60};
const cx=box.x+box.w/2, cy=box.y+box.h/2;
const W = about(cx,cy,R(Math.PI/2));
const corners=[[100,200],[200,200],[200,260],[100,260]].map(([x,y])=>ap(W,x,y));
const xs=corners.map(p=>p.x), ys=corners.map(p=>p.y);
const bb={x:Math.min(...xs),y:Math.min(...ys),w:Math.max(...xs)-Math.min(...xs),h:Math.max(...ys)-Math.min(...ys)};
assert.ok(close(bb.x+bb.w/2, cx), 'center x preserved');
assert.ok(close(bb.y+bb.h/2, cy), 'center y preserved');
assert.ok(close(bb.w, 60), 'width swapped');
assert.ok(close(bb.h, 100), 'height swapped');
console.log('OK  90deg center/swap');

console.log('ROTATE MATH TESTS PASSED');
