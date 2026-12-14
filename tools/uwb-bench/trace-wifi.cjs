'use strict';
// Side-by-side trace. Read only: no position POSTs and no COM port.
const fs = require('node:fs');
const path = require('node:path');
const {setTimeout: sleep} = require('node:timers/promises');
const {login, request, cfg} = require('./api.cjs');
const {anchorLayout,position} = require('./bench-fix.cjs');
const net = require('node:net');
const lock = net.createServer(s=>s.destroy());
const stand = require('./private/uwb.json');
const anchors = anchorLayout(stand);
const duration = Number(process.argv[2] || 180);
if (!Number.isInteger(duration) || duration<1 || duration>3600) throw Error('Expected 1..3600 seconds');

async function trace(){
  // A second device login invalidates a running recorder's token.
  await new Promise((ok,fail)=>{
    lock.once('error',fail);
    lock.listen('\\\\.\\pipe\\OpenFactoryUwbRecorder'+stand.companyId+'-'+stand.tagId,ok);
  });
  const {token,user} = await login('uwb-usb',cfg.device);
  if (user.companyId!==stand.companyId) throw Error('Unexpected warehouse');
  const start = Date.now(), base = path.join(__dirname,'measurements','trace-'+start);
  const log = base+'.ndjson';
  fs.mkdirSync(path.dirname(log),{recursive:true});
  fs.writeFileSync(log,'',{flag:'wx'});
  console.log('Trace', log);
  let after=0, run='', cursor, stopped=false, rows=0, fixes=0;
  process.on('SIGINT',()=>{stopped=true;});
  while(!stopped && Date.now()-start < 1000*duration && !fs.existsSync(base+'.stop')){
    const r={ts:Date.now()};
    await Promise.all([
      request('uwb/ranges',token).then(o=>{
        r.api=o.state;
        const now=Date.now(), f=o.frame;
        if(f && f.tag_id===stand.tagId){
          r.boot=f.boot;
          r.at=Math.round(f.received_at*1000);
          r.ranges=f.ranges.map(v=>[v.anchor_id,v.seq,v.m,v.age_ms]);
        }
        const p=position(o,stand,anchors,cursor,now);
        if(p.skip) r.skip=p.skip;
        else {
          cursor=p.cursor;
          r.fix={x:p.payload.x,z:p.payload.z,rms:p.rms,t:Math.round(now-Math.max(...p.ages))};
          ++fixes;
        }
      }).catch(()=>{r.api='error';}),
      fetch('http://127.0.0.1:8765/data?after='+after,{redirect:'error',signal:AbortSignal.timeout(900)})
        .then(res=>res.json()).then(o=>{
          if(run && run!==o.run) {after=0;run=o.run;return;}
          run=o.run;
          r.host=o.link; r.run=run;
          r.reply=o.wifiLastReply; r.wifiBoot=o.wifiBoot;
          r.queries=o.wifiQueries; r.replies=o.wifiReplies; r.broadcasts=o.wifiBroadcasts;
          if(o.tag===stand.tagId) {
            r.samples=o.samples.filter(s=>s.t>=start && s.seq>after && s.link==='wifi');
            rows+=r.samples.length;
          }
          after=o.seq;
        }).catch(()=>{r.host='error';})
    ]);
    r.lat=Date.now()-r.ts;
    fs.appendFileSync(log,JSON.stringify(r)+'\n');
    await sleep(Math.max(10,250-r.lat));
  }
  console.log('Tag',stand.tagId,'samples',rows,'unique API fixes',fixes);
}
trace().catch(e=>{console.error(e.code==='EADDRINUSE'?'A recorder is already running.':e.message);process.exitCode=1;})
  .finally(()=>{if(lock.listening)lock.close();});
