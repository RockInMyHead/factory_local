import type { Warehouse2DPlanElement as Element } from '@/store/warehouseStore';

export type Point = [number, number];
export const EPS = 0.0001;
export const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));
export const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]];
const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const mul = (a: Point, t: number): Point => [a[0] * t, a[1] * t];
const cross = (a: Point, b: Point) => a[0] * b[1] - a[1] * b[0];
const key = (p: Point) => `${Math.round(p[0] * 10000)},${Math.round(p[1] * 10000)}`;
export const isOpening = (e: Pick<Element, 'kind'>) => ['window', 'door', 'technicalExit', 'opening'].includes(e.kind);

export function endpoints(w: Element): [Point, Point] {
  const d: Point = [Math.cos(w.rotation) * w.width / 2, Math.sin(w.rotation) * w.width / 2];
  return [[w.x - d[0], w.z - d[1]], [w.x + d[0], w.z + d[1]]];
}

export function wallFromPoints(w: Element, a: Point, b: Point): Element {
  return { ...w, x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2,
    width: distance(a, b), rotation: Math.atan2(b[1] - a[1], b[0] - a[0]) };
}

export function project(p: Point, a: Point, b: Point) {
  const d = sub(b, a);
  const t = clamp(((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2 || 1), 0, 1);
  const point = add(a, mul(d, t));
  return { point, t, distance: distance(p, point) };
}

export type Snap = { point: Point; kind: 'endpoint' | 'wall' | 'axis' | 'grid'; guides: Point[][] };

export type DrawingAssist = {
  rays: Array<{ from: Point; to: Point; kind: 'projection' | 'parallel' | 'perpendicular' }>;
  projections: Array<{ from: Point; to: Point; distance: number }>;
  angle: number | null;
  angleFrom: number;
  relation: 'parallel' | 'perpendicular' | null;
};

function angleDifference(a: number, b: number) {
  let value = Math.abs(a - b) % Math.PI;
  if (value > Math.PI / 2) value = Math.PI - value;
  return value;
}

/** Visual construction aids shown while a wall is being drawn. */
export function drawingAssist(start: Point, end: Point, walls: Element[], extent: number, tolerance = 0.035): DrawingAssist {
  const dx = end[0] - start[0], dy = end[1] - start[1];
  const length = Math.hypot(dx, dy);
  if (length < EPS) return { rays: [], projections: [], angle: null, angleFrom: 0, relation: null };
  const angle = Math.atan2(dy, dx);
  const rays: DrawingAssist['rays'] = [];
  const projections: DrawingAssist['projections'] = [];
  const allPoints = [...new Map(walls.flatMap(endpoints).map(p => [key(p), p])).values()];

  // Horizontal/vertical projection rays through the cursor and origin.
  for (const p of [start, end]) {
    rays.push({ from: [p[0] - extent, p[1]], to: [p[0] + extent, p[1]], kind: 'projection' });
    rays.push({ from: [p[0], p[1] - extent], to: [p[0], p[1] + extent], kind: 'projection' });
  }
  // Orthogonal distances to existing vertices, like CAD ordinate helpers.
  for (const p of allPoints) {
    const xGap = Math.abs(p[0] - end[0]), yGap = Math.abs(p[1] - end[1]);
    if (xGap < extent * 0.4 && yGap > EPS) projections.push({ from: p, to: [end[0], p[1]], distance: xGap });
    if (yGap < extent * 0.4 && xGap > EPS) projections.push({ from: p, to: [p[0], end[1]], distance: yGap });
  }
  projections.sort((a, b) => a.distance - b.distance);

  let relation: DrawingAssist['relation'] = null;
  let relatedAngle = 0;
  let best = tolerance;
  for (const wall of walls) {
    const parallelGap = angleDifference(angle, wall.rotation);
    const perpendicularGap = Math.abs(parallelGap - Math.PI / 2);
    if (parallelGap < best) { best = parallelGap; relation = 'parallel'; relatedAngle = wall.rotation; }
    if (perpendicularGap < best) { best = perpendicularGap; relation = 'perpendicular'; relatedAngle = wall.rotation; }
  }
  if (relation) {
    const guideAngle = relation === 'parallel' ? relatedAngle : relatedAngle + Math.PI / 2;
    const direction: Point = [Math.cos(guideAngle), Math.sin(guideAngle)];
    rays.push({ from: [start[0] - direction[0] * extent, start[1] - direction[1] * extent], to: [start[0] + direction[0] * extent, start[1] + direction[1] * extent], kind: relation });
  }

  // Use the connected previous wall as the angular baseline when available.
  let baseline = 0;
  let connectedBest = Infinity;
  for (const wall of walls) for (const point of endpoints(wall)) {
    const gap = distance(point, start);
    if (gap < connectedBest && gap < 0.02) {
      connectedBest = gap;
      const [a, b] = endpoints(wall);
      const away = distance(a, start) < distance(b, start) ? b : a;
      baseline = Math.atan2(away[1] - start[1], away[0] - start[0]);
    }
  }
  let displayedAngle = ((angle - baseline) * 180 / Math.PI + 360) % 360;
  if (displayedAngle > 180) displayedAngle = 360 - displayedAngle;
  return { rays, projections: projections.slice(0, 4), angle: displayedAngle, angleFrom: baseline, relation };
}
export function snapPoint(raw: Point, walls: Element[], tolerance: number, start?: Point | null, free = false, ortho = false): Snap {
  if (free) return { point: raw, kind: 'grid', guides: [] };
  let point: Point = [Math.round(raw[0] * 100) / 100, Math.round(raw[1] * 100) / 100];
  let best = tolerance;
  let endpoint: Point | undefined;
  for (const w of walls) for (const p of endpoints(w)) {
    const gap = distance(raw, p);
    if (gap < best) { best = gap; endpoint = p; }
  }
  if (start && distance(raw, start) < best) endpoint = start;
  if (endpoint) return { point: endpoint, kind: 'endpoint', guides: [] };
  for (const w of walls) {
    const projected = project(raw, ...endpoints(w));
    if (projected.distance < best) { best = projected.distance; endpoint = projected.point; }
  }
  if (endpoint && !ortho) return { point: endpoint, kind: 'wall', guides: [] };
  const guides: Point[][] = [];
  if (start) {
    const d = sub(point, start);
    const angle = Math.atan2(d[1], d[0]);
    const angleStep = Math.PI / (ortho ? 2 : 4);
    const aligned = Math.round(angle / angleStep) * angleStep;
    if (ortho || Math.abs(Math.sin(angle - aligned)) * Math.hypot(...d) < tolerance) {
      point = add(start, mul([Math.cos(aligned), Math.sin(aligned)], Math.round(Math.hypot(...d) * 100) / 100));
      guides.push([start, point]);
      return { point, kind: 'axis', guides };
    }
  }
  // Independent alignment guides, with the closest candidate on each axis.
  for (const axis of [0, 1]) {
    let nearest = tolerance * 0.6;
    let anchor: Point | undefined;
    for (const w of walls) for (const p of endpoints(w)) {
      const gap = Math.abs(raw[axis] - p[axis]);
      if (gap < nearest) { nearest = gap; anchor = p; }
    }
    if (anchor) { point[axis] = anchor[axis]; guides.push([anchor, point]); }
  }
  return { point, kind: guides.length ? 'axis' : 'grid', guides };
}

/** Openings are hosted by a wall, never free-standing rectangles. */
export function placeOpening(template: Element, point: Point, elements: Element[], tolerance = Infinity): Element | null {
  let result: Element | null = null;
  let best = tolerance;
  for (const wall of elements.filter(e => e.kind === 'wall')) {
    if (wall.width < template.width + 0.04) continue;
    const p = project(point, ...endpoints(wall));
    if (p.distance >= best) continue;
    const offset = clamp(p.t * wall.width, template.width / 2 + 0.02, wall.width - template.width / 2 - 0.02);
    const overlaps = elements.some(e => isOpening(e) && e.id !== template.id && e.hostWallId === wall.id &&
      Math.abs((e.wallOffset ?? wall.width / 2) - offset) < (e.width + template.width) / 2 + 0.02);
    if (overlaps) continue;
    const [a] = endpoints(wall);
    result = { ...template, x: a[0] + Math.cos(wall.rotation) * offset, z: a[1] + Math.sin(wall.rotation) * offset,
      depth: wall.depth, rotation: wall.rotation, hostWallId: wall.id, wallOffset: offset,
      height: Math.min(template.height ?? 2.1, wall.height ?? 2.7),
      sillHeight: Math.min(template.sillHeight ?? 0, Math.max(0, (wall.height ?? 2.7) - (template.height ?? 2.1))) };
    best = p.distance;
  }
  return result;
}

export function syncOpenings(elements: Element[]): Element[] {
  return elements.flatMap(e => {
    if (e.attachmentSide && e.hostWallId && !isOpening(e)) {
      const wall = elements.find(w => w.id === e.hostWallId && w.kind === 'wall');
      if (!wall) return [{ ...e, hostWallId: undefined, wallOffset: undefined, attachmentSide: undefined }];
      return [attachToFace(e, wall, e.wallOffset ?? wall.width / 2, e.attachmentSide)];
    }
    if (!isOpening(e) || !e.hostWallId) return [e];
    const wall = elements.find(w => w.id === e.hostWallId && w.kind === 'wall');
    if (!wall) return [];
    const width = e.width;
    const offset = clamp(e.wallOffset ?? wall.width / 2, width / 2 + 0.02, wall.width - width / 2 - 0.02);
    const [a] = endpoints(wall);
    const height = Math.min(e.height ?? 2.1, wall.height ?? 2.7);
    return [{ ...e, width, wallOffset: offset, depth: wall.depth, rotation: wall.rotation,
      height, sillHeight: Math.min(e.sillHeight ?? 0, Math.max(0, (wall.height ?? 2.7) - height)),
      x: a[0] + Math.cos(wall.rotation) * offset, z: a[1] + Math.sin(wall.rotation) * offset }];
  });
}

export const canAttachToWall = (kind: Element['kind']) => ['column', 'beam', 'stairs', 'balcony', 'floorOpening'].includes(kind);

function attachToFace(element: Element, wall: Element, offset: number, side: number): Element {
  const [a] = endpoints(wall), along = clamp(offset, 0, wall.width);
  const normal = side * (wall.depth + element.depth) / 2;
  return { ...element, hostWallId: wall.id, wallOffset: along, attachmentSide: side, rotation: wall.rotation,
    x: a[0] + Math.cos(wall.rotation) * along - Math.sin(wall.rotation) * normal,
    z: a[1] + Math.sin(wall.rotation) * along + Math.cos(wall.rotation) * normal };
}

/** Snap the object's edge to a wall face without embedding its footprint. */
export function attachElement(element: Element, raw: Point, elements: Element[], tolerance: number, free = false): Element {
  const detached: Element = { ...element, x: raw[0], z: raw[1], hostWallId: undefined, wallOffset: undefined, attachmentSide: undefined };
  if (free || !canAttachToWall(element.kind)) return detached;
  let best = Infinity;
  let result = detached;
  for (const wall of elements.filter(e => e.kind === 'wall' && e.width > EPS)) {
    const [a, b] = endpoints(wall), hit = project(raw, a, b);
    const normalDistance = (raw[0] - hit.point[0]) * -Math.sin(wall.rotation) + (raw[1] - hit.point[1]) * Math.cos(wall.rotation);
    const faceDistance = (wall.depth + element.depth) / 2;
    if (hit.distance > faceDistance + tolerance) continue;
    const rawAlong = (raw[0] - a[0]) * Math.cos(wall.rotation) + (raw[1] - a[1]) * Math.sin(wall.rotation);
    if (rawAlong < -tolerance || rawAlong > wall.width + tolerance) continue;
    const side = normalDistance < 0 ? -1 : 1;
    let along = hit.t * wall.width;
    for (const candidate of [element.width / 2, wall.width - element.width / 2]) {
      if (candidate >= 0 && candidate <= wall.width && Math.abs(along - candidate) < tolerance) along = candidate;
    }
    const score = Math.abs(Math.abs(normalDistance) - faceDistance);
    if (score < best) { best = score; result = attachToFace(element, wall, along, side); }
  }
  return result;
}

/** Reject impossible edits instead of shrinking openings or stacking them. */
export function validOpenings(elements: Element[]): boolean {
  const openings = elements.filter(isOpening);
  return openings.every(e => {
    const wall = elements.find(w => w.id === e.hostWallId && w.kind === 'wall');
    if (!wall) return false;
    const offset = e.wallOffset ?? wall.width / 2;
    if (e.width + 0.04 > wall.width + EPS || offset - e.width / 2 < 0.02 - EPS || offset + e.width / 2 > wall.width - 0.02 + EPS) return false;
    return !openings.some(other => other.id !== e.id && other.hostWallId === wall.id &&
      Math.abs((other.wallOffset ?? wall.width / 2) - offset) < (e.width + other.width) / 2 + 0.02 - EPS);
  });
}

/** Carry T-junction endpoints along when their host segment changes shape. */
function carryJunctions(before: Element[], changed: Element[]): Element[] {
  const changedWalls = before.filter(w => w.kind === 'wall').flatMap(old => {
    const next = changed.find(w => w.id === old.id)!;
    const [a, b] = endpoints(old), [c, d] = endpoints(next);
    return distance(a, c) > EPS || distance(b, d) > EPS ? [{ old, a, b, c, d }] : [];
  });
  return changed.map(w => {
    if (w.kind !== 'wall' || changedWalls.some(c => c.old.id === w.id)) return w;
    const carry = (p: Point) => {
      for (const host of changedWalls) {
        const projection = project(p, host.a, host.b);
        if (projection.distance < EPS && projection.t > EPS && projection.t < 1 - EPS) {
          return add(host.c, mul(sub(host.d, host.c), projection.t));
        }
      }
      return p;
    };
    const [a, b] = endpoints(w); return wallFromPoints(w, carry(a), carry(b));
  });
}

/** Move one shared endpoint and every wall connected to it. */
export function moveVertex(elements: Element[], from: Point, to: Point): Element[] {
  return syncOpenings(carryJunctions(elements, elements.map(w => {
    if (w.kind !== 'wall') return w;
    const [a, b] = endpoints(w);
    return wallFromPoints(w, distance(a, from) < EPS ? to : a, distance(b, from) < EPS ? to : b);
  })));
}

export function moveWall(elements: Element[], id: string, delta: Point): Element[] {
  const target = elements.find(e => e.id === id)!;
  const [a, b] = endpoints(target);
  const changed = elements.map(w => {
    if (w.kind !== 'wall') return w;
    const shift = (p: Point) => distance(p, a) < EPS || distance(p, b) < EPS ? add(p, delta) : p;
    const [p, q] = endpoints(w); return wallFromPoints(w, shift(p), shift(q));
  });
  return syncOpenings(carryJunctions(elements, changed));
}

function intersection(a: Point, b: Point, c: Point, d: Point): { point: Point; t: number; u: number } | null {
  const r = sub(b, a), s = sub(d, c), denom = cross(r, s);
  if (Math.abs(denom) < EPS) return null;
  const t = cross(sub(c, a), s) / denom, u = cross(sub(c, a), r) / denom;
  return { point: add(a, mul(r, t)), t, u };
}

export const signedArea = (points: Point[]) => points.reduce((sum, p, i) => sum + cross(p, points[(i + 1) % points.length]), 0) / 2;
export function inside(point: Point, polygon: Point[]) {
  let yes = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) yes = !yes;
  }
  return yes;
}

