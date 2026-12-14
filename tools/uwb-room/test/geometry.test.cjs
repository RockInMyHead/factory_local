'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
require('../web/geometry.js');
const {solve, layoutFromSides} = globalThis.Geo;

const dist = ([x, y], [u, v]) => Math.hypot(x-u, y-v);
const near = (x, y, eps = 1e-8) => assert.ok(Math.abs(x - y) < eps, x + ' != ' + y);
const anchors = [[0, 0], [5, 0], [4, 3], [0, 4]];
const ranges = (p, xy = anchors) =>
  xy.map(([x, y], i) => ({id: i+21, x, y, r: dist(p, [x, y])}));
function sides(xy) {
  const result = {};
  for (let i=0; i<4; i++) for (let j=i+1; j<4; j++)
    result[(21+i)+'-'+(21+j)] = dist(xy[i], xy[j]);
  return result;
}

test('exact positions inside/outside triangle and at a station', () => {
  for (const p of [[1.234, 2.678], [-2, 4], [0, 0]]) {
    for (const n of [3, 4]) {
      const {x, y, rms, residuals, gdop} = solve(ranges(p).slice(0, n));
      near(x, p[0]); near(y, p[1]); near(rms, 0);
      assert.equal(residuals.length, n);
      assert.ok(gdop > 0 && Number.isFinite(gdop));
    }
  }
});

test('symmetric square GDOP, offsets and scale', () => {
  const xy = [[-1,-1], [1,-1], [1,1], [-1,1]];
  near(solve(ranges([0,0], xy)).gdop, 1);
  for (const scale of [0.01, 1, 2000]) {
    const map = ([x,y]) => [1e5 + scale*x, -2e5 + scale*y];
    const p = map([0.3,0.2]);
    const sol = solve(ranges(p, xy.map(map)));
    near(sol.x, p[0]); near(sol.y, p[1]);
  }
});

test('inconsistent ranges fit the geometric distances, residual order and sign', () => {
  const rows = ranges([2.4,1.8]);
  rows[2].r += 0.21;
  rows[0].r -= 0.08;
  const {x,y,residuals,rms} = solve(rows);
  let cost=0, gx=0, gy=0;
  rows.forEach((a,i) => {
    const d = dist([a.x,a.y], [x,y]);
    near(residuals[i], d-a.r);
    gx += (d-a.r)*(x-a.x)/d;
    gy += (d-a.r)*(y-a.y)/d;
    cost += (d-a.r)**2;
  });
  near(rms, Math.sqrt(cost/rows.length));
  assert.ok(rms > 0.01 && rms < 0.12);
  near(gx, 0); near(gy, 0);
});

test('invalid inputs and poor geometry are rejected', () => {
  const rows = ranges([1,1]);
  for (const input of [null, [], rows.slice(0,2), [...rows, null],
      [...rows, {x: 1, y: 1, r: -1}], [...rows, {x: 1, y: 1, r: NaN}],
      ranges([2,1], [[0,0],[1,1],[2,2]]), ranges([3,5], [[1,1],[1,1],[1,1]]),
      ranges([1,3], [[0,1e-7],[1,0],[2,0],[3,0]])]) {
    assert.equal(solve(input), null);
  }
  for (const sidesInput of [null, {}, {'21-22': 1}, {...sides(anchors), '21-22':0},
      {...sides(anchors), '21-23': NaN}, sides([[0,0],[1,0],[2,0],[3,0]])])
    assert.equal(layoutFromSides(sidesInput), null);
});

test('all six distances rebuild convex and concave layouts on either side of baseline', () => {
  for (const xy of [anchors, [[0,0],[2.5,0],[1,2.4],[2,-3]],
      [[0,0],[0.2,0],[5,4],[1.3,2.1]], [[0,0],[5,0],[4,2],[3,1]],
      [[0,0],[3,0],[1,0],[2,1.2]], [[0,0],[3,0],[0,4],[3,4]]]) {
    const {points,rms,maxError} = layoutFromSides(sides(xy));
    near(rms,0); near(maxError,0);
    xy.forEach(([x,y],i) => { near(points[21+i].x,x); near(points[21+i].y,y); });
  }
});

test('six perturbed distances fit jointly, expose RMS and max error', () => {
  const d = sides(anchors);
  d['22-24'] += 0.04;
  const {points,rms,maxError} = layoutFromSides(d);
  const achieved = sides(Object.values(points).map(p=>[p.x,p.y]));
  const errors = Object.keys(d).map(key=>achieved[key]-d[key]);
  assert.ok(rms>0 && rms<0.015);
  near(rms, Math.sqrt(errors.reduce((s,e)=>s+e*e,0)/6));
  near(maxError, Math.max(...errors.map(Math.abs)));
});
