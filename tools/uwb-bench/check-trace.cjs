'use strict';
const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname,'measurements');
const latest = fs.existsSync(dir) && fs.readdirSync(dir).filter(x=>/^trace-\d+\.ndjson$/.test(x)).sort().at(-1);
if (!process.argv[2] && !latest) throw Error('Run trace-wifi.cjs first or supply a trace file');
const file = process.argv[2] || path.join(dir,latest);
const text = fs.readFileSync(file,'utf8');
const rows = text.slice(0,text.lastIndexOf('\n')).split(/\r?\n/).filter(Boolean).map(s=>JSON.parse(s));
if (!rows.length) throw Error('No complete samples in this trace');
const start = rows.at(-1).ts - Number(process.argv[3] || 3600)*1000;
const a = rows.filter(o=>o.ts>=start);
function gaps(times) {
  const t = times.filter(Number.isFinite).sort((a,b)=>a-b);
  const diffs = t.slice(1).map((v,i)=>v-t[i]).filter(ms=>ms>0);
  return {unique: new Set(t).size, maxMs: Math.max(0,...diffs), over1500ms:diffs.filter(d=>d>1500)};
}
const med = values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
const round = v=>Number(v.toFixed(3));
const fix = a.filter(r=>r.fix).map(r=>r.fix);
const samples = a.flatMap(r=>r.samples||[]);
const skipped = {};
for(const r of a) if (r.skip) skipped[r.skip]=(skipped[r.skip]||0)+1;
const sensor = {};
for (const id of [21,22,23,24]){
  const g=samples.filter(r=>r.id===id);
  sensor[id]={...gaps(g.map(r=>r.t)),median:med(g.map(r=>r.d))};
}
const x=med(fix.map(f=>f.x)), z=med(fix.map(f=>f.z));
const radial=fix.map(f=>Math.hypot(f.x-x,f.z-z)).sort((a,b)=>a-b);
const radios=a.filter(o=>Number.isFinite(o.replies));
const change=k=>radios.length&&radios[0].run===radios.at(-1).run?radios.at(-1)[k]-radios[0][k]:null;
console.log(JSON.stringify({file:path.basename(file),seconds:round((a.at(-1).ts-a[0].ts)/1000),
  boot:[...new Set(a.map(r=>r.boot).filter(Boolean))],queries:change('queries'),replies:change('replies'),
  discovery:change('broadcasts'),hostResponses:gaps(a.map(r=>r.reply)),apiResponses:gaps(a.map(r=>r.at)),
  samples:gaps(samples.map(r=>r.t)),sensor,apiFixes:gaps(fix.map(f=>f.t)),skipped,
  atMedian:{x,z,p95Radius:radial.length?round(radial[Math.floor(radial.length*.95)]):null},
  hostErrors:a.filter(o=>o.host!=='wifi').length,apiErrors:a.filter(o=>o.api!=='connected').length,
  maxClientDelay:Math.max(...a.map(o=>o.lat))},null,2));
