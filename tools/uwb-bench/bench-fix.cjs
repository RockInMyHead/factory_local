'use strict';
// The same weighted range estimator is used by the desktop map.
require('../uwb-room/web/geometry.js');
const {updateMotion} = require('../uwb-room/web/motion.mjs');
const {spatialLayoutIssue,updateSpatial} = require('../../shared/uwbSpatial.mjs');
const ids = [21, 22, 23, 24];
const round = x => Math.round(x * 1000) / 1000;

function anchorLayout({mode='xz', anchors, sides, oppositeSides}) {
  if (mode === 'xyz') {
    if (sides != null || oppositeSides != null)
      throw Error('XYZ requires surveyed coordinates only. Remove sides and oppositeSides.');
    if (!Array.isArray(anchors) || anchors.length !== ids.length ||
        !ids.every(id=>anchors.some(a=>a?.id===id)))
      throw Error('XYZ survey requires one anchor each for IDs 21–24');
    for (const {x,y,z} of anchors) {
      if (![x,y,z].every(Number.isFinite) || Math.abs(x)>10000 || Math.abs(z)>10000 || y<0 || y>100)
        throw Error('Invalid XYZ coordinates. Supply X/Z in metres and height Y between 0 and 100 m.');
    }
    const issue=spatialLayoutIssue(anchors);
    if (issue) throw Error(issue);
    return Object.fromEntries(anchors.map(({id,x,y,z})=>[id,{x,y,z}]));
  }
  if (mode !== 'xz' || anchors != null) throw Error('Use mode "xyz" for a coordinate survey');
  if (typeof oppositeSides !== 'boolean') throw Error('Anchor orientation required');
  if (sides['23-24'] != null && sides['21-23'] != null)
    throw Error('Ambiguous survey origin. Supply five sides and check the sixth independently.');
  const d = (a,b) => {
    const n = sides[a+'-'+b];
    if (!Number.isFinite(n) || n <= 0) throw Error('Missing inter-anchor distance');
    return n;
  };
  // A perimeter plus the 22–24 diagonal defines two triangles. Keep
  // 21 as origin, 22 on +Z, and 24 at positive X in this survey.
  if (sides['23-24'] != null && sides['21-23'] == null) {
    const L=d(21,22), a=d(21,24), c=d(22,24), b=d(22,23), e=d(23,24);
    const z=(L*L+a*a-c*c)/(2*L), u=(b*b+c*c-e*e)/(2*c);
    if (!(a*a-z*z>1e-6 && b*b-u*u>1e-6)) throw Error('Invalid anchor triangle');
    const x=Math.sqrt(a*a-z*z), h=Math.sqrt(b*b-u*u)*(oppositeSides ? 1 : -1);
    return {21:{x:0,z:0},22:{x:0,z:L},24:{x,z},
      23:{x:(u*x+h*(L-z))/c,z:L+(u*(z-L)+h*x)/c}};
  }
  // Solve the two triangles on the common 21–22 diagonal, then align
  // the drawing's X axis with 24 -> 21 and point Z towards anchor 22.
  const L = d(21,22);
  const p = {21:[0,0],22:[L,0]};
  for (const id of [23,24]) {
    const u=d(21,id), v=d(22,id);
    const x=(L*L+u*u-v*v)/(2*L);
    if (u*u-x*x < 1e-6) throw Error('Invalid anchor triangle');
    p[id]=[x, Math.sqrt(u*u-x*x)*(id===24 && oppositeSides ? -1 : 1)];
  }
  const [a,b]=p[24], base=Math.hypot(a,b);
  return Object.fromEntries(ids.map(id=>{
    const dx=p[id][0]-a, dy=p[id][1]-b;
    return [id,{x:(-a*dx-b*dy)/base, z:Math.sign(b)*(b*dx-a*dy)/base}];
  }));
}

