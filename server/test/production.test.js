import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {
  createProductionOrderFromDemand,
  getFinishedReservation,
  reserveDemandFinishedStock,
  createProductionProduct,
  createProductionDemand,
  expandSemiFinishedDemands,
  createExpectedReceipt,
  createMaterialPurchaseOrderFromMrp,
  listMaterialPurchaseOrders,
  updateMaterialPurchaseOrderStatus,
  issueProductionOrderMaterials,
  returnProductionOrderMaterials,
  listProductionStockMovements,
  listExpectedReceipts,
  updateExpectedReceiptStatus,
  deleteProductionProduct,
  deleteProductionDemand,
  createCrpRunForDemand,
  createMrpRunForDemand,
  getProductionDemand,
  getProductionProduct,
  initProductionSchema,
  listCrpRuns,
  listMrpRuns,
  listProductionOrders,
  listProductionDemands,
  listProductionProducts,
  planDemandFulfillment,
  updateProductionDemand,
  updateProductionOrderStatus,
  updateProductionProduct,
} from '../src/production.js';
import { getOperationActor, listOrderOperations, updateOrderOperation } from '../src/productionExecution.js';
import { saveWorkCenter, saveCapacityException, listWorkCenters, listCapacityExceptions, deleteCapacityException, planningWindow } from '../src/productionCapacity.js';

test('nested semi-finished BOM expands once and rejects a cycle without losing the saved BOM', () => {
  const db = createDb();
  const part = createProductionProduct(db, 1, { name: 'Деталь', skuItemId: 'part' });
  const assembly = createProductionProduct(db, 1, { name: 'Узел', skuItemId: 'assembly',
    bomItems: [{ componentProductId: part.id, quantityPerUnit: 2 }] });
  const finished = createProductionProduct(db, 1, { name: 'Изделие', skuItemId: 'finished',
    bomItems: [{ componentProductId: assembly.id, quantityPerUnit: 1 }] });
  assert.throws(() => updateProductionProduct(db, 1, part.id, {
    bomItems: [{ componentProductId: finished.id, quantityPerUnit: 1 }],
  }), /Циклическая спецификация/);
  assert.equal(getProductionProduct(db, 1, part.id).bomItems.length, 0);
  const demand = createProductionDemand(db, 1, { productId: finished.id, title: 'Партия', quantity: 3 });
  const first = expandSemiFinishedDemands(db, 1, demand.id);
  assert.equal(first.createdDemandIds.length, 2);
  assert.equal(expandSemiFinishedDemands(db, 1, demand.id).createdDemandIds.length, 0);
  const children = listProductionDemands(db, 1).filter((row) => first.createdDemandIds.includes(row.id));
  assert.equal(children.find((row) => row.productId === assembly.id).quantity, 3);
  assert.equal(children.find((row) => row.productId === part.id).quantity, 6);
  db.close();
});

