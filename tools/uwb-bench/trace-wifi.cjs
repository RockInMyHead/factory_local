'use strict';
// Side-by-side trace. Read only: no position POSTs and no COM port.
const fs = require('node:fs');
const path = require('node:path');
const {setTimeout: sleep} = require('node:timers/promises');
const {resolveSurvey,positionBatch,apiStats} = require('./bench-fix.cjs');
const net = require('node:net');

function frameFields(f,fix) {
  const entry={boot:f.boot,at:Math.round(f.received_at*1000),
    // Keep the original column order. Missing optional fields become null.
    ranges:f.ranges.map(v=>[v.anchor_id,v.seq,v.m,v.age_ms,v.raw_m,v.rx,v.fp,v.q])};
  if(fix.skip) entry.skip=fix.skip;
  else {
    const {motion}=fix.cursor;
    entry.fix={x:fix.payload.x,z:fix.payload.z,rms:fix.rms,t:Math.round(motion.at)};
    if (fix.payload.y != null) {
      entry.fix.y=fix.payload.y;
      entry.fix.gdop=motion.gdop;
    }
    if(motion.excludedAnchor != null) entry.fix.excludedAnchor=motion.excludedAnchor;
    else if(motion.trust) entry.fix.trust=Object.fromEntries(
      [21,22,23,24].map((id,i)=>[id,motion.trust[i]]));
    entry.fix.radioShiftM=motion.radioShift;
    entry.fix.maxResidualM=motion.maxResidual;
    entry.fix.approximate=motion.approximate;
    if(motion.localBias != null) entry.fix.geometry={
      recovered:!!motion.geometryAdjusted,
      approximate:true,consistencyM:motion.consistency,localBiasM:motion.localBias,innovationM:motion.innovation
    };
  }
  return entry;
}

function apiTrace(snapshot,stand,anchors,previous,now=Date.now()) {
  const {sweeps,current,cursor}=positionBatch(snapshot,stand,anchors,previous,now);
  const f=snapshot.frame;
  const row={api:snapshot.state,apiStats:apiStats(snapshot.stats),
    sweeps:sweeps.map(s=>({t:s.t,...frameFields(s.frame,s.fix)}))};
  // Keep the legacy head separate: an empty or partial UDP reply can
  // follow several complete sweeps in a single GET.
  if(f?.tag_id===stand.tagId && Array.isArray(f.ranges) && f.ranges.every(Boolean))
    Object.assign(row,frameFields(f,current));
  else row.skip=current.skip;
  return {row,cursor};
}

const hostCounters=['wifiQueries','wifiReplies','wifiTimeouts','wifiInvalid','wifiSocketErrors',
  'wifiEmpty','wifiRepeated','wifiSkipped','wifiPartialFresh','wifiFullFresh','wifiBroadcasts'];
function hostTrace(o,stand,run,after,start) {
  const row={host:o.link,run:o.run,reply:o.wifiLastReply,wifiBoot:o.wifiBoot,
    queries:o.wifiQueries,replies:o.wifiReplies,broadcasts:o.wifiBroadcasts};
  for(const k of [...hostCounters,'wifiLastFullAt','wifiFreshMask','wifiRttMs'])
    if(Number.isFinite(o[k]) || o[k]===null) row[k]=o[k];
  if(run && run!==o.run) return {row,run:o.run,after:0};
  if(o.tag===stand.tagId)
    row.samples=o.samples.filter(s=>s.t>=start && s.seq>after && s.link==='wifi');
  return {row,run:o.run,after:o.seq};
}

async function trace(lock){
  const duration = Number(process.argv[2] || 180);
  if (!Number.isInteger(duration) || duration<1 || duration>3600) throw Error('Expected 1..3600 seconds');
  const {login, request, cfg} = require('./api.cjs');
  const local = require('./private/uwb.json');
  const {xyzOnly,xzOnly,localPlanKey}=require('./lab.cjs');
  // A second device login invalidates a running recorder's token.
  await new Promise((ok,fail)=>{
    lock.once('error',fail);
    lock.listen('\\\\.\\pipe\\OpenFactoryUwbRecorder'+(xyzOnly?'XYZ':'')+local.companyId+'-'+local.tagId,ok);
  });
  const {token,user} = await login('uwb-usb',cfg.device);
  if (user.companyId!==local.companyId) throw Error('Unexpected warehouse');
  const {stand,anchors,planKey}=await resolveSurvey(local,localPlanKey(local.tagId),
    ()=>request('warehouse/state',token));
  if (xzOnly && stand.mode==='xyz') throw Error('Use a planar survey for the X/Z receiver');
  if (xyzOnly && stand.mode!=='xyz') throw Error('Use a spatial survey for the XYZ receiver');
  if (planKey) console.log('XYZ plan',planKey,'loaded. Restart after any change to the survey.');
  const start = Date.now(), base = path.join(__dirname,'measurements','trace-'+start);
  const log = base+'.ndjson';
  fs.mkdirSync(path.dirname(log),{recursive:true});
  fs.writeFileSync(log,'',{flag:'wx'});
  console.log('Trace', log);
  let after=0, run='', cursor, stopped=false, rows=0, fixes=0, first=true;
  process.on('SIGINT',()=>{stopped=true;});
  while(!stopped && Date.now()-start < 1000*duration && !fs.existsSync(base+'.stop')){
    const r={ts:Date.now()};
    if (stand.mode==='xyz' && first) r.survey={mode:'xyz',planKey,anchors};
    first=false;
    await Promise.all([
      request('uwb/ranges',token).then(o=>{
        const result=apiTrace(o,stand,anchors,cursor);
        Object.assign(r,result.row);
        cursor=result.cursor;
        fixes+=r.sweeps.filter(s=>s.fix).length;
      }).catch(()=>{r.api='error';}),
      fetch('http://127.0.0.1:8765/data?after='+after,{redirect:'error',signal:AbortSignal.timeout(900)})
        .then(res=>res.json()).then(o=>{
          const result=hostTrace(o,stand,run,after,start);
          Object.assign(r,result.row);
          run=result.run; after=result.after;
          rows+=r.samples?.length??0;
        }).catch(()=>{r.host='error';})
    ]);
    r.lat=Date.now()-r.ts;
    fs.appendFileSync(log,JSON.stringify(r)+'\n');
    await sleep(Math.max(10,110-r.lat));
  }
  console.log('Tag',stand.tagId,'samples',rows,'unique API fixes',fixes);
}
module.exports={apiTrace,hostTrace,hostCounters};
if(require.main===module) {
  const lock=net.createServer(s=>s.destroy());
  trace(lock).catch(e=>{console.error(e.code==='EADDRINUSE'?'A recorder is already running.':e.message);process.exitCode=1;})
    .finally(()=>{if(lock.listening)lock.close();});
}
