import assert from 'node:assert/strict';
import test from 'node:test';
import '../web/geometry.js';
import {updateMotion} from '../web/motion.mjs';

const fit = globalThis.Geo.solveRanges;
const anchors = [[0,0],[0,5.29],[1.15934,4.83893],[1.50440,.56785]];
const step=(rows,t,prior=null,id='15/ab')=>updateMotion(rows,t,id,prior,fit);
function make(x,y,bad,offset=0,h=0) {
  return anchors.map(([ax,ay],i)=>{
    const dz=h*(i+1), m=Math.hypot(ax-x,ay-y,dz)+(bad===i ? offset : 0);
    return {id:21+i,x:ax,y:ay,dz,m,r:Math.sqrt(m*m-dz*dz),raw_m:m,
      rx:-75, fp:-80, q:400};
  });
}
function start(rows) {
  let prev;
  for(let i=0;i<5;i++) prev=step(rows,i*280,prev);
  return prev;
}

test('an isolated jump needs stable history and a better fit, independent of order and ID',()=>{
  for(const [j,x,y,offset] of [[0,.2,1,.35],[1,.2,2.4,-.35],[2,1,3,-.35],[3,1,3,-.35]]){
    const first=start(make(x,y));
    const rows=make(x,y,j,offset);
    assert.ok(fit(rows));
    assert.equal(step(rows,1400).excludedAnchor,undefined);
    let p=first;
    for(let i=5;i<40;i++) {
      p=step([...rows].reverse(),i*280,p);
      assert.equal(p.excludedAnchor,21+j);
      assert.ok(Math.hypot(p.x-x,p.y-y)<1e-6);
      assert.deepEqual(p.median,rows.map(o=>o.m));
      assert.ok(Math.abs(p.rms-Math.abs(offset)/2)<1e-6);
      assert.equal(p.consistency,fit(rows).consistency);
      assert.equal(p.rawWeight,0);
    }
    assert.equal(step(rows,p.at,p),p);
    const recovery=step(make(x,y),p.at+280,p);
    assert.equal(recovery.excludedAnchor,undefined);
    assert.ok(Math.hypot(recovery.x-x,recovery.y-y)<1e-6);
  }
});
test('an actual lateral step dominated by a single range must pass all four',()=>{
  const a=make(1.437,1.43), b=make(.996,1.384);
  const first=start(a);
  assert.ok(Math.abs(a[0].m-b[0].m)>.3);
  assert.ok(b.slice(1).every((p,i)=>Math.abs(p.m-a[i+1].m)<.1));
  assert.equal(step(b,1400,first).excludedAnchor,undefined);
  const far=step(make(.35,2.5),1400,first);
  assert.equal(far.excludedAnchor,undefined);
  assert.ok(Math.hypot(far.x-.35,far.y-2.5)<.001);
});
test('real measurements stay mandatory, health advances and state expires',()=>{
  const rows=make(1,3,2,-.35,.04);
  const first=start(make(1,3,null,0,.04));
  rows[2].q=650;
  let p=step(rows,1400,first);
  assert.equal(p.excludedAnchor,23);
  assert.ok(p.radio[2].quality>first.radio[2].quality);
  assert.equal(step(rows.slice(1),1600,p),null);
  assert.equal(step(make(1,3,2,4,.04),1600,p),null);
  assert.equal(step(rows,2900,p).guard,undefined);
  assert.equal(step(rows,1680,p,'16/ab').guard,undefined);
  assert.equal(step(rows,1680,p,'15/cd').guard,undefined);
  assert.equal(step(make(1,3,2,-.35),1680,p).guard,undefined);
  for(let k=1;k<=100;k++) p=step(rows,1400+k*300,p);
  assert.equal(p.guard?.m,undefined);
  assert.equal(p.excludedAnchor,23);
  assert.ok(Math.hypot(p.x-1,p.y-3)<1e-5);
  assert.ok(p.history.length<=16);
});
test('one borderline or recovered reading does not poison the reference',()=>{
  for (const interruption of [-.26,0]) {
    let p=start(make(1,3));
    for(let i=5;i<150;i++){
      p=step(make(1,3,3,i===13 ? interruption : -.35),i*280,p);
      assert.equal(p.excludedAnchor,i===13 && !interruption ? undefined : 24);
      assert.ok(Math.hypot(p.x-1,p.y-3)<.001);
    }
    assert.equal(p.guard.m,undefined);
    const recovered=step(make(1,3),150*280,p);
    assert.equal(recovered.excludedAnchor,undefined);
    assert.equal(recovered.retry,undefined);
  }
});

test('a recovered fourth anchor and a real move end the relative correction',()=>{
  let p=start(make(1,3));
  p=step(make(1,3,3,-.35),1400,p);
  assert.equal(p.excludedAnchor,24);
  const moved=step(make(1.44,2.7),1680,p);
  assert.equal(moved.excludedAnchor,undefined);
  assert.ok(Math.hypot(moved.x-1.44,moved.y-2.7)<.001);
});

test('neither a second disagreeing range nor arbitrary height is silently discarded',()=>{
  const first=start(make(1,3));
  const rows=make(1,3,2,-.35);
  rows[1].m=rows[1].r=rows[1].raw_m=rows[1].m+.19;
  assert.equal(step(rows,1400,first)?.guard,undefined);
  const initial=make(1,3,null,0,.04);
  const p=step(make(1,3,2,-.35,.04),1400,start(initial));
  const moved=step(make(1,3.045,2,-.35,.04),1680,p);
  assert.equal(moved.excludedAnchor,23);
  assert.ok(moved.y>3.01 && moved.y<3.05);
});
