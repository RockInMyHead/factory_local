import { describe, expect, it } from 'vitest';
import type { Warehouse2DPlanElement as Element } from '@/store/warehouseStore';
import { attachElement, drawingAssist, endpoints, findRooms, moveVertex, moveWall, placeOpening, snapPoint, syncOpenings, validOpenings, wallFromPoints, wallPolygon, wallSolids, type Point } from './plannerGeometry';

const wall = (id: string, a: Point, b: Point, depth = 0.2) => wallFromPoints({ id, kind: 'wall', label: id, width: 1, depth, height: 2.7, x: 0, z: 0, rotation: 0 }, a, b);
const rectangle = () => [wall('a', [0, 0], [6, 0]), wall('b', [6, 0], [6, 4]), wall('c', [6, 4], [0, 4]), wall('d', [0, 4], [0, 0])];
const opening: Element = { id: 'door', kind: 'door', label: 'Дверь', x: 0, z: 0, width: 0.9, depth: 0.2, height: 2.1, rotation: 0 };
describe('architectural planner geometry', () => {
  it('builds projection rays, angle arcs and parallel/perpendicular hints', () => {
    const existing = [wall('horizontal', [0, 0], [5, 0]), wall('vertical', [5, 0], [5, 4])];
    const perpendicular = drawingAssist([0, 0], [0, 3], existing, 20, 0.05);
    expect(perpendicular.rays.filter(r => r.kind === 'projection')).toHaveLength(4);
    expect(perpendicular.relation).toBe('perpendicular');
    expect(perpendicular.angle).toBeCloseTo(90);
    expect(perpendicular.rays.some(r => Math.abs(r.from[1] - r.to[1]) < 0.001)).toBe(true);
    const diagonal = drawingAssist([0, 0], [3, 3], existing, 20, 0.05);
    expect(diagonal.relation).toBeNull();
    expect(diagonal.angle).toBeCloseTo(45);
  });
  it.each(['column', 'beam', 'stairs', 'balcony', 'floorOpening'] as const)('attaches %s flush to either wall face and follows wall edits', kind => {
    const w = wall('host', [0, 0], [8, 0]);
    const object: Element = { ...opening, id: 'object', kind, width: 1.2, depth: 0.6 };
    for (const side of [-1, 1]) {
      const attached = attachElement(object, [3, side * 0.45], [w], 0.15);
      expect(attached.hostWallId).toBe(w.id);
      expect(attached.attachmentSide).toBe(side);
      expect(attached.z).toBeCloseTo(side * 0.4);
      const changed = moveVertex([w, attached], [8, 0], [6, 6]);
      const hosted = changed[1];
      expect(hosted.rotation).toBeCloseTo(Math.PI / 4);
      expect(hosted.x).toBeCloseTo(3 * Math.SQRT1_2 - side * 0.4 * Math.SQRT1_2);
      expect(hosted.z).toBeCloseTo(3 * Math.SQRT1_2 + side * 0.4 * Math.SQRT1_2);
      const resized = syncOpenings([w, { ...attached, depth: 1 }])[1];
      expect(resized.z).toBeCloseTo(side * 0.6);
    }
  });
  it('aligns footprint corners, detaches on Alt/distance and retains objects when the wall is removed', () => {
    const w = wall('host', [0, 0], [5, 0]);
    const object: Element = { ...opening, kind: 'column', width: 0.4, depth: 0.4 };
    const attached = attachElement(object, [0.24, 0.28], [w], 0.1);
    expect(attached.x).toBeCloseTo(0.2);
    expect(attachElement(attached, [2, 3], [w], 0.1).hostWallId).toBeUndefined();
    expect(attachElement(attached, [2, 0.3], [w], 0.1, true).hostWallId).toBeUndefined();
    expect(syncOpenings([attached])).toHaveLength(1);
    expect(syncOpenings([attached])[0].hostWallId).toBeUndefined();
    expect(placeOpening({ ...opening, id: 'new-door' }, [2, 0], [w, { ...attached, wallOffset: 2 }])).not.toBeNull();
  });
  it('computes the net area inside a closed contour, excluding wall thickness', () => {
    const rooms = findRooms(rectangle());
    expect(rooms).toHaveLength(1);
    expect(rooms[0].area).toBeCloseTo(5.8 * 3.8, 6);
    expect(rooms[0].center[0]).toBeCloseTo(3);
    expect(findRooms(rectangle().slice(0, 3))).toHaveLength(0);
  });
  it('finds separate rooms when a partition ends on the middle of two walls', () => {
    const rooms = findRooms([...rectangle(), wall('partition', [3, 0], [3, 4])]);
    expect(rooms).toHaveLength(2);
    rooms.forEach(r => expect(r.area).toBeCloseTo(2.8 * 3.8, 5));
  });
  it('splits crossing partitions into four faces', () => {
    const rooms = findRooms([...rectangle(), wall('p1', [3, 0], [3, 4]), wall('p2', [0, 2], [6, 2])]);
    expect(rooms).toHaveLength(4);
    rooms.forEach(r => expect(r.area).toBeCloseTo(2.8 * 1.8, 5));
  });
  it('supports diagonal wall shapes and mitered corners', () => {
    const walls = [wall('a', [0, 0], [4, 4]), wall('b', [4, 4], [0, 8]), wall('c', [0, 8], [-4, 4]), wall('d', [-4, 4], [0, 0])];
    expect(findRooms(walls)[0].area).toBeCloseTo((Math.sqrt(32) - 0.2) ** 2, 4);
    const a = wallPolygon(walls[0], walls), b = wallPolygon(walls[1], walls);
    expect(a[1][0]).toBeCloseTo(b[0][0], 6);
    expect(a[1][1]).toBeCloseTo(b[0][1], 6);
  });
  it('hosts openings, rejects overlaps and ignores short or distant walls', () => {
    const w = wall('a', [0, 0], [5, 0]);
    const door = placeOpening(opening, [2, 0.02], [w], 0.1)!;
    expect(door.hostWallId).toBe('a'); expect(door.wallOffset).toBeCloseTo(2);
    expect(placeOpening({ ...opening, id: 'other' }, [2, 0], [w, door], 0.1)).toBeNull();
    expect(placeOpening(opening, [2, 1], [w], 0.1)).toBeNull();
    expect(placeOpening(opening, [0.2, 0], [wall('short', [0, 0], [0.5, 0])])).toBeNull();
  });
  it('moves shared vertices and keeps the opening attached after rotation', () => {
    const ws = rectangle(), door = placeOpening(opening, [2, 0], ws)!;
    const moved = moveVertex([...ws, door], [6, 0], [7, 1]);
    expect(endpoints(moved[0])[1]).toEqual([7, 1]);
    expect(endpoints(moved[1])[0][0]).toBeCloseTo(7);
    expect(moved[4].rotation).toBeCloseTo(Math.atan2(1, 7));
    expect(moved[4].wallOffset).toBeCloseTo(2);
  });
  it('preserves T junctions when moving and stretching their host walls', () => {
    const walls = [...rectangle(), wall('partition', [3, 0], [3, 4])];
    const stretched = moveVertex(walls, [6, 0], [8, 0]);
    expect(endpoints(stretched[4])[0]).toEqual([4, 0]);
    expect(findRooms(stretched)).toHaveLength(2);
    const moved = moveWall(walls, 'a', [0, -1]);
    expect(endpoints(moved[4])[0]).toEqual([3, -1]);
    expect(findRooms(moved)).toHaveLength(2);
  });
  it('rejects wall edits that would shrink or overlap existing openings', () => {
    const w = wall('a', [0, 0], [5, 0]);
    const a = placeOpening(opening, [1, 0], [w])!;
    const b = placeOpening({ ...opening, id: 'second' }, [3, 0], [w, a])!;
    expect(validOpenings([w, a, b])).toBe(true);
    const changed = moveVertex([w, a, b], [5, 0], [1.5, 0]);
    expect(changed[1].width).toBe(0.9);
    expect(validOpenings(changed)).toBe(false);
  });
  it('produces real 3D holes below the lintel and above the sill', () => {
    const w = wall('a', [0, 0], [5, 0]);
    const door = placeOpening(opening, [2, 0], [w])!;
    const parts = wallSolids(w, [w, door]);
    const volume = parts.reduce((sum, p) => sum + p.width * p.height * w.depth, 0);
    expect(volume).toBeCloseTo((5 * 2.7 - 0.9 * 2.1) * 0.2, 6);
    const win = placeOpening({ ...opening, kind: 'window', width: 1.2, height: 1.5, sillHeight: 0.85 }, [2, 0], [w])!;
    const winParts = wallSolids(w, [w, win]);
    expect(winParts.some(p => p.offset === 2 && p.bottom === 0 && p.height === 0.85)).toBe(true);
    expect(winParts.reduce((sum, p) => sum + p.width * p.height, 0)).toBeCloseTo(5 * 2.7 - 1.2 * 1.5, 6);
  });
  it('snaps to vertices within a screen-derived tolerance and allows free drawing', () => {
    const walls = rectangle();
    expect(snapPoint([6.05, 0.01], walls, 0.1).point).toEqual([6, 0]);
    expect(snapPoint([6.05, 0.01], walls, 0.1, null, true).point).toEqual([6.05, 0.01]);
    expect(snapPoint([2, 1.9], [], 0.2, [0, 0]).point[0]).toBeCloseTo(snapPoint([2, 1.9], [], 0.2, [0, 0]).point[1]);
  });
});
