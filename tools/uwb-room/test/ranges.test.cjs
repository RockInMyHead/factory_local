'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
require('../web/geometry.js');
const {solveRanges} = globalThis.Geo;
const rect = [[0, 0], [4, 0], [4, 3], [0, 3]];
const ranges = (px = 1.6, py = 1.2, anchors = rect) =>
  anchors.map(([x, y], i) => ({id: i + 21, x, y, r: Math.hypot(x - px, y - py)}));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + ' != ' + b);

test('pure exported estimator works standalone inside, outside and at an anchor', () => {
  const solve = vm.runInNewContext('(' + solveRanges.toString() + ')');
  for (const [x, y] of [[1.6, 1.2], [0, 0], [-4, 2]]) {
    const data = ranges(x, y).map(({x, y, r}) => Object.freeze({x, y, r}));
    const p = solve(Object.freeze(data));
    near(p.x, x); near(p.y, y);
    near(p.rms, 0); near(p.consistency, 0);
    assert.ok(p.gdop > 0 && Number.isFinite(p.gdop));
    p.residuals.forEach(r => near(r, 0));
  }
  near(solve(ranges(0, 0, [[-1,-1], [1,-1], [1,1], [-1,1]])).gdop, 1);
});

test('unknown common height cancels, known differing heights retain planar coordinates', () => {
  const rows = ranges(1.6, 1.2, [...rect, [2, 4], [-1, 0.1]]);
  const slant = rows.map(o => ({...o, r: Math.hypot(o.r, 0.95)}));
  const p = solveRanges(slant);
  near(p.x, 1.6); near(p.y, 1.2); near(p.consistency, 0);
  assert.ok(p.rms > 0.1);
  slant.forEach((v, i) => near(p.residuals[i], rows[i].r - v.r));
  near(p.rms, Math.hypot(...p.residuals) / Math.sqrt(rows.length));
  const q = solveRanges(rows.map((o, i) => ({...o, m: Math.hypot(o.r, i * 0.7)})));
  near(q.x, 1.6); near(q.y, 1.2); near(q.rms, 0);
});

test('weights use the slant range when supplied, with no anchor-specific constants', () => {
  const input = ranges();
  input[0].r += 0.1;
  const plain = solveRanges(input);
  const weighted = solveRanges(input.map((o, i) => ({...o, m: Math.hypot(o.r, i ? 1 : 6)})));
  near(plain.x, 1.6287201817493375); near(plain.y, 1.2419159409314648);
  near(weighted.x, 1.6131631249044491); near(weighted.y, 1.2190134026397588);
  near(plain.consistency, 0.0398905165815);
});

test('order, relabelling and translation do not change the estimate or residual signs', () => {
  const data = ranges();
  data[2].r += 0.1;
  data[0].r -= 0.04;
  const exp = solveRanges(data);
  for (const order of [[3,2,1,0], [1,0,3,2], [2,3,0,1]]) {
    const input = order.map((k, i) =>
      ({id: 55 + i, x: data[k].x + 1e6, y: data[k].y - 2e6, r: data[k].r}));
    const p = solveRanges(input);
    near(p.x - 1e6, exp.x); near(p.y + 2e6, exp.y);
    near(p.rms, exp.rms); near(p.consistency, exp.consistency);
    order.forEach((k, i) => near(p.residuals[i], exp.residuals[k]));
  }
});

test('reject incomplete, duplicate, malformed and poorly conditioned sets', () => {
  const data = ranges();
  const change = fields => [{...data[0], ...fields}, ...data.slice(1)];
  for (const value of [
    null, {}, [], data.slice(0, 3), [null, ...data], new Array(4),
    change({id: 22}), change({x: 4, y: 3}), change({r: -1}), change({r: '2'}),
    change({y: Infinity}), change({x: NaN}), change({m: '4'}), change({m: null}),
    change({m: NaN}), change({m: 1.95}), change({m: -1}), change({r: Number.MAX_VALUE}),
    ranges(2, 1, [[0,0],[1,1],[2,2],[3,3]]),
    ranges(2, 1, [[0,0],[1,0],[2,1e-6],[3,0]])
  ]) assert.equal(solveRanges(value), null);
});

test('reject a bad range on any one anchor and large common projected errors', () => {
  for (let i = 0; i < 4; i++) {
    const frame = ranges();
    frame[i].r += 0.5;
    assert.equal(solveRanges(frame), null);
  }
  // All four equations agree algebraically, but every circle misses by 51 cm.
  const out = ranges(2, 1.5).map(o => ({...o, r: o.r + 0.51}));
  assert.equal(solveRanges(out), null);
  assert.ok(solveRanges(ranges()));
});
