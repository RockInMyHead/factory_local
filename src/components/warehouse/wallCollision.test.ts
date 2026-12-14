import { describe, expect, it } from 'vitest';
import { footprintsOverlap, stopBeforeWalls, type FloorFootprint } from './wallCollision';

const wall: FloorFootprint = { center: [0, 0], width: 0.2, depth: 8, rotation: 0 };
const shelf: FloorFootprint = { center: [-3, 0], width: 2, depth: 1, rotation: 0 };

describe('3D wall collision', () => {
  it('slides along a wall when a diagonal drag pushes into it', () => {
    const touching = { ...shelf, center: [-1.12, 0] as [number, number] };
    const moved = stopBeforeWalls(touching, [0, 2], [wall]);
    expect(moved[0]).toBeLessThan(-1.115);
    expect(moved[1]).toBeCloseTo(2);
    expect(footprintsOverlap({ ...shelf, center: moved }, wall)).toBe(false);
  });
  it('stops a fast drag before a thin wall instead of teleporting through it', () => {
    const stopped = stopBeforeWalls(shelf, [3, 0], [wall]);
    expect(stopped[0]).toBeLessThan(-1.1);
    expect(footprintsOverlap({ ...shelf, center: stopped }, wall)).toBe(false);
  });

  it('allows movement along a wall and blocks intersecting placement', () => {
    expect(stopBeforeWalls({ ...shelf, center: [-1.2, 0] }, [-1.2, 3], [wall])).toEqual([-1.2, 3]);
    expect(footprintsOverlap({ ...shelf, center: [0, 0] }, wall)).toBe(true);
  });

  it('lets a shelf move away after starting exactly at wall clearance', () => {
    const touching = { ...shelf, center: [-1.115, 0] as [number, number] };
    expect(stopBeforeWalls(touching, [-4, 0], [wall])).toEqual([-4, 0]);
    expect(stopBeforeWalls(touching, [0, 0], [wall])[0]).toBeCloseTo(-1.115);
  });

  it('also detects angled walls', () => {
    const angled = { ...wall, rotation: Math.PI / 4 };
    const stopped = stopBeforeWalls(shelf, [3, 0], [angled]);
    // Sliding may change both world coordinates, but remains on the
    // original side of the angled wall.
    expect(stopped[0] * Math.cos(angled.rotation) - stopped[1] * Math.sin(angled.rotation)).toBeLessThan(0);
    expect(footprintsOverlap({ ...shelf, center: stopped }, angled)).toBe(false);
  });

  it('lets walls meet face-to-face without a visible safety gap or penetration', () => {
    const moving: FloorFootprint = { center: [-3, 0], width: 2, depth: 0.2, rotation: 0 };
    const neighbour: FloorFootprint = { center: [0, 0], width: 2, depth: 0.2, rotation: 0 };
    const stopped = stopBeforeWalls(moving, [3, 0], [neighbour], true);
    expect(stopped[0]).toBeCloseTo(-2);
    expect(footprintsOverlap({ ...moving, center: stopped }, neighbour, 0)).toBe(false);
    expect(footprintsOverlap({ ...moving, center: [-1.99, 0] }, neighbour, 0)).toBe(true);
  });
});
