import { expect, it } from 'vitest';
import { extendFloorToPoints } from './autoFloorBounds';
const floor = { width: 20, depth: 20, centerX: 0, centerZ: 0 };
it('extends only the overflowing edge without moving existing coordinates', () => {
  expect(extendFloorToPoints(floor, [[14.2, 0]])).toEqual({ width: 25, depth: 20, centerX: 2.5, centerZ: 0 });
});
it('covers all directions and does not shrink after objects move back', () => {
  const expanded = extendFloorToPoints(floor, [[-14.2, -12.4], [13.1, 16.7]]);
  expect(expanded).toEqual({ width: 29, depth: 30, centerX: -0.5, centerZ: 2 });
  expect(extendFloorToPoints(expanded, [[0, 0]])).toBe(expanded);
});
it('ignores invalid geometry and avoids changes within the floor', () => {
  expect(extendFloorToPoints(floor, [[NaN, Infinity], [1, 2]])).toBe(floor);
});
