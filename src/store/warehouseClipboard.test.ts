import { describe, expect, it } from 'vitest';
import { captureObject, pasteObject } from './warehouseClipboard';
import type { Shelf, Pallet, Box, WarehouseItem } from './warehouseStore';

const rows = {
  shelves: [{ id: 's', name: 'Стеллаж', position: [2, 0, 3], width: 3.5, rotation: 1, levelHeights: [1, 2] } as Shelf],
  pallets: [{ id: 'p', name: 'Палета', shelfId: 's', oneCId: 'external' } as Pallet],
  boxes: [{ id: 'b', name: 'Коробка', shelfId: 's', parentPalletId: 'p' } as Box],
  items: [{ id: 'i', name: 'Товар', palletId: 'p', boxId: 'b', layer: 2, position: 3 } as WarehouseItem],
  sceneObjects: [],
};
describe('object clipboard', () => {
  it('places a copy at an explicit cursor destination', () => {
    const clipboard = captureObject(rows, 'shelf', 's')!;
    let id = 0;
    const copy = pasteObject(clipboard, { roomId: 'new', floorIndex: 0 }, 5, () => `cursor-${++id}`, [20, -15]);
    expect(copy.shelves[0].position).toEqual([20, 0, -15]);
    expect(copy.pallets[0].shelfId).toBe(copy.rootId);
    expect(rows.shelves[0].position).toEqual([2, 0, 3]);
  });
  it('copies nested content with new links and independent data', () => {
    const clipboard = captureObject(rows, 'shelf', 's')!;
    let id = 0;
    const copy = pasteObject(clipboard, { roomId: 'new', floorIndex: 1 }, 5, () => `new-${++id}`);
    expect(copy.shelves[0].position).toEqual([7, 0, 8]);
    expect(copy.pallets[0].shelfId).toBe(copy.rootId);
    expect(copy.boxes[0].parentPalletId).toBe(copy.pallets[0].id);
    expect(copy.items[0].boxId).toBe(copy.boxes[0].id);
    expect(copy.pallets[0].oneCId).toBe('');
    expect(copy.items[0].roomId).toBe('new');
    copy.shelves[0].levelHeights![0] = 99;
    expect(rows.shelves[0].levelHeights![0]).toBe(1);
    expect(clipboard.shelves[0].levelHeights![0]).toBe(1);
  });
  it('detaches a copied pallet but keeps its content', () => {
    const clipboard = captureObject(rows, 'pallet', 'p')!;
    const copy = pasteObject(clipboard, { roomId: 'new', floorIndex: 0 }, 2, (() => { let n = 0; return () => `${++n}`; })());
    expect(copy.pallets[0].shelfId).toBeNull();
    expect(copy.pallets[0].groundPosition).toEqual([4, 5]);
    expect(copy.boxes[0].parentPalletId).toBe(copy.rootId);
    expect(copy.boxes[0].groundPosition).toBeNull();
  });
  it('rejects missing and unsupported selections', () => {
    expect(captureObject(rows, 'shelf', 'missing')).toBeNull();
    expect(captureObject(rows, 'zone', 's')).toBeNull();
  });
});
