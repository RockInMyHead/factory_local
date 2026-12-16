'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {apiCounters}=require('./bench-fix.cjs');
const {hostCounters}=require('./trace-wifi.cjs');
function gaps(times) {
  const t = times.filter(Number.isFinite).sort((a,b)=>a-b);
  const diffs = t.slice(1).map((v,i)=>v-t[i]).filter(ms=>ms>0);
  return {unique:new Set(t).size,maxMs:diffs.reduce((a,b)=>Math.max(a,b),0),
    over1500ms:diffs.filter(d=>d>1500),medianMs:med(diffs)??null};
}
const med = values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
const round = v=>Number(v.toFixed(3));

function counters(series,keys,gauges) {
  if(!series.length) return null;
  const delta={};
  let resets=0;
  for(let i=1;i<series.length;i++) {
    const prev=series[i-1], next=series[i];
    if(prev.run!==next.run || keys.some(k=>next[k]<prev[k])) {
      resets++;
      continue; // baseline of a new process is outside our comparison window
    }
    for(const k of keys) {
      if(Number.isFinite(prev[k]) && Number.isFinite(next[k]))
        delta[k]=(delta[k]??0)+next[k]-prev[k];
    }
  }
  const last=Object.fromEntries(gauges.map(k=>[k,series.at(-1)[k]]));
  return {snapshots:series.length,resets,delta,last};
}

function summarize(a) {
  if(!a.length) throw Error('No complete samples in this trace');
  // A new trace includes the head in sweeps when it was fresh. Do not
  // count the legacy top-level fix twice or fabricate old raw sweeps.
  const entries=a.flatMap(row=>row.sweeps??[row]);
  const full=a.flatMap(row=>row.sweeps??[]);
  const fix=entries.filter(s=>s.fix).map(s=>s.fix);
  const samples=a.flatMap(r=>r.samples||[]);
  const skipped={};
  for(const r of a) if(r.skip) skipped[r.skip]=(skipped[r.skip]||0)+1;
  const sensor={};
  for(const id of [21,22,23,24]){
    const g=samples.filter(r=>r.id===id);
    sensor[id]={...gaps(g.map(r=>r.t)),median:med(g.map(r=>r.d))};
  }
  const x=med(fix.map(f=>f.x)), z=med(fix.map(f=>f.z));
  const spatial=fix.filter(f=>Number.isFinite(f.y));
  const y=med(spatial.map(f=>f.y));
  // Keep the legacy X/Z radius. Compute the 3D centre only from points
  // with an observed height, even when comparing traces of both formats.
  const sx=med(spatial.map(f=>f.x)), sz=med(spatial.map(f=>f.z));
  const spatialRadial=spatial.map(f=>Math.hypot(f.x-sx,f.y-y,f.z-sz)).sort((a,b)=>a-b);
  const radial=fix.map(f=>Math.hypot(f.x-x,f.z-z)).sort((a,b)=>a-b);
  const radios=a.filter(o=>Number.isFinite(o.replies));
  const change=k=>radios.length&&radios[0].run===radios.at(-1).run?radios.at(-1)[k]-radios[0][k]:null;
  return {seconds:round((a.at(-1).ts-a[0].ts)/1000),
    boot:[...new Set(a.map(r=>r.boot).filter(Boolean))],queries:change('queries'),replies:change('replies'),
    discovery:change('broadcasts'),hostResponses:gaps(a.map(r=>r.reply)),apiResponses:gaps(a.map(r=>r.at)),
    hostUdp:counters(a.filter(r=>Number.isFinite(r.wifiQueries)),hostCounters,
      ['wifiLastFullAt','wifiFreshMask','wifiRttMs']),
    apiUdp:counters(a.map(r=>r.apiStats).filter(Boolean),apiCounters,['rttMs','maxFullGapMs']),
    apiFull:a.some(r=>Array.isArray(r.sweeps))?
      {...gaps(full.map(s=>s.t)),rejected:full.filter(s=>s.skip).length}:null,
    samples:gaps(samples.map(r=>r.t)),sensor,apiFixes:gaps(fix.map(f=>f.t)),skipped,
    atMedian:{x,z,p95Radius:radial.length?round(radial[Math.floor(radial.length*.95)]):null},
    ...(spatial.length ? {atMedianXYZ:{x:sx,y,z:sz,count:spatial.length,
      p95Radius:round(spatialRadial[Math.floor(spatial.length*.95)])}} : {}),
    hostErrors:a.filter(o=>o.host!=='wifi').length,apiErrors:a.filter(o=>o.api!=='connected').length,
    maxClientDelay:a.reduce((max,r)=>Math.max(max,r.lat),0)};
}

module.exports={summarize};
if(require.main===module) {
  const dir=path.join(__dirname,'measurements');
  const latest=fs.existsSync(dir) && fs.readdirSync(dir).filter(x=>/^trace-\d+\.ndjson$/.test(x)).sort().at(-1);
  if(!process.argv[2] && !latest) throw Error('Run trace-wifi.cjs first or supply a trace file');
  const file=process.argv[2] || path.join(dir,latest);
  const text=fs.readFileSync(file,'utf8');
  const rows=text.slice(0,text.lastIndexOf('\n')).split(/\r?\n/).filter(Boolean).map(s=>JSON.parse(s));
  if(!rows.length) throw Error('No complete samples in this trace');
  const start=rows.at(-1).ts-Number(process.argv[3] || 3600)*1000;
  console.log(JSON.stringify({file:path.basename(file),...summarize(rows.filter(o=>o.ts>=start))},null,2));
}
