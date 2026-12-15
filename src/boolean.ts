import paper from 'paper';
import type { PNode, Sub } from './types';
import { app } from './app';
import { shapeSubs, subsToD, parseD, mul, I } from './geom';
import { invalidate } from './layout';
import { mkShape, deepClone } from './doc';

export type BoolOp = 'unite' | 'subtract' | 'intersect' | 'exclude';
let scope: paper.PaperScope | null = null;
const ps = () => {
  if (!scope) { scope = new paper.PaperScope(); scope.setup(new scope.Size(16, 16)); }
  return scope;
};

/** world-space path data of a shape leaf */
function worldD(n: PNode): string {
  const W = app.doc.worldM(n.id);
  return subsToD(shapeSubs(n.shape!), W);
}

export function booleanOp(op: BoolOp): boolean {
  const d = app.doc;
  const leaves = d.ordered(d.sel).flatMap(n => d.leaves(n)).filter(n => n.type === 'shape');
  if (leaves.length < 2) { app.toast('اختر شكلين على الأقل'); return false; }
  const P = ps();
  const mk = (n: PNode) => new P.CompoundPath({ pathData: worldD(n), fillRule: 'evenodd', insert: false });
  let acc: paper.PathItem = mk(leaves[0]);
  for (let i = 1; i < leaves.length; i++) {
    const o = mk(leaves[i]);
    acc = (acc as any)[op](o, { insert: false });
  }
  const dd = (acc as any).pathData as string;
  const subs: Sub[] = parseD(dd);
  if (!subs.length) { app.toast('النتيجة فارغة'); return false; }
  const base = leaves[0];
  const res = mkShape('path', 0, 0, { name: 'Shape ' + op });
  res.shape!.subs = subs;
  res.fill = deepClone(base.fill);
  res.stroke = deepClone(base.stroke);
  res.opacity = base.opacity;
  res.m = I;
  invalidate(res);
  let anc = d.find(base.id)!;
  while (anc.p) anc = d.find(anc.p.id)!;
  const rootIdx = d.root.indexOf(anc.n);
  const gone = d.topmost(d.sel).map(n => n.id);
  const before = d.root.filter((n, i) => i < rootIdx && gone.includes(n.id)).length;
  d.remove(gone);
  d.add(res, { index: Math.max(0, Math.min(rootIdx - before, d.root.length)) });
  d.commit();
  void mul;
  return true;
}
