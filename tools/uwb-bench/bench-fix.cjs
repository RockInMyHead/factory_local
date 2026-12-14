'use strict';
// The same weighted range estimator is used by the desktop map.
require('../uwb-room/web/geometry.js');
const ids = [21, 22, 23, 24];
const round = x => Math.round(x * 1000) / 1000;

function anchorLayout({sides, oppositeSides}) {
  if (typeof oppositeSides !== 'boolean') throw Error('Anchor orientation required');
  const d = (a,b) => {
    const n = sides[a+'-'+b];
    if (!Number.isFinite(n) || n <= 0) throw Error('Missing inter-anchor distance');
    return n;
  };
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

function position(snapshot, stand, anchors, previous, now=Date.now()) {
  const {state,frame}=snapshot || {};
  const skip=reason=>({skip:reason});
  if(state!=='connected' || !frame?.wifi_connected) return skip('offline');
  if(frame.tag_id!==stand.tagId || !/^[0-9a-f]{8}$/.test(frame.boot) ||
     !Number.isFinite(frame.received_at)) return skip('identity');
  if(!Array.isArray(frame.ranges) || frame.ranges.length!==4) return skip('incomplete');
  const rows=ids.map(id=>frame.ranges.find(r=>r.anchor_id===id));
  if(rows.some(r=>!r || !Number.isInteger(r.seq) || r.seq<1 || r.seq>0xffffffff ||
      !Number.isFinite(r.m) || r.m<=0 || !Number.isFinite(r.age_ms) || r.age_ms<0) ||
      new Set(rows.map(r=>r.seq)).size!==4) return skip('invalid');
  const offset=now-Math.round(1000*frame.received_at);
  const ages=rows.map(r=>r.age_ms+offset);
  if(offset<0 || Math.max(...ages)>=1500) return skip('stale');
  if(Math.max(...ages)-Math.min(...ages)>155) return skip('skew');
  // All four measurements must advance. A cached reply cannot generate a
  // second position. Accept unsigned rollover and a genuine new tag boot.
  if(previous?.boot===frame.boot && rows.some((r,i)=>((r.seq-previous.seqs[i])|0)<=0))
    return skip('repeat');
  const fix=globalThis.Geo.solveRanges(rows.map(r=>{
    const a=anchors[r.anchor_id];
    return {id:r.anchor_id,x:a.x,y:a.z,r:r.m};
  }));
  if(!fix || !Number.isFinite(fix.rms) || fix.rms>0.5) return skip('inconsistent');
  return {
    payload:{trackerId:'board-'+stand.tagId,x:round(fix.x),z:round(fix.y),source:'tracker'},
    cursor:{boot:frame.boot,seqs:rows.map(r=>r.seq)},ages,metres:rows.map(r=>r.m),rms:round(fix.rms)
  };
}
module.exports={anchorLayout,position};
