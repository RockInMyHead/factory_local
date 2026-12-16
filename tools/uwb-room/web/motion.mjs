// Causal four-anchor tracker for the C3 bench. Distances are in metres, sweep
// timestamps in ms. No prediction, position snapping or per-ID calibration.
const ramp = (v, lo, hi) => Math.min(1, Math.max(0, (v-lo)/(hi-lo)));
const second = deltas => deltas.map(Math.abs).sort((a,b) => b-a)[1];

// Radio health can outlive a missed sweep. Never retain a coordinate, velocity
// or range in this record. A different boot, layout or tag clears it as well.
const RADIO_TTL = 5000;
const blend = (prev, next, dt, tau) => next + (prev - next) * Math.exp(-dt/tau);

function radioHealth({rx, fp, q}, prior, dt, consistency) {
  if (![rx,fp,q].every(Number.isFinite) || rx < -200 || rx >= 0 ||
      fp < -200 || fp >= 0 || q <= 0 || q > 10000) return null;
  // Compare smoothed signal changes with this link's own recent best.
  // The thresholds below are C3 bench heuristics, not distance corrections.
  const gap = rx - fp;
  if (!prior || dt >= RADIO_TTL)
    return {quality:q, gap, best:q, low:gap, penalty:0};
  const quality = blend(prior.quality,q,dt,800);
  const smoothedGap = blend(prior.gap,gap,dt,800);
  const best = Math.max(quality, blend(prior.best,quality,dt,90000));
  const low = Math.min(smoothedGap, blend(prior.low,smoothedGap,dt,90000));
  const deterioration = Math.min(ramp(smoothedGap-low,4,10), ramp(1-quality/best,.30,.60));
  const weak = Math.min(ramp(smoothedGap,14,20), ramp(250-quality,0,120));
  // A poor first path alone cannot identify an erroneous range. Require
  // disagreement in the original four-circle fit, before weighting.
  const score = deterioration * weak * ramp(consistency,.008,.035);
  const penalty = blend(prior.penalty,score,dt,score > prior.penalty ? 2000 : 2500);
  return {quality, gap:smoothedGap, best, low, penalty};
}

// A radio fade and a bad range can belong to different anchors. If the
// weighted circles still disagree, let the radio correction move the
// ordinary solution by at most 2 cm. This never caps the tag's motion.
function limitCorrection(fix, weighted, trust) {
  const error = weighted.residuals.reduce((sum,r,i) => sum + trust[i]*r*r, 0);
  const rms = Math.sqrt(error / trust.reduce((a,b) => a+b, 0));
  const limit = .02 + .10 * ramp(.09-rms, 0, .065);
  const dx = weighted.x-fix.x, dy = weighted.y-fix.y;
  const length = Math.hypot(dx,dy);
  const scale = length > limit ? limit/length : 1;
  return {x:fix.x+scale*dx, y:fix.y+scale*dy};
}

// A jump that survives the firmware median can look like motion indefinitely.
// Compare *changes* over a short, previously quiet window. The miss must also
// survive a geometry check. No anchor ID or starting location is privileged.
const medianOf = a => {
  a.sort((x,y) => x-y);
  return (a[(a.length-1)>>1] + a[a.length>>1]) / 2;
};

function isolatedChange(rows, past, at) {
  if (past.length < 3) return null;
  const m = rows.map((_,i) => medianOf(past.map(p => p.m[i])));
  const [first, next] = rows.map((p,i) => ({i, d:Math.abs(p.m-m[i])})).sort((a,b) => b.d-a.d);
  if (first.d < .25 || next.d > .10) return null;
  // Also check the suspect link's history. A continuously noisy channel
  // is a poor reference for distinguishing a new step from a recovery.
  if (past.some(p => p.m.some((v,i) => Math.abs(v-m[i]) > .08))) return null;
  return {at, omit:first.i, m, x:medianOf(past.map(p=>p.x)), y:medianOf(past.map(p=>p.y))};
}

