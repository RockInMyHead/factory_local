const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {setTimeout:sleep}=require('node:timers/promises');
const {request,login,cfg}=require('./api.cjs');
const {addr,Client,host,port,xyzOnly}=require('./lab.cjs');
const post='tracking/positions';
const progress={};
async function run(){
 const health=await request('health');
 assert.equal(health.status,'ok');
 assert.equal(health.details.database.engine,'postgresql');
 for(const route of ['/login','/monitoring']) {
   const page=await fetch(addr+route);
   const html=await page.text();
   assert.equal(page.status,200);
   const script=html.match(/src="(\/assets\/index-[^"]+\.js)"/)?.[1];
   assert(script);
   assert.equal((await fetch(addr+script,{method:'HEAD'})).status,200);
 }
 // Synthetic board-15/16 payloads generated with the C++ firmware simulator.
 const lines=fs.readFileSync(path.join(__dirname,'fixtures/two-tags.ndjson'),'utf8').trim().split(/\r?\n/);
 assert.equal(lines.length,100);
 const expected=lines.map(row=>JSON.parse(row));
 assert.deepEqual(expected[0],{trackerId:'board-15',x:3,z:4,source:'tracker'});
 // Exercise both zero and non-zero measured heights in the isolated demo tenant.
 if(xyzOnly) expected.forEach((v,i)=>{v.y=(i%21)/10; lines[i]=JSON.stringify(v);});
 await request(post,null,lines[0],401);
 const testLogin=()=>login('uwb-test',cfg.test);
 const prev=await testLogin();
 const {token,user}=await testLogin();
 assert.equal((await request(post,prev.token,lines[0],401)).code,'SESSION_REPLACED');
 assert.equal(user.companyName,'UWB — только симуляция');
 const device=await login('uwb-usb',cfg.device);
 assert.notEqual(user.companyId,device.user.companyId);
 const standBefore=await request('tracking/current',device.token);
 const previous=(await request('tracking/current',token)).employees;
 await request(post,token,{tag_id:15,anchor_id:21,distance_m:1.62,measurement_age_ms:5,sequence:1,uptime_ms:1000},400);
 await request(post,token,{trackerId:'board-15',x:1},400);
 if (xyzOnly) await request(post,token,{trackerId:'board-15',x:1,z:2},400);
 assert.deepEqual((await request('tracking/current',token)).employees,previous);
 progress.negative='401 unauthenticated, 401 previous session, 400 range-only and missing Z';
 progress.initial=previous.length;
 const last={}, ids=[];
 const verify=(r,i)=>{
  const p=expected[i];
  for(const key of ['trackerId','x','z','source']) assert.equal(r[key],p[key],key+' at '+i);
  if (xyzOnly) assert.equal(r.y,p.y,'height at '+i);
  assert.equal(r.companyId,user.companyId);
  assert.equal(r.userId,null);
 };
 const times=[];
 const recheck=process.argv.includes('--read-only');
 if(!recheck) {
   for (let i=0;i<lines.length;i++) {
     if (i>0 && i<10) await sleep(400);
     const t=performance.now();
     const {point}=await request(post,token,lines[i],201);
     times.push(performance.now()-t);
     verify(point,i);
     if (ids.length) assert(point.id>ids.at(-1));
     ids.push(point.id);
     last[point.trackerId]=point.id;
   }
   progress.responses201=ids.length;
   progress.medianLocalPostMs=Number(times.sort((a,b)=>a-b)[50].toFixed(2));
   progress.firstId=ids[0];
   progress.lastId=ids.at(-1);
 }
 const {employees}=await request('tracking/current',token);
 const {points}=await request('tracking/history?limit=5000',token);
 const {cells}=await request('tracking/heatmap?cellSize=1',token);
 const standAfter=await request('tracking/current',device.token);
 assert.deepEqual(standAfter,standBefore);
 assert.equal(employees.length,2);
 assert(points.length>=100);
 for (const [i,row] of points.slice(-100).entries()) {
    verify(row,i);
    if (!recheck) assert.equal(row.id,ids[i]);
 }
 for(const p of employees){
    verify(p,p.trackerId==='board-15'?98:99);
    assert.equal(p.id,points.filter(v=>v.trackerId===p.trackerId).at(-1).id);
    if(!recheck) assert.equal(p.id,last[p.trackerId]);
 }
 assert(cells.length>0);
 const total=cells.reduce((v,r)=>v+r.value,0);
 assert.equal(total,points.length);
 const {state:uwbState}=await request('uwb/ranges',token);
 Object.assign(progress,{current:employees.map(({trackerId,id,x,y,z})=>({trackerId,id,x,y,z})),history:points.length,
    heatmapCells:cells.length,heatmapTotal:total,stand:standAfter.employees.length,uwbState});
 const db=new Client({host,port,user:'sclad',database:'sclad',password:cfg.postgres,connectionTimeoutMillis:3000});
 await db.connect();
 try {
  const result=await db.query('SELECT tracker_id, count(*)::int AS count FROM employee_tracking_points WHERE company_id=$1 GROUP BY tracker_id ORDER BY tracker_id',[user.companyId]);
  assert.equal(result.rows.length,2);
  assert.equal(result.rows.reduce((a,b)=>a+b.count,0),points.length);
  progress.postgres=result.rows;
 } finally {await db.end();}
 console.log(JSON.stringify(progress,null,2));
}
run().catch(e=>{console.error(JSON.stringify(progress),e.message);process.exitCode=1;});
