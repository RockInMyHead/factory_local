import { describe, expect, it } from 'vitest';
import { useWarehouseStore, type FloorZone } from '@/store/warehouseStore';
import { findZoneConflicts, nonOverlappingZoneParts, polygonCoveredByZones, replaceZoneArea, resolveZoneConflict, subtractPolygon, zonePolygons } from './zoneOverlap';
const zone = (id: string, kind: FloorZone['kind'], minX: number, maxX: number): FloorZone => ({ id, kind, minX, maxX, minZ: 0, maxZ: 4 });
const area = (z: FloorZone) => zonePolygons(z).reduce((sum, p) => sum + Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2, 0);
describe('zone conflict resolution', () => {
  it('does not fragment disjoint polygons even when their bounding boxes overlap', () => {
    const subject: [number, number][] = [[0, 0], [10, 0], [0, 10]];
    const cutter: [number, number][] = [[8, 8], [9, 8], [8, 9]];
    expect(subtractPolygon(subject, cutter)).toEqual([subject]);
    expect(subtractPolygon(subject, cutter)[0]).toBe(subject);
  });
  it('keeps geometry bounded across 100 room repaints with 300 unrelated zones', () => {
    const unrelated = Array.from({ length: 300 }, (_, i) => zone(`remote-${i}`, 'storage', 100 + i * 10, 104 + i * 10));
    let zones = [zone('passage', 'free', 0, 8), ...unrelated];
    const start = performance.now();
    for (let i = 0; i < 100; i++) {
      zones = replaceZoneArea(zones, zone(`fill-${i}`, i % 2 ? 'receiving' : 'packing', 2, 6));
      expect(findZoneConflicts(zones)).toEqual([]);
    }
    expect(zones).toHaveLength(302);
    expect(zones.reduce((sum, z) => sum + (z.parts?.length ?? 1), 0)).toBeLessThan(310);
    expect(zones.find((z) => z.id === 'remote-0')).toBe(unrelated[0]);
    expect(performance.now() - start).toBeLessThan(5000);
  });
  it('repaints a passage as receiving without overlap and preserves the outside', () => {
    const passage = zone('a', 'free', 0, 8);
    const receiving = zone('b', 'receiving', 2, 6);
    const result = replaceZoneArea([passage], receiving);
    expect(area(result.find((z) => z.id === 'a')!)).toBeCloseTo(16);
    expect(area(result.find((z) => z.id === 'b')!)).toBeCloseTo(16);
    expect(findZoneConflicts(result)).toEqual([]);
    expect(polygonCoveredByZones(zonePolygons(receiving)[0], result.filter((z) => z.kind === 'receiving'))).toBe(true);
  });
  it('does not stack repeated polygon fills and recognizes a filled room', () => {
    const a = zone('a', 'storage', 0, 4);
    const points = zonePolygons(a)[0];
    const parts = nonOverlappingZoneParts([a, { ...a, points }]);
    expect(area({ ...a, parts })).toBeCloseTo(16);
    expect(polygonCoveredByZones(points, [a])).toBe(true);
    expect(polygonCoveredByZones(points, [zone('b', 'packing', 0, 2)])).toBe(false);
  });
  it('supports concave contours without filling their empty corners', () => {
    const a = { ...zone('a', 'storage', 0, 4), points: [[0, 0], [4, 0], [4, 1], [1, 1], [1, 4], [0, 4]] as [number, number][] };
    expect(findZoneConflicts([a, { ...zone('b', 'packing', 2, 3), minZ: 2, maxZ: 3 }])).toEqual([]);
    useWarehouseStore.getState().resetWarehouse();
    useWarehouseStore.setState({ floorZones: [a] });
    useWarehouseStore.getState().resizeFloorZone('a', { points: a.points });
    const snapshot = useWarehouseStore.getState().floorZones[0];
    expect(snapshot.points).toHaveLength(6);
  });
  it('merges adjacent internal parts into one selectable overlap', () => {
    const a = zone('a', 'storage', 0, 6);
    a.parts = [zone('p1', 'storage', 0, 2), zone('p2', 'storage', 2, 4), zone('p3', 'storage', 4, 6)];
    const zones = [a, zone('b', 'packing', 0, 6)];
    const conflicts = findZoneConflicts(zones);
    expect(conflicts).toHaveLength(1);
    expect(findZoneConflicts(resolveZoneConflict(zones, conflicts[0], 'b'))).toEqual([]);
  });
  it('only removes overlap from the losing zone', () => {
    const zones = [zone('a', 'storage', 0, 4), zone('b', 'packing', 2, 6)];
    const conflicts = findZoneConflicts(zones);
    expect(conflicts).toHaveLength(1);
    const result = resolveZoneConflict(zones, conflicts[0], 'b');
    expect(area(result.find((z) => z.id === 'a')!)).toBeCloseTo(8);
    expect(area(result.find((z) => z.id === 'b')!)).toBeCloseTo(16);
    expect(findZoneConflicts(result)).toHaveLength(0);
  });
  it('offers all three zones in a triple intersection', () => {
    const zones = [zone('a', 'storage', 0, 4), zone('b', 'packing', 2, 6), zone('c', 'loading', 3, 5)];
    const triple = findZoneConflicts(zones).find((c) => c.zoneIds.length === 3)!;
    expect(triple.zoneIds).toEqual(['a', 'b', 'c']);
    const result = resolveZoneConflict(zones, triple, 'c');
    expect(findZoneConflicts(result).some((c) => c.zoneIds.length === 3)).toBe(false);
    expect(area(result.find((z) => z.id === 'c')!)).toBeCloseTo(8);
  });
  it('does not flag touching or matching zones', () => {
    expect(findZoneConflicts([zone('a', 'storage', 0, 4), zone('b', 'packing', 4, 6)])).toEqual([]);
    expect(findZoneConflicts([zone('a', 'storage', 0, 4), zone('b', 'storage', 2, 6)])).toEqual([]);
  });
  it('supports rotated polygon boundaries', () => {
    const diamond: FloorZone = { ...zone('b', 'packing', 0, 4), points: [[2, -1], [5, 2], [2, 5], [-1, 2]] };
    const zones = [zone('a', 'storage', 0, 4), diamond];
    let result = zones;
    for (const conflict of findZoneConflicts(zones)) result = resolveZoneConflict(result, conflict, 'b');
    expect(findZoneConflicts(result)).toEqual([]);
    expect(area(result.find((z) => z.id === 'b')!)).toBeCloseTo(18);
  });
  it('can undo the choice', () => {
    useWarehouseStore.getState().resetWarehouse();
    const zones = [zone('a', 'storage', 0, 4), zone('b', 'packing', 2, 6)];
    useWarehouseStore.setState({ floorZones: zones });
    useWarehouseStore.getState().resolveFloorZoneOverlap(findZoneConflicts(zones)[0], 'a');
    expect(findZoneConflicts(useWarehouseStore.getState().floorZones)).toEqual([]);
    useWarehouseStore.getState().undoLastChange();
    expect(useWarehouseStore.getState().floorZones).toEqual(zones);
  });
});
