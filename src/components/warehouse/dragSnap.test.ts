import { describe, expect, it } from 'vitest';
import type { Shelf, WarehouseSceneObject } from '@/store/warehouseStore';
import { projectWarehouseFootprint, snapWarehouseDrag } from './dragSnap';
import { footprintsOverlap } from './wallCollision';

const peer = {
  id: 'peer', roomId: 'room-a', floorIndex: 0,
  position: [5.3, 0, 3.4], width: 2, depth: 1, rotation: 0,
} as Shelf;

const base = {
  movingId: 'moving', width: 2, depth: 1, rotation: 0,
  roomId: 'room-a', floorIndex: 0, shelves: [peer], sceneObjects: [],
};

describe('3D drag alignment', () => {
  it('retains edge contact through pointer jitter on both sides of the boundary', () => {
    const options = { ...base, shelves: [{ ...peer, position: [5, 0, 0] } as Shelf],
      snapRadius: [0.08, 0.08] as [number, number], movementStep: 0.001, allowWallTransfer: true };
    let previousGuides: ReturnType<typeof snapWarehouseDrag>['guides'] = [];
    let from: [number, number] = [2.8, 0];
    for (const x of [2.95, 2.99, 3.004, 2.995, 3.001, 2.985]) {
      const result = snapWarehouseDrag({ ...options, from, raw: [x, 0], previousGuides });
      expect(result.position[0]).toBeCloseTo(3);
      expect(result.guides.find(guide => guide.axis === 'x' && guide.direction === 1)?.distance).toBeCloseTo(0);
      previousGuides = result.guides;
      from = result.position;
    }
  });
  it('holds the captured guide when a neighbouring guide becomes closer', () => {
    const options = { ...base, shelves: [
      { ...peer, id: 'a', position: [5.3, 0, 0] } as Shelf,
      { ...peer, id: 'b', position: [5.4, 0, 0] } as Shelf,
    ], snapRadius: [0.08, 0.08] as [number, number], movementStep: 0.001 };
    const captured = snapWarehouseDrag({ ...options, raw: [5.32, 2] });
    const held = snapWarehouseDrag({ ...options, raw: [5.38, 2], previousGuides: captured.guides });
    const released = snapWarehouseDrag({ ...options, raw: [5.5, 2], previousGuides: held.guides });
    expect(captured.position[0]).toBeCloseTo(5.3);
    expect(held.position[0]).toBeCloseTo(5.3);
    expect(released.position[0]).toBeCloseTo(5.5);
  });

  it('does not drop a centre alignment in the last two centimetres', () => {
    const options = { ...base, shelves: [{ ...peer, position: [5.3, 0, 0] } as Shelf],
      snapRadius: [0.08, 0.08] as [number, number], movementStep: 0.001 };
    let guides: ReturnType<typeof snapWarehouseDrag>['guides'] = [];
    for (const x of [5.35, 5.315, 5.3, 5.295, 5.31]) {
      const result = snapWarehouseDrag({ ...options, raw: [x, 2], previousGuides: guides });
      expect(result.position[0]).toBeCloseTo(5.3);
      guides = result.guides;
    }
    const free = snapWarehouseDrag({ ...options, raw: [5.315, 2], previousGuides: guides, disableSnap: true });
    expect(free.position).toEqual([5.315, 2]);
    expect(free.guides.some(guide => guide.snapLock)).toBe(false);
  });

  it('slides along the approached side instead of relocating around an obstacle', () => {
    const result = snapWarehouseDrag({ ...base, shelves: [{ ...peer, position: [5, 0, 0] } as Shelf],
      from: [2.9, 0], raw: [4.2, 0.3], allowWallTransfer: true, disableSnap: true, snapRadius: [0.08, 0.08] });
    expect(result.position[0]).toBeLessThanOrEqual(3.000001);
    expect(result.position[1]).toBeLessThanOrEqual(0.300001);
    expect(footprintsOverlap({ center: result.position, width: 2, depth: 1, rotation: 0 },
      { center: [5, 0], width: 2, depth: 1, rotation: 0 }, 0)).toBe(false);
  });
  it('does not pull a separating object back into its neighbour', () => {
    const result = snapWarehouseDrag({ ...base, shelves: [{ ...peer, position: [5, 0, 0] }], from: [2.98, 0], raw: [2.9, 0] });
    expect(result.position[0]).toBeLessThan(2.98);
    expect(result.guides.some((guide) => guide.targetId === 'peer' && guide.direction === 1)).toBe(true);
  });
  it('stops a moving object before another shelf even with snapping disabled', () => {
    const result = snapWarehouseDrag({ ...base, shelves: [{ ...peer, position: [5, 0, 0] }], from: [0, 0], raw: [10, 0], disableSnap: true });
    expect(result.position[0]).toBeLessThan(3);
    expect(result.position[0]).toBeGreaterThan(2.9);
  });
  it('blocks wall-to-wall penetration rather than exempting walls', () => {
    const wall = { id: 'wall', kind: 'wall', roomId: 'room-a', floorIndex: 0, position: [5, 0, 0], rotation: Math.PI / 2, sizeW: 10, sizeD: .2, sizeH: 2, scale: [1, 1, 1], name: 'Стена' } as WarehouseSceneObject;
    const result = snapWarehouseDrag({ ...base, shelves: [], sceneObjects: [wall], from: [0, 0], raw: [10, 0], blockWalls: false, disableSnap: true });
    expect(result.position[0]).toBeLessThan(3.9);
  });
  it('places a shelf inside a closed room across a wall when the destination is free', () => {
    const wall = { id: 'room-wall', kind: 'wall', roomId: 'room-a', floorIndex: 0, position: [0, 0, 0], rotation: Math.PI / 2, sizeW: 12, sizeD: .2, sizeH: 2, scale: [1, 1, 1] } as WarehouseSceneObject;
    const options = { ...base, shelves: [], sceneObjects: [wall], from: [-4, 0] as [number, number], allowWallTransfer: true, disableSnap: true };
    expect(snapWarehouseDrag({ ...options, raw: [4, 0] }).position).toEqual([4, 0]);
    expect(snapWarehouseDrag({ ...options, raw: [0, 0] }).position[0]).toBeLessThan(-1);
  });

  it('lets a dragged wall touch another wall exactly', () => {
    const wall = { id: 'wall', kind: 'wall', roomId: 'room-a', floorIndex: 0, position: [0, 0, 0], rotation: 0, sizeW: 2, sizeD: .2, sizeH: 2, scale: [1, 1, 1] } as WarehouseSceneObject;
    const result = snapWarehouseDrag({ ...base, shelves: [], sceneObjects: [wall], width: 2, depth: .2, from: [-3, 0], raw: [2, 0], disableSnap: true, wallContact: true });
    expect(result.position[0]).toBeCloseTo(-2);
  });
  it('measures the rotated edge without snapping the object toward its neighbour', () => {
    const guides = projectWarehouseFootprint({ ...base, raw: [5.16, 7.5], rotation: Math.PI / 2 });
    const distance = guides.find(guide => guide.targetId === 'peer' && guide.axis === 'z');
    expect(distance?.from[0]).toBeCloseTo(5.16);
    expect(distance?.from[1]).toBeCloseTo(6.5);
    expect(distance?.distance).toBeCloseTo(2.6);
  });
  it('snaps independently to a nearby object axis', () => {
    const result = snapWarehouseDrag({ ...base, raw: [5.16, 7.5] });
    expect(result.position).toEqual([5.3, 7.5]);
    const guide = result.guides.find((candidate) => candidate.axis === 'x' && candidate.aligned);
    expect(guide).toBeDefined();
    expect(guide!.from[0]).toBe(guide!.to[0]);
    expect(Math.abs(guide!.to[1] - guide!.from[1])).toBeGreaterThan(5);
  });

  it('snaps to the metre grid when no object is nearby', () => {
    expect(snapWarehouseDrag({ ...base, raw: [10.94, -2.93] }).position).toEqual([11, -3]);
  });

  it('aligns a non-metre-sized footprint by its edges and shows grid guides', () => {
    const result = snapWarehouseDrag({ ...base, shelves: [], width: 3.4, depth: 1.2, raw: [2.68, 4.62] });
    expect(result.position[0]).toBeCloseTo(2.7);
    expect(result.position[1]).toBeCloseTo(4.6);
    expect(result.guides.filter((guide) => guide.kind === 'grid')).toHaveLength(2);
  });

  it('moves a shelf in 1/33-metre increments without broad sticky grid zones', () => {
    const options = { ...base, shelves: [], movementStep: 1 / 33 };
    const first = snapWarehouseDrag({ ...options, raw: [2.16, 4.16] });
    const next = snapWarehouseDrag({ ...options, raw: [2.19, 4.16] });
    expect(next.position[0] - first.position[0]).toBeCloseTo(1 / 33);
    expect(first.guides.filter((guide) => guide.kind === 'grid')).toHaveLength(2);
    expect(first.guides.filter((guide) => guide.kind === 'grid').every((guide) => !guide.aligned)).toBe(true);
  });

  it('holds a grid corner through small pointer movement and releases it beyond the corner', () => {
    const options = { ...base, shelves: [], movementStep: 1 / 33 };
    const captured = snapWarehouseDrag({ ...options, raw: [2.005, 4.005] });
    const held = snapWarehouseDrag({ ...options, raw: [2.02, 4.02], previousGuides: captured.guides });
    const released = snapWarehouseDrag({ ...options, raw: [2.08, 4.08], previousGuides: held.guides });
    expect(captured.position).toEqual([2, 4]);
    expect(held.position).toEqual([2, 4]);
    expect(held.guides.filter((guide) => guide.corner)).toHaveLength(2);
    expect(released.position[0]).toBeGreaterThan(2.05);
  });

  it('keeps the same grid anchor instead of switching to a different point mid-drag', () => {
    const options = { ...base, shelves: [], width: 0.2, depth: 0.2, movementStep: 1 / 33 };
    const captured = snapWarehouseDrag({ ...options, raw: [0.105, 0.105] });
    const held = snapWarehouseDrag({ ...options, raw: [0.12, 0.12], previousGuides: captured.guides });
    expect(captured.guides.find(guide => guide.kind === 'grid' && guide.corner)?.anchorIndex).toBe(1);
    expect(held.position).toEqual(captured.position);
    expect(held.guides.find(guide => guide.kind === 'grid' && guide.corner)?.anchorIndex).toBe(1);
  });

  it('does not align to an unrelated rack in a distant row', () => {
    const distant = { ...peer, position: [5.3, 0, -3.4] } as Shelf;
    const result = snapWarehouseDrag({ ...base, shelves: [distant], raw: [5.16, 7.5], movementStep: 1 / 33 });
    expect(result.position[0]).toBeCloseTo(Math.round(5.16 * 33) / 33);
    expect(result.guides.some(guide => guide.axis === 'x' && guide.aligned && guide.kind !== 'grid')).toBe(false);
  });

  it('lets Alt bypass snapping while keeping measurements at the actual position', () => {
    const result = snapWarehouseDrag({ ...base, raw: [5.16, 7.5], disableSnap: true });
    expect(result.position).toEqual([5.16, 7.5]);
    expect(result.guides.filter(guide => guide.kind === 'grid')).toHaveLength(2);
    const distance = result.guides.find(guide => guide.targetId === 'peer');
    expect(distance?.from[0]).toBeCloseTo(5.16);
    expect(distance?.distance).toBeCloseTo(3.1);
  });

  it('projects a dragged edge toward a nearby neighbour before it snaps', () => {
    const result = snapWarehouseDrag({ ...base, raw: [8.7, 3.4] });
    expect(result.position).toEqual([8.7, 3.4]);
    expect(result.guides.some((guide) => guide.axis === 'x' && !guide.aligned && guide.distance > 0)).toBe(true);
  });

  it('gently locks a one-metre aisle between shelf edges and labels the measured gap', () => {
    const result = snapWarehouseDrag({ ...base, raw: [2.297, 3.4], movementStep: 1 / 33 });
    expect(result.position[0]).toBeCloseTo(2.3);
    const gap = result.guides.find((guide) => guide.axis === 'x' && guide.targetId === 'peer');
    expect(gap?.distance).toBeCloseTo(1);
    expect(gap?.kind).toBe('spacing');
    const free = snapWarehouseDrag({ ...base, raw: [2.22, 3.4], movementStep: 1 / 33 });
    expect(free.position[0]).toBeCloseTo(Math.round(2.22 * 33) / 33);
    expect(free.guides.find((guide) => guide.axis === 'x' && guide.targetId === 'peer')?.distance).toBeGreaterThan(1.05);
  });

  it('captures a one-metre aisle during millimetre-precision dragging', () => {
    const result = snapWarehouseDrag({ ...base, raw: [2.25, 3.4], movementStep: 0.001 });
    expect(result.position[0]).toBeCloseTo(2.3);
    expect(result.guides.find((guide) => guide.targetId === 'peer' && guide.axis === 'x')?.distance).toBeCloseTo(1);
    const free = snapWarehouseDrag({ ...base, raw: [2.13, 3.4], movementStep: 0.001 });
    expect(free.position[0]).toBeCloseTo(2.13);
  });

  it('uses a screen-derived capture radius at different zoom levels', () => {
    const near = snapWarehouseDrag({ ...base, raw: [2.12, 3.4], movementStep: 0.001, snapRadius: [0.04, 0.04] });
    const far = snapWarehouseDrag({ ...base, raw: [2.12, 3.4], movementStep: 0.001, snapRadius: [0.2, 0.2] });
    expect(near.position[0]).toBeCloseTo(2.12);
    expect(far.position[0]).toBeCloseTo(2.3);
  });

  it('centres an object between neighbours when their gaps are nearly equal', () => {
    const left = { ...peer, id: 'left', position: [-4, 0, 0] } as Shelf;
    const right = { ...peer, id: 'right', position: [4, 0, 0] } as Shelf;
    const result = snapWarehouseDrag({ ...base, shelves: [left, right], raw: [0.04, 0], movementStep: 0.001 });
    expect(result.position[0]).toBeCloseTo(0);
    const distances = result.guides.filter((guide) => guide.axis === 'x' && guide.targetId);
    expect(distances).toHaveLength(2);
    expect(distances[0].distance).toBeCloseTo(distances[1].distance);
  });

  it('projects toward a neighbouring floor pallet as well as shelves', () => {
    const result = snapWarehouseDrag({
      ...base, shelves: [], raw: [4, 2],
      pallets: [{ id: 'floor-peer', name: 'Pallet', shelfId: null, shelfLevel: 0, position: 0, groundPosition: [7, 2], sizeW: 1, sizeD: 1, roomId: 'room-a', floorIndex: 0 }],
    });
    expect(result.guides.find((guide) => guide.axis === 'x' && guide.targetId === 'floor-peer')?.distance).toBeCloseTo(1.5);
  });

  it('stops the projection at the nearest wall face, not the wall centre or a farther wall', () => {
    const wall = (id: string, x: number): WarehouseSceneObject => ({
      id, kind: 'wall', roomId: 'room-a', floorIndex: 0,
      position: [x, 0, 0], sizeW: 0.2, sizeD: 8, sizeH: 2.1, rotation: 0,
    }) as WarehouseSceneObject;
    const result = snapWarehouseDrag({
      ...base, raw: [0, 0], shelves: [], sceneObjects: [wall('near', 5), wall('far', 9)],
    });
    const guide = result.guides.find((candidate) => candidate.axis === 'x' && !candidate.aligned);
    expect(guide).toBeDefined();
    expect(guide!.from).toEqual([1, 0]);
    expect(guide!.to[0]).toBeCloseTo(4.9);
    expect(guide!.to[1]).toBe(0);
    expect(result.guides.filter((candidate) => candidate.kind === 'grid')).toHaveLength(2);
  });

  it('keeps a measurable projection visible below 1.15 metres', () => {
    const wall = {
      id: 'close-wall', kind: 'wall', roomId: 'room-a', floorIndex: 0,
      position: [2, 0, 0], sizeW: 0.2, sizeD: 8, sizeH: 2.1, rotation: 0,
    } as WarehouseSceneObject;
    const result = snapWarehouseDrag({ ...base, raw: [0, 0], shelves: [], sceneObjects: [wall], movementStep: 1 / 33 });
    const projection = result.guides.find((guide) => guide.axis === 'x' && !guide.aligned && guide.kind !== 'grid');
    expect(projection?.distance).toBeCloseTo(0.9);
    expect(projection?.kind).not.toBe('spacing');
    expect(projection?.to[0]).toBeCloseTo(1.9);
  });

  it('keeps a side projection on the same wall through small movements, then switches when clearly closer', () => {
    const walls = [5, 9].map((x) => ({
      id: `wall-${x}`, kind: 'wall', roomId: 'room-a', floorIndex: 0,
      position: [x, 0, 0], sizeW: 0.2, sizeD: 8, sizeH: 2.1, rotation: 0,
    }) as WarehouseSceneObject);
    const first = snapWarehouseDrag({ ...base, raw: [6.3, 0], shelves: [], sceneObjects: walls, movementStep: 1 / 33 });
    const middle = snapWarehouseDrag({ ...base, raw: [7, 0], shelves: [], sceneObjects: walls, movementStep: 1 / 33, previousGuides: first.guides });
    const last = snapWarehouseDrag({ ...base, raw: [7.4, 0], shelves: [], sceneObjects: walls, movementStep: 1 / 33, previousGuides: middle.guides });
    expect(first.guides.find((guide) => guide.axis === 'x' && guide.direction === -1)?.targetId).toBe('wall-5');
    expect(middle.guides.find((guide) => guide.axis === 'x' && guide.direction === -1)?.targetId).toBe('wall-5');
    expect(last.guides.find((guide) => guide.axis === 'x' && guide.direction === 1)?.targetId).toBe('wall-9');
    expect(last.guides.find((guide) => guide.axis === 'x' && guide.direction === -1)?.targetId).toBe('wall-5');
  });

  it('projects to both neighbouring racks instead of hiding one side', () => {
    const left = { ...peer, id: 'left', position: [-4, 0, 0] } as Shelf;
    const right = { ...peer, id: 'right', position: [4, 0, 0] } as Shelf;
    const guides = projectWarehouseFootprint({ ...base, shelves: [left, right], raw: [0, 0] })
      .filter((guide) => guide.axis === 'x' && guide.kind !== 'grid');
    expect(guides.map((guide) => guide.targetId)).toEqual(['left', 'right']);
    expect(guides.map((guide) => guide.distance)).toEqual([2, 2]);
  });

  it('places a shelf beyond another rack when the destination is free, but not inside it', () => {
    const neighbour = { ...peer, position: [5, 0, 0] } as Shelf;
    const options = { ...base, shelves: [neighbour], from: [0, 0] as [number, number], disableSnap: true, allowWallTransfer: true };
    expect(snapWarehouseDrag({ ...options, raw: [10, 0] }).position).toEqual([10, 0]);
    const placed = snapWarehouseDrag({ ...options, raw: [5, 0] }).position;
    expect(footprintsOverlap({ center: placed, width: 2, depth: 1, rotation: 0 }, { center: [5, 0], width: 2, depth: 1, rotation: 0 }, 0)).toBe(false);
    expect(Math.hypot(placed[0] - 5, placed[1])).toBeLessThan(2.01);
  });

  it('keeps the object and guides together when dragging out of a legacy overlap', () => {
    const neighbour = { ...peer, position: [5, 0, 0] } as Shelf;
    const result = snapWarehouseDrag({ ...base, shelves: [neighbour], from: [5, 0], raw: [5.3, 0], disableSnap: true, allowWallTransfer: true });
    expect(result.position).not.toEqual([5, 0]);
    expect(footprintsOverlap({ center: result.position, width: 2, depth: 1, rotation: 0 }, { center: [5, 0], width: 2, depth: 1, rotation: 0 }, 0)).toBe(false);
    expect(result.guides.filter((guide) => guide.kind === 'grid')).toHaveLength(2);
  });

  it('does not impose a one-metre minimum aisle or magnetize a millimetre gap shut', () => {
    const neighbour = { ...peer, position: [5, 0, 0] } as Shelf;
    const result = snapWarehouseDrag({ ...base, shelves: [neighbour], raw: [2.9987, 0], from: [0, 0], allowWallTransfer: true, movementStep: 0.001 });
    expect(result.position[0]).toBeLessThan(3);
    expect(result.position[0]).toBeGreaterThan(2.997);
    expect(result.guides.find((guide) => guide.targetId === 'peer' && guide.axis === 'x')?.distance).toBeGreaterThan(0);
  });

  it('keeps grid projections long enough to see around the moving object', () => {
    const result = snapWarehouseDrag({ ...base, shelves: [], raw: [2.01, 4.02] });
    const gridGuide = result.guides.find((guide) => guide.kind === 'grid' && guide.axis === 'x');
    expect(gridGuide).toBeDefined();
    expect(Math.abs(gridGuide!.to[1] - gridGuide!.from[1])).toBeGreaterThan(5);
  });

  it('does not let a dragged shelf cross a wall, even with Alt disabling snap', () => {
    const wall = {
      id: 'blocking-wall', kind: 'wall', roomId: 'room-a', floorIndex: 0,
      position: [0, 0, 0], sizeW: 0.2, sizeD: 8, sizeH: 2.1, rotation: 0,
    } as WarehouseSceneObject;
    const result = snapWarehouseDrag({
      ...base, raw: [3, 0], from: [-3, 0], shelves: [], sceneObjects: [wall],
      blockWalls: true, disableSnap: true,
    });
    expect(result.position[0]).toBeLessThan(-1.1);
  });
});
