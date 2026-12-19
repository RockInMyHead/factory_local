'use strict';
// Offline comparison on a recorded return-to-start walk. Times are relative
// to the start of the test. The tag's existing median field d is used by
// both solvers. No smoothing across packets, interpolation, or service calls.
const assert = require('node:assert/strict');
const {anchorLayout} = require('./bench-fix.cjs');
require('../uwb-room/web/geometry.js');
const {solve, solveRanges} = globalThis.Geo;
const {solveRanges: onPlan} = require('../../src/lib/uwb/rangeFit.ts');
const anchors = anchorLayout(require('./uwb.example.json'));
const ids = [21, 22, 23, 24];
// Only relative ms, anchor ID and filtered metres from the Wi-Fi recording.
const t0 = 0;
const samples = require('./fixtures/return.json')
  .map(([t,id,d]) => ({t,id,d}))
  .sort((a, b) => a.t - b.t);
const frames = [], gaps = [];
for (const [i, s] of samples.entries()) {
  if (i && s.t - samples[i-1].t > 1500) gaps.push(s.t - samples[i-1].t);
  let frame = frames.at(-1);
  if (!frame || s.t - frame.t > 155 || frame.byId.has(s.id)) {
    frame = {t: s.t, byId: new Map()};
    frames.push(frame);
  }
  frame.byId.set(s.id, s);
}
const full = frames.filter(f => f.byId.size === ids.length).map(f => ({
  sec: (f.t - t0) / 1000,
  rows: ids.map(id => ({id, x: anchors[id].x, y: anchors[id].z, r: f.byId.get(id).d}))
}));
function median(values) {
  const sorted = values.slice().sort((a,b) => a-b);
  return (sorted[Math.floor((values.length-1)/2)] + sorted[Math.floor(values.length/2)]) / 2;
}
const distance = (a,b) => Math.hypot(a.x - b.x, a.y - b.y);
const rounded = value => Math.round(value * 10000) / 10000;
function compare(estimator) {
  const fixes = full.map(f => ({sec: f.sec, fix: estimator(f.rows)}));
  const accepted = fixes.filter(p => p.fix);
  const window = (start, end) => {
    const data = accepted.filter(p => p.sec >= start && p.sec < end).map(p => p.fix);
    assert.ok(data.length, 'Empty comparison window ' + start + '..' + end);
    const x = median(data.map(p => p.x)), y = median(data.map(p => p.y));
    const radial = data.map(p => distance(p, {x,y})).sort((a,b) => a-b);
    return {x, y, count: data.length, p95: radial[Math.round(0.95 * (data.length-1))]};
  };
  // The user confirmed the two stationary windows represent the same place.
  // This measures repeatability, not absolute position accuracy.
  const start = window(0, 43.75), finish = window(79, 109);
  let jump = 0;
  for (let i=1; i<fixes.length; i++) {
    const prev = fixes[i-1], cur = fixes[i];
    if (cur.sec - prev.sec <= 1.5 && prev.fix && cur.fix)
      jump = Math.max(jump, distance(prev.fix, cur.fix));
  }
  const describe = w => ({n: w.count, x_m: rounded(w.x), z_m: rounded(w.y), p95_m: rounded(w.p95)});
  return {
    accepted: accepted.length, start: describe(start), finish: describe(finish),
    closure_m: rounded(distance(start, finish)), max_step_under_1_5s_m: rounded(jump),
    max_consistency_m: estimator === solveRanges
      ? rounded(Math.max(...accepted.map(p => p.fix.consistency))) : undefined
  };
}
const original = compare(solve), weighted = compare(solveRanges);
// Both clients should agree even with the warehouse map's translated origin
// and opposite vertical axis. The replay has no known height differences.
for (const {rows} of full) {
  const map = onPlan(rows.map(row=>({...row, x:row.x+.75, y:5.461-row.y, m:row.r})));
  const local = solveRanges(rows);
  assert.ok(local && map && Math.hypot(map.x-.75-local.x,5.461-map.y-local.y) < 1e-8);
}
console.log(JSON.stringify({
  frames: frames.length, complete: full.length, partial: frames.length - full.length,
  gaps_ms: gaps, original, weighted
}, null, 2));
assert.equal(full.length, 86);
assert.equal(original.accepted, full.length);
assert.equal(weighted.accepted, full.length);
assert.ok(weighted.closure_m < 0.20 && weighted.closure_m < original.closure_m);
assert.ok(weighted.max_step_under_1_5s_m < original.max_step_under_1_5s_m);
assert.ok(weighted.start.p95_m < original.start.p95_m && weighted.finish.p95_m < original.finish.p95_m);
