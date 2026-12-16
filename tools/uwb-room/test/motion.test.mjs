import assert from 'node:assert/strict';
import test from 'node:test';
import '../web/geometry.js';
import { updateMotion } from '../web/motion.mjs';
const fit = globalThis.Geo.solveRanges;
const anchors = [[1.868,0],[.718,4.711],[1.821,4.308],[0,0]];
function circles(x,y,rawX=x,rawY=y,dz=.45) {
  return anchors.map(([ax,ay],i)=>({
    id:21+i, x:ax, y:ay, dz, r:Math.hypot(ax-x,ay-y),
    m:Math.hypot(ax-x,ay-y,dz), raw_m:Math.hypot(ax-rawX,ay-rawY,dz)
  }));
}
const step=(rows,t,prior=null,stream='15/a')=>updateMotion(rows,t,stream,prior,fit);
const start=step(circles(.95,3),0);

test('a fast move supported by multiple ranges can lead the median',()=>{
  const rows=circles(.95,3,.95,3.3);
  const p=step(rows,280,start);
  assert.ok(p.y>3.2 && p.y<=3.3 && Math.abs(p.x-.95)<.02);
  assert.ok(p.rms>.12); // displayed circles still belong to the median
  assert.deepEqual(step(rows.reverse(),280,start),p);
  assert.equal(step(rows,280,p),p);
  assert.equal(step(rows,270,p),p);
});
test('a delayed median cannot pull a stopped tag back before catching up',()=>{
  const rows=circles(.95,3,.95,3.2);
  const first=step(rows,280,start);
  const stopped=step(rows,560,first);
  const caught=step(circles(.95,3.2),840,stopped);
  assert.ok(first.y>3.14 && stopped.y>=first.y-.001 && caught.y>=stopped.y-.001);
  const corrupt=circles(.95,3,.95,3.2);
  corrupt[0].raw_m+=5;
  assert.equal(step(corrupt,560,first).rawWeight,0);
});
test('one raw spike never opens the faster path, corrupted median cannot be filled',()=>{
  for(let i=0;i<4;i++) {
    const rows=circles(.95,3);
    rows[i].raw_m+=.26;
    const p=step(rows,280,start);
    assert.equal(p.rawWeight,0);
    assert.ok(Math.hypot(p.x-.95,p.y-3)<1e-8);
    rows[i].m+=1;
    rows[i].r=Math.sqrt(rows[i].m**2-rows[i].dz**2);
    assert.equal(step(rows,560,p),null);
  }
  assert.equal(step(circles(.95,3).slice(1),280,start),null);
});
test('no history across gap, restart, other tag or changed layout',()=>{
  const rows=circles(1.1,3.2,1.3,3.45);
  for (const [at,id] of [[1500,'15/a'],[300,'15/b'],[300,'16/a']]) {
    assert.deepEqual(step(rows,at,start,id),step(rows,at,null,id));
  }
  const moved=circles(1.1,3.2,1.3,3.4,.15);
  assert.deepEqual(step(moved,280,start),step(moved,280));
});
test('old median-only frames stay usable and smooth small deviations',()=>{
  const rows=circles(.98,3).map(({raw_m,...o})=>o);
  const p=step(rows,280,start);
  assert.ok(p.x>.95 && p.x<.98);
  assert.equal(p.rawWeight,0);
});
