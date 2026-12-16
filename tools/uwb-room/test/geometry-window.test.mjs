import assert from 'node:assert/strict';
import test from 'node:test';
import '../web/geometry.js';
import {updateMotion} from '../web/motion.mjs';
import {createSweeps} from '../web/sweeps.mjs';

const fit=globalThis.Geo.solveRanges;
const anchors=[[0,0],[0,5.29],[1.15934,4.83893],[1.50440,.56785]];
const observed=[4.09,1.87,1.37,3.18];
const rows=(m=observed)=>anchors.map(([x,y],i)=>({id:21+i,x,y,r:m[i],m:m[i],raw_m:m[i]}));
const run=(input,k,history,last=null,stream='15/a')=>updateMotion(input,k*290,stream,last,fit,history);
function warm(n=7){
  const history={};
  for(let i=0;i<n;i++)assert.equal(run(rows(),i,history),null);
  return history;
}

test('inspection does not bypass the ordinary cold-start contract',()=>{
  assert.equal(fit(rows()),null);
  const a=fit(rows(),undefined,'inspect');
  assert.ok(a.provisional && a.consistency>.20);
  assert.ok(Math.abs(Math.hypot(...a.closure)-a.consistency)<1e-10);
  const history=warm(),p=run(rows().reverse(),7,history);
  assert.equal(p.geometryAdjusted,true);
  assert.equal(p.consistency,a.consistency);
  assert.equal(p.innovation,0);
  assert.deepEqual(p.median,observed);
  assert.equal(p.rms,a.rms);
  assert.equal(p.rawWeight,0);
  assert.equal(fit(rows()),null);
  assert.ok(Math.hypot(p.x-a.x,p.y-a.y)<1e-9);
  assert.equal(run(rows(),7,history,p),p);
});

test('duplicate packets, gaps, layout changes and reboots cannot establish a local baseline',()=>{
  const data=rows().map((r,i)=>({...r,seq:i+1}));
  const buf={};
  for(let i=0;i<30;i++)assert.equal(run(data,i,buf),null);
  assert.equal(buf.window.samples.length,1);
  assert.equal(run(rows(),13,warm()),null);
  for(const name of ['16/a','15/b'])assert.equal(run(rows(),7,warm(),null,name),null);
  assert.equal(run(rows().map(r=>({...r,x:r.x+1})),7,warm()),null);
  const h=warm();
  assert.equal(run(rows(),5,h),null);
  assert.equal(h.window.samples.length,7);
  assert.equal(run(rows().slice(1),7,h),null);
});

test('no relaxed fit on malformed or noisy inputs and a single failing link',()=>{
  for(const bad of [
    rows().map(({raw_m,...r})=>r),
    rows().map((r,i)=>i===0?{...r,raw_m:r.m+.18}:r),
    rows([4.09,1.87,1.37,5]),
    // A plausible full fit, but three links agree on a different position.
    rows([2.77,3.32,2.92,1.72]),
    rows([2.79,3.34,2.92,1.75]),
    rows().map((r,i)=>({...r,x:i,y:i})),
    rows().map((r,i)=>({...r,id:22}))
  ]){
    const h=warm();
    for(let i=7;i<21;i++)assert.equal(run(bad,i,h),null);
  }
  for(let off=0;off<4;off++){
    const bad=[[0,0],[4,0],[4,3],[0,3]].map(([x,y],i)=>{
      const m=Math.hypot(x-1.6,y-1.2)+(i===off?.5:0);
      return {id:21+i,x,y,m,r:m,raw_m:m};
    });
    const h={};
    for(let k=0;k<15;k++)assert.equal(run(bad,k,h),null);
  }
});

test('a low RMS does not hide an individual circle outside the tolerance',()=>{
  const p=run(rows([4.05,1.87,1.37,3.18]),0,{});
  assert.ok(p.consistency<.2 && p.rms<.2);
  assert.ok(p.maxResidual>.2);
  assert.equal(p.approximate,true);
  assert.equal(p.geometryAdjusted,undefined);
});

test('a strict sweep inside the stable offset stays labelled and gets no raw acceleration',()=>{
  const h=warm(),p=run(rows(),7,h);
  const values=rows([4.05,1.87,1.37,3.18]);
  assert.ok(fit(values));
  const q=run(values,8,h,p);
  assert.equal(q.geometryAdjusted,false);
  assert.ok(q.localBias>.20);
  assert.equal(q.rawWeight,0);
  assert.equal(q.closure,undefined);
  assert.equal(q.provisional,undefined);
});

test('a real step restores the normal four-anchor fit without snapping to a reference',()=>{
  const h=warm(),p=run(rows(),7,h);
  const measured=anchors.map(([x,y])=>Math.hypot(x-.35,y-3.1));
  const next=run(rows(measured),8,h,p);
  assert.equal(next.geometryAdjusted,undefined);
  assert.ok(Math.hypot(next.x-.35,next.y-3.1)<1e-6);
  assert.equal(run(rows(),9,h,next),null);
});

test('desktop replay and seeks rebuild the same chronological evidence',()=>{
  const read=createSweeps(updateMotion,globalThis.Geo);
  const points=Object.fromEntries(rows().map(p=>[p.id,{x:p.x,y:p.y}]));
  const heights={21:0,22:0,23:0,24:0};
  const data=Array.from({length:11},(_,k)=>rows().map((p,i)=>({
    t:k*290+20*i,id:p.id,d:p.m,raw:p.raw_m,sweepId:k
  }))).flat();
  const view=t=>read(data,t,'replay',points,heights);
  const end=view(3000).fix;
  assert.ok(end.geometryAdjusted);
  assert.equal(view(1900).fix,null);
  assert.ok(view(2100).fix.geometryAdjusted);
  assert.deepEqual(view(3000).fix,end);
});
