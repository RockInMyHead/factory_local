'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../web/geometry.js');
const demo = require('../web/sample.json');

test('demo contains only numeric measurements and relative time', () => {
  let time = 0;
  for (const row of demo) {
    assert.deepEqual(Object.keys(row).sort(), ['d', 'fp', 'id', 'q', 'raw', 'rx', 't']);
    assert.ok(Object.values(row).every(Number.isFinite));
    assert.ok([21, 22, 23, 24].includes(row.id));
    assert.ok(row.t >= time && row.t <= 120000 && row.d > 0 && row.raw > 0);
    time = row.t;
  }
  assert.ok(time > 119000);
});

test('coherent four-anchor demo frames yield finite filtered positions', () => {
  const xy = {21:[1.868,0], 22:[.71784,4.71062], 23:[1.82055,4.30774], 24:[0,0]};
  const latest = new Map();
  let valid = 0;
  for (const row of demo) {
    latest.set(row.id, row);
    const cycle = [...latest.values()];
    if (cycle.length !== 4 || cycle.some(item => row.t - item.t > 155)) continue;
    const fix = globalThis.Geo.solveRanges(cycle.map(({id, d}) =>
      ({id, x:xy[id][0], y:xy[id][1], r:d, m:d})));
    if (fix) {
      assert.ok([fix.x,fix.y,fix.rms].every(Number.isFinite));
      valid++;
    }
  }
  assert.ok(valid > 50);
});