// Planning fixtures use fixed November and December 2026 due dates.
test.beforeEach(t => t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-15T12:00:00Z') }));

function createDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL
    );
    INSERT INTO companies (id, name) VALUES (1, 'Завод A'), (2, 'Завод B');
  `);
  initProductionSchema(db);
  for (const name of ['Цех 1', 'Цех сварки']) saveWorkCenter(db, 1, { name, shiftMinutes: 480, shiftsPerDay: 1, resourceCount: 1, workingDays: [1, 2, 3, 4, 5, 6, 7] });
  return db;
}

test('purchase order uses demand-scoped receipts and never receives stock twice', () => {
  const db = createDb();
  createItemsTable(db);
  db.prepare('INSERT INTO items VALUES (?, ?, ?, ?)').run('steel', 1, 'Сталь', 0);
  const product = createProductionProduct(db, 1, { name: 'Изделие', bomItems: [
    { materialItemId: 'steel', materialName: 'Сталь', quantityPerUnit: 2, uom: 'кг' },
  ] });
  const demand = createProductionDemand(db, 1, { productId: product.id, title: 'Партия', quantity: 3, dueDate: '2026-11-20' });
  const mrp = createMrpRunForDemand(db, 1, demand.id);
  db.prepare('UPDATE items SET quantity = 2 WHERE id = ?').run('steel');
  assert.throws(() => createMaterialPurchaseOrderFromMrp(db, 1, mrp.id,
    { supplierName: 'Металл', expectedOn: '2026-11-19' }), /пересчитайте MRP/);
  db.prepare('UPDATE items SET quantity = 0 WHERE id = ?').run('steel');
  const order = createMaterialPurchaseOrderFromMrp(db, 1, mrp.id, { supplierName: 'Металл', expectedOn: '2026-11-19' });
  assert.equal(order.items[0].quantity, 6);
  assert.throws(() => createMaterialPurchaseOrderFromMrp(db, 1, mrp.id, { supplierName: 'Другой', expectedOn: '2026-11-19' }), /уже есть/);
  updateMaterialPurchaseOrderStatus(db, 1, order.id, 'ordered');
  assert.equal(listExpectedReceipts(db, 1, demand.id).length, 1);
  assert.equal(createMrpRunForDemand(db, 1, demand.id).items[0].projectedShortageQuantity, 0);
  updateMaterialPurchaseOrderStatus(db, 1, order.id, 'received');
  assert.equal(db.prepare('SELECT quantity FROM items WHERE id = ?').get('steel').quantity, 6);
  updateMaterialPurchaseOrderStatus(db, 1, order.id, 'received');
  assert.equal(db.prepare('SELECT quantity FROM items WHERE id = ?').get('steel').quantity, 6);
  assert.equal(listMaterialPurchaseOrders(db, 2).length, 0);
  assert.throws(() => updateMaterialPurchaseOrderStatus(db, 1, order.id, 'cancelled'), /Недопустимый переход/);
  db.close();
});

test('explicit material issue and return produce one stock movement each without double deduction', () => {
  const db = createDb();
  createItemsTable(db);
  db.prepare('INSERT INTO items VALUES (?, ?, ?, ?)').run('steel', 1, 'Сталь', 20);
  const product = createProductionProduct(db, 1, { name: 'Узел', bomItems: [
    { materialItemId: 'steel', materialName: 'Сталь', quantityPerUnit: 2, uom: 'кг' },
  ], routings: [{ operations: [{ name: 'Сборка', workCenter: 'Цех 1', runMinutesPerUnit: 1 }] }] });
  const order = createPlannedOrder(db, 1, product.id, 3);
  updateProductionOrderStatus(db, 1, order.id, 'released');
  issueProductionOrderMaterials(db, 1, order.id, { items: [{ materialId: order.materials[0].id, quantity: 4 }] });
  assert.equal(db.prepare('SELECT quantity FROM items WHERE id = ?').get('steel').quantity, 16);
  assert.throws(() => updateProductionOrderStatus(db, 1, order.id, 'cancelled'), /возврат/);
  returnProductionOrderMaterials(db, 1, order.id, { items: [{ materialId: order.materials[0].id, quantity: 1 }] });
  assert.equal(db.prepare('SELECT quantity FROM items WHERE id = ?').get('steel').quantity, 17);
  updateProductionOrderStatus(db, 1, order.id, 'in_progress');
  completeOperations(db, 1, order.id, 3);
  updateProductionOrderStatus(db, 1, order.id, 'done');
  assert.equal(db.prepare('SELECT quantity FROM items WHERE id = ?').get('steel').quantity, 15);
  assert.deepEqual(listProductionStockMovements(db, 1).map((row) => row.quantityDelta), [-2, 1, -4]);
  assert.equal(listProductionStockMovements(db, 2).length, 0);
  db.close();
});

test('operation calendar dates follow routing order and match reserved daily capacity', () => {
  const db = createDb();
  createItemsTable(db);
  const product = createProductionProduct(db, 1, { name: 'Корпус', routings: [{ operations: [
    { name: 'Раскрой', workCenter: 'Цех 1', runMinutesPerUnit: 100 },
    { name: 'Сварка', workCenter: 'Цех сварки', runMinutesPerUnit: 100 },
  ] }] });
  const demand = createProductionDemand(db, 1, { productId: product.id, title: 'Корпуса', quantity: 5, dueDate: '2026-11-20' });
  createMrpRunForDemand(db, 1, demand.id);
  createCrpRunForDemand(db, 1, demand.id, { startDate: '2026-11-18' });
  const order = createProductionOrderFromDemand(db, 1, demand.id);
  updateProductionOrderStatus(db, 1, order.id, 'released');
  const operations = listOrderOperations(db, 1, order.id);
  assert.ok(operations[0].plannedStartDate);
  assert.ok(operations[1].plannedStartDate >= operations[0].plannedEndDate);
  const slots = db.prepare('SELECT operation_id, date, minutes FROM production_operation_calendar_slots WHERE order_id = ? ORDER BY date').all(order.id);
  assert.equal(slots.reduce((sum, row) => sum + row.minutes, 0), 1000);
  assert.equal(db.prepare('SELECT SUM(minutes) AS total FROM production_capacity_reservations WHERE order_id = ?').get(order.id).total, 1000);
  db.close();
});

function createItemsTable(db) {
  db.exec(`
    CREATE TABLE items (
      id TEXT PRIMARY KEY,
      company_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      quantity REAL NOT NULL DEFAULT 0
    );
  `);
}

function createPlannedOrder(db, companyId, productId, quantity) {
  const product = getProductionProduct(db, companyId, productId);
  if (!product.routings[0]?.operations.length) updateProductionProduct(db, companyId, productId, {
    routings: [{ operations: [{ name: 'Сборка', workCenter: 'Цех 1', runMinutesPerUnit: 1 }] }],
  });
  const demand = createProductionDemand(db, companyId, { productId, title: 'Тестовая партия', quantity });
  createMrpRunForDemand(db, companyId, demand.id);
  createCrpRunForDemand(db, companyId, demand.id);
  return createProductionOrderFromDemand(db, companyId, demand.id);
}

function completeOperations(db, companyId, orderId, good, scrap = 0) {
  const operations = listOrderOperations(db, companyId, orderId);
  const order = listProductionOrders(db, companyId).find(row => row.id === orderId);
  operations.forEach((operation, index) => {
    updateOrderOperation(db, companyId, orderId, operation.id, { status: 'in_progress' }, { id: 1, label: 'Мастер' });
    updateOrderOperation(db, companyId, orderId, operation.id, { status: 'done', actualMinutes: 10,
      ...(index === operations.length - 1 ? { goodQuantity: good ?? order.quantity, scrapQuantity: scrap } : {}) }, { id: 1, label: 'Мастер' });
  });
}

test('MRP counts only timely supplies allocated to its demand and waits for actual receipt', () => {
  const db = createDb();
  createItemsTable(db);
  db.prepare('INSERT INTO items VALUES (?, ?, ?, ?)').run('steel', 1, 'Сталь', 2);
  const product = createProductionProduct(db, 1, { name: 'Насос', bomItems: [{ materialItemId: 'steel', materialName: 'Сталь', quantityPerUnit: 2, uom: 'кг' }],
    routings: [{ operations: [{ name: 'Сборка', workCenter: 'Цех 1', runMinutesPerUnit: 1 }] }],
  });
  const demand = createProductionDemand(db, 1, { productId: product.id, title: 'Заказ', quantity: 5, dueDate: '2026-11-20' });
  const other = createProductionDemand(db, 1, { productId: product.id, title: 'Другой заказ', quantity: 5, dueDate: '2026-11-20' });
  const receipt = createExpectedReceipt(db, 1, demand.id, { materialItemId: 'steel', quantity: 8, expectedDate: '2026-11-20', supplier: 'Завод' });
  assert.throws(() => deleteProductionDemand(db, 1, demand.id), /история поставок/);
  const late = createExpectedReceipt(db, 1, demand.id, { materialItemId: 'steel', quantity: 100, expectedDate: '2026-11-21' });
  const cancelled = createExpectedReceipt(db, 1, demand.id, { materialItemId: 'steel', quantity: 100, expectedDate: '2026-11-19' });
  updateExpectedReceiptStatus(db, 1, cancelled.id, 'cancelled');
  const mrp = createMrpRunForDemand(db, 1, demand.id);
  assert.equal(mrp.status, 'blocked');
  assert.equal(mrp.items[0].availableQuantity, 2);
  assert.equal(mrp.items[0].shortageQuantity, 8);
  assert.equal(mrp.items[0].expectedQuantity, 8);
  assert.equal(mrp.items[0].purchaseQuantity, 0);
  assert.equal(mrp.items[0].projectedShortageQuantity, 0);
  assert.match(mrp.recommendation, /приёмку/);
  assert.equal(createMrpRunForDemand(db, 1, other.id).items[0].purchaseQuantity, 8);
  createCrpRunForDemand(db, 1, demand.id);
  assert.throws(() => createProductionOrderFromDemand(db, 1, demand.id), /MRP показывает дефицит/);
  assert.equal(updateExpectedReceiptStatus(db, 2, receipt.id, 'received'), null);
  assert.equal(listExpectedReceipts(db, 2, demand.id).length, 0);
  updateExpectedReceiptStatus(db, 1, receipt.id, 'received');
  updateExpectedReceiptStatus(db, 1, receipt.id, 'received');
  assert.equal(db.prepare('SELECT quantity FROM items WHERE id = ?').get('steel').quantity, 10);
  assert.throws(() => updateExpectedReceiptStatus(db, 1, receipt.id, 'cancelled'), /уже закрыта/);
  assert.equal(createMrpRunForDemand(db, 1, demand.id).status, 'ready');
  assert.equal(createMrpRunForDemand(db, 1, demand.id).items[0].expectedQuantity, 0);
  assert.equal(createProductionOrderFromDemand(db, 1, demand.id).quantity, 5);
  assert.equal(listExpectedReceipts(db, 1, demand.id).find((row) => row.id === late.id).status, 'expected');
  db.close();
});

test('receipt validation, partial coverage, missing deadline and duplicate BOM allocation', () => {
  const db = createDb();
  createItemsTable(db);
  db.prepare('INSERT INTO items VALUES (?, ?, ?, ?)').run('steel', 1, 'Сталь', 0);
  const product = createProductionProduct(db, 1, { name: 'Насос', bomItems: [
    { materialItemId: 'steel', materialName: 'Сталь', quantityPerUnit: 1, uom: 'кг' },
    { materialItemId: 'steel', materialName: 'Сталь', quantityPerUnit: 1, uom: 'кг' },
  ] });
  const demand = createProductionDemand(db, 1, { productId: product.id, title: 'Заказ', quantity: 5 });
  assert.throws(() => createExpectedReceipt(db, 2, demand.id, {}), /не найдена/);
  assert.throws(() => createExpectedReceipt(db, 1, demand.id, { materialItemId: 'unknown' }), /SKU/);
  assert.throws(() => createExpectedReceipt(db, 1, demand.id, { materialItemId: 'steel', quantity: 0 }), /Количество/);
  assert.throws(() => createExpectedReceipt(db, 1, demand.id, { materialItemId: 'steel', quantity: 6, expectedDate: '2026-02-30' }), /дату/);
  const receipt = createExpectedReceipt(db, 1, demand.id, { materialItemId: 'steel', quantity: 6, expectedDate: '2026-11-19' });
  assert.equal(createMrpRunForDemand(db, 1, demand.id).items.reduce((sum, item) => sum + item.purchaseQuantity, 0), 10);
  updateProductionDemand(db, 1, demand.id, { dueDate: '2026-11-20' });
  const mrp = createMrpRunForDemand(db, 1, demand.id);
  assert.equal(mrp.items.reduce((sum, item) => sum + item.expectedQuantity, 0), 6);
  assert.equal(mrp.items.reduce((sum, item) => sum + item.purchaseQuantity, 0), 4);
  db.prepare('DELETE FROM items WHERE id = ?').run('steel');
  assert.throws(() => updateExpectedReceiptStatus(db, 1, receipt.id, 'received'), /не найден/);
  assert.equal(listExpectedReceipts(db, 1, demand.id)[0].status, 'expected');
  initProductionSchema(db);
  assert.equal(listMrpRuns(db, 1, demand.id)[0].items.reduce((sum, item) => sum + item.expectedQuantity, 0), 6);
  db.close();
});

test('existing MRP snapshots retain their purchase deficit after schema upgrade', () => {
  const db = createDb();
  createItemsTable(db);
  db.prepare('INSERT INTO items VALUES (?, ?, ?, ?)').run('steel', 1, 'Сталь', 2);
  const product = createProductionProduct(db, 1, { name: 'Насос', bomItems: [{ materialItemId: 'steel', materialName: 'Сталь', quantityPerUnit: 2 }] });
  const demand = createProductionDemand(db, 1, { productId: product.id, title: 'Старый расчёт', quantity: 5 });
  createMrpRunForDemand(db, 1, demand.id);
  db.exec('ALTER TABLE production_mrp_items DROP COLUMN expected_quantity; ALTER TABLE production_mrp_items DROP COLUMN projected_shortage_quantity;');
  initProductionSchema(db);
  initProductionSchema(db);
  const item = listMrpRuns(db, 1, demand.id)[0].items[0];
  assert.equal(item.expectedQuantity, 0);
  assert.equal(item.projectedShortageQuantity, 8);
  assert.equal(item.purchaseQuantity, 8);
  db.close();
});

test('active production orders reserve stock across demands and cancellation frees it', () => {
  const db = createDb();
  createItemsTable(db);
  db.prepare('INSERT INTO items VALUES (?, ?, ?, ?)').run('steel', 1, 'Сталь', 10);
  db.prepare('INSERT INTO items VALUES (?, ?, ?, ?)').run('other-steel', 1, 'Сталь', 100);
  const product = createProductionProduct(db, 1, {
    name: 'Насос',
    bomItems: [{ materialItemId: 'steel', materialName: 'Сталь', quantityPerUnit: 2 }],
  });
  const first = createPlannedOrder(db, 1, product.id, 3);
  const second = createPlannedOrder(db, 1, product.id, 3);
  updateProductionOrderStatus(db, 1, first.id, 'released');
  db.prepare('INSERT INTO items VALUES (?, ?, ?, ?)').run('company-two-steel', 2, 'Сталь', 20);
  const otherProduct = createProductionProduct(db, 2, {
    name: 'Клапан', bomItems: [{ materialName: 'Сталь', quantityPerUnit: 1 }],
  });
  const otherDemand = createProductionDemand(db, 2, { productId: otherProduct.id, title: 'Другая компания', quantity: 1 });
  assert.equal(planDemandFulfillment(db, 2, otherDemand.id).materialRequirements[0].availableQuantity, 20);
  const plan = planDemandFulfillment(db, 1, second.demandId);
  assert.equal(plan.materialRequirements[0].availableQuantity, 4);
  assert.equal(plan.materialRequirements[0].shortageQuantity, 2);
  assert.equal(createMrpRunForDemand(db, 1, second.demandId).status, 'blocked');
  assert.throws(() => updateProductionOrderStatus(db, 1, second.id, 'released'), /Недостаточно материала/);
  assert.equal(listProductionOrders(db, 1).find((order) => order.id === second.id).status, 'planned');
  assert.equal(listProductionOrders(db, 1).find((order) => order.id === second.id).materials[0].reservedQuantity, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM production_capacity_reservations WHERE order_id = ?').get(second.id).count, 0);
  updateProductionOrderStatus(db, 1, first.id, 'in_progress');
  assert.equal(planDemandFulfillment(db, 1, second.demandId).materialRequirements[0].availableQuantity, 4);
  updateProductionOrderStatus(db, 1, first.id, 'cancelled');
  assert.equal(planDemandFulfillment(db, 1, second.demandId).materialRequirements[0].availableQuantity, 10);
  updateProductionOrderStatus(db, 1, second.id, 'released');
  updateProductionOrderStatus(db, 1, second.id, 'in_progress');
  completeOperations(db, 1, second.id);
  updateProductionOrderStatus(db, 1, second.id, 'done');
  assert.equal(db.prepare('SELECT quantity FROM items WHERE id = ?').get('steel').quantity, 4);
  // Completed orders no longer subtract a reservation from already reduced physical stock.
  assert.equal(planDemandFulfillment(db, 1, first.demandId).materialRequirements[0].availableQuantity, 4);
  assert.equal(db.prepare('SELECT quantity FROM items WHERE id = ?').get('other-steel').quantity, 100);
  db.close();
});

test('release aggregates duplicate BOM rows and completion protects other reservations', () => {
  const db = createDb();
  createItemsTable(db);
  db.prepare('INSERT INTO items VALUES (?, ?, ?, ?)').run('steel', 1, 'Сталь', 12);
  const product = createProductionProduct(db, 1, {
    name: 'Насос',
    bomItems: [
      { materialItemId: 'steel', materialName: 'Сталь', quantityPerUnit: 1 },
      { materialItemId: 'steel', materialName: 'Сталь', quantityPerUnit: 1 },
    ],
  });
  const first = createPlannedOrder(db, 1, product.id, 3);
  const second = createPlannedOrder(db, 1, product.id, 3);
  updateProductionOrderStatus(db, 1, first.id, 'released');
  updateProductionOrderStatus(db, 1, second.id, 'released');
  // A repeated release must exclude the order's own reservation.
  updateProductionOrderStatus(db, 1, first.id, 'released');
  updateProductionOrderStatus(db, 1, first.id, 'in_progress');
  completeOperations(db, 1, first.id);
  db.prepare('UPDATE items SET quantity = 10 WHERE id = ?').run('steel');
  assert.throws(() => updateProductionOrderStatus(db, 1, first.id, 'done'), /Недостаточно материала/);
  assert.equal(listProductionOrders(db, 1).find((order) => order.id === first.id).status, 'in_progress');
  db.prepare('UPDATE items SET quantity = 5 WHERE id = ?').run('steel');
  updateProductionOrderStatus(db, 1, second.id, 'cancelled');
  assert.throws(() => updateProductionOrderStatus(db, 1, first.id, 'done'), /Недостаточно материала/);
  db.prepare('UPDATE items SET quantity = 10 WHERE id = ?').run('steel');
  updateProductionOrderStatus(db, 1, first.id, 'done');
  assert.equal(db.prepare('SELECT quantity FROM items WHERE id = ?').get('steel').quantity, 4);
  const demand = createProductionDemand(db, 1, { productId: product.id, title: 'Дефицит', quantity: 3 });
  assert.equal(createMrpRunForDemand(db, 1, demand.id).status, 'blocked');
  db.close();
});

test('release requires an explicit material SKU instead of silently skipping WMS consumption', () => {
  const db = createDb();
  createItemsTable(db);
  db.prepare('INSERT INTO items VALUES (?, ?, ?, ?)').run('steel', 1, 'Сталь', 10);
  const product = createProductionProduct(db, 1, {
    name: 'Насос', bomItems: [{ materialName: 'Сталь', quantityPerUnit: 2 }],
  });
  const order = createPlannedOrder(db, 1, product.id, 2);
  assert.throws(() => updateProductionOrderStatus(db, 1, order.id, 'released'), /Укажите складской SKU/);
  assert.equal(listProductionOrders(db, 1)[0].status, 'planned');
  db.close();
});

test('production products keep BOM and routing isolated by company', () => {
  const db = createDb();
  const created = createProductionProduct(db, 1, {
    name: 'Насос Н-100',
    article: 'PUMP-100',
    skuItemId: 'item-finished',
    status: 'active',
    bomItems: [
      { materialItemId: 'steel', materialName: 'Сталь', quantityPerUnit: 2, uom: 'кг', scrapPercent: 3 },
      { materialItemId: 'bolt', materialName: 'Болт', quantityPerUnit: 4, uom: 'шт' },
    ],
    routings: [{
      name: 'Основной маршрут',
      operations: [
        { sequenceNo: 10, name: 'Резка', workCenter: 'Цех 1', setupMinutes: 15, runMinutesPerUnit: 2 },
        { sequenceNo: 20, name: 'Сборка', workCenter: 'Цех 2', runMinutesPerUnit: 5 },
      ],
    }],
  });

  assert.equal(created.name, 'Насос Н-100');
  assert.equal(created.bomItems.length, 2);
  assert.equal(created.routings[0].operations.length, 2);
  assert.equal(listProductionProducts(db, 2).length, 0);

  const updated = updateProductionProduct(db, 1, created.id, {
    name: 'Насос Н-100 v2',
    bomItems: [{ materialName: 'Корпус', quantityPerUnit: 1 }],
    routings: [{ name: 'Маршрут v2', operations: [{ name: 'Контроль', sequenceNo: 30, workCenter: 'ОТК' }] }],
  });
  assert.equal(updated.name, 'Насос Н-100 v2');
  assert.deepEqual(updated.bomItems.map((row) => row.materialName), ['Корпус']);
  assert.deepEqual(updated.routings[0].operations.map((row) => row.name), ['Контроль']);

  assert.equal(getProductionProduct(db, 2, created.id), null);
  assert.equal(deleteProductionProduct(db, 1, created.id), true);
  assert.equal(listProductionProducts(db, 1).length, 0);
});

test('production demands reference products and stay company-scoped', () => {
  const db = createDb();
  const product = createProductionProduct(db, 1, { name: 'Редуктор', article: 'RED-1', uom: 'шт' });
  const demand = createProductionDemand(db, 1, {
    productId: product.id,
    title: 'Заказ клиента на редукторы',
    quantity: 12,
    uom: 'шт',
    dueDate: '2026-11-01',
    sourceType: 'manual',
    priority: 'high',
    status: 'confirmed',
  });

  assert.equal(demand.productName, 'Редуктор');
  assert.equal(demand.quantity, 12);
  assert.equal(listProductionDemands(db, 2).length, 0);

  createProductionDemand(db, 1, {
    productId: product.id,
    title: 'OCR заказ',
    quantity: 3,
    sourceType: 'ocr_order',
    sourceRef: 'document:42',
  });
  assert.equal(listProductionDemands(db, 1, { sourceType: 'ocr_order', sourceRef: 'document:42' }).length, 1);
  assert.equal(listProductionDemands(db, 1, { sourceType: 'ocr_order', sourceRef: 'document:404' }).length, 0);

  const updated = updateProductionDemand(db, 1, demand.id, { quantity: 16, status: 'planned' });
  assert.equal(updated.quantity, 16);
  assert.equal(updated.status, 'planned');
  assert.equal(getProductionDemand(db, 2, demand.id), null);
});

test('demand fulfillment plan combines stock, BOM and routing preview', () => {
  const db = createDb();
  createItemsTable(db);
  db.prepare('INSERT INTO items (id, company_id, name, quantity) VALUES (?, ?, ?, ?)').run('item-finished', 1, 'Насос', 3);
  db.prepare('INSERT INTO items (id, company_id, name, quantity) VALUES (?, ?, ?, ?)').run('steel', 1, 'Сталь', 20);

  const product = createProductionProduct(db, 1, {
    name: 'Насос',
    skuItemId: 'item-finished',
    uom: 'шт',
    bomItems: [{ materialItemId: 'steel', materialName: 'Сталь', quantityPerUnit: 2, uom: 'кг', scrapPercent: 10 }],
    routings: [{ operations: [{ name: 'Сборка', workCenter: 'Цех 1', setupMinutes: 15, runMinutesPerUnit: 5 }] }],
  });
  const demand = createProductionDemand(db, 1, {
    productId: product.id,
    title: 'Заказ на насосы',
    quantity: 8,
    status: 'confirmed',
  });

  const plan = planDemandFulfillment(db, 1, demand.id);
  assert.equal(plan.inventory.finishedAvailable, 3);
  assert.equal(plan.inventory.fromStockQuantity, 3);
  assert.equal(plan.inventory.shortageQuantity, 5);
  assert.equal(plan.materialRequirements[0].requiredQuantity, 11);
  assert.equal(plan.materialRequirements[0].shortageQuantity, 0);
  assert.equal(plan.capacityPreview[0].totalMinutes, 40);
  assert.equal(plan.options.find((option) => option.code === 'production').status, 'ok');
});

test('MRP run persists material requirements and marks demand planned', () => {
  const db = createDb();
  createItemsTable(db);
  db.prepare('INSERT INTO items (id, company_id, name, quantity) VALUES (?, ?, ?, ?)').run('steel', 1, 'Сталь', 3);

  const product = createProductionProduct(db, 1, {
    name: 'Корпус',
    bomItems: [{ materialItemId: 'steel', materialName: 'Сталь', quantityPerUnit: 2, uom: 'кг' }],
  });
  const demand = createProductionDemand(db, 1, {
    productId: product.id,
    title: 'Партия корпусов',
    quantity: 4,
    dueDate: '2026-11-10',
    status: 'confirmed',
  });

  const run = createMrpRunForDemand(db, 1, demand.id);
  assert.equal(run.status, 'blocked');
  assert.equal(run.items.length, 1);
  assert.equal(run.items[0].requiredQuantity, 8);
  assert.equal(run.items[0].availableQuantity, 3);
  assert.equal(run.items[0].shortageQuantity, 5);
  assert.equal(run.items[0].action, 'purchase');
  assert.equal(getProductionDemand(db, 1, demand.id).status, 'planned');
  assert.equal(listMrpRuns(db, 1, demand.id)[0].id, run.id);
});

test('CRP run persists work center load and overload status', () => {
  const db = createDb();
  const product = createProductionProduct(db, 1, {
    name: 'Станина',
    routings: [{ operations: [
      { name: 'Сварка', workCenter: 'Цех сварки', setupMinutes: 30, runMinutesPerUnit: 60 },
    ] }],
  });
  const demand = createProductionDemand(db, 1, {
    productId: product.id,
    title: 'Партия станин',
    quantity: 10,
    dueDate: '2026-11-15',
  });

  const run = createCrpRunForDemand(db, 1, demand.id, { startDate: '2026-11-15' });
  assert.equal(run.status, 'overloaded');
  assert.equal(run.productionQuantity, 10);
  assert.equal(run.items.length, 1);
  assert.equal(run.items[0].workCenter, 'Цех сварки');
  assert.equal(run.items[0].totalMinutes, 630);
  assert.equal(run.items[0].availableMinutes, 480);
  assert.equal(run.items[0].overloadMinutes, 150);
  assert.equal(listCrpRuns(db, 1, demand.id)[0].id, run.id);
});

test('calendar CRP accounts for shifts, resources, weekends and downtime', () => {
  const db = createDb();
  saveWorkCenter(db, 1, { name: 'Линия', shiftMinutes: 100, shiftsPerDay: 2, resourceCount: 2, workingDays: [1, 2, 3, 4, 5] });
  saveCapacityException(db, 1, { workCenterName: 'Линия', date: '2026-11-17', availableMinutes: 0, reason: 'Ремонт' });
  saveCapacityException(db, 1, { workCenterName: 'Линия', date: '2026-11-18', availableMinutes: 100 });
  const product = createProductionProduct(db, 1, { name: 'Изделие', routings: [{ operations: [{ name: 'Сборка', workCenter: 'Линия', setupMinutes: 120, runMinutesPerUnit: 120 }] }] });
  const demand = createProductionDemand(db, 1, { productId: product.id, title: 'Партия', quantity: 10, dueDate: '2026-11-22' });
  const run = createCrpRunForDemand(db, 1, demand.id, { startDate: '2026-11-16' });
  assert.equal(run.planningStartDate, '2026-11-16');
  assert.equal(run.status, 'overloaded');
  assert.equal(run.items[0].configured, true);
  assert.equal(run.items[0].grossMinutes, 1300);
  assert.equal(run.items[0].availableMinutes, 1300);
  assert.equal(run.items[0].overloadMinutes, 20);
  assert.equal(run.items[0].dailyPlan.find((day) => day.date === '2026-11-21').grossMinutes, 0);
  saveCapacityException(db, 1, { workCenterName: 'Линия', date: '2026-11-20', availableMinutes: 420 });
  assert.equal(createCrpRunForDemand(db, 1, demand.id, { startDate: '2026-11-16' }).status, 'ready');
  assert.equal(listWorkCenters(db, 2).length, 0);
  assert.equal(listCapacityExceptions(db, 2).length, 0);
  assert.equal(deleteCapacityException(db, 2, listCapacityExceptions(db, 1)[0].id), false);
  assert.throws(() => saveCapacityException(db, 2, { workCenterName: 'Линия', date: '2026-11-16', availableMinutes: 1 }), /не найден/);
  assert.throws(() => saveWorkCenter(db, 1, { name: 'Ошибка', shiftMinutes: 800, shiftsPerDay: 2, resourceCount: 1, workingDays: [1] }), /1440/);
  assert.throws(() => planningWindow('2026-11-20', '2026-11-19'), /раньше/);
  assert.throws(() => planningWindow('2026-02-30', ''), /корректную/);
  assert.throws(() => planningWindow('2026-01-01', '2028-01-01'), /366/);
  db.close();
});

test('an unconfigured work center does not receive an assumed 480 minutes', () => {
  const db = createDb();
  const product = createProductionProduct(db, 1, { name: 'Изделие', routings: [{ operations: [{ name: 'Сборка', workCenter: 'Неизвестный центр', runMinutesPerUnit: 10 }] }] });
  const demand = createProductionDemand(db, 1, { productId: product.id, title: 'Партия', quantity: 2 });
  const run = createCrpRunForDemand(db, 1, demand.id, { startDate: '2026-11-16' });
  assert.equal(run.status, 'overloaded');
  assert.equal(run.items[0].availableMinutes, 0);
  assert.equal(run.items[0].configured, false);
  assert.match(run.recommendation, /Настройте/);
  const noRouting = createProductionProduct(db, 1, { name: 'Без маршрута' });
  const noRoutingDemand = createProductionDemand(db, 1, { productId: noRouting.id, title: 'Нужен маршрут', quantity: 1 });
  assert.equal(createCrpRunForDemand(db, 1, noRoutingDemand.id, { startDate: '2026-11-16' }).status, 'overloaded');
  db.close();
});

test('releasing orders reserves daily capacity, rejects stale CRP and cancellation frees time', () => {
  const db = createDb();
  createItemsTable(db);
  const product = createProductionProduct(db, 1, { name: 'Изделие', routings: [{ operations: [{ name: 'Сборка', workCenter: 'Цех 1', runMinutesPerUnit: 60 }] }] });
  const makeOrder = () => {
    const demand = createProductionDemand(db, 1, { productId: product.id, title: 'Партия', quantity: 5, dueDate: '2026-11-16' });
    createMrpRunForDemand(db, 1, demand.id);
    createCrpRunForDemand(db, 1, demand.id, { startDate: '2026-11-16' });
    return createProductionOrderFromDemand(db, 1, demand.id);
  };
  const first = makeOrder();
  const second = makeOrder();
  updateProductionOrderStatus(db, 1, first.id, 'released');
  updateProductionOrderStatus(db, 1, first.id, 'released');
  assert.equal(db.prepare('SELECT SUM(minutes) AS minutes FROM production_capacity_reservations WHERE order_id = ?').get(first.id).minutes, 300);
  assert.throws(() => updateProductionOrderStatus(db, 1, second.id, 'released'), /Недостаточно мощности/);
  assert.equal(listProductionOrders(db, 1).find((row) => row.id === second.id).status, 'planned');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM production_capacity_reservations WHERE order_id = ?').get(second.id).count, 0);
  const blocked = createCrpRunForDemand(db, 1, second.demandId, { startDate: '2026-11-16' });
  assert.equal(blocked.items[0].reservedMinutes, 300);
  assert.equal(blocked.items[0].availableMinutes, 180);
  saveWorkCenter(db, 2, { name: 'Цех 1', shiftMinutes: 480, shiftsPerDay: 1, resourceCount: 1, workingDays: [1, 2, 3, 4, 5, 6, 7] });
  const otherProduct = createProductionProduct(db, 2, { name: 'Другое изделие', routings: [{ operations: [{ name: 'Сборка', workCenter: 'Цех 1', runMinutesPerUnit: 60 }] }] });
  const otherDemand = createProductionDemand(db, 2, { productId: otherProduct.id, title: 'Другая компания', quantity: 5, dueDate: '2026-11-16' });
  assert.equal(createCrpRunForDemand(db, 2, otherDemand.id, { startDate: '2026-11-16' }).items[0].reservedMinutes, 0);
  updateProductionOrderStatus(db, 1, first.id, 'cancelled');
  updateProductionOrderStatus(db, 1, second.id, 'released');
  updateProductionOrderStatus(db, 1, second.id, 'in_progress');
  completeOperations(db, 1, second.id);
  updateProductionOrderStatus(db, 1, second.id, 'done');
  assert.equal(createCrpRunForDemand(db, 1, first.demandId, { startDate: '2026-11-16' }).items[0].reservedMinutes, 0);
  db.close();
});

test('unfinished overdue orders and reduced calendar capacity remain booked', () => {
  const db = createDb();
  createItemsTable(db);
  const product = createProductionProduct(db, 1, { name: 'Изделие', routings: [{ operations: [{ name: 'Сборка', workCenter: 'Цех 1', runMinutesPerUnit: 60 }] }] });
  const first = createProductionDemand(db, 1, { productId: product.id, title: 'Старая партия', quantity: 5, dueDate: '2026-11-16' });
  createMrpRunForDemand(db, 1, first.id);
  createCrpRunForDemand(db, 1, first.id, { startDate: '2026-11-16' });
  const order = createProductionOrderFromDemand(db, 1, first.id);
  updateProductionOrderStatus(db, 1, order.id, 'released');
  const next = createProductionDemand(db, 1, { productId: product.id, title: 'Следующая партия', quantity: 5, dueDate: '2026-11-17' });
  const run = createCrpRunForDemand(db, 1, next.id, { startDate: '2026-11-17' });
  assert.equal(run.items[0].availableMinutes, 180);
  assert.equal(run.status, 'overloaded');
  saveCapacityException(db, 1, { workCenterName: 'Цех 1', date: '2026-11-16', availableMinutes: 100 });
  assert.equal(createCrpRunForDemand(db, 1, next.id, { startDate: '2026-11-16' }).items[0].availableMinutes, 280);
  // Legacy active orders without daily reservations must not disappear from the calculation.
  db.prepare('DELETE FROM production_capacity_reservations WHERE order_id = ?').run(order.id);
  assert.equal(createCrpRunForDemand(db, 1, next.id, { startDate: '2026-11-17' }).items[0].reservedMinutes, 300);
  db.close();
});

test('order creation requires CRP to match changed quantities and routing norms', () => {
  const db = createDb();
  createItemsTable(db);
  const product = createProductionProduct(db, 1, { name: 'Изделие', routings: [{ operations: [{ name: 'Сборка', workCenter: 'Цех 1', runMinutesPerUnit: 10 }] }] });
  const demand = createProductionDemand(db, 1, { productId: product.id, title: 'Партия', quantity: 2, dueDate: '2026-11-16' });
  createMrpRunForDemand(db, 1, demand.id);
  createCrpRunForDemand(db, 1, demand.id, { startDate: '2026-11-16' });
  updateProductionDemand(db, 1, demand.id, { quantity: 3 });
  assert.throws(() => createProductionOrderFromDemand(db, 1, demand.id), /пересчитайте MRP/);
  createMrpRunForDemand(db, 1, demand.id);
  assert.throws(() => createProductionOrderFromDemand(db, 1, demand.id), /пересчитайте CRP/);
  createCrpRunForDemand(db, 1, demand.id, { startDate: '2026-11-16' });
  updateProductionProduct(db, 1, product.id, { routings: [{ operations: [{ name: 'Сборка', workCenter: 'Цех 1', runMinutesPerUnit: 20 }] }] });
  assert.throws(() => createProductionOrderFromDemand(db, 1, demand.id), /пересчитайте CRP/);
  createCrpRunForDemand(db, 1, demand.id, { startDate: '2026-11-16' });
  assert.equal(createProductionOrderFromDemand(db, 1, demand.id).quantity, 3);
  db.close();
});

test('calendar schema migration preserves legacy CRP quantities and capacities', () => {
  const db = createDb();
  const product = createProductionProduct(db, 1, { name: 'Изделие', routings: [{ operations: [{ name: 'Сборка', workCenter: 'Цех 1', runMinutesPerUnit: 20 }] }] });
  const demand = createProductionDemand(db, 1, { productId: product.id, title: 'Старый CRP', quantity: 2, dueDate: '2026-11-16' });
  createCrpRunForDemand(db, 1, demand.id, { startDate: '2026-11-16' });
  db.exec('ALTER TABLE production_crp_runs DROP COLUMN planning_start_date;');
  for (const column of ['gross_minutes', 'reserved_minutes', 'configured', 'daily_plan_json']) db.exec(`ALTER TABLE production_crp_items DROP COLUMN ${column};`);
  initProductionSchema(db);
  initProductionSchema(db);
  const run = listCrpRuns(db, 1, demand.id)[0];
  assert.equal(run.items[0].totalMinutes, 40);
  assert.equal(run.items[0].availableMinutes, 480);
  assert.equal(run.items[0].grossMinutes, 480);
  assert.equal(run.items[0].reservedMinutes, 0);
  assert.deepEqual(run.items[0].dailyPlan, []);
  db.close();
});

test('production order is created only after ready MRP and CRP', () => {
  const db = createDb();
  createItemsTable(db);
  db.prepare('INSERT INTO items (id, company_id, name, quantity) VALUES (?, ?, ?, ?)').run('steel', 1, 'Сталь', 100);
  db.prepare('INSERT INTO items (id, company_id, name, quantity) VALUES (?, ?, ?, ?)').run('pump-sku', 1, 'Насос готовый', 2);

  const product = createProductionProduct(db, 1, {
    name: 'Насос',
    skuItemId: 'pump-sku',
    bomItems: [{ materialItemId: 'steel', materialName: 'Сталь', quantityPerUnit: 2, uom: 'кг' }],
    routings: [{ operations: [
      { name: 'Сборка', workCenter: 'Цех 1', setupMinutes: 10, runMinutesPerUnit: 5 },
    ] }],
  });
  const demand = createProductionDemand(db, 1, {
    productId: product.id,
    title: 'Партия насосов',
    quantity: 5,
    dueDate: '2026-11-20',
  });

  const mrp = createMrpRunForDemand(db, 1, demand.id);
  const crp = createCrpRunForDemand(db, 1, demand.id);
  const order = createProductionOrderFromDemand(db, 1, demand.id);

  assert.equal(mrp.status, 'ready');
  assert.equal(crp.status, 'ready');
  // Two finished pumps are already in stock, so only the remaining three need production.
  assert.equal(order.quantity, 3);
  assert.equal(order.status, 'planned');
  assert.equal(order.mrpRunId, mrp.id);
  assert.equal(order.crpRunId, crp.id);
  assert.equal(order.materials.length, 1);
  assert.equal(order.materials[0].materialName, 'Сталь');
  assert.equal(order.materials[0].requiredQuantity, 6);
  assert.equal(order.materials[0].reservedQuantity, 0);
  assert.equal(listProductionOrders(db, 1, demand.id)[0].id, order.id);
  assert.equal(listProductionOrders(db, 1)[0].id, order.id);

  assert.throws(
    () => updateProductionOrderStatus(db, 1, order.id, 'done'),
    /Недопустимый переход статуса/,
  );

  const released = updateProductionOrderStatus(db, 1, order.id, 'released');
  assert.equal(released.status, 'released');
  assert.equal(released.materials[0].status, 'reserved');
  assert.equal(released.materials[0].reservedQuantity, 6);
  assert.equal(released.materials[0].consumedQuantity, 0);
  assert.equal(getProductionDemand(db, 1, demand.id).status, 'planned');

  const inProgress = updateProductionOrderStatus(db, 1, order.id, 'in_progress');
  assert.equal(inProgress.status, 'in_progress');
  assert.equal(inProgress.materials[0].status, 'consumed');
  // Tracked material consumption is posted with output, not with a status change.
  assert.equal(inProgress.materials[0].consumedQuantity, 0);

  completeOperations(db, 1, order.id);
  const done = updateProductionOrderStatus(db, 1, order.id, 'done');
  assert.equal(done.status, 'done');
  assert.equal(done.materials[0].status, 'consumed');
  assert.equal(done.materials[0].consumedQuantity, 6);
  assert.ok(done.wmsAppliedAt);
  assert.equal(db.prepare('SELECT quantity FROM items WHERE id = ?').get('steel').quantity, 94);
  assert.equal(db.prepare('SELECT quantity FROM items WHERE id = ?').get('pump-sku').quantity, 5);
  assert.equal(getProductionDemand(db, 1, demand.id).status, 'done');

  updateProductionOrderStatus(db, 1, order.id, 'done');
  assert.equal(db.prepare('SELECT quantity FROM items WHERE id = ?').get('steel').quantity, 94);
  assert.equal(db.prepare('SELECT quantity FROM items WHERE id = ?').get('pump-sku').quantity, 5);
  assert.throws(
    () => updateProductionOrderStatus(db, 1, order.id, 'cancelled'),
    /Заказ уже проведён в WMS/,
  );
});

test('production order completion validates warehouse stock before WMS impact', () => {
  const db = createDb();
  createItemsTable(db);
  db.prepare('INSERT INTO items (id, company_id, name, quantity) VALUES (?, ?, ?, ?)').run('steel', 1, 'Сталь', 10);
  db.prepare('INSERT INTO items (id, company_id, name, quantity) VALUES (?, ?, ?, ?)').run('pump-sku', 1, 'Насос готовый', 0);

  const product = createProductionProduct(db, 1, {
    name: 'Насос',
    skuItemId: 'pump-sku',
    bomItems: [{ materialItemId: 'steel', materialName: 'Сталь', quantityPerUnit: 2, uom: 'кг' }],
    routings: [{ operations: [{ name: 'Сборка', workCenter: 'Цех 1', runMinutesPerUnit: 5 }] }],
  });
  const demand = createProductionDemand(db, 1, { productId: product.id, title: 'Партия насосов', quantity: 5 });
  createMrpRunForDemand(db, 1, demand.id);
  createCrpRunForDemand(db, 1, demand.id);
  const order = createProductionOrderFromDemand(db, 1, demand.id);

  updateProductionOrderStatus(db, 1, order.id, 'released');
  updateProductionOrderStatus(db, 1, order.id, 'in_progress');
  completeOperations(db, 1, order.id);
  db.prepare('UPDATE items SET quantity = 4 WHERE id = ?').run('steel');

  assert.throws(
    () => updateProductionOrderStatus(db, 1, order.id, 'done'),
    /Недостаточно материала/,
  );
  assert.equal(db.prepare('SELECT quantity FROM items WHERE id = ?').get('steel').quantity, 4);
  assert.equal(db.prepare('SELECT quantity FROM items WHERE id = ?').get('pump-sku').quantity, 0);
  assert.equal(listProductionOrders(db, 1, demand.id)[0].status, 'in_progress');
});


function executionFixture() {
  const db = createDb();
  createItemsTable(db);
  for (const [id, name, quantity] of [['steel', 'Сталь', 100], ['finished', 'Насос', 0], ['other', 'Другой SKU', 0]]) {
    db.prepare('INSERT INTO items VALUES (?, ?, ?, ?)').run(id, 1, name, quantity);
  }
  const product = createProductionProduct(db, 1, { name: 'Насос', skuItemId: 'finished',
    bomItems: [{ materialItemId: 'steel', materialName: 'Сталь', quantityPerUnit: 2 }],
    routings: [{ operations: [
      { sequenceNo: 1, name: 'Сборка', workCenter: 'Цех 1', runMinutesPerUnit: 2 },
      { sequenceNo: 2, name: 'Проверка', workCenter: 'Цех 1', runMinutesPerUnit: 3 },
    ] }],
  });
  const order = createPlannedOrder(db, 1, product.id, 5);
  return { db, product, order };
}

test('operation snapshot is immutable and frozen finished SKU receives actual output', () => {
  const { db, product, order } = executionFixture();
  updateProductionProduct(db, 1, product.id, { skuItemId: 'other', routings: [{ operations: [
    { name: 'Новый маршрут', workCenter: 'Цех 1', runMinutesPerUnit: 1 },
  ] }] });
  const saved = listProductionOrders(db, 1)[0];
  assert.equal(saved.finishedSkuItemId, 'finished');
  assert.deepEqual(saved.operations.map(row => [row.name, row.plannedMinutes]), [['Сборка', 10], ['Проверка', 15]]);
  updateProductionOrderStatus(db, 1, order.id, 'released');
  updateProductionOrderStatus(db, 1, order.id, 'in_progress');
  completeOperations(db, 1, order.id);
  updateProductionOrderStatus(db, 1, order.id, 'done');
  assert.equal(db.prepare("SELECT quantity FROM items WHERE id = 'finished'").get().quantity, 5);
  assert.equal(db.prepare("SELECT quantity FROM items WHERE id = 'other'").get().quantity, 0);
  assert.equal(getProductionDemand(db, 1, order.demandId).status, 'planned');
  db.close();
});

test('operations enforce order, record actor, isolate companies and prevent cancellation after start', () => {
  const { db, order } = executionFixture();
  const [first, last] = order.operations;
  assert.throws(() => updateOrderOperation(db, 1, order.id, first.id, { status: 'in_progress' }), /В работе/);
  updateProductionOrderStatus(db, 1, order.id, 'released');
  updateProductionOrderStatus(db, 1, order.id, 'in_progress');
  assert.throws(() => updateProductionOrderStatus(db, 1, order.id, 'done'), /все операции/);
  assert.equal(updateOrderOperation(db, 2, order.id, first.id, { status: 'in_progress' }), null);
  assert.throws(() => updateOrderOperation(db, 1, order.id, last.id, { status: 'in_progress' }), /предыдущие/);
  assert.throws(() => updateOrderOperation(db, 1, order.id, first.id, { status: 'done', actualMinutes: 1 }), /начните/);
  const started = updateOrderOperation(db, 1, order.id, first.id, { status: 'in_progress' }, { id: 12, label: 'Иван' });
  assert.equal(started.startedBy, 12);
  assert.equal(started.startedByLabel, 'Иван');
  assert.ok(started.startedAt);
  assert.equal(updateOrderOperation(db, 1, order.id, first.id, { status: 'in_progress' }, { id: 20 }).startedBy, 12);
  assert.throws(() => updateProductionOrderStatus(db, 1, order.id, 'cancelled'), /Операции уже начаты/);
  const done = updateOrderOperation(db, 1, order.id, first.id, { status: 'done', actualMinutes: 12.5, notes: 'Проверено' }, { id: 13, label: 'Пётр' });
  assert.equal(done.completedBy, 13);
  assert.equal(done.actualMinutes, 12.5);
  assert.ok(done.completedAt);
  assert.throws(() => updateOrderOperation(db, 1, order.id, first.id, { status: 'done', actualMinutes: 11 }), /менять факт/);
  updateOrderOperation(db, 1, order.id, last.id, { status: 'in_progress' });
  assert.throws(() => updateOrderOperation(db, 1, order.id, last.id, { status: 'done', actualMinutes: 1, goodQuantity: 3, scrapQuantity: 1 }), /равняться/);
  assert.throws(() => updateOrderOperation(db, 1, order.id, last.id, { status: 'done', actualMinutes: 1, goodQuantity: 5 }), /Укажите/);
  assert.throws(() => updateOrderOperation(db, 1, order.id, last.id, { status: 'done', actualMinutes: -1, goodQuantity: 5, scrapQuantity: 0 }), /Некорректное/);
  assert.equal(listProductionOrders(db, 1)[0].goodQuantity, null);
  db.close();
});

for (const good of [3, 0]) test(`actual output ${good}/5 leaves shortage and repeated completion is idempotent`, () => {
  const { db, order } = executionFixture();
  updateProductionOrderStatus(db, 1, order.id, 'released');
  updateProductionOrderStatus(db, 1, order.id, 'in_progress');
  completeOperations(db, 1, order.id, good, 5 - good);
  const last = listOrderOperations(db, 1, order.id).at(-1);
  updateOrderOperation(db, 1, order.id, last.id, { status: 'done', actualMinutes: 10, goodQuantity: good, scrapQuantity: 5 - good });
  assert.equal(db.prepare("SELECT quantity FROM items WHERE id = 'finished'").get().quantity, 0);
  const done = updateProductionOrderStatus(db, 1, order.id, 'done');
  assert.equal(done.goodQuantity, good);
  assert.equal(done.scrapQuantity, 5 - good);
  updateProductionOrderStatus(db, 1, order.id, 'done');
  assert.equal(db.prepare("SELECT quantity FROM items WHERE id = 'finished'").get().quantity, good);
  assert.equal(db.prepare("SELECT quantity FROM items WHERE id = 'steel'").get().quantity, 90);
  assert.equal(getProductionDemand(db, 1, order.demandId).status, 'planned');
  assert.equal(planDemandFulfillment(db, 1, order.demandId).inventory.shortageQuantity, 5 - good);
  createMrpRunForDemand(db, 1, order.demandId);
  createCrpRunForDemand(db, 1, order.demandId);
  assert.equal(createProductionOrderFromDemand(db, 1, order.demandId).quantity, 5 - good);
  db.close();
});

test('legacy orders keep completion behavior and schema initialization preserves them', () => {
  const { db, order } = executionFixture();
  db.prepare('DELETE FROM production_order_operations WHERE order_id = ?').run(order.id);
  db.exec('DROP TABLE production_order_operations');
  for (const column of ['execution_tracked', 'finished_sku_item_id', 'actual_good_quantity', 'actual_scrap_quantity']) db.exec(`ALTER TABLE production_orders DROP COLUMN ${column}`);
  initProductionSchema(db);
  initProductionSchema(db);
  updateProductionOrderStatus(db, 1, order.id, 'released');
  updateProductionOrderStatus(db, 1, order.id, 'in_progress');
  const done = updateProductionOrderStatus(db, 1, order.id, 'done');
  assert.equal(done.executionTracked, false);
  assert.equal(done.goodQuantity, null);
  assert.equal(db.prepare("SELECT quantity FROM items WHERE id = 'finished'").get().quantity, 5);
  db.close();
});


test('checkpoint: repeated creation cannot duplicate an unfinished demand batch', () => {
  const { db, order } = executionFixture();
  for (const status of ['planned', 'released', 'in_progress']) {
    if (status !== 'planned') updateProductionOrderStatus(db, 1, order.id, status);
    assert.throws(() => createProductionOrderFromDemand(db, 1, order.demandId), /активный производственный заказ/);
    assert.equal(listProductionOrders(db, 1, order.demandId).length, 1);
  }
  db.close();
});

test('checkpoint: cancelled and completed demands cannot silently return to planning', () => {
  const { db, order } = executionFixture();
  updateProductionOrderStatus(db, 1, order.id, 'cancelled');
  for (const status of ['cancelled', 'done']) {
    updateProductionDemand(db, 1, order.demandId, { status });
    for (const action of [createMrpRunForDemand, createCrpRunForDemand, createProductionOrderFromDemand]) {
      assert.throws(() => action(db, 1, order.demandId), /закрытой или отменённой потребности/);
      assert.equal(getProductionDemand(db, 1, order.demandId).status, status);
    }
  }
  db.close();
});

test('checkpoint: demand and product deletion cannot remove a saved order planning history', () => {
  const { db, product, order } = executionFixture();
  db.pragma('foreign_keys = ON');
  assert.throws(() => deleteProductionDemand(db, 1, order.demandId), /производственных заказов/);
  assert.throws(() => deleteProductionProduct(db, 1, product.id), /производственных заказов/);
  assert.equal(deleteProductionDemand(db, 2, order.demandId), false);
  assert.equal(deleteProductionProduct(db, 2, product.id), false);
  updateProductionOrderStatus(db, 1, order.id, 'released');
  assert.ok(listProductionOrders(db, 1)[0].crpRunId);
  db.close();
});

test('checkpoint: output without SKU must not close an increased demand', () => {
  const { db, product, order } = executionFixture();
  updateProductionOrderStatus(db, 1, order.id, 'cancelled');
  updateProductionProduct(db, 1, product.id, { skuItemId: '' });
  const next = createPlannedOrder(db, 1, product.id, 5);
  updateProductionOrderStatus(db, 1, next.id, 'released');
  updateProductionOrderStatus(db, 1, next.id, 'in_progress');
  completeOperations(db, 1, next.id, 5);
  updateProductionDemand(db, 1, next.demandId, { quantity: 10 });
  updateProductionOrderStatus(db, 1, next.id, 'done');
  assert.equal(getProductionDemand(db, 1, next.demandId).status, 'planned');
  db.close();
});


test('checkpoint: release cannot reserve capacity in days that have already passed', () => {
  const db = createDb(); createItemsTable(db);
  const today = planningWindow().start;
  const past = new Date(Date.parse(today) - 86400000 * 2).toISOString().slice(0, 10);
  const exception = saveCapacityException(db, 1, { workCenterName: 'Цех 1', date: today, availableMinutes: 0 });
  const product = createProductionProduct(db, 1, { name: 'Изделие', routings: [{ operations: [{ name: 'Сборка', workCenter: 'Цех 1', runMinutesPerUnit: 20 }] }] });
  const demand = createProductionDemand(db, 1, { productId: product.id, title: 'Запоздалый выпуск', quantity: 5, dueDate: today });
  createMrpRunForDemand(db, 1, demand.id);
  assert.equal(createCrpRunForDemand(db, 1, demand.id, { startDate: past }).status, 'ready');
  const order = createProductionOrderFromDemand(db, 1, demand.id);
  assert.throws(() => updateProductionOrderStatus(db, 1, order.id, 'released'), /Недостаточно мощности/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM production_capacity_reservations WHERE order_id = ?').get(order.id).n, 0);
  deleteCapacityException(db, 1, exception.id);
  updateProductionOrderStatus(db, 1, order.id, 'released');
  assert.equal(db.prepare('SELECT MIN(date) AS date FROM production_capacity_reservations WHERE order_id = ?').get(order.id).date, today);
  db.close();
});


test('checkpoint: operation attribution uses JWT sub and current company profile', () => {
  const { db, order } = executionFixture();
  db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY, company_id INTEGER, full_name TEXT, login TEXT);
    INSERT INTO users VALUES(12,1,'Иван','ivan'),(13,2,'Пётр','petr');`);
  const user = { sub: 12, companyId: 1, login: 'old-login', fullName: 'Old name' };
  const actor = getOperationActor(db, user);
  updateProductionOrderStatus(db, 1, order.id, 'released');
  updateProductionOrderStatus(db, 1, order.id, 'in_progress');
  const started = updateOrderOperation(db, 1, order.id, order.operations[0].id, { status: 'in_progress' }, actor);
  assert.equal(started.startedBy, 12);
  assert.equal(started.startedByLabel, 'Иван');
  assert.throws(() => getOperationActor(db, { sub: 13, companyId: 1 }), /не найден в компании/);
  assert.throws(() => getOperationActor(db, { id: 12, companyId: 1 }), /не определён/);
  db.close();
});


