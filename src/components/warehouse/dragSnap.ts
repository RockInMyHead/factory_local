import { MIN_ITEM_DIM_M, PALLET_DEPTH_M, PALLET_SLOT_X, normalizeSceneObjectSize, type Box, type Pallet, type Shelf, type WarehouseItem, type WarehouseSceneObject } from '@/store/warehouseStore';
import { stopBeforeWalls, footprintsOverlap, nearestFreeFootprintCenter } from './wallCollision';

type Point = [number, number];
type Axis = 'x' | 'z';
export interface DragAlignmentGuide { from: Point; to: Point; axis: Axis; aligned: boolean; distance: number; kind?: 'grid' | 'spacing'; targetId?: string; direction?: -1 | 1; corner?: boolean; anchorIndex?: number; snapLock?: { key: string; value: number } }
export interface DragSnapResult { position: Point; guides: DragAlignmentGuide[] }

interface DragSnapOptions {
  movingId: string;
  raw: Point;
  width: number;
  depth: number;
  rotation: number;
  roomId?: string;
  floorIndex?: number;
  shelves: Shelf[];
  sceneObjects: WarehouseSceneObject[];
  pallets?: Pallet[];
  boxes?: Box[];
  items?: WarehouseItem[];
  disableSnap?: boolean;
  movementStep?: number;
  snapRadius?: Point;
  previousGuides?: DragAlignmentGuide[];
  from?: Point;
  blockWalls?: boolean;
  wallContact?: boolean;
  allowWallTransfer?: boolean;
}

interface Footprint { center: Point; width: number; depth: number; rotation: number }
interface Peer { id: string; corners: Point[] }
const SNAP_M = 0.26;
const GRID_SNAP_M = 0.24;
const PROJECTION_M = 4;
const TARGET_SWITCH_MARGIN_M = 0.45;
const CORNER_CAPTURE_M = 0.13;
const CORNER_RELEASE_M = 0.22;
const AISLE_GAP_M = 1;
const AISLE_CAPTURE_M = 0.005;
const AISLE_RELEASE_M = 0.008;
const PRECISE_PEER_CAPTURE_M = 0.08;
const PRECISE_AISLE_CAPTURE_M = 0.07;
const PRECISE_AISLE_RELEASE_M = 0.12;
const EQUAL_GAP_CAPTURE_M = 0.12;

function anchors({ center, width, depth, rotation }: Footprint): Point[] {
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const local: Point[] = [
    [0, 0], [-width / 2, -depth / 2], [width / 2, -depth / 2],
    [width / 2, depth / 2], [-width / 2, depth / 2],
    [0, -depth / 2], [width / 2, 0], [0, depth / 2], [-width / 2, 0],
  ];
  return local.map(([x, z]) => [center[0] + x * cos + z * sin, center[1] - x * sin + z * cos]);
}

