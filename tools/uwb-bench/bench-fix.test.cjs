'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {anchorLayout,resolveSurvey,position,positionBatch}=require('./bench-fix.cjs');
const {apiTrace,hostTrace}=require('./trace-wifi.cjs');
const {summarize}=require('./check-trace.cjs');
const {planForStand}=require('./install-plan.cjs');
const {coordinates,matches,csvHeader,csvRow}=require('./record-fields.cjs');
const xyz=require('./uwb.xyz.example.json');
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
function xyzFrame(x,y,z,k=0) {
  const {frame}=fixture();
  frame.received_at=(now+k*210)/1000;
  for (const r of frame.ranges) {
    const p=xyz.anchors.find(a=>a.id===r.anchor_id);
    r.seq+=k*4;
    r.m=Math.hypot(x-p.x,y-p.y,z-p.z);
  }
  frame.ranges.reverse();
  return frame;
}

test('XYZ plan maps Y to height, preserves negative floor coordinates and keeps the planar room',()=>{
  const planar=planForStand(stand);
  assert.equal(planar.room.id,'uwb_bench_15');
  assert.equal(planar.plan.uwbSurvey.mode,undefined);
  assert.ok(planar.plan.uwbSurvey.anchors.every(a=>a.height===0));
  assert.deepEqual(planar.room.floorPlan,{width:3.368,depth:6.211,centerX:.934,centerZ:2.3555});
  const anchors=xyz.anchors.map(a=>({...a,x:a.x-10,z:a.z-7})).reverse();
  const {room,plan}=planForStand({...xyz,anchors});
  assert.notEqual(room.id,planar.room.id);
  assert.equal(room.id,plan.roomId);
  assert.equal(plan.uwbSurvey.mode,'xyz');
  assert.deepEqual([room.floorPlan.centerX,room.floorPlan.centerZ],[-9,-4.5]);
  assert.deepEqual(plan.uwbSurvey.anchors,anchors.reverse().map(({id,x,y,z})=>({id,x,z,height:y})));
});

test('XYZ never infers missing coordinates, mixes schemes or uses a coplanar survey',()=>{
  const altered=change=>({...xyz,anchors:xyz.anchors.map((a,i)=>i===0?{...a,...change}:a)});
  for (const bad of [altered({x:null}),altered({z:NaN}),altered({y:-.1}),altered({y:'0.3'}),
    altered({id:22}),{...xyz,anchors:xyz.anchors.slice(1)},{...xyz,sides:stand.sides},
    {...xyz,mode:'3d'},{...xyz,mode:undefined},{...xyz,anchors:xyz.anchors.map(a=>({...a,y:1}))},
    {...xyz,anchors:xyz.anchors.map(a=>({...a,y:a.x+.1*a.z}))}]) {
    assert.throws(()=>anchorLayout(bad));
  }
});

test('explicit XYZ key overrides only the survey and cannot silently fall back',async()=>{
  const {room,plan}=planForStand(xyz);
  const key=room.id+':0';
  const state={rooms:[room],warehouse2DPlans:{[key]:plan}};
  const original=structuredClone(state);
  let reads=0;
  const read=async()=>{reads++;return state;};
  const local=await resolveSurvey(stand,undefined,read);
  assert.deepEqual(local.anchors,a);
  assert.equal(reads,0);
  const chosen=await resolveSurvey(stand,key,read);
  assert.equal(reads,1);
  assert.equal(chosen.planKey,key);
  assert.equal(chosen.stand.mode,'xyz');
  assert.equal(chosen.stand.tagId,stand.tagId);
  assert.deepEqual(chosen.anchors,anchorLayout(xyz));
  assert.deepEqual(state,original);
  // An edit to the source during a recording cannot move its reference frame.
  plan.uwbSurvey.anchors[0].height+=.1;
  assert.equal(chosen.anchors[21].y,.3);
  assert.equal(chosen.stand.anchors[0].y,.3);
  await assert.rejects(resolveSurvey(stand,key,async()=>{throw Error('offline');}),/offline/);
  await assert.rejects(resolveSurvey(stand,'',read));
  await assert.rejects(resolveSurvey(stand,'other:0',read));
  await assert.rejects(resolveSurvey({...stand,tagId:16},key,read));
  const invalid=async change=>{
    const snapshot=structuredClone(original);
    change(snapshot,snapshot.warehouse2DPlans[key]);
    await assert.rejects(resolveSurvey(stand,key,async()=>snapshot));
  };
  await invalid(s=>s.rooms.length=0);
  await invalid((s,p)=>p.floorIndex=1);
  await invalid((s,p)=>p.roomId='other');
  await invalid((s,p)=>delete p.uwbSurvey.mode);
  await invalid((s,p)=>delete p.uwbSurvey.anchors[0].height);
  await invalid((s,p)=>p.uwbSurvey.anchors.forEach(a=>a.height=0));
});