// Damped Gauss-Newton on three measured slant-range increments. Refer every
// iteration to the same recent point, so noise cannot accumulate as motion.
// The small ridge favours short steps in poorly observed directions.
function threeRangeStep(rows, ref, entering, base) {
  // After the short-lived reference expires, solve again from the current
  // three absolute measurements, initialized by the current four-circle fit.
  // Keep only the suspect index. Never extend the life of a stored position.
  const lambda = ref.m ? .15 : 0;
  let {x,y} = ref.m ? ref : base;
  const range = (p,x,y) => Math.hypot(x-p.x, y-p.y, p.dz ?? 0);
  const target = rows.map((p,i) => ref.m ? range(p,x,y) + (p.m-ref.m[i]) : p.m);
  for (let k=0; k<5; k++) {
    let a=lambda, b=lambda, c=0, u=lambda*((ref.x ?? x)-x), v=lambda*((ref.y ?? y)-y);
    for (let i=0; i<rows.length; i++) {
      if (i===ref.omit) continue;
      const p=rows[i], r=range(p,x,y);
      if (!(r > .01)) return null;
      const dx=(x-p.x)/r, dy=(y-p.y)/r;
      a+=dx*dx; b+=dy*dy; c+=dx*dy;
      u+=dx*(target[i]-r); v+=dy*(target[i]-r);
    }
    // Test the weaker eigenvalue *before* adding the regularizer.
    if ((a+b-Math.hypot(a-b,2*c))/2-lambda < .03) return null;
    const det=a*b-c*c;
    x+=(b*u-c*v)/det;
    y+=(a*v-c*u)/det;
  }
  const errors = rows.map((p,i) => target[i]-range(p,x,y));
  const miss = Math.abs(errors.splice(ref.omit,1)[0]);
  if (!(miss > (entering ? .25 : .10) && Math.hypot(...errors)/Math.sqrt(3) < .12 &&
        (!ref.m || Math.hypot(x-ref.x,y-ref.y) < .30))) return null;
  return {x,y};
}

function guardJump(rows, base, past, at, previous) {
  // A real lateral step can change only one range appreciably. Veto the
  // exclusion whenever all four circles fit well, even on a large jump.
  if (base.rms <= (previous.guard ? .08 : .12)) return null;
  let ref = previous.guard ?? previous.retry ?? isolatedChange(rows,past,at);
  if (!ref) return null;
  // Release as the suspect link returns to its former band. A real move
  // on the other links could otherwise keep the old hypothesis alive.
  if (ref.m && Math.abs(rows[ref.omit].m-ref.m[ref.omit]) < .15) return null;
  if (ref.m && at-ref.at >= 30000) ref={omit:ref.omit};
  const step = threeRangeStep(rows,ref,!previous.guard,base);
  if (!step || (!ref.m && Math.hypot(step.x-previous.x,step.y-previous.y) >= .30)) return null;
  const x = blend(previous.x,step.x,at-previous.at,250);
  const y = blend(previous.y,step.y,at-previous.at,250);
  const residuals = rows.map(p => Math.hypot(x-p.x,y-p.y)-p.r);
  const rms = Math.hypot(...residuals)/2;
  // Score both hypotheses against all four *original* circles. Cauchy
  // loss limits one gross error's influence. Require a clear improvement
  // on every sweep, not just at entry. Keep the unweighted RMS gate too.
  const cost = errors => errors.reduce((sum,e) => sum + Math.log1p((e/.10)**2),0);
  if (!(rms <= .50 && cost(residuals) < .75*cost(base.residuals))) return null;
  return {x,y,residuals,rms,guard:ref,excludedAnchor:rows[ref.omit].id};
}

// Check the independent three-circle hypotheses on the stable reference.
// If three circles almost intersect but a fourth misses badly, a persistent
// failure on just that link could masquerade as a harmless local offset.
function conflictingTriple(rows, ref) {
  const links=rows.map((p,i)=>({...p,m:ref[i],dz:p.dz??Math.sqrt(Math.max(0,(p.m-p.r)*(p.m+p.r)))}));
  if (links.some(p=>!Number.isFinite(p.dz) || p.m<Math.abs(p.dz))) return true;
  for (let omit=0;omit<4;omit++) {
    const tri = links.filter((_,i)=>i!==omit);
    const [a,b,c] = tri;
    const dx=b.x-a.x, dy=b.y-a.y, ex=c.x-a.x, ey=c.y-a.y;
    const det=dx*ey-dy*ex;
    if (Math.abs(det)<1e-6*(dx*dx+dy*dy+ex*ex+ey*ey)) return true;
    const r2=p=>p.m*p.m-p.dz*p.dz;
    const u=(dx*dx+dy*dy+r2(a)-r2(b))/2, v=(ex*ex+ey*ey+r2(a)-r2(c))/2;
    const start={x:a.x+(u*ey-v*dy)/det, y:a.y+(v*dx-u*ex)/det};
    const p=threeRangeStep(links,{omit},true,start);
    if (!p) continue;
    const miss=a=>Math.hypot(p.x-a.x,p.y-a.y,a.dz)-a.m;
    if (Math.hypot(...tri.map(miss)) < Math.sqrt(3)*.025) return true;
  }
  return false;
}