export function warehouseObstacles(options: DragSnapOptions): (Footprint & { id: string })[] {
  const inScope = (roomId: string | undefined, floorIndex: number | undefined) =>
    (roomId ?? options.roomId) === options.roomId && (floorIndex ?? 0) === (options.floorIndex ?? 0);
  const objects: (Footprint & { id: string })[] = [
    ...options.shelves
      .filter((shelf) => shelf.id !== options.movingId && inScope(shelf.roomId, shelf.floorIndex))
      .map((shelf) => ({ id: shelf.id, center: [shelf.position[0], shelf.position[2]] as Point, width: shelf.width, depth: shelf.depth, rotation: shelf.rotation })),
    ...options.sceneObjects
      .filter((object) => {
        const linkedWallPrefix = options.movingId.startsWith('plan2d:')
          ? options.movingId.slice(0, options.movingId.lastIndexOf(':') + 1) : null;
        return object.id !== options.movingId && !(linkedWallPrefix && object.id.startsWith(linkedWallPrefix))
          && object.kind !== 'floor' && inScope(object.roomId, object.floorIndex);
      })
      .map((object) => {
        const size = normalizeSceneObjectSize(object.kind, object);
        return { id: object.id, center: [object.position[0], object.position[2]] as Point, width: size.sizeW, depth: size.sizeD, rotation: object.rotation };
      }),
    ...(options.pallets ?? [])
      .filter((pallet) => pallet.id !== options.movingId && pallet.groundPosition && inScope(pallet.roomId, pallet.floorIndex))
      .map((pallet) => ({ id: pallet.id, center: pallet.groundPosition! as Point, width: pallet.sizeW ?? PALLET_SLOT_X, depth: pallet.sizeD ?? PALLET_DEPTH_M, rotation: pallet.rotation ?? 0 })),
    ...(options.boxes ?? [])
      .filter((box) => box.id !== options.movingId && box.groundPosition && inScope(box.roomId, box.floorIndex))
      .map((box) => ({ id: box.id, center: box.groundPosition! as Point, width: box.sizeW, depth: box.sizeD, rotation: box.rotation ?? 0 })),
    ...(options.items ?? [])
      .filter((item) => item.id !== options.movingId && item.groundPosition && inScope(item.roomId, item.floorIndex))
      .map((item) => ({ id: item.id, center: item.groundPosition! as Point, width: Math.max(MIN_ITEM_DIM_M, item.sizeW), depth: Math.max(MIN_ITEM_DIM_M, item.sizeD), rotation: item.rotation ?? 0 })),
  ];
  return objects;
}

function nearbyPeers(options: DragSnapOptions, skipSeparating = false): Peer[] {
  return warehouseObstacles(options).filter(peer => {
    if (!skipSeparating || !options.from || Math.hypot(options.raw[0] - options.from[0], options.raw[1] - options.from[1]) < 0.02) return true;
    const footprint = { center: options.from, width: options.width, depth: options.depth, rotation: options.rotation };
    const touching = footprintsOverlap({ ...footprint, width: footprint.width + 0.12, depth: footprint.depth + 0.12 }, peer);
    // An intentional separating/sliding gesture must escape the magnetic
    // alignment zone of the object we just touched.
    return !(touching && !footprintsOverlap({ ...footprint, center: options.raw }, peer));
  }).map((object) => ({ id: object.id, corners: anchors(object) })).filter(({ corners: peer }) =>
    Math.hypot(
      Math.max(0, Math.min(...peer.map((point) => point[0])) - options.raw[0], options.raw[0] - Math.max(...peer.map((point) => point[0]))),
      Math.max(0, Math.min(...peer.map((point) => point[1])) - options.raw[1], options.raw[1] - Math.max(...peer.map((point) => point[1]))),
    ) < 15,
  );
}

function axisAlignment(axis: Axis, moving: Point[], peers: Peer[], raw: Point, movementStep?: number, snapRadius?: Point) {
  const index = axis === 'x' ? 0 : 1;
  const other = 1 - index;
  // The precision step controls free movement, not the pointer's magnetic
  // capture radius. A 1 mm step previously made snapping nearly impossible.
  const preciseDrag = movementStep !== undefined && movementStep <= 0.005;
  const peerSnapDistance = preciseDrag ? snapRadius?.[index] ?? PRECISE_PEER_CAPTURE_M : movementStep ? movementStep * 0.6 : SNAP_M;
  const gridSnapDistance = movementStep ?? GRID_SNAP_M;
  let best: { correction: number; from: Point; to: Point; peer: Point[]; score: number } | null = null;
  for (const { corners: peer } of peers) {
    const movingCross = moving.map(point => point[other]);
    const peerCross = peer.map(point => point[other]);
    const crossGap = Math.max(0, Math.min(...peerCross) - Math.max(...movingCross), Math.min(...movingCross) - Math.max(...peerCross));
    // A rack in a distant row must not steer the current placement.
    if (crossGap > (preciseDrag ? 1.5 : 4)) continue;
    for (const from of peer) for (const to of moving) {
      const correction = from[index] - to[index];
      const separation = Math.abs(from[other] - to[other]);
      if (Math.abs(correction) > peerSnapDistance || separation > (preciseDrag ? 4 : 12)) continue;
      // A deliberate tiny gap must remain possible; magnetic edge contact
      // should not erase the last centimetre before a neighbouring object.
      if (preciseDrag && Math.abs(correction) > 1e-9 && Math.abs(correction) < 0.02) continue;
      const score = Math.abs(correction) + separation * 0.005;
      if (!best || score < best.score) best = { correction, from, to, peer, score };
    }
  }
  if (best) return { value: raw[index] + best.correction, best, gridSnapped: false };
  // Match the visible metre grid to the object's centre OR a footprint edge.
  // Racks and pallets rarely have whole-metre dimensions, so rounding only
  // their centre leaves their corners visibly off the grid.
  const gridMatch = moving
    .map((anchor) => ({ correction: Math.round(anchor[index]) - anchor[index] }))
    .filter(({ correction }) => Math.abs(correction) <= gridSnapDistance)
    .sort((a, b) => Math.abs(a.correction) - Math.abs(b.correction))[0];
  return {
    value: gridMatch ? raw[index] + gridMatch.correction : movementStep ? Math.round(raw[index] / movementStep) * movementStep : raw[index],
    best: null,
    gridSnapped: Boolean(gridMatch),
  };
}

