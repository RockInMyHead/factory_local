'use strict';
const fs=require('node:fs');
const path=require('node:path');
const net=require('node:net');
const {setTimeout:sleep}=require('node:timers/promises');
const {request,login,cfg}=require('./api.cjs');
const {addr,xyzOnly,xzOnly,localPlanKey}=require('./lab.cjs');
const {resolveSurvey,positionBatch,apiStats}=require('./bench-fix.cjs');
const {verify}=require('./verify-live.cjs');
const {coordinates,matches,csvHeader,csvRow}=require('./record-fields.cjs');
const local=require('./private/uwb.json');
const trackerId='board-'+local.tagId;
const iso=()=>new Date().toISOString();
const lock=net.createServer(s=>s.destroy());
let stopping=false;
process.on('SIGINT',()=>{stopping=true;});
process.on('SIGTERM',()=>{stopping=true;});

async function checkRun(token,summary,rows) {
  const {employees}=await request('tracking/current',token);
  const current=employees.find(p=>p.trackerId===trackerId);
  const {points}=await request('tracking/history?window=1&limit=5000',token);
  const db=await verify(trackerId,summary.start,summary.end);
  const count=list=>{
    const map=new Map(list.map(p=>[p.id,p]));
    return rows.filter(r=>matches(map.get(r.id),r,local.companyId,trackerId)).length;
  };
  const times=rows.map(r=>r.ms).sort((a,b)=>a-b);
  Object.assign(summary,{
    currentId:current?.id, currentMatches:matches(current,rows.at(-1),local.companyId,trackerId),
    historyMatches:count(points), historyLimitReached:points.length===5000,
    postgresMatches:count(db.points), firstId:rows[0].id,lastId:rows.at(-1).id,
    medianMs:times[Math.floor(times.length/2)],maxMs:times.at(-1),
    lastPosition:coordinates(rows.at(-1))
  });
  if(!summary.currentMatches || summary.postgresMatches!==rows.length ||
     (!summary.historyLimitReached && summary.historyMatches!==rows.length)) process.exitCode=2;
}