export type PlanRoom = { id: string; wallIds: string[]; points: Point[]; area: number; center: Point; height: number };
/** Planar half-edge traversal: split crossings/T junctions, then find bounded faces. */
export function findRooms(elements: Element[]): PlanRoom[] {
  const walls = elements.filter(w => w.kind === 'wall' && w.width > EPS);
  const splits = walls.map(w => endpoints(w));
  for (let i = 0; i < walls.length; i++) for (let j = i + 1; j < walls.length; j++) {
    const [a, b] = endpoints(walls[i]), [c, d] = endpoints(walls[j]);
    const hit = intersection(a, b, c, d);
    if (hit && hit.t >= -EPS && hit.t <= 1 + EPS && hit.u >= -EPS && hit.u <= 1 + EPS) {
      splits[i].push(hit.point); splits[j].push(hit.point);
    }
    for (const p of [a, b]) if (project(p, c, d).distance < EPS) splits[j].push(p);
    for (const p of [c, d]) if (project(p, a, b).distance < EPS) splits[i].push(p);
  }
  const vertices = new Map<string, Point>();
  const adjacency = new Map<string, Set<string>>();
  const widths = new Map<string, number>();
  const boundaryWalls = new Map<string, Set<string>>();
  walls.forEach((wall, i) => {
    const [a] = endpoints(wall);
    const points = [...new Map(splits[i].map(p => [key(p), p])).values()].sort((p, q) => distance(a, p) - distance(a, q));
    points.forEach(p => { vertices.set(key(p), p); if (!adjacency.has(key(p))) adjacency.set(key(p), new Set()); });
    for (let j = 1; j < points.length; j++) {
      const p = key(points[j - 1]), q = key(points[j]);
      adjacency.get(p)!.add(q); adjacency.get(q)!.add(p);
      widths.set(`${p}|${q}`, wall.depth); widths.set(`${q}|${p}`, wall.depth);
      const ids = boundaryWalls.get(`${p}|${q}`) ?? new Set<string>();
      ids.add(wall.id);
      boundaryWalls.set(`${p}|${q}`, ids);
      boundaryWalls.set(`${q}|${p}`, ids);
    }
  });
  const neighbours = new Map([...adjacency].map(([v, ns]) => {
    const p = vertices.get(v)!;
    return [v, [...ns].sort((a, b) => {
      const pa = vertices.get(a)!, pb = vertices.get(b)!;
      return Math.atan2(pa[1] - p[1], pa[0] - p[0]) - Math.atan2(pb[1] - p[1], pb[0] - p[0]);
    })];
  }));
  const visited = new Set<string>();
  const rooms: PlanRoom[] = [];
  for (const [origin, ns] of neighbours) for (const target of ns) {
    if (visited.has(`${origin}|${target}`)) continue;
    let a = origin, b = target;
    const face: string[] = [];
    for (let guard = 0; guard <= widths.size + 1; guard++) {
      if (visited.has(`${a}|${b}`)) break;
      visited.add(`${a}|${b}`); face.push(a);
      const next = neighbours.get(b)!;
      const c = next[(next.indexOf(a) - 1 + next.length) % next.length];
      a = b; b = c;
      if (a === origin && b === target) break;
    }
    const outline = face.map(v => vertices.get(v)!);
    if (outline.length < 3 || signedArea(outline) < 0.02) continue;
    // Offset each boundary toward the room: net area excludes wall thickness.
    const shifted = outline.map((p, i) => {
      const q = outline[(i + 1) % outline.length];
      const d = sub(q, p), length = Math.hypot(...d) || 1;
      const half = (widths.get(`${face[i]}|${face[(i + 1) % face.length]}`) ?? 0.1) / 2;
      const shift: Point = [-d[1] / length * half, d[0] / length * half];
      return [add(p, shift), add(q, shift)] as [Point, Point];
    });
    const points = shifted.map(([p, q], i) => {
      const previous = shifted[(i + shifted.length - 1) % shifted.length];
      const hit = intersection(...previous, p, q);
      return hit && distance(hit.point, outline[i]) < 5 ? hit.point : p;
    });
    const area = signedArea(points);
    if (area < 0.02) continue;
    let center: Point = [0, 0];
    points.forEach((p, i) => { const q = points[(i + 1) % points.length], f = cross(p, q); center[0] += (p[0] + q[0]) * f; center[1] += (p[1] + q[1]) * f; });
    center = mul(center, 1 / (6 * area));
    if (!inside(center, points)) {
      // Keep labels inside concave rooms too.
      const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
      let best = -1;
      for (let x = 1; x < 20; x++) for (let y = 1; y < 20; y++) {
        const p: Point = [Math.min(...xs) + (Math.max(...xs) - Math.min(...xs)) * x / 20, Math.min(...ys) + (Math.max(...ys) - Math.min(...ys)) * y / 20];
        if (!inside(p, points)) continue;
        const clearance = Math.min(...points.map((a, i) => project(p, a, points[(i + 1) % points.length]).distance));
        if (clearance > best) { best = clearance; center = p; }
      }
    }
    const wallIds = [...new Set(face.flatMap((vertex, index) =>
      [...(boundaryWalls.get(`${vertex}|${face[(index + 1) % face.length]}`) ?? [])],
    ))].sort();
    rooms.push({ id: [...face].sort().join('|'), wallIds, points, area, center, height: walls[0]?.height ?? 2.7 });
  }
  return rooms;
}