test('XYZ recorder, trace and warehouse recover the same vertical step from four new ranges',()=>{
  const {parseFrame,stepBenchBatch,surveyedLayout,planBounds,toDrawing}=require('../../src/lib/uwb/model.ts');
  const layout=anchorLayout(xyz);
  const {plan}=planForStand(xyz);
  const bounds=planBounds(plan);
  const survey=surveyedLayout(plan,bounds);
  assert.equal(survey.mode,'xyz');
  const frames=[.8,1.3,1.8].map((y,i)=>xyzFrame(.75,y,2.1,i));
  const s={state:'connected',frame:frames[2],recent:[frames[1],frames[0],frames[1],frames[2]]};
  const t=now+420;
  const out=apiTrace(s,xyz,layout,null,t);
  const sample={frame:parseFrame(s.frame),receivedAt:t,recent:s.recent};
  const updates=stepBenchBatch(survey.anchors,survey.tagHeight,sample,null,{},survey.mode);
  assert.equal(updates.length,3);
  assert.equal(out.row.sweeps.length,3);
  for(const [k,{fix}] of out.row.sweeps.entries()){
    const {point}=updates[k].track;
    assert.deepEqual(coordinates(fix),{x:.75,y:[.8,1.3,1.8][k],z:2.1});
    const world=toDrawing(point.x,point.y,bounds);
    assert.ok(Math.hypot(world.x-fix.x,point.height-fix.y,world.z-fix.z)<1e-8);
    assert.equal(fix.t,point.at);
    assert.ok(Math.abs(fix.gdop-point.gdop)<1e-8);
  }
  assert.deepEqual(positionBatch(s,xyz,layout,out.cursor,t+1).sweeps,[]);
  const stats=summarize([{ts:t,lat:0,...out.row}]);
  assert.equal(stats.atMedian.p95Radius,0);
  assert.deepEqual(stats.atMedianXYZ,{x:.75,y:1.3,z:2.1,count:3,p95Radius:.5});
  const broken=xyzFrame(.75,1,2.1,3);
  broken.ranges[0].m+=25;
  const bad=position({state:'connected',frame:broken},xyz,layout,out.cursor,now+630);
  assert.equal(bad.skip,'inconsistent');
  assert.equal(bad.payload,undefined);
  broken.ranges.pop();
  assert.equal(position({state:'connected',frame:broken},xyz,layout,bad.cursor,now+630).skip,'incomplete');
});

