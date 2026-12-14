import { describe, expect, it } from 'vitest';
import { snapshotDrawing } from './drawing';
import type { PlanState } from './model';
import type { Warehouse2DPlan } from '@/store/warehouseStore';

const plan: Warehouse2DPlan = { roomId: 'a', floorIndex: 0, width: 20, depth: 20, elements: [], updatedAt: '' };

describe('saved warehouse drawing projection', () => {
  it('places a pallet in its rotated shelf slot and isolates other rooms and floors', () => {
    const state = {
      shelves: [
        { id: 'rack', name: 'Rack', roomId: 'a', floorIndex: 0, position: [3, 0, 4], width: 4, depth: 2, slotColumns: 2, slotRows: 1, rotation: Math.PI / 2 },
        { id: 'upstairs', roomId: 'a', floorIndex: 1 },
        { id: 'elsewhere', roomId: 'b', floorIndex: 0 },
      ],
      pallets: [
        { id: 'p', name: 'Pallet', shelfId: 'rack', position: 0, shelfLevel: 0 },
        { id: 'hidden', shelfId: 'upstairs' },
        { id: 'floor', name: 'Floor', shelfId: null, roomId: 'a', floorIndex: 0, groundPosition: [8, 9] },
      ],
    } as unknown as PlanState;
    const before = JSON.stringify(state);
    const result = snapshotDrawing(state, plan);
    expect(result.objects.map(o => o.id)).toEqual(['rack', 'p', 'floor']);
    const pallet = result.objects.find(o => o.id === 'p')!;
    expect(pallet.x).toBeCloseTo(3);
    expect(pallet.z).toBeCloseTo(3);
    expect(pallet.rotation).toBeCloseTo(Math.PI / 2);
    expect(JSON.stringify(state)).toBe(before);
  });

  it('preserves polygon zones and does not duplicate plan-linked 3D objects', () => {
    const points = [[0, 0], [4, 0], [2, 3]];
    const state = {
      floorZones: [{ id: 'zone', kind: 'storage', roomId: 'a', floorIndex: 0, points }],
      sceneObjects: [
        { id: 'plan2d:door', kind: 'door', roomId: 'a', floorIndex: 0 },
        { id: 'floor', kind: 'floor', roomId: 'a', floorIndex: 0 },
      ],
      boxes: [{ id: 'nested', parentPalletId: 'p', groundPosition: [0, 0] }],
      items: [{ id: 'nested-item', boxId: 'nested', groundPosition: [0, 0] }],
    } as unknown as PlanState;
    const result = snapshotDrawing(state, plan);
    expect(result.objects).toEqual([]);
    expect(result.zones[0].parts).toEqual([points]);
  });
});
