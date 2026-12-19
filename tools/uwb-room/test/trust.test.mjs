import assert from 'node:assert/strict';
import test from 'node:test';
import '../web/geometry.js';
import {updateMotion} from '../web/motion.mjs';
import {createSweeps} from '../web/sweeps.mjs';

const fit = globalThis.Geo.solveRanges;
const anchors = [[1.868,0],[.718,4.711],[1.821,4.308],[0,0]];
const all = [1,1,1,1];
const weak = {rx:-72, fp:-96, q:50};
const good = {rx:-72, fp:-78, q:400};
function make(j,offset=0,radio=weak,x=1.2,y=3) {
  return anchors.map(([ax,ay],i)=>{
    const dz=.2*i;
    const m=Math.hypot(ax-x,ay-y,dz)+(j===i?offset:0);
    return {id:21+i,x:ax,y:ay,dz,m,r:Math.sqrt(m*m-dz*dz),raw_m:m,...(j===i?radio:good)};
  });
}
const step=(rows,t,prior=null,stream='15/a')=>updateMotion(rows,t,stream,prior,fit);
function run(rows,n=20) {
  let prev=step(make(-1),0);
  for(let i=1;i<=n;i++) prev=step([...rows].reverse(),i*280,prev);
  return prev;
}

test('a degraded, biased link loses influence irrespective of ID, order or bias sign',()=>{
  for(let j=0;j<4;j++)for(const bias of [-.2,.2]){
    const rows=make(j,bias), p=run(rows), before=run(make(j,bias,good));
    assert.ok(p.trust[j]>=1/9 && p.trust[j]<.7);
    assert.ok(p.trust.every((v,i)=>i===j || v===1));
    assert.ok(Math.hypot(p.x-1.2,p.y-3)<Math.hypot(before.x-1.2,before.y-3));
    const err=rows.map(o=>Math.hypot(o.x-p.x,o.y-p.y)-o.r);
    assert.ok(Math.abs(Math.hypot(...err)/2-p.rms)<1e-10);
    assert.equal(p.consistency,fit(rows).consistency);
  }
});

test('quality alone, a single indicator or missing diagnostics cannot cause a correction',()=>{
  for(const rows of [make(2),make(2,.2,{...good,q:20}),make(2,.2,{...weak,q:400}),
      make(2,.2,{...weak,fp:0}),make(2,.2,{...weak,q:Infinity}),make(2,.2,{})])
    assert.deepEqual(run(rows).trust,all);
  const old=make(3,.2).map(({rx,fp,q,...row})=>row);
  assert.deepEqual(run(old).trust,all);
  const p=run(make(2,.2));
  assert.deepEqual(step(old,p.at+280,p).trust,all);
  assert.equal(step(make(2,2),p.at+280,p),null);
  assert.equal(step(make(2,.2).slice(1),p.at+280,p),null);
  assert.equal(step(make(-1),p.at,p),p);
});

test('recovery, timeout, boot, layout and tag changes cannot resurrect a previous coordinate',()=>{
  const poor=make(0,.2), p=run(poor);
  const other=make(0,0,weak,.9,2.4);
  const after=step(other,p.at+1600,p);
  assert.ok(after.trust[0]<1);
  assert.deepEqual(after.values,other.map(o=>o.m));
  assert.ok(Math.hypot(after.x-.9,after.y-2.4)<1e-8);
  assert.deepEqual(step(poor,p.at+5000,p),step(poor,p.at+5000));
  for (const tag of ['15/b','16/a'])
    assert.deepEqual(step(poor,p.at+280,p,tag),step(poor,p.at+280,null,tag));
  const shifted=poor.map(o=>({...o,x:o.x+1}));
  assert.deepEqual(step(shifted,p.at+280,p),step(shifted,p.at+280));
  let state=p;
  for(let i=1;i<=40;i++) state=step(make(-1),state.at+280,state);
  assert.ok(state.trust[0]>.99);
});

test('invalid weights are rejected and equal weights give the original fit',()=>{
  const rows=make(0,.1);
  assert.deepEqual(fit(rows),fit(rows,all));
  for(const weights of [[.9], [0,1,1,1], [1,1,1,1.1], [1,-1,1,1], [1,NaN,1,1]])
    assert.equal(fit(rows,weights),null);
});

test('a poorly fitting set of circles limits the shift due to trust, not the movement itself',()=>{
  let state, control;
  for(let i=0;i<30;i++){
    const rows=anchors.map(([x,y],j)=>{
      const m=Math.hypot(x-1.3,y-3.1)+.15+(i>2 && j===3 ? .2:0);
      return {id:21+j,x,y,m,r:m,raw_m:m,...(i>2 && j===3 ? weak:good)};
    });
    state=step(rows,i*280,state);
    control=step(rows.map(r=>({...r,...good})),i*280,control);
  }
  assert.ok(state.trust[3]<.25);
  assert.ok(Math.abs(state.radioShift-.02)<1e-8);
  assert.ok(Math.abs(Math.hypot(state.x-control.x,state.y-control.y)-.02)<1e-8);
  const moved=step(make(-1,0,good,1,2.5),30*280,state);
  assert.ok(Math.hypot(moved.x-state.x,moved.y-state.y)>.4);
});

test('the desktop carries only radio statistics across a short break, replay seeks are deterministic',()=>{
  const points=Object.fromEntries(anchors.map(([x,y],i)=>[21+i,{x,y}]));
  const heights={21:0,22:.2,23:.4,24:.6};
  const data=[];
  for(let i=0;i<14;i++){
    const at=i*280+(i>=12?1500:0);
    for(const [j,row] of make(i?2:-1,.2).entries())
      data.push({id:row.id,t:at+22*j,d:row.m,raw:row.m,rx:row.rx,fp:row.fp,q:row.q});
  }
  const read=createSweeps(updateMotion,globalThis.Geo);
  const view=t=>read(data,t,'replay',points,heights);
  const end=view(5300).fix;
  assert.ok(end.trust[2]<.8);
  assert.equal(view(4800).fix,null);
  assert.deepEqual(view(5300).fix,end);
});