// The four signed, normalized squared-range residuals have only ONE
// independent component after solving for (x,y,intercept). Learn its
// repeatable local part, never four independent antenna calibrations.
// The caller owns a separate observation window, including rejected cycles.
// No position or extrapolation lives in it.
function checkGeometry(rows, at, stream, layout, fit, observations) {
  const prior = observations.window;
  const same = prior && prior.stream === stream && prior.layout === layout;
  const seqs = rows.every(p=>Number.isInteger(p.seq)) ? rows.map(p=>p.seq) : null;
  if (same && (at <= prior.at || (seqs && prior.seqs &&
      seqs.some((s,i)=>((s-prior.seqs[i])|0)<=0)))) return null;

  const recent = same && at-prior.at < 1500 ? prior.samples.filter(s=>at-s.at<=3000).slice(-7) : [];
  const current = {stream,layout,at,seqs,samples:[]};
  observations.window = current;
  if (!fit || !fit.closure) return fit;
  const {closure,provisional,...base} = fit;
  const ordinary = provisional ? null : base;
  // Never learn from a gross inconsistency, an unreliable geometry or
  // a raw reading that disagrees with the device's running median.
  if (base.consistency > .28 || base.rms > .22 || base.gdop > 3 ||
      base.residuals.some(e=>Math.abs(e)>.35) ||
      rows.some(p=>!Number.isFinite(p.raw_m) || p.raw_m<.05 || p.raw_m>100 ||
        Math.abs(p.raw_m-p.m)>.10)) return ordinary;

  const sample = {at,closure,m:rows.map(p=>p.m),raw:rows.map(p=>p.raw_m)};
  current.samples = [...recent,sample];
  if (base.consistency < .15 || recent.length < 7 || at-recent[0].at < 750) return ordinary;
  // Estimate the baseline strictly from earlier sweeps. A moving tag or
  // changing obstruction must pass the original single-sweep check.
  const ref = rows.map((_,i)=>medianOf(recent.map(s=>s.m[i])));
  if (current.samples.some(s=>s.m.some((v,i)=>Math.abs(v-ref[i])>.08))) return ordinary;
  if (ref.some((v,i)=>Math.hypot(...current.samples.map(s=>s.raw[i]-v)) >
        .05*Math.sqrt(current.samples.length))) return ordinary;
  const bias = rows.map((_,i)=>medianOf(recent.map(s=>s.closure[i])));
  const localBias = Math.hypot(...bias);
  const innovation = s=>Math.hypot(...s.closure.map((v,i)=>v-bias[i]));
  if (localBias < .18 || localBias > .25 || current.samples.some(s=>innovation(s)>.055) ||
      conflictingTriple(rows,ref)) return ordinary;
  // Keep the original residual and distinguish newly admitted frames from
  // strict frames inside the same stationary window. Both are approximate.
  return {...base, geometryAdjusted:provisional, localBias, innovation:innovation(sample)};
}

