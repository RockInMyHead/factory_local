import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { openAuditDatabase, getWarehouseMovements } from '../src/audit.js';
import { initProductionAuditSchema, flushProductionAudit } from '../src/productionAudit.js';
import { initProductionSchema, createProductionProduct, createProductionDemand, createMrpRunForDemand, createCrpRunForDemand,
  createProductionOrderFromDemand, updateProductionOrderStatus, issueProductionOrderMaterials, returnProductionOrderMaterials,
  createExpectedReceipt, updateExpectedReceiptStatus } from '../src/production.js';
import { saveWorkCenter } from '../src/productionCapacity.js';
import { updateOrderOperation } from '../src/productionExecution.js';

const actor = { id: 12, label: 'Иван' };
function fixture(t) {
  const db = new Database(':memory:'); const audit = openAuditDatabase(':memory:');
  t.after(() => { db.close(); audit.close(); });
  db.exec(`CREATE TABLE companies(id INTEGER PRIMARY KEY, name TEXT); INSERT INTO companies VALUES(1,'A'),(2,'B');
    CREATE TABLE items(id TEXT PRIMARY KEY, company_id INTEGER, name TEXT, quantity REAL);
    INSERT INTO items VALUES('steel',1,'Сталь',20),('pump',1,'Насос',0);`);
  initProductionSchema(db);
  saveWorkCenter(db, 1, { name: 'Цех', shiftMinutes: 480, shiftsPerDay: 1, resourceCount: 1, workingDays: [1,2,3,4,5,6,7] });
  const product = createProductionProduct(db, 1, { name: 'Насос', skuItemId: 'pump', bomItems: [{ materialItemId: 'steel', materialName: 'Сталь', quantityPerUnit: 2 }],
    routings: [{ operations: [{ name: 'Сборка', workCenter: 'Цех', runMinutesPerUnit: 1 }] }] });
  const demand = createProductionDemand(db, 1, { productId: product.id, title: 'Партия', quantity: 5 });
  createMrpRunForDemand(db, 1, demand.id); createCrpRunForDemand(db, 1, demand.id);
  const order = createProductionOrderFromDemand(db, 1, demand.id);
  updateProductionOrderStatus(db, 1, order.id, 'released');
  function complete() {
    updateProductionOrderStatus(db, 1, order.id, 'in_progress');
    const operation = order.operations[0];
    updateOrderOperation(db, 1, order.id, operation.id, { status: 'in_progress' }, actor);
    updateOrderOperation(db, 1, order.id, operation.id, { status: 'done', actualMinutes: 10, goodQuantity: 3, scrapQuantity: 2 }, actor);
    updateProductionOrderStatus(db, 1, order.id, 'done', actor);
  }
  return { db, audit, order, demand, complete };
}
const pending = db => db.prepare('SELECT COUNT(*) AS n FROM production_stock_movements WHERE audit_delivered_at IS NULL').get().n;

test('actual good output and material consumption reach the shared journal once with actor and tenant', t => {
  const { db, audit, order, complete } = fixture(t); complete();
  assert.equal(flushProductionAudit(db, audit), 2);
  assert.equal(flushProductionAudit(db, audit), 0);
  updateProductionOrderStatus(db, 1, order.id, 'done', actor);
  assert.equal(flushProductionAudit(db, audit), 0);
  const rows = getWarehouseMovements(audit, 1);
  assert.deepEqual(rows.map(row => [row.item_name, row.movement_type, row.quantity]).sort(), [['Насос','receipt',3],['Сталь','shipment',10]].sort());
  assert.ok(rows.every(row => row.user_id === 12 && row.user_login === 'Иван' && row.request_id.includes(String(order.id))));
  assert.equal(getWarehouseMovements(audit, 2).length, 0);
  assert.equal(db.prepare("SELECT quantity FROM items WHERE id='steel'").get().quantity, 10);
});

test('issue, return and supplier receipt keep distinct directions in shared movements', t => {
  const { db, audit, order, demand } = fixture(t);
  issueProductionOrderMaterials(db, 1, order.id, { items: [{ materialId: order.materials[0].id, quantity: 4 }] }, actor);
  returnProductionOrderMaterials(db, 1, order.id, { items: [{ materialId: order.materials[0].id, quantity: 1 }] }, actor);
  const receipt = createExpectedReceipt(db, 1, demand.id, { materialItemId: 'steel', quantity: 2, expectedDate: '2026-11-20' });
  updateExpectedReceiptStatus(db, 1, receipt.id, 'received', actor);
  assert.equal(flushProductionAudit(db, audit), 3);
  const rows = getWarehouseMovements(audit, 1);
  assert.equal(rows.filter(row => row.movement_type === 'shipment')[0].quantity, 4);
  assert.ok(rows.some(row => row.quantity === 1 && row.from_location.includes('Производство')));
  assert.ok(rows.some(row => row.quantity === 2 && row.from_location.includes('Поставка')));
});

test('audit batch rollback preserves pending events and stock, recovery delivers them', t => {
  const { db, audit, complete } = fixture(t); complete();
  audit.exec("CREATE TRIGGER fail_second BEFORE INSERT ON warehouse_movements WHEN NEW.item_id = 'pump' BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END");
  assert.throws(() => flushProductionAudit(db, audit), /audit unavailable/);
  assert.equal(getWarehouseMovements(audit, 1).length, 0); assert.equal(pending(db), 2);
  assert.equal(db.prepare("SELECT quantity FROM items WHERE id='pump'").get().quantity, 3);
  audit.exec('DROP TRIGGER fail_second');
  assert.equal(flushProductionAudit(db, audit), 2); assert.equal(pending(db), 0);
});

test('crash between audit commit and acknowledgement replays without duplicate movements', t => {
  const { db, audit, complete } = fixture(t); complete();
  db.exec("CREATE TRIGGER fail_ack BEFORE UPDATE OF audit_delivered_at ON production_stock_movements BEGIN SELECT RAISE(ABORT, 'ack failed'); END");
  assert.throws(() => flushProductionAudit(db, audit), /ack failed/);
  assert.equal(getWarehouseMovements(audit, 1).length, 2); assert.equal(pending(db), 2);
  db.exec('DROP TRIGGER fail_ack');
  initProductionSchema(db);
  assert.equal(flushProductionAudit(db, audit), 2);
  assert.equal(getWarehouseMovements(audit, 1).length, 2); assert.equal(pending(db), 0);
});

test('migration gives old journal rows stable identities and respects bounded delivery', t => {
  const { db, audit, complete } = fixture(t); complete();
  db.exec('DROP INDEX idx_production_audit_identity; DROP INDEX idx_production_audit_pending; ALTER TABLE production_stock_movements DROP COLUMN audit_event_id; ALTER TABLE production_stock_movements DROP COLUMN audit_delivered_at');
  initProductionAuditSchema(db);
  const ids = db.prepare('SELECT audit_event_id FROM production_stock_movements ORDER BY id').all();
  initProductionAuditSchema(db);
  assert.deepEqual(db.prepare('SELECT audit_event_id FROM production_stock_movements ORDER BY id').all(), ids);
  assert.equal(flushProductionAudit(db, audit, 1), 1); assert.equal(pending(db), 1);
  assert.equal(flushProductionAudit(db, audit, 1), 1); assert.equal(pending(db), 0);
});