test('POST, verification and CSV distinguish a real floor reading from no Y in X/Z mode',()=>{
  const spatial=position({state:'connected',frame:xyzFrame(1,0,2)},xyz,anchorLayout(xyz),null,now);
  assert.deepEqual(coordinates(spatial.payload),{x:1,y:0,z:2});
  const planar=calc(fixture());
  for(const fix of [planar,spatial]){
    const {payload,cursor}=fix;
    const point={...payload,companyId:xyz.companyId,userId:null,id:17};
    const check=p=>matches(p,{...payload,id:17},xyz.companyId,payload.trackerId);
    assert.equal(check(point),true);
    assert.equal(check({...point,y:cursor.spatial?undefined:0}),false);
    const headers=csvHeader(cursor.spatial).trim().split(',');
    const values=csvRow('sent','received',point,10,fix).trim().split(',');
    assert.equal(headers.length,values.length);
    assert.equal(headers.includes('y_m'),cursor.spatial);
    if(cursor.spatial){
      assert.equal(values[headers.indexOf('y_m')],'0');
      assert.ok(Number(values[headers.indexOf('gdop')])>0);
    }else{
      assert.equal('y' in payload,false);
      assert.equal(headers.at(-1),'max_residual_m');
    }
  }
});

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
const office={...stand,sides:{'21-22':5.29,'21-24':1.608,'22-23':1.244,'23-24':4.285,'22-24':4.956},oppositeSides:true};
test('alternate diagonal 22–24 determines both triangles and the correct map origin',()=>{
  const plan=anchorLayout(office);
  assert.deepEqual(plan[21],{x:0,z:0});
  assert.deepEqual(plan[22],{x:0,z:5.29});
  assert.ok(plan[24].x>0 && plan[23].x>0);
  for(const [pair,length] of Object.entries(office.sides)){
    const [i,j]=pair.split('-');
    assert.ok(Math.abs(Math.hypot(plan[i].x-plan[j].x,plan[i].z-plan[j].z)-length)<1e-8);
  }
  assert.ok(Math.abs(Math.hypot(plan[23].x,plan[23].z)-4.97588)<.00001);
  const folded=anchorLayout({...office,oppositeSides:false});
  assert.ok(folded[23].x<0);
  assert.throws(()=>anchorLayout({...office,sides:{...office.sides,'21-23':4.976}}),/origin/);
  assert.throws(()=>anchorLayout({...office,sides:{...office.sides,'22-24':8}}));
});

test('warehouse, recorder and trace agree on provisional points even across cached GETs',()=>{
  const {parseFrame,stepBenchBatch}=require('../../src/lib/uwb/model.ts');
  const plan=anchorLayout(office);
  const anchors=Object.entries(plan).map(([id,p])=>({id:Number(id),x:p.x,y:p.z,z:0}));
  let cursor,track=null;
  const evidence={}, recent=[];
  for(let i=0;i<18;i++){
    const snapshot=fixture(),t=now+i*290;
    snapshot.frame.received_at=t/1000;
    for(const [k,row] of snapshot.frame.ranges.entries()){
      row.seq+=4*i;
      row.m=row.raw_m=[4.09,1.87,1.37,3.18][k];
    }
    snapshot.frame.ranges.reverse();
    recent.push(snapshot.frame);
    snapshot.recent=recent.slice(-4);
    const old=cursor && JSON.stringify(cursor);
    const out=apiTrace(snapshot,office,plan,cursor,t);
    assert.equal(cursor && JSON.stringify(cursor),old);
    cursor=out.cursor;
    const sample={frame:parseFrame(snapshot.frame),recent:snapshot.recent,receivedAt:t};
    const updates=stepBenchBatch(anchors,0,sample,track,evidence);
    if(i<7){
      assert.equal(out.row.skip,'inconsistent');
      assert.equal(updates.length,0);
    }else{
      assert.equal(updates.length,1);
      track=updates[0].track;
      assert.equal(track.point.approximate,true);
      assert.equal(track.point.geometryAdjusted,true);
      assert.equal(track.point.anchors,4);
      assert.equal(out.row.fix.geometry.approximate,true);
      assert.equal(out.row.fix.geometry.recovered,true);
      assert.ok(out.row.fix.maxResidualM>.20);
      assert.ok(Math.abs(out.row.fix.maxResidualM-track.point.maxResidual)<1e-8);
      assert.ok(out.row.fix.geometry.consistencyM>.2);
      assert.ok(out.row.fix.geometry.innovationM<1e-9);
      assert.ok(Math.hypot(track.point.x-out.row.fix.x,track.point.y-out.row.fix.z)<.00071);
    }
    assert.deepEqual(stepBenchBatch(anchors,0,sample,track,evidence),[]);
    assert.equal(position(snapshot,office,plan,cursor,t+1).skip,'repeat');
    if(i===17){
      for(const row of snapshot.frame.ranges)row.seq+=4;
      snapshot.frame.received_at=(t+280)/1000;
      assert.equal(position(snapshot,office,plan,cursor,t+280).payload.source,'tracker-approx');
    }
  }
});

