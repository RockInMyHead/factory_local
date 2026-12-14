import type { FloorZone, FloorZonePart } from '@/store/warehouseStore';
import { ShapeUtils, Vector2 } from 'three';

type Point = [number, number];
export type ZoneConflict = { points: Point[]; zoneIds: string[] };
const cross = (a: Point, b: Point, p: Point) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
const area = (p: Point[]) => p.reduce((sum, a, i) => { const b = p[(i + 1) % p.length]; return sum + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;
const valid = (p: Point[]) => p.length >= 3 && Math.abs(area(p)) > 0.00001;
const boundsCache = new WeakMap<Point[], FloorZonePart>();
const polygonsCache = new WeakMap<FloorZone, Point[][]>();
const convexCache = new WeakMap<Point[], Point[][]>();
function bounds(points: Point[]) {
  let value = boundsCache.get(points);
  if (!value) { value = polygonPart(points); boundsCache.set(points, value); }
  return value;
}
function boundsOverlap(a: FloorZonePart, b: FloorZonePart) {
  return a.minX < b.maxX - 0.000001 && a.maxX > b.minX + 0.000001 && a.minZ < b.maxZ - 0.000001 && a.maxZ > b.minZ + 0.000001;
}
export function zonePolygons(zone: FloorZone): Point[][] {
  const cached = polygonsCache.get(zone);
  if (cached) return cached;
  const polygons = (zone.parts?.length ? zone.parts : [zone]).map((part) => {
    const points: Point[] = part.points?.length ? part.points : [[part.minX, part.minZ], [part.maxX, part.minZ], [part.maxX, part.maxZ], [part.minX, part.maxZ]];
    return area(points) < 0 ? [...points].reverse() : points;
  });
  polygonsCache.set(zone, polygons);
  return polygons;
}
function convexPieces(polygon: Point[]): Point[][] {
  const cached = convexCache.get(polygon);
  if (cached) return cached;
  if (polygon.every((p, i) => cross(p, polygon[(i + 1) % polygon.length], polygon[(i + 2) % polygon.length]) >= -0.000001)) return [polygon];
  const pieces = ShapeUtils.triangulateShape(polygon.map(([x, z]) => new Vector2(x, z)), []).map((triangle) => {
    const points = triangle.map((i) => polygon[i]);
    return area(points) < 0 ? points.reverse() : points;
  });
  convexCache.set(polygon, pieces);
  return pieces;
}
export function nonOverlappingZoneParts(parts: FloorZonePart[]): FloorZonePart[] {
  const polygons: Point[][] = [];
  for (const part of parts) {
    let pieces = zonePolygons({ ...part, id: '', kind: 'free' }).flatMap(convexPieces);
    for (const previous of polygons) pieces = pieces.flatMap((p) => subtractPolygon(p, previous));
    polygons.push(...pieces.filter(valid));
  }
  return polygons.map(polygonPart);
}
export function polygonCoveredByZones(points: Point[], zones: FloorZone[]): boolean {
  let remaining = convexPieces(area(points) < 0 ? [...points].reverse() : points);
  for (const zone of zones) for (const cutter of zonePolygons(zone).flatMap(convexPieces)) {
    remaining = remaining.flatMap((p) => subtractPolygon(p, cutter));
    if (!remaining.length) return true;
  }
  return !remaining.some(valid);
}
export function replaceZoneArea(zones: FloorZone[], replacement: FloorZone): FloorZone[] {
  const cutters = zonePolygons(replacement).flatMap(convexPieces);
  return [...zones.flatMap((zone) => {
    if (zone.roomId !== replacement.roomId || (zone.floorIndex ?? 0) !== (replacement.floorIndex ?? 0)) return [zone];
    if (!boundsOverlap(zone, replacement)) return [zone];
    const parts = cutters.reduce((remaining, cutter) => remaining.flatMap((p) => subtractPolygon(p, cutter)), zonePolygons(zone).flatMap(convexPieces)).map(polygonPart);
    if (!parts.length) return [];
    return [{ ...zone, points: undefined, parts, minX: Math.min(...parts.map((p) => p.minX)), maxX: Math.max(...parts.map((p) => p.maxX)), minZ: Math.min(...parts.map((p) => p.minZ)), maxZ: Math.max(...parts.map((p) => p.maxZ)) }];
  }), replacement];
}
function clip(points: Point[], a: Point, b: Point, inside: boolean): Point[] {
  const result: Point[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i], q = points[(i + 1) % points.length];
    const dp = cross(a, b, p), dq = cross(a, b, q);
    const keepP = inside ? dp >= 0 : dp <= 0;
    const keepQ = inside ? dq >= 0 : dq <= 0;
    if (keepP) result.push(p);
    if (keepP !== keepQ) {
      const t = dp / (dp - dq);
      result.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return result;
}
export function subtractPolygon(subject: Point[], cutter: Point[]): Point[][] {
  // A disjoint cutter used to split the subject by its infinite edge lines.
  // Repeated room fills then multiplied irrelevant fragments exponentially.
  if (!boundsOverlap(bounds(subject), bounds(cutter))) return [subject];
  const overlap = intersection(subject, cutter);
  if (!valid(overlap)) return [subject];
  if (Math.abs(Math.abs(area(subject)) - Math.abs(area(overlap))) < 0.000001) return [];
  let remaining = subject;
  const pieces: Point[][] = [];
  for (let i = 0; i < cutter.length && valid(remaining); i++) {
    const a = cutter[i], b = cutter[(i + 1) % cutter.length];
    const outside = clip(remaining, a, b, false);
    if (valid(outside)) pieces.push(outside);
    remaining = clip(remaining, a, b, true);
  }
  return pieces;
}
function intersection(a: Point[], b: Point[]): Point[] {
  if (!boundsOverlap(bounds(a), bounds(b))) return [];
  return b.reduce((p, edge, i) => clip(p, edge, b[(i + 1) % b.length], true), a);
}
function convexHull(points: Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (input: Point[]) => {
    const result: Point[] = [];
    for (const p of input) {
      while (result.length > 1 && cross(result[result.length - 2], result[result.length - 1], p) <= 0.000001) result.pop();
      result.push(p);
    }
    return result;
  };
  return [...half(sorted).slice(0, -1), ...half([...sorted].reverse()).slice(0, -1)];
}
function mergeConflictCells(cells: ZoneConflict[]): ZoneConflict[] {
  const result = [...cells];
  for (let i = 0; i < result.length; i++) {
    for (let j = i + 1; j < result.length; j++) {
      if ([...result[i].zoneIds].sort().join('|') !== [...result[j].zoneIds].sort().join('|')) continue;
      const hull = convexHull([...result[i].points, ...result[j].points]);
      // Only remove internal seams; never fill gaps or concave corners.
      if (Math.abs(Math.abs(area(hull)) - Math.abs(area(result[i].points)) - Math.abs(area(result[j].points))) > 0.00001) continue;
      result[i] = { ...result[i], points: hull };
      result.splice(j, 1);
      i = -1;
      break;
    }
  }
  return result;
}
export function findZoneConflicts(zones: FloorZone[]): ZoneConflict[] {
  // Do not build a planar subdivision for zones that cannot conflict.
  const candidates = zones.filter((zone) => zones.some((other) => other.id !== zone.id && other.kind !== zone.kind && boundsOverlap(zone, other)));
  if (candidates.length < 2) return [];
  const kinds = new Map(candidates.map((z) => [z.id, z.kind]));
  let cells: ZoneConflict[] = [];
  for (const zone of candidates) for (const polygon of zonePolygons(zone).flatMap(convexPieces)) {
    let uncovered = [polygon];
    const next: ZoneConflict[] = [];
    for (const cell of cells) {
      const overlap = intersection(cell.points, polygon);
      if (!valid(overlap)) { next.push(cell); continue; }
      next.push(...subtractPolygon(cell.points, polygon).map((points) => ({ points, zoneIds: cell.zoneIds })));
      next.push({ points: overlap, zoneIds: [...new Set([...cell.zoneIds, zone.id])] });
      uncovered = uncovered.flatMap((points) => subtractPolygon(points, cell.points));
    }
    cells = [...next, ...uncovered.filter(valid).map((points) => ({ points, zoneIds: [zone.id] }))];
  }
  return mergeConflictCells(cells.filter((cell) => new Set(cell.zoneIds.map((id) => kinds.get(id))).size > 1));
}
export function polygonPart(points: Point[]): FloorZonePart {
  return { points, minX: Math.min(...points.map((p) => p[0])), maxX: Math.max(...points.map((p) => p[0])), minZ: Math.min(...points.map((p) => p[1])), maxZ: Math.max(...points.map((p) => p[1])) };
}
export function resolveZoneConflict(zones: FloorZone[], conflict: ZoneConflict, winnerId: string): FloorZone[] {
  if (!conflict.zoneIds.includes(winnerId)) return zones;
  const key = (c: ZoneConflict) => [...c.zoneIds].sort().join('|');
  const onEdge = (p: Point, a: Point, b: Point) => Math.abs(cross(a, b, p)) < 0.000001 &&
    p[0] >= Math.min(a[0], b[0]) - 0.000001 && p[0] <= Math.max(a[0], b[0]) + 0.000001 &&
    p[1] >= Math.min(a[1], b[1]) - 0.000001 && p[1] <= Math.max(a[1], b[1]) + 0.000001;
  const touches = (a: Point[], b: Point[]) => a.some((p) => b.some((q, i) => onEdge(p, q, b[(i + 1) % b.length]))) || b.some((p) => a.some((q, i) => onEdge(p, q, a[(i + 1) % a.length])));
  const connected = [conflict];
  const remaining = findZoneConflicts(zones).filter((c) => key(c) === key(conflict));
  for (let i = 0; i < connected.length; i++) {
    for (let j = remaining.length - 1; j >= 0; j--) {
      if (touches(connected[i].points, remaining[j].points)) connected.push(...remaining.splice(j, 1));
    }
  }
  return zones.flatMap((zone) => {
    if (zone.id === winnerId || !conflict.zoneIds.includes(zone.id)) return [zone];
    const parts = connected.reduce((polygons, cell) => polygons.flatMap((polygon) => subtractPolygon(polygon, cell.points)), zonePolygons(zone).flatMap(convexPieces)).map(polygonPart);
    if (!parts.length) return [];
    return [{ ...zone, parts, points: undefined, minX: Math.min(...parts.map((p) => p.minX)), maxX: Math.max(...parts.map((p) => p.maxX)), minZ: Math.min(...parts.map((p) => p.minZ)), maxZ: Math.max(...parts.map((p) => p.maxZ)) }];
  });
}