export function updateMotion(rows, at, stream, previous, solveRanges, observations) {
  if (!Number.isFinite(at) || !Array.isArray(rows) || rows.length !== 4 ||
      rows.some(o => !o || !Number.isInteger(o.id) || !Number.isFinite(o.m) || o.m <= 0)) return null;
  const sorted = rows.slice().sort((a,b) => a.id - b.id);
  const layout = sorted.map(p => [p.id, p.x, p.y, p.dz ?? 0].join(',')).join('|');
  const same = previous && previous.stream === stream && previous.layout === layout;
  if (same && at <= previous.at) return previous;
  const base = observations
    ? checkGeometry(sorted,at,stream,layout,solveRanges(sorted,undefined,'inspect'),observations)
    : solveRanges(sorted);
  if (!base) return null;
  const median = sorted.map(p => p.m);
  const raw = sorted.map(p => p.raw_m);
  const project = (values, trust) => {
    const circles = sorted.map((p,i) => {
      const m = values[i];
      // Keep the configured height difference when changing the slant range.
      return {...p, m, r:Math.sqrt(p.r*p.r + (m-p.m)*(m+p.m))};
    });
    if (!base.localBias) return solveRanges(circles,trust);
    const fit = solveRanges(circles,trust,'inspect');
    if (!fit || fit.consistency > .28 || fit.rms > .22 || fit.gdop > 3 ||
        fit.residuals.some(e=>Math.abs(e)>.35)) return null;
    const {closure,provisional,...point} = fit;
    return point;
  };
  // Keep the same smoothing on both sides of the strict boundary. A
  // handful of ordinary sweeps must not intermittently open the raw path.
  const instant = !base.localBias && raw.every(x => Number.isFinite(x) && x >= .05 && x <= 100) ? project(raw) : null;
  const dt = same ? at-previous.at : Infinity;
  const radio = sorted.map((row,i) =>
    radioHealth(row,same ? previous.radio?.[i] : null,dt,base.consistency));
  const continuous = same && dt < 1500;
  const past = continuous ? (previous.history ?? []).filter(p => at-p.at < 1200).slice(-15) : [];
  const finish = (fix, values, rawWeight, trust, radioShift) => {
    const history = [...past, {at,x:fix.x,y:fix.y,m:median}];
    // One ordinary sweep may interrupt a series of jumps. It still gets
    // its ordinary solution. Retry once, only while the other ranges agree.
    const recent = continuous && !fix.guard && previous.guard;
    const retry = recent?.m && median.every((v,i) =>
      i === recent.omit || Math.abs(v-recent.m[i]) <= .10) ? recent : undefined;
    const quality = base.localBias ? {
      geometryAdjusted:base.geometryAdjusted, localBias:base.localBias, innovation:base.innovation
    } : {};
    // A small aggregate error can hide a single radius well outside 20 cm.
    const maxResidual = Math.max(...fix.residuals.map(Math.abs));
    const approximate = base.localBias != null || fix.excludedAnchor != null || maxResidual > .20;
    return {...fix, ...quality, maxResidual, approximate, at, stream, layout, values, median, history, retry,
      lastRaw: instant ? raw : null, rawWeight, radio, trust, radioShift};
  };
  if (continuous) {
    const guarded = guardJump(sorted,base,past,at,previous);
    // Keep diagnostics and the four original radii. Radio health continues
    // to update, but doesn't move this relative solution a second time.
    if (guarded) return finish({...base,...guarded},median,0,sorted.map(() => 1),0);
  }
  const pack = (fix, values, rawWeight) => {
    // Multipliers on the normal inverse-variance weights, bounded to [1/9,1].
    // The ordinary fit and original residual checks must succeed first.
    let trust = radio.map(link => link ? 1/(1+8*link.penalty**2) : 1);
    let radioShift = 0;
    if (trust.some(w => w < 1)) {
      const weighted = project(values,trust);
      const point = weighted && limitCorrection(fix,weighted,trust);
      const residuals = point && sorted.map(p => Math.hypot(point.x-p.x,point.y-p.y)-p.r);
      const rms = residuals ? Math.hypot(...residuals) / Math.sqrt(rows.length) : Infinity;
      if (point && rms <= .5) {
        radioShift = Math.hypot(point.x-fix.x, point.y-fix.y);
        fix = {...fix, ...point, residuals, rms, consistency:base.consistency};
      } else trust = sorted.map(() => 1);
    }
    return finish(fix,values,rawWeight,trust,radioShift);
  };
  if (!continuous || (previous.guard && !previous.guard.m)) return pack(base, median, 0);

  // Resume from the last trusted radii. A quarantined range must not
  // contribute raw evidence on the first ordinary sweep after recovery.
  const ref = previous.guard?.m ?? previous.values;
  const lastRaw = previous.guard ? null : previous.lastRaw;
  const change = v => v.map((x,i) => x-ref[i]);
  // The second largest change measures support from at least two anchors.
  // Two consecutive changes of the same sign also support slower movement.
  const delta = instant ? change(raw) : null;
  const sustained = delta && lastRaw ? second(delta.map((v,i) =>
    (lastRaw[i]-ref[i])*v > 0 ? v : 0)) : 0;
  const evidence = ramp(sustained, .025, .065);
  // The median may lag a sudden stop for a second cycle. Don't pull the
  // estimate back if the same two ranges still lead it in the same direction.
  const lead = instant && lastRaw ? second(raw.map((v,i) => {
    const gap = v - median[i], before = lastRaw[i] - previous.median[i];
    return gap * before > 0 ? Math.min(Math.abs(gap), Math.abs(before)) : 0;
  })) : 0;
  const rawWeight = instant ? Math.max(
    .8 * Math.max(ramp(second(delta), .05, .11), evidence),
    previous.rawWeight * ramp(lead, .035, .08)
  ) * ramp(.18 - instant.consistency, 0, .06) : 0;
  const target = rawWeight ? median.map((m,i) => m + rawWeight*(raw[i]-m)) : median;
  const support = second(change(target));
  // An isolated jump cannot open the fast path. Limit its influence, but
  // still let a persistent change through. A real stop must not extrapolate.
  const cap = Math.max(.06, 2.5*support);
  const quiet = 1 - Math.exp(-(at-previous.at)/2000);
  const gain = base.localBias ? quiet : quiet + (1-quiet)*Math.max(ramp(support, .025, .085), evidence);
  const values = ref.map((v,i) => v + gain*Math.min(cap, Math.max(-cap, target[i]-v)));
  const fit = project(values);
  if (!fit) return pack(base, median, 0);

  // Report errors against the displayed, unmodified median circles. Computing
  // them against the smoothed radii would disguise disagreement with the tag.
  const residuals = sorted.map(p => Math.hypot(fit.x-p.x, fit.y-p.y)-p.r);
  const rms = Math.hypot(...residuals) / Math.sqrt(rows.length);
  if (rms > .5) return pack(base, median, 0);
  return pack({...fit, residuals, rms, consistency:base.consistency}, values, rawWeight);
}