test('finished stock reservations isolate demands, replay safely and release on cancellation', () => {
  const { db, product, order } = executionFixture();
  updateProductionOrderStatus(db, 1, order.id, 'cancelled');
  db.exec("UPDATE items SET quantity = 10 WHERE id = 'finished'");
  const first = createProductionDemand(db, 1, { productId: product.id, title: 'Первый', quantity: 8 });
  const second = createProductionDemand(db, 1, { productId: product.id, title: 'Второй', quantity: 8 });
  const actor = { id: 12, label: 'Иван' };
  reserveDemandFinishedStock(db, 1, first.id, 7, actor);
  reserveDemandFinishedStock(db, 1, first.id, 7, actor);
  assert.equal(getFinishedReservation(db, 1, first.id).actorLabel, 'Иван');
  assert.equal(planDemandFulfillment(db, 1, first.id).inventory.finishedAvailable, 10);
  assert.equal(planDemandFulfillment(db, 1, second.id).inventory.finishedAvailable, 3);
  assert.throws(() => reserveDemandFinishedStock(db, 1, second.id, 4), /Недостаточно готовой/);
  reserveDemandFinishedStock(db, 1, second.id, 3);
  assert.equal(planDemandFulfillment(db, 1, first.id).inventory.shortageQuantity, 1);
  assert.equal(planDemandFulfillment(db, 1, first.id).inventory.reservedQuantity, 7);
  assert.equal(reserveDemandFinishedStock(db, 2, first.id, 1), null);
  assert.equal(getFinishedReservation(db, 2, first.id), null);
  assert.equal(db.prepare("SELECT quantity FROM items WHERE id='finished'").get().quantity, 10);
  updateProductionDemand(db, 1, first.id, { status: 'cancelled' });
  assert.equal(getFinishedReservation(db, 1, first.id).quantity, 0);
  assert.equal(planDemandFulfillment(db, 1, second.id).inventory.finishedAvailable, 10);
  db.close();
});

