'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../web/geometry.js');
const heights = {21:0,22:0,23:0,24:0};
const points = {21:{x:0,y:0},22:{x:4,y:0},23:{x:4,y:3},24:{x:0,y:3}};
const frame = (t, seq, x=1.5, boot='b1') => Object.entries(points).map(([id,a],i)=>{
  const d = Math.hypot(a.x-x,a.y-1);
  return {id:+id, d, raw:d+.01, t:t+25*i, tag:15, link:'wifi', boot, tagSeq:(seq+i)>>>0};
});

async function setup() {
  const {createSweeps} = await import('../web/sweeps.mjs');
  const calls = [];
  const read = createSweeps((rows,at,stream,prev,solve)=>{
    calls.push({rows,at,stream,prev});
    const fix = solve(rows);
    return fix ? {...fix,at,stream} : null;
  },globalThis.Geo);
  return {calls,view:(rows,t,raw=false)=>read(rows,t,'run-1',points,heights,raw),read};
}

test('one filtered update per complete sweep despite repeated reads, a seek and raw toggles',async()=>{
  const {view,calls} = await setup();
  const data = [...frame(0,1), ...frame(800,5,2)];
  assert.equal(view(data,74).fix,null);
  const initial = view(data,75).fix;
  assert.ok(Math.abs(initial.x-1.5)<1e-8);
  assert.equal(view(data,100).fix,initial);
  assert.equal(view(data,810).holding,true);
  assert.equal(view(data,810,true).fix,null);
  assert.equal(view(data,850,true).fix.residuals.length,3);
  assert.equal(view(data,860).fix,initial);
  assert.equal(calls.length,1);
  const second = view(data,880).fix;
  assert.equal(calls.length,2);
  assert.equal(calls[1].prev,initial);
  assert.equal(calls[1].at,800);
  assert.equal(calls[1].rows[0].raw_m,data[4].raw);
  assert.deepEqual(view(data,80).fix,initial);
  assert.deepEqual(view(data,880).fix,second);
});

test('disjoint partial replies must never complete one another within the skew limit',async()=>{
  const {view,calls} = await setup();
  const data = frame(0,1).map((s,i)=>({...s,sweepId:i<2 ? 10 : 11}));
  const partial = view(data,100);
  assert.deepEqual(partial.rows.map(r=>r.id),[23,24]);
  assert.equal(partial.fix,null);
  assert.equal(view(data,100,true).fix,null);
  assert.equal(calls.length,0);
});

test('one accumulated read handles several packets, a delayed retry and repeated tag sequences',async()=>{
  const {view,calls} = await setup();
  const packet = (t,seq,sweepId) => {
    const readings = frame(t,seq);
    // Anchor 21 succeeded last on its retry.
    return [1,2,3,0].map((j,i)=>({...readings[j],t:t+i*45,tagSeq:seq+i,sweepId}));
  };
  const data = [...packet(0,1,1), ...packet(180,5,3), ...packet(360,9,5), ...packet(460,9,6)];
  const full = view(data,600);
  assert.equal(full.fix.at,360);
  assert.deepEqual(calls.map(c=>c.at),[0,180,360]);
  assert.deepEqual(calls[0].rows.map(r=>r.id),[21,22,23,24]);
  assert.equal(view(data,600).fix,full.fix);
  assert.equal(calls.length,3);
  assert.deepEqual(view(data,320).fix.at,180);
  assert.deepEqual(view(data,600),full);
});

test('USB sweep zero after wrap is a new cycle, separate from legacy and repeated USB rows',async()=>{
  const {view,calls} = await setup();
  const usb = (t,sweepId) => frame(t,1).map(({tagSeq,boot,...s})=>({...s,link:'usb',sweepId}));
  const data = [...usb(0,undefined).slice(0,2), ...usb(0,0xffffffff).slice(2), ...usb(80,0).slice(0,2)];
  assert.equal(view(data,110).fix,null);
  assert.equal(view(data,110,true).fix,null);
  data.push(...usb(80,0).slice(2),...usb(180,0));
  assert.equal(view(data,300).fix.at,80);
  assert.equal(calls.length,1);
});

