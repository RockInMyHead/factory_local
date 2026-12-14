'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {anchorLayout,position}=require('./bench-fix.cjs');
const stand=require('./uwb.example.json');
const a=anchorLayout(stand);
const now=Date.now();
function fixture() {
  return {state:'connected',frame:{
    tag_id:stand.tagId,wifi_connected:true,received_at:now/1000,boot:'123456ab',
    ranges:Object.keys(a).map((id,i)=>({
      anchor_id:Number(id),seq:51+i,m:Math.hypot(a[id].x-1.6,a[id].z-3),age_ms:100-i*10
    }))
  }};
}
const calc=(s,prev)=>position(s,stand,a,prev,now);
test('survey measurements, axes and synthetic point, no HTTP writes',()=>{
  assert.equal(a[24].x,0);
  assert.ok(a[21].x>0 && a[22].z>0 && a[23].z>0);
  for(const [pair,d] of Object.entries(stand.sides)){
    const [p,q]=pair.split('-').map(id=>a[id]);
    assert.ok(Math.abs(Math.hypot(p.x-q.x,p.z-q.z)-d)<1e-8);
  }
  const f=fixture();f.frame.ranges.reverse();
  assert.deepEqual(calc(f).payload,{trackerId:'board-15',x:1.6,z:3,source:'tracker'});
});
test('never publish stale, disconnected, wrong, partial or inconsistent fixes',()=>{
  for(const [modify,reason] of [
    [s=>s.state='disconnected','offline'],[s=>s.frame.wifi_connected=false,'offline'],
    [s=>s.frame.tag_id++,'identity'],[s=>s.frame.ranges.pop(),'incomplete'],
    [s=>s.frame.ranges[0].m=NaN,'invalid'],[s=>s.frame.ranges[0].m=22,'inconsistent'],
    [s=>s.frame.ranges[1].anchor_id=21,'invalid'],[s=>s.frame.received_at-=3,'stale'],
    [s=>s.frame.ranges[0].age_ms=1800,'stale'],
    [s=>s.frame.ranges[0].age_ms=350,'skew'],
    [s=>s.frame.ranges[3].m+=.5,'inconsistent']]){
    const s=fixture();modify(s);assert.equal(calc(s).skip,reason);
  }
});
test('require four new sequences and accept uint32 rollover and restart',()=>{
  const f=fixture(),prior=calc(f).cursor;
  assert.equal(calc(f,prior).skip,'repeat');
  f.frame.ranges[0].seq+=4;
  assert.equal(calc(f,prior).skip,'repeat');
  f.frame.boot='87654321';
  assert.ok(calc(f,prior).payload);
  assert.ok(calc(f,{boot:f.frame.boot,seqs:[4294967292,4294967293,4294967294,4294967295]}).payload);
});
