import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {
  getEmployeeActions,
  getMobileItemInfo,
  getPublicItemInfo,
  getWarehouseState,
  getWarehouseSalesItems,
  initWarehouseSchema,
  applyMobileItemAction,
  logEmployeeAction,
  logPublicAction,
  saveWarehouseState,
  searchItems,
} from '../src/warehouse.js';

function createDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL
    );
    INSERT INTO companies (id, name) VALUES (1, 'Склад A'), (2, 'Склад B');
  `);
  initWarehouseSchema(db);
  return db;
}

function baseSnapshot(itemName = '00:0001') {
  return {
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
        condition: 'normal',
        sizeW: 0.775,
        sizeD: 1.2,
        sizeH: 0.145,
      },
    ],
    boxes: [
      {
        id: 'ground_box_1',
        name: 'Напольная коробка',
        shelfId: null,
        shelfLevel: 0,
        position: 0,
        groundPosition: [5, 2],
        sizeW: 0.5,
        sizeD: 0.5,
        sizeH: 0.4,
        color: '#d97706',
        condition: 'normal',
        parentPalletId: null,
      },
    ],
    items: [
      {
        id: 'item_pallet_1',
        name: 'На палете',
        description: '',
        color: '#3b82f6',
        palletId: 'pallet_1',
        boxId: null,
        groundPosition: null,
        layer: 0,
        position: 0,
        sizeW: 0.3,
        sizeD: 0.3,
        sizeH: 0.25,
        weightKg: 3,
        quantity: 1,
      },
      {
        id: 'ground_item_1',
        name: itemName,
        description: 'Товар на полу',
        color: '#22c55e',
        palletId: null,
        boxId: null,
        groundPosition: [4, 2],
        layer: 0,
        position: 0,
        sizeW: 0.4,
        sizeD: 0.5,
        sizeH: 0.25,
        weightKg: 1,
        quantity: 1,
      },
    ],
    layerAddTargetByPallet: { pallet_1: 1 },
    nextId: 10,
    pendingItemDims: { sizeW: 0.3, sizeD: 0.3, sizeH: 0.25 },
    floorZones: [{ id: 'zone_1', kind: 'storage', minX: 0, maxX: 10, minZ: 0, maxZ: 10 }],
  };
}

test('warehouse state is isolated by company and keeps floor objects searchable', () => {
  const db = createDb();

  saveWarehouseState(db, 1, baseSnapshot('00:COMPANY-A'));
  saveWarehouseState(db, 2, {
    ...baseSnapshot('00:COMPANY-B'),
    shelves: [],
    pallets: [],
    boxes: [],
    items: [
      {
        ...baseSnapshot().items[1],
        id: 'ground_item_company_b',
        name: '00:COMPANY-B',
        groundPosition: [8, 8],
      },
    ],
  });

  const companyAState = getWarehouseState(db, 1);
  const companyBState = getWarehouseState(db, 2);

  assert.deepEqual(
    companyAState.items.map((item) => item.name).sort(),
    ['00:COMPANY-A', 'На палете'].sort(),
  );
  assert.deepEqual(companyBState.items.map((item) => item.name), ['00:COMPANY-B']);
  assert.deepEqual(companyAState.items.find((item) => item.id === 'ground_item_1').groundPosition, [4, 2]);

  const foundInA = searchItems(db, '00:COMPANY-A', 1);
  const notFoundInB = searchItems(db, '00:COMPANY-A', 2);

  assert.equal(foundInA.length, 1);
  assert.equal(foundInA[0].objectType, 'item');
  assert.deepEqual(foundInA[0].groundPosition, [4, 2]);
  assert.equal(notFoundInB.length, 0);
});

test('companies can save warehouse snapshots with the same object ids', () => {
  const db = createDb();

  saveWarehouseState(db, 1, baseSnapshot('00:SAME-A'));
  saveWarehouseState(db, 2, baseSnapshot('00:SAME-B'));

  const companyAState = getWarehouseState(db, 1);
  const companyBState = getWarehouseState(db, 2);

  assert.equal(companyAState.shelves[0].id, 'shelf_1');
  assert.equal(companyBState.shelves[0].id, 'shelf_1');
  assert.equal(searchItems(db, '00:SAME-A', 1)[0].objectName, '00:SAME-A');
  assert.equal(searchItems(db, '00:SAME-B', 2)[0].objectName, '00:SAME-B');
  assert.deepEqual(searchItems(db, '00:SAME-B', 1), []);
});

test('public item lookup returns standalone floor items for QR pages', () => {
  const db = createDb();
  saveWarehouseState(db, 1, baseSnapshot('00:PUBLIC-FLOOR'));

  const publicInfo = getPublicItemInfo(db, 'ground_item_1');

  assert.equal(publicInfo.name, '00:PUBLIC-FLOOR');
  assert.deepEqual(publicInfo.groundPosition, [4, 2]);
  assert.equal(publicInfo.palletId, null);
  assert.equal(publicInfo.boxId, null);
});

test('warehouse metadata round-trips floor zones, next id and pending item dimensions', () => {
  const db = createDb();
  const snapshot = baseSnapshot('00:META');
  snapshot.nextId = 42;
  snapshot.pendingItemDims = { sizeW: 0.44, sizeD: 0.55, sizeH: 0.66 };
  snapshot.floorZones = [
    { id: 'storage_zone', kind: 'storage', minX: 1, maxX: 5, minZ: 2, maxZ: 7 },
    { id: 'free_zone', kind: 'free', minX: 6, maxX: 9, minZ: 2, maxZ: 7 },
  ];

  saveWarehouseState(db, 1, snapshot);

  const loaded = getWarehouseState(db, 1);
  assert.equal(loaded.nextId, 42);
  assert.deepEqual(loaded.pendingItemDims, { sizeW: 0.44, sizeD: 0.55, sizeH: 0.66 });
  assert.deepEqual(loaded.floorZones, snapshot.floorZones);
  assert.deepEqual(loaded.layerAddTargetByPallet, { pallet_1: 1 });
});

test('warehouse shelves round-trip per-level load limits', () => {
  const db = createDb();
  const snapshot = baseSnapshot('00:SHELF-LOADS');
  snapshot.shelves[0].beamTiers = 3;
  snapshot.shelves[0].rackType = 'r1850';
  snapshot.shelves[0].levelLoadLimitsKg = [900, 1850, 2400];

  saveWarehouseState(db, 1, snapshot);

  const loaded = getWarehouseState(db, 1);
  assert.deepEqual(loaded.shelves[0].levelLoadLimitsKg, [900, 1850, 2400]);
});

test('search returns floor boxes and their ground position', () => {
  const db = createDb();
  saveWarehouseState(db, 1, baseSnapshot('00:BOX-SEARCH'));

  const rows = searchItems(db, 'Напольная коробка', 1);

  assert.equal(rows.length, 1);
  assert.equal(rows[0].objectType, 'box');
  assert.equal(rows[0].objectId, 'ground_box_1');
  assert.equal(rows[0].shelfName, 'Зона хранения');
  assert.deepEqual(rows[0].groundPosition, [5, 2]);
});

test('direct shelf items are searchable and routable without pallets', () => {
  const db = createDb();
  const snapshot = baseSnapshot('00:DIRECT-SHELF');
  snapshot.items.push({
    id: 'direct_shelf_item_1',
    name: '00:DIRECT-SHELF-ITEM',
    description: 'Товар лежит прямо на стеллаже',
    color: '#0ea5e9',
    palletId: null,
    boxId: null,
    shelfId: 'shelf_1',
    shelfLevel: 1,
    shelfSlot: 2,
    groundPosition: null,
    layer: 0,
    position: 0,
    sizeW: 0.3,
    sizeD: 0.3,
    sizeH: 0.25,
    weightKg: 2,
    quantity: 1,
  });
  saveWarehouseState(db, 1, snapshot);

  const loaded = getWarehouseState(db, 1).items.find((item) => item.id === 'direct_shelf_item_1');
  assert.equal(loaded.shelfId, 'shelf_1');
  assert.equal(loaded.shelfLevel, 1);
  assert.equal(loaded.shelfSlot, 2);

  const search = searchItems(db, '00:DIRECT-SHELF-ITEM', 1);
  assert.equal(search.length, 1);
  assert.equal(search[0].shelfName, 'Стеллаж 1');
  assert.equal(search[0].shelfLevel, 1);
  assert.equal(search[0].palletSlot, 2);

  const mobile = getMobileItemInfo(db, 1, '00:DIRECT-SHELF-ITEM');
  assert.equal(mobile.objectType, 'item');
  assert.equal(mobile.item.location, 'Стеллаж 1, ярус 2');
  assert.deepEqual(mobile.item.groundPosition, [0.4375, 0]);
});

test('public QR actions update quantity and remove empty items', () => {
  const db = createDb();
  const snapshot = baseSnapshot('00:QTY');
  snapshot.items[1].quantity = 3;
  saveWarehouseState(db, 1, snapshot);

  logPublicAction(db, 'ground_item_1', 'update_qty', 'scanner', -2);
  let item = getPublicItemInfo(db, 'ground_item_1');
  assert.equal(item.quantity, 1);

  logPublicAction(db, 'ground_item_1', 'update_qty', 'scanner', -1);
  item = getPublicItemInfo(db, 'ground_item_1');
  assert.equal(item, null);
});

test('mobile QR lookup is scoped by company and can use 1C item id', () => {
  const db = createDb();
  saveWarehouseState(db, 1, baseSnapshot('00:MOBILE-A'));
  saveWarehouseState(db, 2, {
    ...baseSnapshot('00:MOBILE-B'),
    items: [{ ...baseSnapshot().items[1], id: 'same_internal_id', name: '00:MOBILE-B' }],
  });

  const foundA = getMobileItemInfo(db, 1, '00:MOBILE-A');
  const foundB = getMobileItemInfo(db, 2, '00:MOBILE-A');

  assert.equal(foundA.item.name, '00:MOBILE-A');
  assert.equal(foundA.item.location, 'Пол: X 4.00, Z 2.00');
  assert.equal(foundA.floorZones.length, 1);
  assert.equal(foundB, null);
});

test('mobile QR lookup opens boxes by 1C id for employees', () => {
  const db = createDb();
  const snapshot = baseSnapshot('00:MOBILE-ITEM');
  snapshot.boxes[0].name = 'BOX-1C-001';
  snapshot.items.push({
    ...snapshot.items[1],
    id: 'boxed_item_1',
    name: '00:INSIDE-BOX',
    boxId: 'ground_box_1',
    groundPosition: null,
  });
  saveWarehouseState(db, 1, snapshot);

  const found = getMobileItemInfo(db, 1, 'BOX-1C-001');

  assert.equal(found.objectType, 'box');
  assert.equal(found.item.name, 'BOX-1C-001');
  assert.equal(found.item.quantity, 1);
  assert.equal(found.item.contents[0].name, '00:INSIDE-BOX');
  assert.equal(found.item.location, 'Пол: X 5.00, Z 2.00');
});

test('mobile QR lookup opens pallets, shelves and zones by assigned QR names', () => {
  const db = createDb();
  const snapshot = baseSnapshot('00:MOBILE-OBJECTS');
  snapshot.shelves[0].name = 'SHELF-1C-001';
  snapshot.pallets[0].name = 'PALLET-1C-001';
  snapshot.floorZones[0].name = 'ZONE-1C-001';
  saveWarehouseState(db, 1, snapshot);

  const pallet = getMobileItemInfo(db, 1, 'PALLET-1C-001');
  const shelf = getMobileItemInfo(db, 1, 'SHELF-1C-001');
  const zone = getMobileItemInfo(db, 1, 'ZONE-1C-001');

  assert.equal(pallet.objectType, 'pallet');
  assert.equal(pallet.item.contents.some((entry) => entry.name === 'На палете'), true);
  assert.deepEqual(pallet.item.groundPosition, [-1.3125, 0]);
  assert.equal(shelf.objectType, 'shelf');
  assert.equal(shelf.item.contents.some((entry) => entry.name === 'PALLET-1C-001'), true);
  assert.deepEqual(shelf.item.groundPosition, [0, 0]);
  assert.equal(zone.objectType, 'zone');
  assert.equal(zone.item.contents.some((entry) => entry.name === '00:MOBILE-OBJECTS'), true);
});

test('mobile QR lookup returns route coordinates for nested pallet and box objects', () => {
  const db = createDb();
  const snapshot = baseSnapshot('00:MOBILE-NESTED');
  snapshot.items[0].name = '00:PALLET-NESTED';
  snapshot.boxes.push({
    ...snapshot.boxes[0],
    id: 'box_on_pallet_1',
    name: 'BOX-ON-PALLET',
    parentPalletId: 'pallet_1',
    groundPosition: null,
  });
  snapshot.items.push({
    ...snapshot.items[1],
    id: 'item_in_box_on_pallet',
    name: '00:BOXED-NESTED',
    boxId: 'box_on_pallet_1',
    groundPosition: null,
  });
  saveWarehouseState(db, 1, snapshot);

  const palletItem = getMobileItemInfo(db, 1, '00:PALLET-NESTED');
  const palletBox = getMobileItemInfo(db, 1, 'BOX-ON-PALLET');
  const boxedItem = getMobileItemInfo(db, 1, '00:BOXED-NESTED');

  assert.deepEqual(palletItem.item.groundPosition, [-1.3125, 0]);
  assert.deepEqual(palletBox.item.groundPosition, [-1.3125, 0]);
  assert.deepEqual(boxedItem.item.groundPosition, [-1.3125, 0]);
});

test('mobile QR lookup accepts public item URLs from phone scanners', () => {
  const db = createDb();
  const snapshot = baseSnapshot('00:MOBILE-URL');
  snapshot.pallets[0].name = 'PALLET-URL-001';
  saveWarehouseState(db, 1, snapshot);

  const itemUrl = 'https://open-factory.ru/public/item/00%3AMOBILE-URL';
  const encodedPalletUrl = encodeURIComponent('https://open-factory.ru/public/item/PALLET-URL-001');

  const item = getMobileItemInfo(db, 1, itemUrl);
  const pallet = getMobileItemInfo(db, 1, encodedPalletUrl);

  assert.equal(item.objectType, 'item');
  assert.equal(item.item.name, '00:MOBILE-URL');
  assert.equal(pallet.objectType, 'pallet');
  assert.equal(pallet.item.name, 'PALLET-URL-001');
});

test('mobile QR actions can move and delete boxes inside company', () => {
  const db = createDb();
  const snapshot = baseSnapshot('00:MOBILE-ITEM');
  snapshot.boxes[0].name = 'BOX-ACTION-001';
  saveWarehouseState(db, 1, snapshot);

  let data = applyMobileItemAction(db, 1, 'BOX-ACTION-001', 'move', 'worker@example.com', {
    groundX: 3,
    groundZ: 4,
  });
  assert.equal(data.objectType, 'box');
  assert.deepEqual(data.item.groundPosition, [3, 4]);

  data = applyMobileItemAction(db, 1, 'BOX-ACTION-001', 'remove_one', 'worker@example.com');
  assert.equal(data.item, null);
  assert.equal(getMobileItemInfo(db, 1, 'BOX-ACTION-001'), null);
});

test('mobile QR actions add, remove and move floor items inside company', () => {
  const db = createDb();
  const snapshot = baseSnapshot('00:MOBILE-ACTION');
  snapshot.items[1].quantity = 2;
  saveWarehouseState(db, 1, snapshot);

  let data = applyMobileItemAction(db, 1, '00:MOBILE-ACTION', 'add_one', 'worker@example.com');
  assert.equal(data.item.quantity, 3);

  data = applyMobileItemAction(db, 1, '00:MOBILE-ACTION', 'move', 'worker@example.com', {
    groundX: 7,
    groundZ: 8,
  });
  assert.deepEqual(data.item.groundPosition, [7, 8]);
  assert.equal(data.item.palletId, null);
  assert.equal(data.item.boxId, null);

  applyMobileItemAction(db, 1, '00:MOBILE-ACTION', 'remove_one', 'worker@example.com');
  data = applyMobileItemAction(db, 1, '00:MOBILE-ACTION', 'remove_one', 'worker@example.com');
  assert.equal(data.item.quantity, 1);

  data = applyMobileItemAction(db, 1, '00:MOBILE-ACTION', 'remove_one', 'worker@example.com');
  assert.equal(data.item, null);
  assert.equal(getMobileItemInfo(db, 1, '00:MOBILE-ACTION'), null);
});

test('saving a company snapshot replaces only that company data', () => {
  const db = createDb();
  saveWarehouseState(db, 1, baseSnapshot('00:A-OLD'));
  saveWarehouseState(db, 2, {
    ...baseSnapshot('00:B-STABLE'),
    shelves: [{ ...baseSnapshot().shelves[0], id: 'company_b_shelf' }],
    pallets: [{ ...baseSnapshot().pallets[0], id: 'company_b_pallet', shelfId: 'company_b_shelf' }],
    boxes: [{ ...baseSnapshot().boxes[0], id: 'company_b_ground_box' }],
    items: [
      { ...baseSnapshot().items[0], id: 'company_b_pallet_item', palletId: 'company_b_pallet' },
      { ...baseSnapshot().items[1], id: 'company_b_ground_item', name: '00:B-STABLE' },
    ],
  });

  saveWarehouseState(db, 1, {
    ...baseSnapshot('00:A-NEW'),
    shelves: [],
    pallets: [],
    boxes: [],
    items: [
      {
        ...baseSnapshot().items[1],
        id: 'a_new_floor_item',
        name: '00:A-NEW',
        groundPosition: [1, 1],
      },
    ],
    layerAddTargetByPallet: {},
  });

  assert.deepEqual(getWarehouseState(db, 1).items.map((item) => item.name), ['00:A-NEW']);
  assert.deepEqual(
    getWarehouseState(db, 2).items.map((item) => item.name).sort(),
    ['00:B-STABLE', 'На палете'].sort(),
  );
});

test('employee action history is scoped to a single warehouse company', () => {
  const db = createDb();

  logEmployeeAction(db, {
    companyId: 1,
    userId: 10,
    userLogin: 'worker-a@example.com',
    actionType: 'add',
    targetType: 'item',
    targetId: 'item_a',
    targetName: '00:A',
    details: 'added on floor',
  });
  logEmployeeAction(db, {
    companyId: 2,
    userId: 20,
    userLogin: 'worker-b@example.com',
    actionType: 'remove',
    targetType: 'item',
    targetId: 'item_b',
    targetName: '00:B',
    details: 'removed',
  });

  const actionsA = getEmployeeActions(db, 1);
  const actionsB = getEmployeeActions(db, 2);

  assert.equal(actionsA.length, 1);
  assert.equal(actionsA[0].user_login, 'worker-a@example.com');
  assert.equal(actionsA[0].target_name, '00:A');
  assert.equal(actionsB.length, 1);
  assert.equal(actionsB[0].user_login, 'worker-b@example.com');
});

test('1C item ID survives saving and reloading a warehouse and can be cleared', () => {
  const db = createDb();
  try {
    const snapshot = baseSnapshot('Тестовая гайка M8');
    const id = '1e6570f6-d83f-11f1-8358-4ab9ed257691';
    snapshot.items[0].oneCId = id;
    saveWarehouseState(db, 1, snapshot);
    const loaded = getWarehouseState(db, 1);
    const item = loaded.items.find(item => item.id === snapshot.items[0].id);
    assert.equal(item.oneCId, id);
    assert.equal(getWarehouseState(db, 2).items.length, 0);
    delete item.oneCId;
    saveWarehouseState(db, 1, loaded);
    assert.equal(getWarehouseState(db, 1).items.find(row => row.id === item.id).oneCId, id);
    const updated = getWarehouseState(db, 1);
    updated.items.find(row => row.id === item.id).oneCId = '';
    saveWarehouseState(db, 1, updated);
    assert.equal(getWarehouseState(db, 1).items.find(row => row.id === item.id).oneCId, '');
  } finally {
    db.close();
  }
});

test('keeps rack addresses and batches, rejects lost stock and stale writes', () => {
  const db = createDb();
  const state = baseSnapshot();
  state.items[0].batchNumber = 'A-75';
  saveWarehouseState(db, 1, state);
  const saved = getWarehouseState(db, 1);
  const shelf = saved.shelves[0];
  const location = 'warehouse-location:1:' + shelf.locationLabelId;
  const label = 'warehouse-label:1:pallet:' + saved.pallets[0].labelId;
  const product = 'warehouse-object:1:item:' + state.items[0].id;
  assert.equal(getMobileItemInfo(db,1,product).item.batchNumber,'A-75');
  assert.equal(getMobileItemInfo(db,2,product),null);
  assert.equal(getMobileItemInfo(db,1,'warehouse-object:1:box:'+state.items[0].id),null);
  assert.equal(getMobileItemInfo(db, 1, location + ':0:0').item.contents[0].id, 'pallet_1');
  assert.equal(getMobileItemInfo(db, 2, location + ':0:0'), null);
  assert.equal(getMobileItemInfo(db, 1, 'shelf-slot:shelf_1:0:0').item.contents[0].id, 'pallet_1');
  assert.equal(saved.items.find(i=>i.id === state.items[0].id).batchNumber, 'A-75');
  shelf.removedLevels = [0];
  assert.throws(() => saveWarehouseState(db,1,saved), {code:'TIER_CONFLICT'});
  assert.throws(() => saveWarehouseState(db,1,{...saved,pallets:[],items:[]}), {code:'TIER_CONFLICT'});
  shelf.removedLevels = [1];
  saved.pallets[0].name = 'Новое имя';
  saveWarehouseState(db,1,saved);
  assert.equal(getMobileItemInfo(db,1,label).item.name, 'Новое имя');
  assert.equal(getMobileItemInfo(db,1,location + ':1'), null);
  assert.equal(getMobileItemInfo(db,1,location + ':0:0').item.contents[0].id,'pallet_1');
  assert.throws(() => saveWarehouseState(db,1,saved),{code:'STALE_WAREHOUSE_SNAPSHOT'});
  const hidden = getWarehouseState(db,1);
  assert.deepEqual(hidden.shelves[0].removedLevels,[1]);
  hidden.shelves[0].removedLevels = [];
  saveWarehouseState(db,1,hidden);
  assert.ok(getMobileItemInfo(db,1,location + ':1'));
  const changed = getWarehouseState(db,1);
  changed.shelves[0].slotColumns = 8;
  saveWarehouseState(db,1,changed);
  assert.equal(getMobileItemInfo(db,1,location + ':1'),null);
  db.close();
});

test('virtual stock excludes hidden placements and retains the flag after a legacy save', () => {
  const db = createDb();
  const fixture = baseSnapshot();
  fixture.items[0].hiddenForSales = true;
  fixture.items[1].name = fixture.items[0].name;
  saveWarehouseState(db, 1, fixture);
  saveWarehouseState(db, 2, baseSnapshot());
  const physical = getWarehouseState(db, 1);
  assert.equal(physical.items.length, 2);
  assert.equal(physical.items.find(item=>item.id==='item_pallet_1').hiddenForSales, true);
  assert.equal(getWarehouseSalesItems(db, 2).length, 2);
  const legacy = { ...physical, items: physical.items.map(({hiddenForSales,...item})=>item) };
  saveWarehouseState(db, 1, legacy);
  assert.deepEqual(getWarehouseSalesItems(db, 1).map(item=>item.id), ['ground_item_1']);
  const edited = getWarehouseState(db, 1);
  edited.items.find(item=>item.id==='item_pallet_1').hiddenForSales = false;
  saveWarehouseState(db, 1, edited);
  assert.equal(getWarehouseSalesItems(db, 1).length, 2);
});

test('keeps unpacked items unassigned across saves and clears the marker on placement', () => {
  const db = createDb();
  try {
    const snapshot = baseSnapshot();
    const [item] = snapshot.items;
    Object.assign(item, { shelfId: null, boxId: null, palletId: null, groundPosition: null, pendingPlacement: [2,3] });
    saveWarehouseState(db, 1, snapshot);
    const saved = getWarehouseState(db, 1);
    const unpacked = saved.items.find(row => row.id === item.id);
    assert.deepEqual(unpacked.pendingPlacement, [2,3]);
    assert.equal(unpacked.quantity, item.quantity ?? 1);
    unpacked.groundPosition = [2,3];
    saveWarehouseState(db, 1, saved);
    assert.equal(getWarehouseState(db, 1).items.find(row => row.id === item.id).pendingPlacement, undefined);
  } finally { db.close(); }
});

test('a rack box and its saved contents resolve by the company-scoped QR', () => {
  const db = createDb();
  const snapshot = baseSnapshot();
  const box = { ...snapshot.boxes[0], id: 'rack-box', name: 'Крепёж', shelfId: 'shelf_1', position: 1, groundPosition: null };
  const item = { ...snapshot.items[1], id: 'bolt-1', name: 'Болт М10', boxId: box.id, quantity: 3, groundPosition: null };
  saveWarehouseState(db, 1, { ...snapshot, boxes: [box], items: [item] });
  saveWarehouseState(db, 2, { ...snapshot, boxes: [box], items: [] });

  const saved = getWarehouseState(db, 1);
  assert.equal(saved.items[0].boxId, box.id);
  assert.equal(saved.items[0].quantity, 3);

  const payload = 'warehouse-object:1:box:rack-box';
  const found = getMobileItemInfo(db, 1, 'https://example.test/public/item/' + encodeURIComponent(payload));
  assert.equal(found.objectType, 'box');
  assert.equal(found.item.id, box.id);
  assert.equal(found.item.contents[0].quantity, 3);
  assert.equal(getMobileItemInfo(db, 2, payload), null);
  assert.equal(getMobileItemInfo(db, 1, 'warehouse-object:1:box:Крепёж'), null);
});