test('reservation guards protect demand and SKU identity; release does not change physical stock', () => {
  const { db, product, order } = executionFixture();
  updateProductionOrderStatus(db, 1, order.id, 'cancelled');
  db.exec("UPDATE items SET quantity = 10 WHERE id = 'finished'");
  const demand = createProductionDemand(db, 1, { productId: product.id, title: 'Резерв', quantity: 5 });
  for (const invalid of [undefined, null, '', ' ', true, -1, Infinity]) assert.throws(() => reserveDemandFinishedStock(db, 1, demand.id, invalid));
  assert.throws(() => reserveDemandFinishedStock(db, 1, demand.id, 6), /превышать/);
  reserveDemandFinishedStock(db, 1, demand.id, 5);
  for (const payload of [{ quantity: 6 }, { productId: null }, { uom: 'кг' }]) assert.throws(() => updateProductionDemand(db, 1, demand.id, payload), /освободите резерв/);
  assert.throws(() => deleteProductionDemand(db, 1, demand.id), /освободите резерв/);
  assert.throws(() => updateProductionProduct(db, 1, product.id, { skuItemId: 'other' }), /освободите резерв/);
  assert.throws(() => updateProductionProduct(db, 1, product.id, { uom: 'кг' }), /освободите резерв/);
  initProductionSchema(db);
  assert.equal(getFinishedReservation(db, 1, demand.id).quantity, 5);
  reserveDemandFinishedStock(db, 1, demand.id, 0);
  updateProductionDemand(db, 1, demand.id, { quantity: 6 });
  assert.equal(db.prepare("SELECT quantity FROM items WHERE id='finished'").get().quantity, 10);
  assert.equal(deleteProductionDemand(db, 1, demand.id), true);
  db.close();
});