test('radio metrics follow their own anchor and sweep, including older captures without metrics',async()=>{
  const {view,calls} = await setup();
  const first = frame(0,1).reverse().map((s,i)=>({
    ...s,t:i*25,rx:-74.5-i,fp:-85.6-i,q:123.4+i
  }));
  const second=frame(800,5);
  Object.assign(second[1],{rx:0,fp:-89.3,q:NaN});
  Object.assign(second[2],{rx:'-78',fp:-201,q:177.2});
  const data=[...first,...second];
  assert.ok(view(data,100).fix);
  assert.ok(view(data,900).fix);
  const metrics=({id,rx,fp,q})=>[id,rx,fp,q];
  assert.deepEqual(calls[0].rows.map(metrics),first.slice().reverse().map(metrics));
  assert.deepEqual(calls[1].rows.map(metrics),[
    [21,undefined,undefined,undefined],
    [22,undefined,-89.3,undefined],
    [23,undefined,undefined,177.2],
    [24,undefined,undefined,undefined],
  ]);
});

test('a later partial cannot extend the displayed position beyond the oldest reading plus 1500 ms',async()=>{
  const {view,calls} = await setup();
  const data = [...frame(0,1), ...frame(800,5).slice(0,2), ...frame(1600,7)];
  assert.equal(view(data,1499).fix.at,0);
  assert.equal(view(data,1500).fix,null);
  assert.equal(view(data,1700).fix.at,1600);
  assert.equal(calls[1].prev,null);
});

test('never mix boot, tag, link, layout or run, including raw mode',async()=>{
  const {view,calls,read} = await setup();
  const data = frame(0,1);
  view(data,100);
  for (const change of [{boot:'b2'},{link:'usb'},{tag:16}]) {
    const next = [...data,{...frame(110,5)[0],...change}];
    assert.equal(view(next,120).fix,null);
    assert.equal(view(next,120,true).fix,null);
  }
  const fresh = frame(800,1,2,'b2');
  view([...data,...fresh],900);
  assert.equal(calls.at(-1).prev,null);
  read(data,100,'run-2',points,heights);
  assert.equal(calls.at(-1).prev,null);
  read(data,100,'run-2',points,{...heights,21:.4});
  assert.equal(calls.at(-1).prev,null);
  assert.equal(calls.at(-1).rows[0].r,Math.sqrt(data[0].d**2-.4**2));
});

test('reject a stale tag sequence, accept wrap and keep the 155 ms limit for both modes',async()=>{
  const {view,calls} = await setup();
  const data = frame(0,0xfffffffc);
  data[3].t=155;
  assert.ok(view(data,155).fix);
  data.push(...frame(400,0xfffffffc));
  assert.equal(view(data,500).fix.at,0);
  assert.equal(calls.length,1);
  data.push(...frame(800,1));
  assert.equal(view(data,900).fix.at,800);
  assert.equal(calls.length,2);
  data.push(...frame(1200,5));
  data.at(-1).t=1356;
  assert.equal(view(data,1400,true).fix,null);
  assert.equal(view(data,1400).holding,true);
  assert.equal(calls.length,2);
});

test('a rejected complete frame does not get replaced by an old position',async()=>{
  const {view,calls} = await setup();
  const data = [...frame(0,1),...frame(800,5)];
  data.at(-1).d+=4;
  assert.ok(view(data,775).fix);
  assert.equal(view(data,900).fix,null);
  data.push(...frame(1100,9));
  assert.equal(view(data,1200).fix.at,1100);
  assert.equal(calls.at(-1).prev.at,0);
});

test('real motion filter gives identical demo positions after seeking, bulk reads and incremental playback',async()=>{
  const {createSweeps} = await import('../web/sweeps.mjs');
  const {updateMotion} = await import('../web/motion.mjs');
  const demo = require('../web/sample.json');
  const pins = {21:{x:1.868,y:0},22:{x:.71784,y:4.71062},23:{x:1.82055,y:4.30774},24:{x:0,y:0}};
  const play = createSweeps(updateMotion,globalThis.Geo);
  const at = ms => play(demo,ms,'demo',pins,heights);
  const last = at(120000);
  assert.ok(last.fix);
  const midway = at(60000);
  for (let ms=0;ms<60000;ms+=190) at(ms);
  assert.deepEqual(at(60000),midway);
  for (let ms=60000;ms<120000;ms+=190) at(ms);
  assert.deepEqual(at(120000),last);
  assert.deepEqual(at(60000),midway);
});
