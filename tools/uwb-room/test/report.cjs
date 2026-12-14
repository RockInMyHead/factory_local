'use strict';
// Offline comparison with the four fixed laser readings for the bundled demo.
const rows = require('../web/sample.json');
require('../web/geometry.js');
const ids = [21, 22, 23, 24];
const refs = {21:3.338, 22:1.832, 23:1.349, 24:3.491};
const xy = {21:[1.868,0], 22:[.71784,4.71062], 23:[1.82055,4.30774], 24:[0,0]};
const solve = distances => globalThis.Geo.solveRanges(ids.map(id =>
  ({id, x:xy[id][0], y:xy[id][1], r:distances[id], m:distances[id]})));
const laser = solve(refs);
const within = error => Math.abs(error) <= 0.2 + 1e-8;
const cm = value => (value * 100).toFixed(1).replace('.', ',');
function quantile(values, q) {
  const sorted = [...values].sort((a,b) => a-b);
  const i = (sorted.length - 1) * q;
  const a = Math.floor(i), b = Math.ceil(i);
  return sorted[a] + (i-a) * (sorted[b]-sorted[a]);
}

console.log('Демонстрационная запись · неподвижный тэг · 120 с');
console.table(ids.map(id => {
  const ranges = rows.filter(row => row.id === id);
  const errors = ranges.map(row => row.d - refs[id]);
  return {
    'Якорь':id,
    'Замеров':ranges.length,
    'Исходные ±20 см':ranges.filter(row => within(row.raw - refs[id])).length,
    'После фильтра ±20 см':errors.filter(within).length,
    'Медиана ошибки, см':cm(quantile(errors, .5)),
    '95% абс. ошибки, см':cm(quantile(errors.map(Math.abs), .95))
  };
}));

const latest = new Map(), offsets = [];
let coherent = 0;
for (const row of rows) {
  latest.set(row.id, row);
  const cycle = [...latest.values()];
  if (cycle.length !== 4 || cycle.some(item => row.t - item.t > 155)) continue;
  coherent++;
  const p = solve(Object.fromEntries(cycle.map(item => [item.id, item.d])));
  if (p) offsets.push(Math.hypot(p.x-laser.x, p.y-laser.y));
  latest.clear();
}
console.log('Полных циклов с разбросом до 155 мс', coherent);
console.log('Оценок положения после фильтрации', offsets.length);
if (offsets.length) {
  console.log('В пределах 20 см от расчётной лазерной точки', offsets.filter(within).length);
  console.log('Медиана отклонения от неё, см', cm(quantile(offsets, .5)));
  console.log('95-й процентиль отклонения, см', cm(quantile(offsets, .95)));
}
console.log('Положение по лазерным дальностям тоже расчётное. Независимой проверки координат нет.');