test('orders reserve existing finished goods and extend the reservation with good output across batches', () => {
  const { db, product, order: old } = executionFixture();
  updateProductionOrderStatus(db, 1, old.id, 'cancelled');
  db.exec("UPDATE items SET quantity = 2 WHERE id = 'finished'");
  const order = createPlannedOrder(db, 1, product.id, 5);
  assert.equal(order.quantity, 3);
  assert.equal(getFinishedReservation(db, 1, order.demandId).quantity, 2);
  assert.throws(() => reserveDemandFinishedStock(db, 1, order.demandId, 0), /активный производственный заказ/);
  updateProductionOrderStatus(db, 1, order.id, 'released'); updateProductionOrderStatus(db, 1, order.id, 'in_progress');
  completeOperations(db, 1, order.id, 2, 1); updateProductionOrderStatus(db, 1, order.id, 'done');
  assert.equal(getFinishedReservation(db, 1, order.demandId).quantity, 4);
  assert.equal(planDemandFulfillment(db, 1, order.demandId).inventory.shortageQuantity, 1);
  createMrpRunForDemand(db, 1, order.demandId); createCrpRunForDemand(db, 1, order.demandId);
  const next = createProductionOrderFromDemand(db, 1, order.demandId);
  updateProductionDemand(db, 1, order.demandId, { status: 'done' });
  updateProductionOrderStatus(db, 1, next.id, 'released'); updateProductionOrderStatus(db, 1, next.id, 'in_progress');
  completeOperations(db, 1, next.id, 1); updateProductionOrderStatus(db, 1, next.id, 'done');
  assert.equal(getProductionDemand(db, 1, order.demandId).status, 'done');
  assert.equal(getFinishedReservation(db, 1, order.demandId).quantity, 5);
  const second = createProductionDemand(db, 1, { productId: product.id, title: 'Другой клиент', quantity: 5 });
  assert.equal(planDemandFulfillment(db, 1, second.id).inventory.finishedAvailable, 0);
  reserveDemandFinishedStock(db, 1, order.demandId, 0);
  assert.equal(planDemandFulfillment(db, 1, second.id).inventory.finishedAvailable, 5);
  db.close();
});