// A recording has a single reference frame. Only an explicit key selects
// a warehouse survey. A typo or an incompatible plan must stop the run.
async function resolveSurvey(local, key, readWarehouse) {
  if (key === undefined) return {stand:local,anchors:anchorLayout(local)};
  if (typeof key !== 'string' || !key || key.trim() !== key)
    throw Error('Expected UWB_PLAN_KEY in roomId:floorIndex format');
  const state = await readWarehouse();
  const plans = state?.warehouse2DPlans;
  const plan = plans && Object.hasOwn(plans,key) ? plans[key] : null;
  const room = Array.isArray(state?.rooms) && state.rooms.find(r=>r?.id===plan?.roomId);
  if (!plan || !room || !Number.isInteger(room.floors) || !Number.isInteger(plan.floorIndex) ||
      plan.floorIndex < 0 || plan.floorIndex >= room.floors ||
      key !== plan.roomId + ':' + plan.floorIndex)
    throw Error('UWB_PLAN_KEY does not match a warehouse room and floor');
  const survey=plan.uwbSurvey;
  if (survey?.version!==1 || survey.mode!=='xyz' || !Array.isArray(survey.anchors) ||
      !Number.isInteger(survey.tagId) || survey.tagId!==local.tagId ||
      !Number.isFinite(survey.centerX) || !Number.isFinite(survey.centerZ))
    throw Error('Selected warehouse plan requires an XYZ survey for this tag');
  const stand={
    tagId:local.tagId,companyId:local.companyId,mode:'xyz',
    anchors:survey.anchors.map(a=>a && {id:a.id,x:a.x,y:a.height,z:a.z})
  };
  return {stand,anchors:anchorLayout(stand),planKey:key};
}

function readSweep(snapshot, stand, now) {
  const {state,frame}=snapshot || {};
  const skip=reason=>({skip:reason});
  if(state!=='connected' || frame?.wifi_connected!==true || frame.connected===false) return skip('offline');
  if(frame.tag_id!==stand.tagId || typeof frame.boot!=='string' || !/^[0-9a-f]{8}$/.test(frame.boot) ||
     !Number.isFinite(frame.received_at)) return skip('identity');
  const offset=now-Math.round(1000*frame.received_at);
  if(offset<0 || offset>=1500) return skip('stale');
  if(!Array.isArray(frame.ranges) || frame.ranges.length!==4) return skip('incomplete');
  const rows=ids.map(id=>frame.ranges.find(r=>r?.anchor_id===id));
  if(rows.some(r=>!r || !Number.isInteger(r.seq) || r.seq<1 || r.seq>0xffffffff ||
      !Number.isFinite(r.m) || r.m<=0 || !Number.isFinite(r.age_ms) || r.age_ms<0) ||
      new Set(rows.map(r=>r.seq)).size!==4) return skip('invalid');
  const ages=rows.map(r=>r.age_ms+offset);
  if(Math.max(...ages)>=1500) return skip('stale');
  if(Math.max(...ages)-Math.min(...ages)>155) return skip('skew');
  return {frame,rows,ages,measured:now-Math.max(...ages),spatial:stand.mode==='xyz'};
}