async function run(seconds) {
  if(addr!==(xyzOnly?'http://127.0.0.1:3102':'http://127.0.0.1:3101')) throw Error('Expected the local test server');
  await new Promise((ok,fail)=>{
    lock.once('error',fail);
    lock.listen('\\\\.\\pipe\\OpenFactoryUwbRecorder'+(xyzOnly?'XYZ':'')+local.companyId+'-'+local.tagId,ok);
  });
  const health=await request('health');
  if(health.status!=='ok' || health.service!=='smartspace-api' ||
      health.details?.database?.engine!=='postgresql') throw Error('Local bench unavailable');
  const {token,user}=await login('uwb-usb',cfg.device);
  if(user.companyId!==local.companyId || user.companyName!=='Стенд UWB' ||
      user.login!=='uwb-usb' || !user.permissions?.includes('view_warehouse')) {
    throw Error('Device login is not assigned to the physical test warehouse');
  }
  const {stand,anchors,planKey}=await resolveSurvey(local,localPlanKey(local.tagId),
    ()=>request('warehouse/state',token));
  const spatial=stand.mode==='xyz';
  if (xzOnly && stand.mode==='xyz') throw Error('Use a planar survey for the X/Z receiver');
  if (xyzOnly && stand.mode!=='xyz') throw Error('Use a spatial survey for the XYZ receiver');
  if (planKey) console.log('XYZ plan',planKey,'loaded. Restart after any change to the survey.');
  const previous=(await request('tracking/current',token)).employees.find(p=>p.trackerId===trackerId);
  const summary={start:iso(),trackerId,companyId:user.companyId,previousId:previous?.id??null,
    input:'signed Wi-Fi UDP',...(spatial ? {mode:'xyz',planKey} : {}),anchors,
    slots:0,frames:0,sweeps:0,fixes:0,skips:{},posted201:0,
    recovered:0,approximate:0,within20cm:0};
  const dir=path.join(__dirname,'measurements');
  fs.mkdirSync(dir,{recursive:true});
  const file=path.join(dir,trackerId+'-'+summary.start.replace(/[:.]/g,'-'));
  fs.writeFileSync(file+'.csv',csvHeader(spatial),{flag:'wx'});
  const start=performance.now(),rows=[];
  let next=start,cursor,lastId=previous?.id||0;
  console.log('Recording',trackerId,'from signed Wi-Fi frames. Ctrl+C to stop.',file+'.csv');
  try {
    while(!stopping && performance.now()-start<seconds*1000) {
      const readAt=performance.now();
      const sample=await request('uwb/ranges',token);
      summary.frames++;
      if(sample.stats) {
        summary.apiStatsEnd=apiStats(sample.stats);
        summary.apiStatsStart??=summary.apiStatsEnd;
      }
      const batch=positionBatch(sample,stand,anchors,cursor);
      if(stopping) break;
      cursor=batch.cursor;
      summary.sweeps+=batch.sweeps.length;
      for(const {fix} of batch.sweeps){
        if(fix.skip)continue;
        const motion=fix.cursor.motion;
        summary.fixes++;
        if(motion.approximate)summary.approximate++;
        if(motion.geometryAdjusted)summary.recovered++;
        if(motion.maxResidual<=.20)summary.within20cm++;
      }
      // Only the newest newly consumed sweep is eligible for this write.
      // An older buffered frame must retain its own receive time.
      const last=batch.sweeps.at(-1), fix=last?.fix??batch.current;
      if(fix.skip) {
        summary.skips[fix.skip]=(summary.skips[fix.skip]||0)+1;
      }
      // Process the complete stream before reducing the database write rate.
      // Never post a held point or send a backlog when the PC resumes.
      if(performance.now()>=next && (!fix.skip || performance.now()>=next+950)) {
        summary.slots++;
        next=performance.now()+1000;
        if(!fix.skip) {
          // Never re-send a timed-out POST. The server appends every request.
          const sent=iso(), t=performance.now();
          const {point}=await request('tracking/positions',token,fix.payload,201);
          const ms=Math.round((performance.now()-t)*10)/10;
          if(!Number.isSafeInteger(point?.id) || point.id<=lastId ||
              !matches(point,{...fix.payload,id:point.id},stand.companyId,trackerId))
            throw Error('POST response differs from the sent position');
          lastId=point.id;
          if(Number.isFinite(seconds)) rows.push({id:lastId,...coordinates(point),source:point.source,ms});
          summary.posted201++;
          const received=new Date(last.frame.received_at*1000).toISOString();
          fs.appendFileSync(file+'.csv',csvRow(sent,received,point,ms,fix));
          if(summary.posted201===1 || summary.posted201%10===0)
            console.log('HTTP 201',summary.posted201,'id',point.id,'X',point.x,
              ...(spatial ? ['Y',point.y] : []),'Z',point.z,'ms',ms);
        }
      }
      const now=performance.now();
      const wake=next>now ? Math.min(next,readAt+110) : readAt+110;
      await sleep(Math.max(10,wake-now));
    }
    summary.end=iso();
    if(rows.length) await checkRun(token,summary,rows);
    if(!summary.posted201) process.exitCode=2;
  } catch(e) {
    summary.incomplete=true;
    throw e;
  } finally {
    summary.end??=iso();
    fs.writeFileSync(file+'.json',JSON.stringify(summary,null,2)+'\n');
    console.log(JSON.stringify(summary));
  }
}
const args=process.argv.slice(2);
const live=args.length===1 && args[0]==='--live';
const seconds=live?Infinity:args.length===0?60:args.length===2 && args[0]==='--seconds'?Number(args[1]):NaN;
if(!live && (!Number.isInteger(seconds)||seconds<=0||seconds>3600)) {
  console.error('Use node record-live.cjs [--seconds 1..3600 | --live]');process.exitCode=1;
} else run(seconds).catch(e=>{
  console.error(e.code==='EADDRINUSE'?'A recorder is already running.':
    'Recorder stopped: '+String(e.message).slice(0,180));
  process.exitCode=1;
}).finally(()=>{if(lock.listening)lock.close();});
