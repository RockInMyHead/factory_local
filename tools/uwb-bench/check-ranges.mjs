import {pollLocalUwb} from '../../server/src/localUwb.js';
import {parseFrame,freshRanges,locate} from '../../src/lib/uwb/model.ts';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
const anchors=[[0,0],[6,0],[6,8],[0,8]].map(([x,y],i)=>({id:21+i,x,y,z:1.2}));
const frame={tag_id:15,wifi_connected:true,ranges:anchors.map(a=>({anchor_id:a.id,m:5,age_ms:10}))};
const originalFetch=globalThis.fetch;
let sent=0,mode='ok';
const simulatedAddress='http://192.168.10.112/api/ranges';
globalThis.fetch=async (u,opts)=>{
  sent++;
  assert.equal(String(u), simulatedAddress);
  assert.equal(opts.redirect,'error');
  if (mode==='drop') throw Error('Simulated outage');
  return Response.json(frame);
};
const handler=pollLocalUwb(simulatedAddress);
const read=()=>handler({}, {set(){return this},json(x){return x}});
async function waitFor(state) {
  for(let i=0;i<60;i++) {
    const result=read();
    if(result.state===state) return result;
    await delay(50);
  }
  throw Error('Missing state '+state);
}
const ok=await waitFor('connected');
const sample={frame:parseFrame(ok.frame),receivedAt:Date.now()};
const ranges=freshRanges(sample,sample.receivedAt);
const point=locate(anchors,ranges,1.2);
assert.equal(ranges.length,4);
assert(Math.abs(point.x-3)<0.001 && Math.abs(point.y-4)<0.001);
assert.equal(freshRanges(sample,sample.receivedAt+3100).length,0);
assert.equal(locate(anchors,ranges.slice(0,2),1.2),null);
mode='drop';
const drop=await waitFor('disconnected');
assert.equal(drop.frame.received_at,ok.frame.received_at);
mode='ok';
const again=await waitFor('connected');
assert(again.frame.received_at>ok.frame.received_at);
console.log('PASS mock fetch only, no hardware:',{sent,ids:ranges.map(r=>r.anchor_id),point,link:'connected/disconnected/connected',stale:0});
globalThis.fetch=originalFetch;