function estimate({frame,rows,ages,measured,spatial}, anchors, previous) {
  // All four measurements must advance. A cached reply cannot generate a
  // second position. Accept unsigned rollover and a genuine new tag boot.
  const same=previous?.boot===frame.boot && !!previous.spatial===spatial;
  if(same && (rows.some((r,i)=>((r.seq-previous.seqs[i])|0)<=0) ||
      measured<=(previous.measured??previous.motion?.at))) return {skip:'repeat'};
  const motion=same ? previous.motion : undefined;
  // Copy the window holder. Scoring a new frame never mutates a prior cursor.
  const geometry=same ? {...previous.geometry} : {};
  const cursor={boot:frame.boot,seqs:rows.map(r=>r.seq),measured,motion,geometry,spatial};
  const links=rows.map(r=>{
    const a=anchors[r.anchor_id];
    const coords=spatial ? {x:a.x,y:a.y,z:a.z} : {x:a.x,y:a.z,r:r.m};
    return {id:r.anchor_id,seq:r.seq,...coords,m:r.m,raw_m:r.raw_m,
      rx:Number.isFinite(r.rx) && r.rx>=-200 && r.rx<0 ? r.rx : undefined,
      fp:Number.isFinite(r.fp) && r.fp>=-200 && r.fp<0 ? r.fp : undefined,
      q:Number.isFinite(r.q) && r.q>0 && r.q<=10000 ? r.q : undefined};
  });
  const stream=frame.tag_id+'/'+frame.boot;
  const fix=spatial
    ? updateSpatial(links,measured,stream,motion)
    : updateMotion(links,measured,stream,motion,globalThis.Geo.solveRanges,geometry);
  // An inconsistent sweep is still valuable in a trace. Consume it once
  // without changing the last accepted position or radio filter.
  if(!fix || !Number.isFinite(fix.rms) || fix.rms>0.5 ||
      (spatial && ![fix.x,fix.y,fix.z].every(Number.isFinite))) return {skip:'inconsistent',cursor};
  cursor.motion=fix;
  // The planar solver's second coordinate is drawing Z. The spatial solver
  // already returns coordinates in warehouse axes, with Y above the floor.
  const coords=spatial ? {x:round(fix.x),y:round(fix.y),z:round(fix.z)} :
    {x:round(fix.x),z:round(fix.y)};
  return {
    payload:{trackerId:'board-'+frame.tag_id,...coords,
      source:fix.approximate ? 'tracker-approx' : 'tracker'},
    cursor,ages,metres:rows.map(r=>r.m),rms:round(fix.rms)
  };
}

function position(snapshot, stand, anchors, previous, now=Date.now()) {
  const sweep=readSweep(snapshot,stand,now);
  return sweep.skip ? sweep : estimate(sweep,anchors,previous);
}

function positionBatch(snapshot, stand, anchors, previous, now=Date.now()) {
  const head=readSweep(snapshot,stand,now);
  const frame=snapshot?.frame, candidates=[], sweeps=[];
  let cursor=previous, current=head.skip ? head : {skip:'repeat'};
  // A partial current reply does not invalidate full sweeps of the same
  // boot in the buffer. A disconnected or foreign head does.
  if(Array.isArray(snapshot?.recent) && head.skip!=='offline' && head.skip!=='identity' &&
      Math.round(frame.received_at*1000)<=now) {
    for(const f of snapshot.recent.slice(-10)) {
      if(f?.boot!==frame.boot || f.received_at>frame.received_at) continue;
      const sweep=readSweep({state:snapshot.state,frame:f},stand,now);
      if(!sweep.skip) candidates.push(sweep);
    }
  }
  // A later poll may return the same sequence with a slightly different
  // RTT estimate. Prefer the receiver's original frame in recent.
  if(!head.skip && !candidates.some(s=>s.rows.every((r,i)=>r.seq===head.rows[i].seq)))
    candidates.push(head);
  candidates.sort((a,b)=>a.measured-b.measured);
  for(const sweep of candidates) {
    const fix=estimate(sweep,anchors,cursor);
    if(!fix.cursor) continue;
    cursor=fix.cursor;
    sweeps.push({frame:sweep.frame,t:sweep.measured,fix});
    if(!head.skip && cursor.seqs.every((seq,i)=>seq===head.rows[i].seq)) current=fix;
  }
  return {sweeps,current,cursor};
}

const apiCounters=['polls','replies','invalid','timeouts','socketErrors','empty','repeated','partial','full','skippedSeq'];
function apiStats(stats) {
  if(!stats) return undefined;
  return Object.fromEntries([...apiCounters,'rttMs','maxFullGapMs']
    .filter(k=>Number.isFinite(stats[k]) || stats[k]===null).map(k=>[k,stats[k]]));
}
module.exports={anchorLayout,resolveSurvey,position,positionBatch,apiStats,apiCounters};