function nearbyProjections(axis: Axis, moving: Point[], peers: Peer[], previous?: DragAlignmentGuide[]): DragAlignmentGuide[] {
  const index = axis === 'x' ? 0 : 1;
  const other = 1 - index;
  const crossCoordinate = moving[0][other];
  const movingCoordinates = moving.slice(1, 5).map((corner) => corner[index]);
  const bestByDirection = new Map<-1 | 1, { from: Point; to: Point; gap: number; targetId: string; direction: -1 | 1; score: number }>();
  for (const { id, corners: peer } of peers) {
    const corners = peer.slice(1, 5);
    for (let edge = 0; edge < 4; edge += 1) {
      const a = corners[edge];
      const b = corners[(edge + 1) % 4];
      const crossDelta = b[other] - a[other];
      if (Math.abs(crossDelta) < 1e-8) continue;
      const t = (crossCoordinate - a[other]) / crossDelta;
      if (t < 0 || t > 1) continue;
      const hit = a[index] + t * (b[index] - a[index]);
      for (const direction of [-1, 1] as const) {
        const movingEdge = direction < 0 ? Math.min(...movingCoordinates) : Math.max(...movingCoordinates);
        const gap = direction * (hit - movingEdge);
        const retained = previous?.some(guide => guide.direction === direction && guide.targetId === id);
        if (gap < -1e-7 || gap > PROJECTION_M + (retained ? 0.2 : 0)) continue;
        const from: Point = axis === 'x' ? [movingEdge, crossCoordinate] : [crossCoordinate, movingEdge];
        const to: Point = axis === 'x' ? [hit, crossCoordinate] : [crossCoordinate, hit];
        const last = previous?.find((guide) => guide.direction === direction);
        const score = gap - (last?.targetId === id ? TARGET_SWITCH_MARGIN_M : 0);
        const best = bestByDirection.get(direction);
        if (!best || score < best.score) bestByDirection.set(direction, { from, to, gap, targetId: id, direction, score });
      }
    }
  }
  return ([-1, 1] as const).flatMap((direction) => {
    const best = bestByDirection.get(direction);
    if (!best) return [];
    return [{
      from: best.from, to: best.to, axis, aligned: false, distance: Math.max(0, best.gap),
      kind: Math.abs(best.gap - AISLE_GAP_M) < 0.015 ? 'spacing' as const : undefined,
      targetId: best.targetId, direction: best.direction,
    }];
  });
}