/** Miter a corner against its neighbour; T junctions use overlapping square ends. */
export function wallPolygon(wall: Element, walls: Element[]): Point[] {
  const [a, b] = endpoints(wall), d = sub(b, a), len = wall.width || 1;
  const normal: Point = [-d[1] / len, d[0] / len];
  const corner = (p: Point, side: number): Point => {
    const edge = add(p, mul(normal, side * wall.depth / 2));
    const connected = walls.filter(w => w.id !== wall.id && endpoints(w).some(q => distance(q, p) < EPS));
    if (connected.length !== 1) return edge;
    const other = connected[0], [c, e] = endpoints(other);
    const away = distance(c, p) < EPS ? sub(e, c) : sub(c, e);
    const n: Point = [-away[1] / other.width, away[0] / other.width];
    const atStart = distance(a, p) < EPS;
    const otherEdge = add(p, mul(n, (atStart ? -side : side) * other.depth / 2));
    const hit = intersection(edge, add(edge, d), otherEdge, add(otherEdge, away));
    return hit && distance(hit.point, p) < Math.max(wall.depth, other.depth) * 4 ? hit.point : edge;
  };
  return [corner(a, 1), corner(b, 1), corner(b, -1), corner(a, -1)];
}

export type WallSolid = { offset: number; width: number; bottom: number; height: number };
/** Actual wall solids surrounding windows/doors for conversion to 3D. */
export function wallSolids(wall: Element, elements: Element[]): WallSolid[] {
  const height = wall.height ?? 2.7;
  const cuts = elements.filter(e => isOpening(e) && e.hostWallId === wall.id).map(e => ({
    left: clamp((e.wallOffset ?? wall.width / 2) - e.width / 2, 0, wall.width),
    right: clamp((e.wallOffset ?? wall.width / 2) + e.width / 2, 0, wall.width),
    bottom: clamp(e.sillHeight ?? 0, 0, height), top: clamp((e.sillHeight ?? 0) + (e.height ?? 2.1), 0, height),
  }));
  const xs = [...new Set([0, wall.width, ...cuts.flatMap(c => [c.left, c.right])])].sort((a, b) => a - b);
  const ys = [...new Set([0, height, ...cuts.flatMap(c => [c.bottom, c.top])])].sort((a, b) => a - b);
  const solids: WallSolid[] = [];
  for (let i = 1; i < xs.length; i++) for (let j = 1; j < ys.length; j++) {
    const x = (xs[i] + xs[i - 1]) / 2, y = (ys[j] + ys[j - 1]) / 2;
    if (cuts.some(c => x > c.left && x < c.right && y > c.bottom && y < c.top)) continue;
    if (xs[i] - xs[i - 1] > EPS && ys[j] - ys[j - 1] > EPS) solids.push({ offset: x, width: xs[i] - xs[i - 1], bottom: ys[j - 1], height: ys[j] - ys[j - 1] });
  }
  return solids;
}