test('recorder and warehouse assign radio quality by anchor ID on shuffled sweeps',()=>{
  const {parseFrame,stepBench}=require('../../src/lib/uwb/model.ts');
  const anchors=Object.entries(a).map(([id,p])=>({id:Number(id),x:p.x,y:p.z,z:0}));
  let cursor, track=null;
  for(let i=0;i<10;i++){
    const snapshot=fixture(), t=now+i*280;
    snapshot.frame.received_at=t/1000;
    for(const row of snapshot.frame.ranges){
      row.seq+=4*i;
      const weak=row.anchor_id===24 && i>=2;
      if(weak) row.m+=.25;
      row.raw_m=row.m;
      Object.assign(row,weak?{rx:-70,fp:-93,q:50}:{rx:-70,fp:-74,q:400});
    }
    snapshot.frame.ranges.reverse();
    const result=position(snapshot,stand,a,cursor,t);
    assert.ok(!result.skip,result.skip);
    cursor=result.cursor;
    track=stepBench(anchors,0,{frame:parseFrame(snapshot.frame),receivedAt:t},track);
    assert.ok(track);
    assert.deepEqual(track.filter.trust,cursor.motion.trust);
    assert.ok(Math.hypot(track.point.x-result.payload.x,track.point.y-result.payload.z)<.00071);
    snapshot.frame.ranges[0].q=450;
    assert.equal(position(snapshot,stand,a,cursor,t+1).skip,'repeat');
    assert.equal(stepBench(anchors,0,{frame:parseFrame(snapshot.frame),receivedAt:t+1},track),null);
  }
  assert.ok(cursor.motion.trust[3]<cursor.motion.trust[0]);
});

test('real C3 sweep excerpt keeps all four readings and marks the isolated link in a trace',()=>{
  const plan={21:{x:0,z:0},22:{x:0,z:5.29},23:{x:1.15934,z:4.83893},24:{x:1.50440,z:.56785}};
  // 16 Dec. Static section, median metres only, no raw or radio shortcut.
  const data=[
    [22420,3.87,1.52,1.95,3.58],[22709,3.80,1.49,1.94,3.59],
    [22995,3.83,1.48,1.94,3.59],[23274,3.83,1.49,2.01,3.60],
    [23559,3.83,1.94,2.03,3.59],[23841,3.82,1.94,2.07,3.60],
    [24116,3.82,1.94,2.07,3.65],[24409,3.79,2.09,2.07,3.65],
    [24693,3.80,2.27,2.07,3.62],[24972,3.80,2.27,2.07,3.60]
  ];
  let cursor,first,last;
  for(const [k,[t,...m]] of data.entries()){
    const s=fixture();
    s.frame.received_at=(now+t)/1000;
    s.frame.ranges.forEach((v,i)=>{v.seq+=4*k;v.m=m[i];});
    const result=apiTrace(s,stand,plan,cursor,now+t);
    cursor=result.cursor;
    last=result.row.fix;
    if(k===3)first=last;
  }
  assert.equal(first.excludedAnchor,undefined);
  assert.equal(last.excludedAnchor,22);
  assert.equal(last.trust,undefined);
  assert.equal(cursor.motion.median[1],2.27);
  assert.ok(Math.hypot(last.x-first.x,last.z-first.z)<.20);
  assert.ok(last.rms>.25);
});