test('finished reservations also protect a SKU used as another order material', () => {
  const { db, product, order } = executionFixture();
  updateProductionOrderStatus(db, 1, order.id, 'cancelled');
  db.exec("UPDATE items SET quantity = 10 WHERE id = 'finished'");
  const assembly = createProductionProduct(db, 1, { name: 'Установка', bomItems: [{ materialItemId: 'finished', materialName: 'Насос', quantityPerUnit: 2 }],
    routings: [{ operations: [{ name: 'Сборка', workCenter: 'Цех 1', runMinutesPerUnit: 1 }] }] });
  const other = createPlannedOrder(db, 1, assembly.id, 1);
  const demand = createProductionDemand(db, 1, { productId: product.id, title: 'Готовые насосы', quantity: 10 });
  reserveDemandFinishedStock(db, 1, demand.id, 10);
  assert.throws(() => updateProductionOrderStatus(db, 1, other.id, 'released'), /Недостаточно материала/);
  reserveDemandFinishedStock(db, 1, demand.id, 0);
  updateProductionOrderStatus(db, 1, other.id, 'released');
  assert.throws(() => reserveDemandFinishedStock(db, 1, demand.id, 10), /Недостаточно готовой/);
  reserveDemandFinishedStock(db, 1, demand.id, 8);
  assert.equal(getFinishedReservation(db, 1, demand.id).quantity, 8);
  db.close();
});


test('finished reservations tolerate binary float drift without allowing a real shortage', () => {
  const { db, product, order } = executionFixture();
  updateProductionOrderStatus(db, 1, order.id, 'cancelled');
  db.prepare("UPDATE items SET quantity = ? WHERE id = 'finished'").run(0.3 - 0.2);
  const demand = createProductionDemand(db, 1, { productId: product.id, title: 'Дробный остаток', quantity: 0.2 });
  assert.equal(reserveDemandFinishedStock(db, 1, demand.id, 0.1).quantity, 0.1);
  assert.throws(() => reserveDemandFinishedStock(db, 1, demand.id, 0.101), /Недостаточно готовой/);
  db.close();
});