function aisleSnap(axis: Axis, moving: Point[], peers: Peer[], previous?: DragAlignmentGuide[], movementStep?: number, snapRadius?: Point): number | null {
  const candidates = nearbyProjections(axis, moving, peers, previous)
    .map((guide) => ({ guide, error: Math.abs(guide.distance - AISLE_GAP_M) }))
    .sort((a, b) => a.error - b.error);
  const chosen = candidates[0];
  if (!chosen?.guide.direction) return null;
  const locked = previous?.some((guide) => guide.kind === 'spacing' && guide.targetId === chosen.guide.targetId && guide.direction === chosen.guide.direction);
  const preciseDrag = movementStep !== undefined && movementStep <= 0.005;
  const index = axis === 'x' ? 0 : 1;
  const threshold = preciseDrag
    ? snapRadius ? snapRadius[index] * (locked ? 1.5 : 1) : locked ? PRECISE_AISLE_RELEASE_M : PRECISE_AISLE_CAPTURE_M
    : locked ? AISLE_RELEASE_M : AISLE_CAPTURE_M;
  if (chosen.error > threshold) return null;
  return chosen.guide.direction * (chosen.guide.distance - AISLE_GAP_M);
}

function equalSpacingSnap(axis: Axis, moving: Point[], peers: Peer[], movementStep?: number, snapRadius?: Point): number | null {
  if (movementStep === undefined || movementStep > 0.005) return null;
  const guides = nearbyProjections(axis, moving, peers);
  const before = guides.find((guide) => guide.direction === -1);
  const after = guides.find((guide) => guide.direction === 1);
  if (!before || !after || before.targetId === after.targetId) return null;
  const difference = after.distance - before.distance;
  const threshold = snapRadius ? 2 * snapRadius[axis === 'x' ? 0 : 1] : EQUAL_GAP_CAPTURE_M;
  return Math.abs(difference) <= threshold ? difference / 2 : null;
}

function gridGuide(axis: Axis, moving: Point[], previous?: DragAlignmentGuide, cornerCoordinate?: number, anchorIndex?: number): DragAlignmentGuide {
  const index = axis === 'x' ? 0 : 1;
  const other = 1 - index;
  const candidates = moving.map((anchor) => {
    const coordinate = Math.round(anchor[index]);
    const gap = Math.abs(anchor[index] - coordinate);
    return { coordinate, gap, score: gap - (previous?.from[index] === coordinate ? 0.12 : 0) };
  });
  const best = candidates.reduce((chosen, candidate) => candidate.score < chosen.score ? candidate : chosen);
  const coordinate = cornerCoordinate ?? best.coordinate;
  const distance = Math.min(...moving.map((anchor) => Math.abs(anchor[index] - coordinate)));
  const extent = moving.map((anchor) => anchor[other]);
  const start = Math.min(...extent) - 2.5;
  const end = Math.max(...extent) + 2.5;
  return {
    from: axis === 'x' ? [coordinate, start] : [start, coordinate],
    to: axis === 'x' ? [coordinate, end] : [end, coordinate],
    axis, aligned: cornerCoordinate !== undefined || distance < 0.015, distance, kind: 'grid', corner: cornerCoordinate !== undefined, anchorIndex,
  };
}

function gridCorner(moving: Point[], previousGuides?: DragAlignmentGuide[], movementStep?: number): { anchor: Point; target: Point; anchorIndex: number } | null {
  const previousX = previousGuides?.find((guide) => guide.kind === 'grid' && guide.axis === 'x' && guide.corner);
  const previousZ = previousGuides?.find((guide) => guide.kind === 'grid' && guide.axis === 'z' && guide.corner);
  const previousTarget: Point | null = previousX && previousZ ? [previousX.from[0], previousZ.from[1]] : null;
  const candidates = moving.map((anchor, anchorIndex) => ({
    anchor,
    anchorIndex,
    target: [Math.round(anchor[0]), Math.round(anchor[1])] as Point,
  }));
  const previousAnchorIndex = previousX?.anchorIndex === previousZ?.anchorIndex ? previousX?.anchorIndex : undefined;
  const previousAnchor = previousAnchorIndex === undefined ? null : candidates[previousAnchorIndex];
  const capture = movementStep ? movementStep * 0.6 : CORNER_CAPTURE_M;
  const release = movementStep ? movementStep : CORNER_RELEASE_M;
  const locked = previousTarget && previousAnchor && Math.hypot(previousAnchor.anchor[0] - previousTarget[0], previousAnchor.anchor[1] - previousTarget[1]) <= release
    ? previousAnchor : null;
  if (locked) return { anchor: locked.anchor, target: previousTarget, anchorIndex: locked.anchorIndex };
  const nearest = candidates.reduce((best, candidate) =>
    Math.hypot(candidate.anchor[0] - candidate.target[0], candidate.anchor[1] - candidate.target[1]) <
    Math.hypot(best.anchor[0] - best.target[0], best.anchor[1] - best.target[1]) ? candidate : best,
  );
  return Math.hypot(nearest.anchor[0] - nearest.target[0], nearest.anchor[1] - nearest.target[1]) <= capture ? nearest : null;
}