function frame(i,delay=0) {
  const f=fixture().frame;
  f.received_at=(now-delay)/1000;
  for(const row of f.ranges) {
    row.seq+=i*4;
    row.m+=i*.01;
    Object.assign(row,{raw_m:row.m,rx:-76,fp:-81,q:300});
  }
  return f;
}

test('one GET consumes each new sweep in time order and keeps the original receive time',()=>{
  const f0=frame(0,400), f1=frame(1,200), f2=frame(2);
  f1.ranges.reverse();
  const o={state:'connected',frame:f2,recent:[f1,f0,f1,structuredClone(f2)]};
  const batch=positionBatch(o,stand,a,null,now);
  assert.deepEqual(batch.sweeps.map(s=>s.t),[now-500,now-300,now-100]);
  assert.equal(batch.sweeps.at(-1).fix,batch.current);
  let prev;
  for(const frame of [f0,f1,f2]) prev=calc({state:o.state,frame},prev).cursor;
  assert.deepEqual(batch.cursor,prev);
  const repeated=positionBatch(o,stand,a,prev,now+90);
  assert.deepEqual(repeated.sweeps,[]);
  assert.equal(repeated.current.skip,'repeat');
  const head=frame(3);
  head.ranges.pop();
  const partial=positionBatch({...o,frame:head,recent:[f1,f0]},stand,a,null,now);
  assert.equal(partial.current.skip,'incomplete');
  assert.equal(partial.sweeps.at(-1).frame.received_at,f1.received_at);
  assert.deepEqual(partial.sweeps.at(-1).fix.ages,[300,290,280,270]);
});

test('buffer rejects stale, skewed, future and foreign data and cannot revive an offline head',()=>{
  const bad=frame(1,800); bad.ranges[0]=null;
  const skew=frame(2,600); skew.ranges[0].age_ms=400;
  const mixed=frame(6,250); mixed.ranges[0].seq=71;
  const recent=[frame(0,1400),bad,skew,{...frame(3,500),boot:'123456cd'},
    {...frame(4,400),tag_id:77},frame(5,300),mixed,frame(7,50)];
  const head=frame(8,100); head.ranges=[];
  const o={state:'connected',frame:head,recent};
  const batch=positionBatch(o,stand,a,null,now);
  assert.deepEqual(batch.sweeps.map(s=>s.t),[now-400]);
  for(const patch of [{state:'disconnected'},{frame:null},{frame:{...head,tag_id:77}},
    {frame:{...head,wifi_connected:false}},{frame:frame(9,-10)}])
    assert.deepEqual(positionBatch({...o,...patch},stand,a,null,now).sweeps,[]);
  const restart={...frame(0),boot:'abc12345'};
  const reset=positionBatch({...o,frame:restart},stand,a,batch.cursor,now);
  assert.equal(reset.sweeps.length,1);
  assert.equal(reset.cursor.boot,restart.boot);
});

