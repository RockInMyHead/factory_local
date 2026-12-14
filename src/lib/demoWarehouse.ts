import type { Box, FloorZone, Pallet, Shelf, WarehouseItem, WarehouseSnapshot } from '@/store/warehouseStore';

const colors = ['#38bdf8', '#f59e0b', '#22c55e', '#ef4444', '#8b5cf6', '#14b8a6'];

export function demoWarehouseNeedsSeed(items: WarehouseItem[], shelves: Shelf[], boxes: Box[]) {
  const demoItems = items.filter((item) => item.id.startsWith('demo-item-'));
  const demoBoxes = boxes.filter((box) => box.id.startsWith('demo-box-'));
  if (!shelves.some((shelf) => shelf.id.startsWith('demo-')) || demoItems.length === 0) return true;
  if (demoItems.length !== demoBoxes.length) return true;
  if (demoBoxes.some((box) => box.sizeW !== 0.5 || box.sizeD !== 0.5 || box.sizeH !== 0.5)) return true;
  return demoItems.some((item) =>
    item.name !== 'Антикусь' || item.kind === 'coil' || !item.boxId ||
    item.sizeW !== 0.05 || item.sizeD !== 0.05 || item.sizeH !== 0.05,
  );
}

export function buildDemoWarehouse(): WarehouseSnapshot {
  const shelves: Shelf[] = Array.from({ length: 8 }, (_, index) => ({ id: `demo-shelf-${index + 1}`, name: `Стеллаж ${String(index + 1).padStart(2, '0')}`, roomId: 'demo-main', floorIndex: 0, position: [-7 + (index % 4) * 4.5, 0, -4 + Math.floor(index / 4) * 6], rotation: 0, beamTiers: 4, levelHeight: 1.65, rackType: (['r1300', 'r1550', 'r1850', 'r2200'] as const)[index % 4], width: 3.5, depth: 1.2 }));
  const pallets: Pallet[] = shelves.flatMap((shelf, shelfIndex) => Array.from({ length: 3 }, (_, level) => ({ id: `demo-pallet-${shelfIndex + 1}-${level + 1}`, name: `Палета ${shelfIndex + 1}.${level + 1}`, shelfId: shelf.id, roomId: 'demo-main', floorIndex: 0, shelfLevel: level, position: 0, parentPalletId: null, condition: (shelfIndex + level) % 9 === 0 ? 'damaged' : 'normal', sizeW: 0.78, sizeD: 1.2, sizeH: 0.145, deckCount: 3, weightKg: 22 } as Pallet)));
  const boxes: Box[] = pallets.slice(0, 18).map((pallet, index) => ({ id: `demo-box-${index + 1}`, name: `Коробка ${String(index + 1).padStart(2, '0')}`, shelfId: pallet.shelfId, roomId: 'demo-main', floorIndex: 0, shelfLevel: pallet.shelfLevel, position: index % 3, sizeW: 0.5, sizeD: 0.5, sizeH: 0.5, color: colors[index % colors.length], condition: 'normal', parentPalletId: pallet.id }));
  const items: WarehouseItem[] = boxes.map((box, index) => ({
    id: `demo-item-${index + 1}`,
    name: 'Антикусь',
    description: `Демонстрационный товар в коробке ${String(index + 1).padStart(2, '0')}`,
    color: colors[index % colors.length],
    kind: 'product',
    coilStackId: null,
    sizeW: 0.05,
    sizeD: 0.05,
    sizeH: 0.05,
    weightKg: 0.1,
    palletId: null,
    boxId: box.id,
    shelfId: null,
    roomId: 'demo-main',
    floorIndex: 0,
    groundPosition: null,
    floorZoneId: null,
    layer: 0,
    position: 0,
    quantity: 1,
    createdAt: new Date(Date.UTC(2026, 7, 1 + index)).toISOString(),
  }));
  const floorZones: FloorZone[] = [
    { id: 'demo-zone-storage', name: 'Основное хранение', kind: 'storage', roomId: 'demo-main', floorIndex: 0, minX: -11, maxX: 11, minZ: -7, maxZ: 7 },
    { id: 'demo-zone-packing', name: 'Упаковка', kind: 'packing', roomId: 'demo-main', floorIndex: 0, minX: -5, maxX: 1, minZ: 8, maxZ: 13 },
    { id: 'demo-zone-receiving', name: 'Приёмка', kind: 'receiving', roomId: 'demo-main', floorIndex: 0, minX: 3, maxX: 7, minZ: 8, maxZ: 13 },
    { id: 'demo-zone-loading', name: 'Погрузка', kind: 'loading', roomId: 'demo-main', floorIndex: 0, minX: 7.5, maxX: 11, minZ: 8, maxZ: 13 },
  ];
  return { shelves, pallets, boxes, items, floorZones, rooms: [{ id: 'demo-main', name: 'Демонстрационный склад', floors: 1 }], activeRoomId: 'demo-main', activeFloorIndex: 0, nextId: 1000 } as WarehouseSnapshot;
}