/** Measure the actual footprint without snapping or changing its position. */
export function projectWarehouseFootprint(options: DragSnapOptions): DragAlignmentGuide[] {
  const peers = nearbyPeers(options);
  const moving = anchors({ center: options.raw, width: options.width, depth: options.depth, rotation: options.rotation });
  return (['x', 'z'] as const).flatMap(axis => {
    const previous = options.previousGuides?.filter(guide => guide.axis === axis && guide.kind !== 'grid');
    const projections = nearbyProjections(axis, moving, peers, previous);
    const grid = gridGuide(axis, moving, options.previousGuides?.find(guide => guide.axis === axis && guide.kind === 'grid'));
    return [...projections, grid];
  });
}

/** One decision per axis, retained until the pointer intentionally leaves it. */
function stableScreenDrag(options: DragSnapOptions): DragSnapResult {
  const obstacles = warehouseObstacles(options);
  const footprint = { center: options.raw, width: options.width, depth: options.depth, rotation: options.rotation };
  const free = (center: Point) => !obstacles.some(peer => footprintsOverlap({ ...footprint, center }, peer, 0));
  const peers = nearbyPeers(options);
  const moving = anchors(footprint);
  type Candidate = { key: string; value: number; guide?: DragAlignmentGuide };
  const selected: (Candidate | undefined)[] = [];
  const desired: Point = [...options.raw];
  const bounds = (points: Point[], index: number) => {
    const values = points.slice(1, 5).map(point => point[index]);
    return [Math.min(...values), points[0][index], Math.max(...values)];
  };
  if (!options.disableSnap) for (const [index, axis] of [[0, 'x'], [1, 'z']] as const) {
    const other = 1 - index;
    const radius = options.snapRadius![index];
    const previous = options.previousGuides?.find(guide => guide.axis === axis && guide.snapLock)?.snapLock;
    const candidates: Candidate[] = [];
    const own = bounds(moving, index);
    const cross = bounds(moving, other);
    for (const peer of peers) {
      const their = bounds(peer.corners, index);
      const peerCross = bounds(peer.corners, other);
      if (Math.max(peerCross[0] - cross[2], cross[0] - peerCross[2]) > 4) continue;
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
        const correction = their[b] - own[a];
        if (Math.abs(correction) > radius * 1.5) continue;
        const closesTinyGap = (a === 2 && b === 0 && correction > 0 || a === 0 && b === 2 && correction < 0)
          && Math.abs(correction) < 0.02;
        if (closesTinyGap && previous?.key !== `edge:${peer.id}:${a}:${b}`) continue;
        const coordinate = their[b];
        const start = Math.min(cross[0], peerCross[0]) - 0.2;
        const end = Math.max(cross[2], peerCross[2]) + 0.2;
        candidates.push({ key: `edge:${peer.id}:${a}:${b}`, value: Math.round((options.raw[index] + correction) * 1e9) / 1e9, guide: {
          axis, aligned: true, distance: 0, targetId: peer.id,
          from: index === 0 ? [coordinate, start] : [start, coordinate],
          to: index === 0 ? [coordinate, end] : [end, coordinate],
        } });
      }
    }
    // Measurements do not move objects. Only a selected candidate can do so.
    const projections = nearbyProjections(axis, moving, peers, options.previousGuides?.filter(guide => guide.axis === axis && !guide.aligned && guide.kind !== 'grid'));
    for (const guide of projections) candidates.push({
      key: `aisle:${guide.targetId}:${guide.direction}`,
      value: options.raw[index] + guide.direction! * (guide.distance - 1),
    });
    const before = projections.find(guide => guide.direction === -1);
    const after = projections.find(guide => guide.direction === 1);
    if (before && after && before.targetId !== after.targetId) candidates.push({
      key: `equal:${before.targetId}:${after.targetId}`,
      value: options.raw[index] + (after.distance - before.distance) / 2,
    });
    // Keep the exact target, even if another target becomes slightly closer.
    // Releasing a lock gets one free frame instead of hopping to a new target.
    let chosen: Candidate | undefined;
    if (previous) {
      chosen = candidates.find(candidate => candidate.key === previous.key
        && Math.abs(candidate.value - options.raw[index]) <= radius * 1.5);
    } else {
      chosen = candidates.filter(candidate => Math.abs(candidate.value - options.raw[index]) <= radius)
        .sort((a, b) => Math.abs(a.value - options.raw[index]) - Math.abs(b.value - options.raw[index]) || a.key.localeCompare(b.key))[0];
    }
    selected[index] = chosen;
    if (chosen) desired[index] = chosen.value;
  }
  // Reject conflicting magnets rather than feeding them into a relocation solver.
  if (!free(desired)) {
    const xOnly: Point = [desired[0], options.raw[1]];
    const zOnly: Point = [options.raw[0], desired[1]];
    if (selected[0] && free(xOnly)) { desired[1] = options.raw[1]; selected[1] = undefined; }
    else if (selected[1] && free(zOnly)) { desired[0] = options.raw[0]; selected[0] = undefined; }
    else { desired[0] = options.raw[0]; desired[1] = options.raw[1]; selected.fill(undefined); }
  }
  let position: Point = desired;
  if (options.from) {
    if (!options.allowWallTransfer || !free(desired)) {
      if (free(options.from)) {
        const stopped = stopBeforeWalls({ ...footprint, center: options.from }, desired, obstacles, true);
        position = free(stopped) ? stopped : options.from;
      } else {
        // Existing overlapping data still needs an escape path.
        position = free(desired) ? desired : options.from;
      }
    }
  }
  const guides = projectWarehouseFootprint({ ...options, raw: position });
  for (const [index, axis] of [[0, 'x'], [1, 'z']] as const) {
    const candidate = selected[index];
    if (!candidate || Math.abs(position[index] - candidate.value) > 1e-6) continue;
    const guide = candidate.guide ?? guides.find(row => row.axis === axis);
    if (!guide) continue;
    guide.snapLock = { key: candidate.key, value: candidate.value };
    if (candidate.guide) guides.push(guide);
  }
  return { position, guides };
}