test('trace preserves raw sweeps including failed geometry, legacy header and independent counters',()=>{
  const f0=frame(0,400), f1=frame(1,200), f2=frame(2);
  f1.ranges[1].m=20;
  const stats={polls:51,replies:48,invalid:0,timeouts:3,partial:0,full:29,rttMs:23,maxFullGapMs:222,key:'omit'};
  const o={state:'connected',frame:f2,recent:[f0,f1,f2],stats};
  const api=apiTrace(o,stand,a,null,now);
  assert.deepEqual(api.row.sweeps.map(s=>s.skip),[undefined,'inconsistent',undefined]);
  assert.deepEqual(api.row.fix,api.row.sweeps[2].fix);
  assert.equal(api.row.apiStats.key,undefined);
  assert.deepEqual(api.row.sweeps[1].ranges[1],[22,56,20,90,f1.ranges[1].raw_m,-76,-81,300]);
  const host={run:'X',link:'wifi',tag:stand.tagId,seq:4,wifiQueries:89,wifiReplies:87,
    wifiSkipped:2,wifiFullFresh:32,wifiTimeouts:1,wifiRttMs:22,wifiFreshMask:15,wifiLastFullAt:now-50,
    samples:[{t:now,seq:4,id:22,d:1.2,sweepId:0,link:'wifi'}]};
  const one=hostTrace(host,stand,'X',3,now-500);
  assert.equal(one.row.samples[0].sweepId,0);
  const two=hostTrace({...host,wifiQueries:91,wifiReplies:89,wifiSkipped:3},stand,one.run,one.after,now-500);
  assert.equal(two.row.samples.length,0);
  const repeat=apiTrace({...o,stats:{...stats,polls:52,timeouts:4}},stand,a,api.cursor,now+90);
  assert.equal(repeat.row.sweeps.length,0);
  assert.equal(repeat.row.skip,'repeat');
  const rows=[{ts:now,lat:3,...api.row,...one.row},{ts:now+90,lat:6,...repeat.row,...two.row}];
  const report=summarize(JSON.parse(JSON.stringify(rows)));
  assert.equal(report.apiFull.unique,3);
  assert.equal(report.apiFull.rejected,1);
  assert.equal(report.apiFixes.unique,2);
  assert.equal(report.apiFixes.maxMs,400);
  assert.equal(report.apiUdp.delta.timeouts,1);
  assert.equal(report.apiUdp.last.maxFullGapMs,222);
  assert.equal(report.hostUdp.delta.wifiQueries,2);
  assert.equal(report.hostUdp.delta.wifiSkipped,1);
  assert.equal(report.hostUdp.last.wifiFreshMask,15);
  const reset=summarize([...rows,{ts:now+180,lat:5,apiStats:{polls:1},run:'Y',wifiQueries:1}]);
  assert.equal(reset.apiUdp.resets,1);
  assert.equal(reset.hostUdp.resets,1);
  assert.equal(reset.apiUdp.delta.polls,1);
  const old=summarize([{ts:now,lat:10,fix:api.row.fix}]);
  assert.equal(old.apiFixes.unique,1);
  assert.equal(old.apiUdp,null);
  assert.equal(old.apiFull,null);
});

test('one-second simulated GETs retain all complete sweeps of the saved walk',()=>{
  // Only time, ID and range are real. Rebuild sequence numbers, receipt
  // timestamps and overlapping buffers for an offline client-side test.
  const groups=[];
  let seq=0;
  for(const [t,id,m] of require('./fixtures/return.json').toSorted((a,b)=>a[0]-b[0])) {
    let g=groups.at(-1);
    if(!g || t-g.start>155 || g.rows.some(r=>r.id===id)) {
      g={start:t,rows:[]}; groups.push(g);
    }
    g.rows.push({t,id,m,seq:++seq});
  }
  const frames=groups.map(g=>{
    const at=g.rows.at(-1).t;
    return {...fixture().frame,received_at:at/1000,
      ranges:g.rows.map(r=>({anchor_id:r.id,m:r.m,age_ms:at-r.t,seq:r.seq}))};
  });
  let cursor;
  const rows=[];
  for(let t=1000;t<=109000;t+=1000) {
    const received=frames.filter(f=>Math.round(f.received_at*1000)<=t);
    const recent=received.filter(f=>f.ranges.length===4 &&
      t-Math.round(f.received_at*1000)+f.ranges[0].age_ms<1500);
    const result=apiTrace({state:'connected',frame:received.at(-1),recent},stand,a,cursor,t);
    rows.push({ts:t,lat:0,...result.row});
    cursor=result.cursor;
  }
  assert.ok(rows.some(r=>r.sweeps.length>1));
  assert.equal(rows.flatMap(r=>r.sweeps).length,86);
  const report=summarize(rows);
  assert.equal(report.apiFull.unique,86);
  assert.equal(report.apiFixes.unique,86);
  assert.ok(report.apiFixes.maxMs>15000);
});
