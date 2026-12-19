import { beforeEach, describe, expect, it } from 'vitest';
import { buildWarehouseSnapshotFromState, parseItemQrPayload, useWarehouseStore, MIN_SHELF_LENGTH_M, MIN_SHELF_DEPTH_M, type WarehouseItem } from '@/store/warehouseStore';

const shelfItem: WarehouseItem = {
  id: 'item_on_shelf',
  name: '00-SHELF',
  description: '',
  color: '#3b82f6',
  sizeW: 0.3,
  sizeD: 0.3,
  sizeH: 0.25,
  weightKg: 0,
  palletId: 'pallet_1',
  boxId: null,
  groundPosition: null,
  layer: 0,
  position: 0,
  quantity: 1,
};

const groundItem: WarehouseItem = {
  id: 'item_on_floor',
  name: '00-FLOOR',
  description: '',
  color: '#22c55e',
  sizeW: 0.4,
  sizeD: 0.5,
  sizeH: 0.25,
  weightKg: 0,
  palletId: null,
  boxId: null,
  groundPosition: [4, 2],
  layer: 0,
  position: 0,
  quantity: 1,
};

describe('warehouse store', () => {
  it('keeps a filled floor box and its open add dialog across server hydration', () => {
    useWarehouseStore.getState().resetWarehouse();
    const roomId = useWarehouseStore.getState().activeRoomId;
    useWarehouseStore.setState({ boxes: [{ id: 'box-small', name: 'Коробка 1', roomId, floorIndex: 0,
      shelfId: null, shelfLevel: 0, position: 0, groundPosition: [0, 0], sizeW: .05, sizeD: .05, sizeH: .05,
      color: '#d97706', condition: 'normal', rotation: 0, parentPalletId: null }] });
    useWarehouseStore.getState().openAddItemDialog('box-small');
    const itemId = useWarehouseStore.getState().addItem('box-small', 'Резистор', '', '',
      { sizeW: .01, sizeD: .01, sizeH: .01 }, true, 0, '', 10);
    expect(itemId).not.toBeNull();
    expect(useWarehouseStore.getState().items.filter(item => item.boxId === 'box-small')).toHaveLength(1);
    expect(useWarehouseStore.getState().items.find(item => item.id === itemId)?.quantity).toBe(10);
    useWarehouseStore.getState().applyServerSnapshot(buildWarehouseSnapshotFromState(useWarehouseStore.getState()));
    expect(useWarehouseStore.getState().boxes.some(box => box.id === 'box-small')).toBe(true);
    expect(useWarehouseStore.getState().items.find(item => item.id === itemId)?.boxId).toBe('box-small');
    expect(useWarehouseStore.getState().addItemTargetPalletId).toBe('box-small');
  });
  it('rejects an item that cannot fit in the box', () => {
    useWarehouseStore.getState().resetWarehouse();
    const roomId = useWarehouseStore.getState().activeRoomId;
    useWarehouseStore.setState({ boxes: [{ id: 'box-small', name: 'Коробка 1', roomId, floorIndex: 0,
      shelfId: null, shelfLevel: 0, position: 0, groundPosition: [0, 0], sizeW: .05, sizeD: .05, sizeH: .05,
      color: '#d97706', condition: 'normal', rotation: 0, parentPalletId: null }] });
    expect(useWarehouseStore.getState().addItem('box-small', 'Большой товар', '', '',
      { sizeW: .1, sizeD: .01, sizeH: .01 }, true)).toBeNull();
  });
  it('keeps one 2D wall and its 3D solid in sync when moved, resized and rotated in 3D', () => {
    useWarehouseStore.getState().resetWarehouse();
    const roomId = useWarehouseStore.getState().activeRoomId;
    const key = `${roomId}:0`;
    const plan = { roomId, floorIndex: 0, width: 40, depth: 40, updatedAt: '', elements: [
      { id: 'wall-one', kind: 'wall' as const, label: 'Стена', x: 1, z: 2, width: 5, depth: 0.2, height: 2.1, rotation: 0 },
    ] };
    useWarehouseStore.getState().saveWarehouse2DPlan(plan);
    useWarehouseStore.getState().convertWarehouse2DPlanTo3D(plan);
    const id = `plan2d:${key}:wall-one:0`;
    const initial = useWarehouseStore.getState().sceneObjects.find(o => o.id === id)!;
    expect(useWarehouseStore.getState().setSceneObjectPosition(id, [initial.position[0] + 3, initial.position[2] - 1], true)).toBe(true);
    expect(useWarehouseStore.getState().warehouse2DPlans[key].elements[0]).toMatchObject({ x: 4, z: 1 });
    useWarehouseStore.getState().updateSceneObjectFields(id, { sizeW: 6, sizeH: 2.5 });
    expect(useWarehouseStore.getState().warehouse2DPlans[key].elements[0].width).toBeCloseTo(6);
    expect(useWarehouseStore.getState().warehouse2DPlans[key].elements[0].height).toBeCloseTo(2.5);
    useWarehouseStore.getState().setObjectRotation(id, 'sceneObject', -Math.PI / 2, true);
    expect(useWarehouseStore.getState().warehouse2DPlans[key].elements[0].rotation).toBeCloseTo(Math.PI / 2);
    expect(useWarehouseStore.getState().sceneObjects.find(o => o.id === id)?.rotation).toBeCloseTo(-Math.PI / 2);
    useWarehouseStore.getState().convertWarehouse2DPlanTo3D(useWarehouseStore.getState().warehouse2DPlans[key], { recordUndo: false });
    expect(useWarehouseStore.getState().sceneObjects.find(o => o.id === id)?.position[0]).toBeCloseTo(4);
    expect(useWarehouseStore.getState().undoLastChange()).toBe(true);
    expect(useWarehouseStore.getState().warehouse2DPlans[key].elements[0].rotation).toBeCloseTo(0);
    expect(useWarehouseStore.getState().sceneObjects.find(o => o.id === id)?.rotation).toBeCloseTo(0);
  });
  it('commits a zone move once and restores its whole geometry through undo', () => {
    useWarehouseStore.getState().resetWarehouse();
    const zone = { id: 'drag-zone', kind: 'receiving' as const, minX: 0, maxX: 4, minZ: 0, maxZ: 3, points: [[0, 0], [4, 0], [4, 3], [0, 3]] as [number, number][] };
    useWarehouseStore.setState({ floorZones: [zone] });
    useWarehouseStore.getState().resizeFloorZone(zone.id, { minX: 20, maxX: 24, minZ: 10, maxZ: 13, points: zone.points.map(([x, z]) => [x + 20, z + 10]) }, true);
    expect(useWarehouseStore.getState().floorZones[0].minX).toBe(20);
    expect(useWarehouseStore.getState().undoLastChange()).toBe(true);
    expect(useWarehouseStore.getState().floorZones[0]).toEqual(zone);
  });
  it('deletes a linked 2D wall from both representations and supports undo', () => {
    useWarehouseStore.getState().resetWarehouse();
    const roomId = useWarehouseStore.getState().activeRoomId;
    const key = `${roomId}:0`;
    const id = `plan2d:${key}:wall-1:body`;
    useWarehouseStore.setState({
      warehouse2DPlans: { [key]: { roomId, floorIndex: 0, width: 40, depth: 40, updatedAt: '', elements: [{ id: 'wall-1', kind: 'wall', label: 'Стена', x: 0, z: 0, width: 3, depth: .2, rotation: 0 }] } },
      sceneObjects: [{ id, kind: 'wall', name: 'Стена', roomId, floorIndex: 0, position: [0, 0, 0], rotation: 0, scale: [1, 1, 1] }],
      selectedItemId: id, selectedObjectType: 'sceneObject',
    });
    expect(useWarehouseStore.getState().deleteSelectedObject()).toBe(true);
    expect(useWarehouseStore.getState().sceneObjects).toHaveLength(0);
    expect(useWarehouseStore.getState().warehouse2DPlans[key].elements).toHaveLength(0);
    expect(useWarehouseStore.getState().undoLastChange()).toBe(true);
    expect(useWarehouseStore.getState().sceneObjects[0].id).toBe(id);
    expect(useWarehouseStore.getState().warehouse2DPlans[key].elements).toHaveLength(1);
  });
  it('deletes a selected object and restores it through undo', () => {
    useWarehouseStore.getState().resetWarehouse();
    useWarehouseStore.setState({ items: [structuredClone(groundItem)], selectedItemId: groundItem.id, selectedObjectType: 'item' });
    expect(useWarehouseStore.getState().deleteSelectedObject()).toBe(true);
    expect(useWarehouseStore.getState().items).toHaveLength(0);
    expect(useWarehouseStore.getState().selectedItemId).toBeNull();
    expect(useWarehouseStore.getState().undoLastChange()).toBe(true);
    expect(useWarehouseStore.getState().items[0].id).toBe(groundItem.id);
  });
  it('does nothing when no object is selected', () => {
    useWarehouseStore.getState().resetWarehouse();
    expect(useWarehouseStore.getState().deleteSelectedObject()).toBe(false);
  });
  beforeEach(() => {
    useWarehouseStore.getState().resetWarehouse();
  });

  it('accepts legacy QR labels containing a plain object id or name', () => {
    expect(parseItemQrPayload('item_on_floor')).toMatchObject({ kind: 'item', id: 'item_on_floor' });
    expect(parseItemQrPayload('Антикусь')).toMatchObject({ kind: 'item', id: 'Антикусь' });
  });

  it('keeps shelf cell QR identifiers intact for scan transfers', () => {
    expect(parseItemQrPayload('shelf-slot:shelf_1:1:2')).toMatchObject({
      kind: 'item',
      id: 'shelf-slot:shelf_1:1:2',
    });
    expect(parseItemQrPayload('https://open-factory.ru/public/item/shelf-slot%3Ashelf_1%3A1%3A2')).toMatchObject({
      kind: 'item',
      id: 'shelf-slot:shelf_1:1:2',
    });
  });

  it('removes only shelf-linked objects and keeps floor storage items', () => {
    useWarehouseStore.setState({
      shelves: [
        {
          id: 'shelf_1',
          name: 'Стеллаж 1',
          position: [0, 0, 0],
          rotation: 0,
          beamTiers: 2,
          levelHeight: 1.8,
          rackType: 'r1300',
          width: 3.5,
          depth: 1.2,
        },
      ],
      pallets: [
        {
          id: 'pallet_1',
          name: 'Палета 1',
          shelfId: 'shelf_1',
          shelfLevel: 0,
          position: 0,
        },
      ],
      boxes: [
        {
          id: 'box_on_shelf',
          name: 'Коробка на стеллаже',
          shelfId: 'shelf_1',
          shelfLevel: 0,
          position: 0,
          groundPosition: null,
          sizeW: 0.5,
          sizeD: 0.5,
          sizeH: 0.4,
          color: '#d97706',
          parentPalletId: null,
        },
        {
          id: 'box_on_floor',
          name: 'Коробка на полу',
          shelfId: null,
          shelfLevel: 0,
          position: 0,
          groundPosition: [2, 3],
          sizeW: 0.5,
          sizeD: 0.5,
          sizeH: 0.4,
          color: '#d97706',
          parentPalletId: null,
        },
      ],
      items: [shelfItem, groundItem],
      layerAddTargetByPallet: { pallet_1: 1 },
    });

    useWarehouseStore.getState().removeShelf('shelf_1');

    const state = useWarehouseStore.getState();
    expect(state.shelves).toHaveLength(0);
    expect(state.pallets).toHaveLength(0);
    expect(state.boxes.map((box) => box.id)).toEqual(['box_on_floor']);
    expect(state.items.map((item) => item.id)).toEqual(['item_on_floor']);
    expect(state.items[0].groundPosition).toEqual([4, 2]);
    expect(state.layerAddTargetByPallet).toEqual({});
  });

  it('builds a navigation target for a standalone floor item', () => {
    useWarehouseStore.setState({ items: [groundItem] });

    useWarehouseStore.getState().setNavigationTargetFromItem('item_on_floor');

    expect(useWarehouseStore.getState().navigationTargetPosition).toEqual([4, 2]);
  });

  it('moves a shelf smoothly anywhere on the floor', () => {
    useWarehouseStore.setState({
      floorZones: [{ id: 'zone_storage', kind: 'storage', minX: 0, maxX: 10, minZ: 0, maxZ: 10 }],
      shelves: [{
        id: 'shelf_drag',
        name: 'Drag shelf',
        position: [2, 0, 2],
        rotation: 0,
        beamTiers: 2,
        levelHeight: 1.8,
        rackType: 'r1300',
        width: 3.5,
        depth: 1.2,
      }],
    });

    expect(useWarehouseStore.getState().setShelfPosition('shelf_drag', [6.25, 7.5], true)).toBe(true);
    expect(useWarehouseStore.getState().shelves[0].position).toEqual([6.25, 0, 7.5]);

    expect(useWarehouseStore.getState().setShelfPosition('shelf_drag', [12, 12])).toBe(true);
    expect(useWarehouseStore.getState().shelves[0].position).toEqual([12, 0, 12]);
  });

  it('allows a millimetre gap but rejects shelf overlap on creation and movement', () => {
    const store = useWarehouseStore.getState();
    expect(store.addShelf([0, 0, 0])).toBe(true);
    expect(store.addShelf([3.499, 0, 0])).toBe(false);
    expect(store.addShelf([3.501, 0, 0])).toBe(true);
    const shelves = useWarehouseStore.getState().shelves;
    expect(shelves).toHaveLength(2);
    expect(useWarehouseStore.getState().setShelfPosition(shelves[1].id, [3.499, 0])).toBe(false);
    expect(useWarehouseStore.getState().setShelfPosition(shelves[1].id, [3.5005, 0])).toBe(true);
  });

  it('allows shelf length of 600 mm and depth of 200 mm, but no smaller', () => {
    const store = useWarehouseStore.getState();
    expect(store.addShelf([0, 0, 0])).toBe(true);
    const id = useWarehouseStore.getState().shelves[0].id;
    store.setShelfWidth(id, 0.6);
    store.setShelfDepth(id, 0.2);
    expect(useWarehouseStore.getState().shelves[0]).toMatchObject({ width: MIN_SHELF_LENGTH_M, depth: MIN_SHELF_DEPTH_M });
    store.setShelfWidth(id, 0.1);
    store.setShelfDepth(id, 0.1);
    expect(useWarehouseStore.getState().shelves[0]).toMatchObject({ width: 0.6, depth: 0.2 });
  });

  it('prevents a floor pallet from being created inside a rack footprint', () => {
    const store = useWarehouseStore.getState();
    useWarehouseStore.setState({ floorZones: [{ id: 'storage', kind: 'storage', minX: -10, maxX: 10, minZ: -10, maxZ: 10 }] });
    expect(store.addShelf([0, 0, 0])).toBe(true);
    expect(store.addGroundPallet([0, 0])).toBeNull();
    expect(store.addGroundPallet([3, 0])).not.toBeNull();
    expect(useWarehouseStore.getState().setGroundObjectPosition('pallet', useWarehouseStore.getState().pallets[0].id, [0, 0])).toBe(false);
  });

  it('does not move a selected shelf by clicking the floor', () => {
    useWarehouseStore.setState({
      floorZones: [{ id: 'zone_storage', kind: 'storage', minX: 0, maxX: 10, minZ: 0, maxZ: 10 }],
      shelves: [{
        id: 'shelf_drag',
        name: 'Drag shelf',
        position: [2, 0, 2],
        rotation: 0,
        beamTiers: 2,
        levelHeight: 1.8,
        rackType: 'r1300',
        width: 3.5,
        depth: 1.2,
      }],
      selectedShelfId: 'shelf_drag',
    });

    expect(useWarehouseStore.getState().moveSelectedObjectToPosition([7, 7])).toBe('drag-shelf');
    expect(useWarehouseStore.getState().shelves[0].position).toEqual([2, 0, 2]);
  });

  it('allows floor item placement only inside a storage zone and opens its QR card', () => {
    useWarehouseStore.setState({
      floorZones: [{ id: 'zone_storage', kind: 'storage', minX: 0, maxX: 3, minZ: 0, maxZ: 3 }],
    });

    const outsideId = useWarehouseStore.getState().addGroundItem([5, 5]);
    const insideId = useWarehouseStore.getState().addGroundItem([2, 1]);
    const state = useWarehouseStore.getState();

    expect(outsideId).toBeNull();
    expect(insideId).toBeTruthy();
    expect(state.items).toHaveLength(1);
    expect(state.items[0]).toMatchObject({
      id: insideId,
      name: '',
      palletId: null,
      boxId: null,
      groundPosition: [2, 1],
      quantity: 1,
    });
    expect(state.selectedItemId).toBe(insideId);
    expect(state.selectedObjectType).toBe('item');
    expect(state.itemInfoOpen).toBe(true);
  });

  it('places metal donut coils into gap-based stack rows', () => {
    useWarehouseStore.setState({
      floorZones: [{ id: 'zone_storage', kind: 'storage', minX: -5, maxX: 5, minZ: -5, maxZ: 5 }],
    });

    const clicks: [number, number][] = [
      [-2, 0],
      [2, 0],
      [0, 0],
      [1.5, 0],
      [-1.5, 0],
    ];
    const ids = clicks.map((pos) => useWarehouseStore.getState().addGroundItem(pos, 'coil'));
    const coils = useWarehouseStore
      .getState()
      .items.filter((item) => item.kind === 'coil')
      .sort((a, b) => a.layer - b.layer || a.position - b.position);

    expect(ids.every(Boolean)).toBe(true);
    expect(coils).toHaveLength(5);
    expect(coils.map((item) => `${item.layer}:${item.position}`)).toEqual([
      '0:0',
      '0:1',
      '0:2',
      '1:0',
      '1:1',
    ]);
    expect(new Set(coils.map((item) => item.coilStackId)).size).toBe(1);
    const bottomXs = coils
      .filter((item) => item.layer === 0)
      .map((item) => item.groundPosition?.[0] ?? 0)
      .sort((a, b) => a - b);
    const topXs = coils
      .filter((item) => item.layer === 1)
      .map((item) => item.groundPosition?.[0] ?? 0)
      .sort((a, b) => a - b);
    const bottomCenter = bottomXs.reduce((sum, x) => sum + x, 0) / bottomXs.length;
    const firstClickX = clicks[0][0];

    expect(Math.abs(bottomCenter - firstClickX)).toBeLessThan(0.0001);
    expect(topXs[0]).toBeGreaterThan(bottomXs[0]);
    expect(topXs[0]).toBeLessThan(bottomXs[1]);
    expect(topXs[1]).toBeGreaterThan(bottomXs[1]);
    expect(topXs[1]).toBeLessThan(bottomXs[2]);
  });

  it('creates and removes floor zones from drawn corners', () => {
    useWarehouseStore.getState().setSelectedZoneKind('storage');
    useWarehouseStore.getState().addFloorZoneFromCorners([4, 1], [1, 5]);

    const created = useWarehouseStore.getState().floorZones[0];
    expect(created).toMatchObject({
      kind: 'storage',
      minX: 1,
      maxX: 4,
      minZ: 1,
      maxZ: 5,
    });

    useWarehouseStore.getState().removeFloorZone(created.id);

    expect(useWarehouseStore.getState().floorZones).toEqual([]);
  });

  it('merges matching overlapping floor zones without treating their outer bounding box as filled', () => {
    useWarehouseStore.getState().setSelectedZoneKind('storage');
    useWarehouseStore.getState().addFloorZoneFromCorners([0, 0], [4, 2]);
    useWarehouseStore.getState().addFloorZoneFromCorners([2, 0], [4, 4]);

    const zones = useWarehouseStore.getState().floorZones;
    expect(zones).toHaveLength(1);
    expect(zones[0].parts?.length).toBeGreaterThanOrEqual(2);
    expect(zones[0]).toMatchObject({ minX: 0, maxX: 4, minZ: 0, maxZ: 4 });

    const outsideActualParts = useWarehouseStore.getState().addGroundItem([1, 3], 'product');
    const insideSecondPart = useWarehouseStore.getState().addGroundItem([3, 3], 'product');

    expect(outsideActualParts).toBeNull();
    expect(insideSecondPart).toBeTruthy();
  });

  it('moves an item into a scanned floor zone', () => {
    useWarehouseStore.setState({
      floorZones: [{ id: 'zone_storage', name: 'A1', kind: 'storage', minX: 10, maxX: 14, minZ: 20, maxZ: 24 }],
      items: [{ ...groundItem, palletId: 'pallet_1', groundPosition: null, layer: 2, position: 3 }],
    });

    const moved = useWarehouseStore.getState().moveItemToFloorZone('item_on_floor', 'zone_storage');
    const item = useWarehouseStore.getState().items[0];

    expect(moved).toBe(true);
    expect(item.palletId).toBeNull();
    expect(item.boxId).toBeNull();
    expect(item.shelfId).toBeNull();
    expect(item.floorZoneId).toBe('zone_storage');
    expect(item.groundPosition?.[0]).toBeGreaterThanOrEqual(10);
    expect(item.groundPosition?.[0]).toBeLessThanOrEqual(14);
    expect(item.groundPosition?.[1]).toBeGreaterThanOrEqual(20);
    expect(item.groundPosition?.[1]).toBeLessThanOrEqual(24);
    expect(item.layer).toBe(0);
    expect(item.position).toBe(0);
  });

  it('uses resized zone polygon points for floor placement', () => {
    useWarehouseStore.setState({
      floorZones: [
        {
          id: 'zone_cut',
          name: 'Cut zone',
          kind: 'storage',
          minX: 0,
          maxX: 4,
          minZ: 0,
          maxZ: 4,
          points: [
            [3, 0],
            [4, 0],
            [4, 4],
            [0, 4],
          ],
        },
      ],
      items: [{ ...groundItem, id: 'move_poly', palletId: 'pallet_1', groundPosition: null, layer: 2, position: 3 }],
    });

    expect(useWarehouseStore.getState().addGroundItem([0.5, 0.5], 'product')).toBeNull();
    expect(useWarehouseStore.getState().moveItemToFloorZone('move_poly', 'zone_cut')).toBe(true);

    const item = useWarehouseStore.getState().items.find((row) => row.id === 'move_poly');
    const [x, z] = item?.groundPosition ?? [0, 0];
    expect(x).toBeGreaterThanOrEqual(3 - z * 0.75);
    expect(x).toBeLessThanOrEqual(4);
    expect(z).toBeGreaterThanOrEqual(0);
    expect(z).toBeLessThanOrEqual(4);
  });

  it('moves an item into the first free shelf slot of a scanned shelf', () => {
    useWarehouseStore.setState({
      floorZones: [{ id: 'zone_storage', name: 'A1', kind: 'storage', minX: 10, maxX: 16, minZ: 20, maxZ: 26 }],
      shelves: [
        {
          id: 'shelf_in_zone',
          name: 'Стеллаж в зоне',
          position: [12, 0, 22],
          rotation: 0,
          beamTiers: 2,
          levelHeight: 1.8,
          rackType: 'r1300',
          width: 3.5,
          depth: 1.2,
        },
      ],
      items: [{ ...groundItem, id: 'move_me', palletId: null, boxId: null, shelfId: null, groundPosition: [0, 0], layer: 2, position: 3 }],
    });

    const moved = useWarehouseStore.getState().moveItemToShelf('move_me', 'shelf_in_zone');
    const item = useWarehouseStore.getState().items[0];

    expect(moved).toBe(true);
    expect(item.shelfId).toBe('shelf_in_zone');
    expect(item.shelfLevel).toBe(0);
    expect(item.shelfSlot).toBe(0);
    expect(item.groundPosition).toBeNull();
    expect(item.floorZoneId).toBeNull();
    expect(item.layer).toBe(0);
    expect(item.position).toBe(0);
  });

  it('stacks matching scanned items already stored on the target zone floor', () => {
    useWarehouseStore.setState({
      floorZones: [{ id: 'zone_storage', name: 'A1', kind: 'storage', minX: 10, maxX: 16, minZ: 20, maxZ: 26 }],
      shelves: [
        {
          id: 'shelf_in_zone',
          name: 'РЎС‚РµР»Р»Р°Р¶ РІ Р·РѕРЅРµ',
          position: [12, 0, 22],
          rotation: 0,
          beamTiers: 2,
          levelHeight: 1.8,
          rackType: 'r1300',
          width: 3.5,
          depth: 1.2,
        },
      ],
      items: [
        {
          ...groundItem,
          id: 'stored_item',
          name: 'Антикусь 1337',
          shelfId: null,
          shelfLevel: 0,
          shelfSlot: 0,
          groundPosition: [12, 22],
          floorZoneId: 'zone_storage',
          quantity: 1,
        },
        {
          ...groundItem,
          id: 'move_me',
          name: '  антикусь   1337  ',
          groundPosition: [0, 0],
          quantity: 1,
        },
      ],
    });

    const moved = useWarehouseStore.getState().moveItemToFloorZone('move_me', 'zone_storage');
    const items = useWarehouseStore.getState().items;
    const stored = items.find((item) => item.id === 'stored_item');

    expect(moved).toBe(true);
    expect(items.some((item) => item.id === 'move_me')).toBe(false);
    expect(stored?.quantity).toBe(2);
    expect(stored?.shelfId).toBeNull();
    expect(stored?.groundPosition).toEqual([12, 22]);
    expect(useWarehouseStore.getState().selectedItemId).toBe('stored_item');
  });

  it('does not stack a scanned zone item into a matching item on a shelf', () => {
    useWarehouseStore.setState({
      floorZones: [{ id: 'zone_storage', name: 'A1', kind: 'storage', minX: 10, maxX: 16, minZ: 20, maxZ: 26 }],
      shelves: [
        {
          id: 'shelf_in_zone',
          name: 'Shelf in zone',
          position: [12, 0, 22],
          rotation: 0,
          beamTiers: 2,
          levelHeight: 1.8,
          rackType: 'r1300',
          width: 3.5,
          depth: 1.2,
        },
      ],
      items: [
        {
          ...groundItem,
          id: 'stored_on_shelf',
          name: 'Antikus 1337',
          shelfId: 'shelf_in_zone',
          shelfLevel: 0,
          shelfSlot: 0,
          groundPosition: null,
          floorZoneId: null,
          quantity: 1,
        },
        {
          ...groundItem,
          id: 'move_me',
          name: 'Antikus 1337',
          groundPosition: [0, 0],
          quantity: 1,
        },
      ],
    });

    const moved = useWarehouseStore.getState().moveItemToFloorZone('move_me', 'zone_storage');
    const items = useWarehouseStore.getState().items;
    const shelfItem = items.find((item) => item.id === 'stored_on_shelf');
    const movedItem = items.find((item) => item.id === 'move_me');

    expect(moved).toBe(true);
    expect(shelfItem?.quantity).toBe(1);
    expect(movedItem?.shelfId).toBeNull();
    expect(movedItem?.groundPosition).not.toBeNull();
    expect(movedItem?.floorZoneId).toBe('zone_storage');
  });

  it('does not stack into an item that only has a stale floor zone marker', () => {
    useWarehouseStore.setState({
      floorZones: [{ id: 'zone_storage', name: 'A1', kind: 'storage', minX: 10, maxX: 16, minZ: 20, maxZ: 26 }],
      shelves: [
        {
          id: 'target_shelf',
          name: 'РЎС‚РµР»Р»Р°Р¶ РІ Р·РѕРЅРµ',
          position: [12, 0, 22],
          rotation: 0,
          beamTiers: 2,
          levelHeight: 1.8,
          rackType: 'r1300',
          width: 3.5,
          depth: 1.2,
        },
        {
          id: 'outside_shelf',
          name: 'РЎС‚РµР»Р»Р°Р¶ РІРЅРµ Р·РѕРЅС‹',
          position: [50, 0, 50],
          rotation: 0,
          beamTiers: 2,
          levelHeight: 1.8,
          rackType: 'r1300',
          width: 3.5,
          depth: 1.2,
        },
      ],
      items: [
        {
          ...groundItem,
          id: 'stale_item',
          name: 'Антикусь 1337',
          shelfId: 'outside_shelf',
          shelfLevel: 0,
          shelfSlot: 0,
          groundPosition: null,
          floorZoneId: 'zone_storage',
          quantity: 1,
        },
        {
          ...groundItem,
          id: 'move_me',
          name: 'Антикусь 1337',
          groundPosition: [0, 0],
          quantity: 1,
        },
      ],
    });

    const moved = useWarehouseStore.getState().moveItemToFloorZone('move_me', 'zone_storage');
    const items = useWarehouseStore.getState().items;
    const movedItem = items.find((item) => item.id === 'move_me');
    const staleItem = items.find((item) => item.id === 'stale_item');

    expect(moved).toBe(true);
    expect(staleItem?.quantity).toBe(1);
    expect(movedItem?.shelfId).toBeNull();
    expect(movedItem?.groundPosition).not.toBeNull();
    expect(movedItem?.floorZoneId).toBe('zone_storage');
  });

  it('clamps item dimensions and negative weight during item updates', () => {
    useWarehouseStore.setState({ items: [groundItem] });

    useWarehouseStore.getState().updateItemFields('item_on_floor', {
      name: '00:CLAMPED',
      sizeW: 999,
      sizeD: 999,
      sizeH: 999,
      weightKg: -20,
      quantity: 7.8,
    });

    const updated = useWarehouseStore.getState().items[0];
    expect(updated.name).toBe('00:CLAMPED');
    expect(updated.sizeW).toBeLessThan(999);
    expect(updated.sizeD).toBeLessThan(999);
    expect(updated.sizeH).toBeLessThanOrEqual(2.2);
    expect(updated.weightKg).toBe(0);
    expect(updated.quantity).toBe(7.8);
  });

  it('keeps zero and fractional production stock when editing and merging floor items',()=>{
    useWarehouseStore.setState({floorZones:[{id:'fraction_zone',name:'Зона',kind:'storage',minX:10,maxX:16,minZ:20,maxZ:26}],
      items:[{...groundItem,id:'stored',name:'Материал',quantity:0.125,groundPosition:[12,22],floorZoneId:'fraction_zone'},
        {...groundItem,id:'moving',name:'Материал',quantity:0.375,groundPosition:[0,0]}]});
    expect(useWarehouseStore.getState().moveItemToFloorZone('moving','fraction_zone')).toBe(true);
    expect(useWarehouseStore.getState().items.find(i=>i.id==='stored')?.quantity).toBe(0.5);
    useWarehouseStore.getState().updateItemFields('stored',{quantity:0});
    expect(buildWarehouseSnapshotFromState(useWarehouseStore.getState()).items.find(i=>i.id==='stored')?.quantity).toBe(0);
  });

  it('moves an item from the floor onto a pallet and clears standalone placement', () => {
    useWarehouseStore.setState({
      shelves: [
        {
          id: 'shelf_1',
          name: 'Стеллаж 1',
          position: [0, 0, 0],
          rotation: 0,
          beamTiers: 2,
          levelHeight: 1.8,
          rackType: 'r1300',
          width: 3.5,
          depth: 1.2,
        },
      ],
      pallets: [
        {
          id: 'pallet_1',
          name: 'Палета 1',
          shelfId: 'shelf_1',
          shelfLevel: 0,
          position: 0,
          sizeW: 0.775,
          sizeD: 1.2,
          sizeH: 0.145,
        },
      ],
      items: [groundItem],
    });

    const moved = useWarehouseStore.getState().moveItemToPallet('item_on_floor', 'pallet_1');

    const item = useWarehouseStore.getState().items[0];
    expect(moved).toBe(true);
    expect(item.palletId).toBe('pallet_1');
    expect(item.boxId).toBeNull();
    expect(item.layer).toBe(0);
    expect(item.position).toBe(0);
  });

  it('moves a pallet from a shelf onto a floor zone', () => {
    useWarehouseStore.setState({
      floorZones: [{ id: 'zone_storage', name: 'A1', kind: 'storage', minX: 10, maxX: 16, minZ: 20, maxZ: 26 }],
      shelves: [
        {
          id: 'shelf_1',
          name: 'Shelf 1',
          position: [0, 0, 0],
          rotation: 0,
          beamTiers: 2,
          levelHeight: 1.8,
          rackType: 'r1300',
          width: 3.5,
          depth: 1.2,
        },
      ],
      pallets: [
        {
          id: 'pallet_1',
          name: 'Pallet 1',
          shelfId: 'shelf_1',
          shelfLevel: 0,
          position: 0,
          sizeW: 0.775,
          sizeD: 1.2,
          sizeH: 0.145,
        },
      ],
      items: [{ ...groundItem, id: 'item_on_pallet', palletId: 'pallet_1', groundPosition: null }],
    });

    const moved = useWarehouseStore.getState().movePalletToFloorZone('pallet_1', 'zone_storage');

    const pallet = useWarehouseStore.getState().pallets[0];
    const item = useWarehouseStore.getState().items[0];
    expect(moved).toBe(true);
    expect(pallet.shelfId).toBeNull();
    expect(pallet.floorZoneId).toBe('zone_storage');
    expect(pallet.groundPosition?.[0]).toBeGreaterThanOrEqual(10);
    expect(pallet.groundPosition?.[0]).toBeLessThanOrEqual(16);
    expect(pallet.groundPosition?.[1]).toBeGreaterThanOrEqual(20);
    expect(pallet.groundPosition?.[1]).toBeLessThanOrEqual(26);
    expect(item.palletId).toBe('pallet_1');
    expect(item.shelfId).toBeNull();
  });

  it.each(['storage', 'freeStorage', 'universal'] as const)('adds a pallet on a free spot in %s', (kind) => {
    useWarehouseStore.setState({
      floorZones: [{ id: 'zone_storage', name: 'A1', kind, minX: 10, maxX: 16, minZ: 20, maxZ: 26 }],
      pallets: [],
    });

    const outsideId = useWarehouseStore.getState().addGroundPallet([1, 1]);
    const insideId = useWarehouseStore.getState().addGroundPallet([12, 22]);

    const pallet = useWarehouseStore.getState().pallets[0];
    expect(outsideId).toBeNull();
    expect(insideId).toBeTruthy();
    expect(pallet.shelfId).toBeNull();
    expect(pallet.floorZoneId).toBe('zone_storage');
    expect(pallet.groundPosition).toEqual([12, 22]);
    expect(useWarehouseStore.getState().addGroundPallet([12, 22])).toBeNull();
    expect(useWarehouseStore.getState().pallets).toHaveLength(1);
  });

  it.each(['free', 'receiving', 'packing', 'loading'] as const)('rejects pallets in %s even with a universal zone on another floor or in another room', (kind) => {
    const bounds = { minX: 10, maxX: 16, minZ: 20, maxZ: 26 };
    useWarehouseStore.setState({
      activeRoomId: 'room_main',
      activeFloorIndex: 0,
      floorZones: [
        { ...bounds, id: 'other-room', kind: 'universal', roomId: 'other' },
        { ...bounds, id: 'upstairs', kind: 'universal', floorIndex: 1 },
        { ...bounds, id: 'here', kind },
      ],
    });
    expect(useWarehouseStore.getState().addGroundPallet([12, 22])).toBeNull();
    expect(useWarehouseStore.getState().pallets).toHaveLength(0);
  });

  it('moves floor objects continuously with one undo step and no history entry for a stationary gesture', () => {
    useWarehouseStore.setState({
      floorZones: [{ id: 'zone_storage', kind: 'storage', minX: 0, maxX: 10, minZ: 0, maxZ: 10 }],
      pallets: [{ id: 'pallet_drag', name: 'Pallet', shelfId: null, shelfLevel: 0, position: 0, groundPosition: [2, 2] }],
      boxes: [{ id: 'box_drag', name: 'Box', shelfId: null, shelfLevel: 0, position: 0, groundPosition: [3, 3], sizeW: 0.5, sizeD: 0.5, sizeH: 0.5, color: '#aaa', parentPalletId: null }],
      items: [{ ...groundItem, id: 'item_drag', groundPosition: [4, 4] }],
    });
    const store = useWarehouseStore.getState();
    expect(store.setGroundObjectPosition('pallet', 'pallet_drag', [2, 2], true)).toBe(false);
    expect(store.setGroundObjectPosition('pallet', 'pallet_drag', [5, 5], true)).toBe(true);
    expect(store.setGroundObjectPosition('pallet', 'pallet_drag', [6, 6])).toBe(true);
    expect(store.setGroundObjectPosition('box', 'box_drag', [4, 3])).toBe(true);
    expect(store.setGroundObjectPosition('item', 'item_drag', [5, 4])).toBe(true);
    expect(useWarehouseStore.getState().pallets[0].groundPosition).toEqual([6, 6]);
    expect(useWarehouseStore.getState().boxes[0].groundPosition).toEqual([4, 3]);
    expect(useWarehouseStore.getState().items[0].groundPosition).toEqual([5, 4]);
    expect(useWarehouseStore.getState().undoLastChange()).toBe(true);
    expect(useWarehouseStore.getState().pallets[0].groundPosition).toEqual([2, 2]);
  });
});