export function snapWarehouseDrag(options: DragSnapOptions): DragSnapResult {
  if (options.snapRadius) return stableScreenDrag(options);
  const preventWallCrossing = (target: Point): Point => {
    if (!options.from) return target;
    const obstacles = warehouseObstacles(options);
    // Editor placement is not physical motion. Shelves and floor objects may
    // cross an occupied aisle on the way to a free destination; only the
    // footprint at the cursor must remain collision-free. Walls themselves
    // retain continuous collision handling while their geometry is edited.
    if (options.allowWallTransfer) {
      return nearestFreeFootprintCenter(
        { center: target, width: options.width, depth: options.depth, rotation: options.rotation },
        obstacles,
      ) ?? options.from;
    }
    return stopBeforeWalls(
      { center: options.from, width: options.width, depth: options.depth, rotation: options.rotation },
      target,
      obstacles,
      options.wallContact || options.allowWallTransfer,
    );
  };
  if (options.disableSnap) {
    const position = preventWallCrossing(options.raw);
    return { position, guides: projectWarehouseFootprint({ ...options, raw: position }) };
  }
  const peers = nearbyPeers(options);
  const magneticPeers = nearbyPeers(options, true);
  const moving = anchors({ center: options.raw, width: options.width, depth: options.depth, rotation: options.rotation });
  const xAlignment = axisAlignment('x', moving, magneticPeers, options.raw, options.movementStep, options.snapRadius);
  const zAlignment = axisAlignment('z', moving, magneticPeers, options.raw, options.movementStep, options.snapRadius);
  const equalX = equalSpacingSnap('x', moving, peers, options.movementStep, options.snapRadius);
  const equalZ = equalSpacingSnap('z', moving, peers, options.movementStep, options.snapRadius);
  const aisleX = equalX ?? aisleSnap('x', moving, peers, options.previousGuides?.filter(guide => guide.axis === 'x' && guide.kind !== 'grid'), options.movementStep, options.snapRadius);
  const aisleZ = equalZ ?? aisleSnap('z', moving, peers, options.previousGuides?.filter(guide => guide.axis === 'z' && guide.kind !== 'grid'), options.movementStep, options.snapRadius);
  // A measured aisle is more useful than capturing an unrelated grid corner.
  const corner = aisleX === null && aisleZ === null ? gridCorner(moving, options.previousGuides, options.movementStep) : null;
  const x = corner ? null : xAlignment;
  const z = corner ? null : zAlignment;
  const precise = (value: number) => Math.round(value * 1e9) / 1e9;
  let snappedPosition: Point = corner
    ? [precise(options.raw[0] + corner.target[0] - corner.anchor[0]), precise(options.raw[1] + corner.target[1] - corner.anchor[1])]
    : [aisleX === null ? x!.value : precise(options.raw[0] + aisleX), aisleZ === null ? z!.value : precise(options.raw[1] + aisleZ)];
  if (options.from && Math.hypot(options.raw[0] - options.from[0], options.raw[1] - options.from[1]) >= 0.02) {
    const before = { center: options.from, width: options.width, depth: options.depth, rotation: options.rotation };
    const releasesContact = warehouseObstacles(options).some(peer =>
      footprintsOverlap({ ...before, width: before.width + 0.6, depth: before.depth + 0.6 }, peer)
      && !footprintsOverlap({ ...before, center: options.raw }, peer)
      && footprintsOverlap({ ...before, center: snappedPosition }, peer),
    );
    if (releasesContact) snappedPosition = options.raw;
  }
  const position = preventWallCrossing(snappedPosition);
  const adjusted = anchors({ center: position, width: options.width, depth: options.depth, rotation: options.rotation });
  const guides: DragAlignmentGuide[] = [];
  for (const [axis, alignment] of [['x', x], ['z', z]] as const) {
    const match = alignment?.best;
    if (match && Math.min(...adjusted.map((anchor) => Math.abs(anchor[axis === 'x' ? 0 : 1] - match.from[axis === 'x' ? 0 : 1]))) < 0.015) {
      const index = axis === 'x' ? 0 : 1;
      const other = 1 - index;
      const extent = [...match.peer, ...adjusted].map((anchor) => anchor[other]);
      const start = Math.min(...extent) - 1.5;
      const end = Math.max(...extent) + 1.5;
      const coordinate = match.from[index];
      guides.push({
        from: axis === 'x' ? [coordinate, start] : [start, coordinate],
        to: axis === 'x' ? [coordinate, end] : [end, coordinate],
        axis, aligned: true, distance: 0,
      });
    }
    guides.push(...nearbyProjections(axis, adjusted, peers, options.previousGuides?.filter((guide) => guide.axis === axis && !guide.aligned && guide.kind !== 'grid')));
    guides.push(gridGuide(axis, adjusted, options.previousGuides?.find((guide) => guide.axis === axis && guide.kind === 'grid'), corner?.target[axis === 'x' ? 0 : 1], corner?.anchorIndex));
  }
  return { position, guides };
}
