type Point = [number, number];

export interface FloorFootprint {
  center: Point;
  width: number;
  depth: number;
  rotation: number;
}

const CLEARANCE_M = 0.015;
const STOP_GAP_M = 0.005;

function axes(footprint: FloorFootprint): Point[] {
  const cos = Math.cos(footprint.rotation);
  const sin = Math.sin(footprint.rotation);
  return [[cos, -sin], [sin, cos]];
}

function dot(a: Point, b: Point): number {
  return a[0] * b[0] + a[1] * b[1];
}

function radius(footprint: FloorFootprint, axis: Point): number {
  const [widthAxis, depthAxis] = axes(footprint);
  return Math.abs(dot(widthAxis, axis)) * footprint.width / 2
    + Math.abs(dot(depthAxis, axis)) * footprint.depth / 2;
}

export function footprintsOverlap(moving: FloorFootprint, wall: FloorFootprint, clearance = CLEARANCE_M): boolean {
  return [...axes(moving), ...axes(wall)].every((axis) =>
    Math.abs(dot(moving.center, axis) - dot(wall.center, axis))
      < radius(moving, axis) + radius(wall, axis) + clearance,
  );
}

/** Find the closest unoccupied placement to the pointer, including when old data already overlaps. */
export function nearestFreeFootprintCenter(moving: FloorFootprint, obstacles: FloorFootprint[]): Point | null {
  const gap = 0.0001;
  const maxOffset = 4;
  const movingRadius = Math.hypot(moving.width, moving.depth) / 2;
  const nearby = obstacles.filter((obstacle) => Math.hypot(
    obstacle.center[0] - moving.center[0], obstacle.center[1] - moving.center[1],
  ) <= maxOffset + movingRadius + Math.hypot(obstacle.width, obstacle.depth) / 2);
  const queue: Point[] = [moving.center];
  const visited = new Set<string>();
  for (let attempts = 0; queue.length && attempts < 128; attempts += 1) {
    queue.sort((a, b) => Math.hypot(a[0] - moving.center[0], a[1] - moving.center[1]) - Math.hypot(b[0] - moving.center[0], b[1] - moving.center[1]));
    const center = queue.shift()!;
    if (Math.hypot(center[0] - moving.center[0], center[1] - moving.center[1]) > maxOffset) continue;
    const key = `${Math.round(center[0] * 10000)}:${Math.round(center[1] * 10000)}`;
    if (visited.has(key)) continue;
    visited.add(key);
    const candidate = { ...moving, center };
    const collision = nearby.find((obstacle) => footprintsOverlap(candidate, obstacle, 0));
    if (!collision) return center;
    for (const axis of [...axes(candidate), ...axes(collision)]) {
      const reach = radius(candidate, axis) + radius(collision, axis) + gap;
      const current = dot(center, axis);
      const obstacle = dot(collision.center, axis);
      for (const side of [-1, 1]) {
        const shift = obstacle + side * reach - current;
        queue.push([center[0] + axis[0] * shift, center[1] + axis[1] * shift]);
      }
    }
  }
  return null;
}

function firstContact(from: FloorFootprint, to: Point, wall: FloorFootprint, clearance: number): number | null {
  if (footprintsOverlap(from, wall, clearance)) return null; // Let legacy overlapping objects be moved out.
  const movement: Point = [to[0] - from.center[0], to[1] - from.center[1]];
  let entry = 0;
  let exit = 1;
  for (const axis of [...axes(from), ...axes(wall)]) {
    const center = dot(from.center, axis);
    const target = dot(wall.center, axis);
    const combinedRadius = radius(from, axis) + radius(wall, axis) + clearance;
    const speed = dot(movement, axis);
    if (Math.abs(speed) < 1e-10) {
      if (Math.abs(center - target) >= combinedRadius) return null;
      continue;
    }
    const a = (target - combinedRadius - center) / speed;
    const b = (target + combinedRadius - center) / speed;
    entry = Math.max(entry, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
    if (entry > exit) return null;
  }
  // A footprint touching the wall at t=0 is not a collision when the
  // requested movement separates it from the wall. Treating that contact as
  // an entry can pin a dragged shelf to its old position or make it jump back.
  if (entry <= 1e-9) {
    const probe = Math.min(1, 1e-4 / Math.hypot(...movement));
    const justAfterStart: FloorFootprint = {
      ...from,
      center: [from.center[0] + movement[0] * probe, from.center[1] + movement[1] * probe],
    };
    if (!footprintsOverlap(justAfterStart, wall, clearance)) return null;
  }
  return entry <= 1 && exit >= 0 ? entry : null;
}

export function stopBeforeWalls(from: FloorFootprint, to: Point, walls: FloorFootprint[], allowContact = false): Point {
  const clearance = allowContact ? 0 : CLEARANCE_M;
  const stopGap = allowContact ? 0 : STOP_GAP_M;
  const stopped = sweepStop(from, to, walls, clearance, stopGap);
  if (stopped === to) return to;
  // Preserve the tangential part of a diagonal gesture instead of pinning
  // the entire movement at contact. Every slide is swept again for corners.
  const remainder: Point = [to[0] - stopped[0], to[1] - stopped[1]];
  let best = stopped;
  let bestDistance = Math.hypot(to[0] - best[0], to[1] - best[1]);
  const contact = { ...from, center: stopped };
  const expanded = { ...contact, width: from.width + 0.06, depth: from.depth + 0.06 };
  for (const wall of walls) {
    if (!footprintsOverlap(expanded, wall)) continue;
    for (const tangent of axes(wall)) {
      const travel = dot(remainder, tangent);
      const candidate = sweepStop(contact, [stopped[0] + tangent[0] * travel, stopped[1] + tangent[1] * travel], walls, clearance, stopGap);
      const remaining = Math.hypot(to[0] - candidate[0], to[1] - candidate[1]);
      if (remaining < bestDistance - 1e-9) { best = candidate; bestDistance = remaining; }
    }
  }
  return best;
}

function sweepStop(from: FloorFootprint, to: Point, walls: FloorFootprint[], clearance: number, stopGap: number): Point {
  const distance = Math.hypot(to[0] - from.center[0], to[1] - from.center[1]);
  if (distance < 1e-9 || !walls.length) return to;
  let stop = 1;
  for (const wall of walls) {
    const contact = firstContact(from, to, wall, clearance);
    if (contact !== null) stop = Math.min(stop, Math.max(0, contact - stopGap / distance));
  }
  return stop === 1 ? to : [
    from.center[0] + (to[0] - from.center[0]) * stop,
    from.center[1] + (to[1] - from.center[1]) * stop,
  ];
}
