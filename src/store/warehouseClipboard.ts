import type { Shelf, Pallet, Box, WarehouseItem, WarehouseSceneObject, WarehouseObjectType } from './warehouseStore';

type Rows = { shelves: Shelf[]; pallets: Pallet[]; boxes: Box[]; items: WarehouseItem[]; sceneObjects: WarehouseSceneObject[] };
export type ObjectClipboard = Rows & { type: WarehouseObjectType; rootId: string; anchor: [number, number] };

export function captureObject(rows: Rows, type: WarehouseObjectType, id: string): ObjectClipboard | null {
  const shelf = type === 'shelf' ? rows.shelves.find(r => r.id === id) : undefined;
  const scene = type === 'sceneObject' ? rows.sceneObjects.find(r => r.id === id) : undefined;
  const pallets = rows.pallets.filter(r => type === 'pallet' ? r.id === id : !!shelf && r.shelfId === id);
  const palletIds = new Set(pallets.map(r => r.id));
  const boxes = rows.boxes.filter(r => (type === 'box' && r.id === id) || (!!shelf && r.shelfId === id) || (!!r.parentPalletId && palletIds.has(r.parentPalletId)));
  const boxIds = new Set(boxes.map(r => r.id));
  const items = rows.items.filter(r => (type === 'item' && r.id === id) || (!!shelf && r.shelfId === id) || (!!r.palletId && palletIds.has(r.palletId)) || (!!r.boxId && boxIds.has(r.boxId)));
  const root = shelf ?? scene ?? (type === 'pallet' ? pallets[0] : type === 'box' ? boxes.find(r => r.id === id) : items.find(r => r.id === id));
  if (!root || !['shelf', 'sceneObject', 'pallet', 'box', 'item'].includes(type)) return null;
  const parentShelf = 'shelfId' in root ? rows.shelves.find(r => r.id === root.shelfId) : undefined;
  const anchor: [number, number] = shelf || scene
    ? [(shelf ?? scene)!.position[0], (shelf ?? scene)!.position[2]]
    : ('groundPosition' in root && root.groundPosition) || [parentShelf?.position[0] ?? 0, parentShelf?.position[2] ?? 0];
  return structuredClone({ type, rootId: id, anchor, shelves: shelf ? [shelf] : [], sceneObjects: scene ? [scene] : [], pallets, boxes, items });
}

export function pasteObject(clipboard: ObjectClipboard, scope: { roomId: string; floorIndex: number }, offset: number, genId: () => string, destination?: [number, number], preserveItemLinks = false) {
  const copy = structuredClone(clipboard);
  const ids = new Map<string, string>();
  const all = [...copy.shelves, ...copy.sceneObjects, ...copy.pallets, ...copy.boxes, ...copy.items];
  const productRows = new Set<typeof all[number]>(copy.items);
  const boxRows = new Set<typeof all[number]>(copy.boxes);
  all.forEach(r => ids.set(r.id, genId()));
  const ground: [number, number] = destination ?? [copy.anchor[0] + offset, copy.anchor[1] + offset];
  const shiftX = ground[0] - copy.anchor[0];
  const shiftZ = ground[1] - copy.anchor[1];
  for (const row of all) {
    const isRoot = row.id === copy.rootId;
    row.id = ids.get(row.id)!;
    // Product placements reuse their catalogue link. Equipment copies get their own identity.
    if ((copy.type === 'box' || preserveItemLinks) && productRows.has(row)) {
      (row as WarehouseItem).createdAt = new Date().toISOString();
      if (preserveItemLinks && 'qrTag' in row) Object.assign(row, { qrTag: '' });
    }
    else if (!boxRows.has(row)) row.oneCId = '';
    if ('labelId' in row) row.labelId = undefined;
    if ('locationLabelId' in row) delete row.locationLabelId;
    if ('locationEditId' in row) delete row.locationEditId;
    Object.assign(row, scope);
    if (isRoot) row.name = `${row.name || 'Объект'} — копия`;
    if ('position' in row && Array.isArray(row.position)) {
      row.position[0] += shiftX;
      row.position[2] += shiftZ;
    }
    for (const key of ['shelfId', 'parentPalletId', 'palletId', 'boxId'] as const) {
      if (key in row) {
        const linked = row as unknown as Record<string, unknown>;
        linked[key] = ids.get(linked[key] as string) ?? null;
      }
    }
    if (!Array.isArray(row.position)) (row as Pallet | Box | WarehouseItem).groundPosition = isRoot ? ground : null;
    if ('floorZoneId' in row) row.floorZoneId = null;
    if ('coilStackId' in row) row.coilStackId = null;
    if (isRoot && 'layer' in row) { row.layer = 0; row.position = 0; row.shelfSlot = undefined; }
  }
  return { shelves: copy.shelves, sceneObjects: copy.sceneObjects, pallets: copy.pallets, boxes: copy.boxes, items: copy.items, rootId: ids.get(copy.rootId)! };
}

// A copied box can itself have been copied or renamed. Never use array length as its number.
export function getNextBoxNumber(boxes: Pick<Box, 'name'>[]) {
  let highest = 0;
  for (const box of boxes) {
    const number = Number(/^Коробка\s+(\d+)(?=\s|$)/iu.exec(box.name?.trim())?.[1]);
    if (Number.isSafeInteger(number) && number < Number.MAX_SAFE_INTEGER) highest = Math.max(highest, number);
  }
  return highest + 1;
}

export function numberCopiedBoxes(copies: Box[], existing: Box[]) {
  let number = getNextBoxNumber(existing);
  for (const box of copies) box.name = `Коробка ${number++}`;
}
