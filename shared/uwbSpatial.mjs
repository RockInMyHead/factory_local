// Sphere multilateration. World coordinates are metres, Y up. All consumers
// use the measured slant ranges. No projection onto a preset tag height.
const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const sub = (a,b) => a.map((v,k)=>v-b[k]);
const xyz = a => [a.x,a.y,a.z];
const norm = v => Math.hypot(...v);
const mean = a => a.reduce((x,y)=>x+y,0)/a.length;
const centre = points => [0,1,2].map(k=>mean(points.map(p=>p[k])));
const mul = (matrix,v) => matrix.map(row=>dot(row,v));

// Inverse of J'J. Working in coordinates relative to the anchor centroid
// keeps the fit independent of the drawing origin, including large offsets.
function normal(rows) {
  const columns = [0,1,2].map(k=>rows.map(v=>v[k]));
  const g = (i,j) => columns[i].reduce((s,v,k)=>s+v*columns[j][k],0);
  const a=g(0,0), b=g(0,1), c=g(0,2), d=g(1,1), e=g(1,2), f=g(2,2);
  const A=d*f-e*e, B=c*e-b*f, C=b*e-c*d, D=a*f-c*c, E=b*c-a*e, F=a*d-b*b;
  const det=a*A+b*B+c*C, trace=a+d+f;
  if (!(det>1e-12*trace**3)) return null;
  const inv=[[A,B,C],[B,D,E],[C,E,F]].map(row=>row.map(v=>v/det));
  return {inv, trace, invTrace:(A+D+F)/det,
    solve:rhs=>mul(inv,columns.map(col=>col.reduce((s,v,k)=>s+v*rhs[k],0)))};
}

function geometry(anchors) {
  if (!Array.isArray(anchors) || anchors.length<4)
    return {issue:'Для XYZ нужны минимум четыре якоря.'};
  const seen=new Set(), points=[];
  for (const a of anchors) {
    if (!a || !Number.isInteger(a.id) || a.id<0 || seen.has(a.id) ||
        !xyz(a).every(Number.isFinite) || a.y<0)
      return {issue:'Проверьте ID и координаты якорей. Y — высота от пола.'};
    const p=xyz(a);
    if (points.some(q=>norm(sub(p,q))<.001))
      return {issue:'Координаты двух якорей совпадают.'};
    seen.add(a.id);
    points.push(p);
  }
  const origin=centre(points), offsets=points.map(p=>sub(p,origin)), system=normal(offsets);
  // Dimensionless spread. Reject tilted planes too, even if all Y differ.
  // A near-mirror solution can have good local GDOP on either side of
  // a shallow array. Check the array itself independently of the tag.
  const spread=system ? system.trace*system.invTrace : Infinity;
  if (!system || spread>400)
    return {issue:'Якоря в одной плоскости или близко к ней. Измените высоту и положение одного из них.'};
  return {origin,offsets,system,weak:spread>100,issue:null};
}

export const spatialLayoutIssue = anchors => geometry(anchors).issue;
export const spatialLayoutWarning = anchors => geometry(anchors).weak
  ? 'Малый разнос якорей по одной из осей. Высота может быть неточной.' : null;

export function solveSpatial(rows) {
  const {origin,offsets,system,weak,issue}=geometry(rows);
  if (issue || rows.some(r=>!Number.isFinite(r.m)||r.m<.05||r.m>100)) return null;
  // Eliminate |p|^2 by subtracting the mean squared equation, with no
  // privileged reference anchor. This also seeds the nonlinear refinement.
  const b=offsets.map((v,i)=>(dot(v,v)-rows[i].m**2)/2);
  const avg=mean(b);
  let p=system.solve(b.map(x=>x-avg));
  function evaluate(p) {
    const vectors=offsets.map(a=>sub(p,a));
    const radii=vectors.map(norm);
    if (!radii.every(r=>Number.isFinite(r)&&r>1e-6)) return null;
    const J=vectors.map((v,i)=>v.map(x=>x/radii[i]));
    const fit=normal(J);
    if (!fit) return null;
    const residuals=radii.map((r,i)=>r-rows[i].m);
    return {fit,residuals,cost:residuals.reduce((s,r)=>s+r*r,0)};
  }
  let state=evaluate(p);
  if (!state) return null;
  // Backtracking Gauss-Newton on the four or more original distances.
  for (let i=0;i<16;i++) {
    const step=state.fit.solve(state.residuals);
    if (norm(step)<1e-8) break;
    let improved=false;
    for (let gain=1;gain>=1/64;gain/=2) {
      const q=p.map((v,k)=>v-gain*step[k]);
      const next=evaluate(q);
      if (next && next.cost<state.cost) {
        p=q;state=next;improved=true;break;
      }
    }
    if (!improved) break;
  }
  const [x,y,z]=p.map((v,k)=>v+origin[k]);
  const {residuals,fit}=state;
  const rms=Math.sqrt(state.cost/rows.length);
  const maxResidual=Math.max(...residuals.map(Math.abs));
  const gdop=Math.sqrt(fit.invTrace), verticalDop=Math.sqrt(fit.inv[1][1]);
  // Bench safeguards, not error bounds. Never reflect a below-floor solution
  // upwards, substitute an initial height, or hide a missing dimension.
  if (![x,y,z,rms,gdop,verticalDop].every(Number.isFinite) || y < -1e-8 ||
      gdop>8 || rms>.25 || maxResidual>.50) return null;
  return {x,y:Math.max(0,y),z,rms,maxResidual,gdop,verticalDop,residuals,
    approximate:weak || gdop>4 || verticalDop>3 || maxResidual>.20};
}

export function updateSpatial(rows,at,stream,previous) {
  if (!Number.isFinite(at) || !Array.isArray(rows) || rows.some(p=>!p)) return null;
  const sorted=rows.slice().sort((a,b)=>a.id-b.id);
  const layout=sorted.map(p=>[p.id,p.x,p.y,p.z].join(',')).join('|');
  const same=previous?.stream===stream && previous?.layout===layout;
  const seqs=sorted.map(r=>r.seq);
  const numbered=seqs.some(s=>s!=null);
  if (numbered && (seqs.some(s=>!Number.isInteger(s)||s<=0||s>0xffffffff) ||
      new Set(seqs).size!==seqs.length)) return null;
  if (same && (at<=previous.at || (numbered && previous.seqs &&
      seqs.some((s,k)=>((s-previous.seqs[k])|0)<=0)))) return null;
  const fix=solveSpatial(sorted);
  return fix ? {...fix,at,stream,layout,seqs:numbered?seqs:null} : null;
}
