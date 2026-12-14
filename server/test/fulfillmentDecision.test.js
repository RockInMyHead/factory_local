import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { initProductionSchema, createProductionProduct, createProductionDemand, planDemandFulfillment,
  saveFulfillmentDecision, getFinishedReservation, reserveDemandFinishedStock, createMrpRunForDemand,
  createCrpRunForDemand, createProductionOrderFromDemand, deleteProductionDemand, updateProductionDemand } from '../src/production.js';
import { saveWorkCenter } from '../src/productionCapacity.js';

function fixture(t, finished = 2) {
  const db = new Database(':memory:'); t.after(() => db.close());
  db.exec(`CREATE TABLE companies(id INTEGER PRIMARY KEY,name TEXT);
    INSERT INTO companies VALUES(1,'A'),(2,'B');
    CREATE TABLE items(id TEXT PRIMARY KEY,company_id INTEGER,name TEXT,quantity REAL);
    INSERT INTO items VALUES('pump',1,'Насос',${finished}),('steel',1,'Сталь',100);`);
  initProductionSchema(db);
  saveWorkCenter(db,1,{name:'Сборка',shiftMinutes:480,shiftsPerDay:1,resourceCount:1,workingDays:[1,2,3,4,5,6,7]});
  const product = createProductionProduct(db,1,{name:'Насос',skuItemId:'pump',bomItems:[{materialItemId:'steel',materialName:'Сталь',quantityPerUnit:2,uom:'кг'}],
    routings:[{operations:[{name:'Собрать',workCenter:'Сборка',runMinutesPerUnit:1}]}]});
  const demand = createProductionDemand(db,1,{productId:product.id,title:'Заказ',quantity:5,dueDate:'2026-11-20',status:'confirmed'});
  const plan = () => planDemandFulfillment(db,1,demand.id);
  const save = (strategy='production', preview=plan()) => saveFulfillmentDecision(db,1,demand.id,
    {strategy,planToken:preview.planToken,version:preview.decision?.version || 0,notes:'Согласовано'}, {id:42,label:'Диспетчер'});
  return {db,product,demand,plan,save};
}
test('decision reserves stock atomically, keeps history and creates no physical movements or orders', t => {
  const {db,demand,plan,save}=fixture(t);
  const first=save();
  assert.equal(first.decision.version,1); assert.equal(first.decision.stale,false);
  assert.equal(first.decision.actorLabel,'Диспетчер'); assert.equal(first.decision.stockQuantity,2);
  assert.equal(first.decision.productionQuantity,3); assert.equal(getFinishedReservation(db,1,demand.id).quantity,2);
  assert.equal(db.prepare("SELECT quantity FROM items WHERE id='pump'").get().quantity,2);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM production_orders').get().n,0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM production_stock_movements').get().n,0);
  save(); assert.equal(plan().decisionHistory.length,2);
  assert.throws(()=>deleteProductionDemand(db,1,demand.id),/история решений/);
  initProductionSchema(db); assert.equal(plan().decision.version,2);
});
test('stale preview, another decision and cross-company requests never overwrite the current choice', t => {
  const {db,demand,plan,save}=fixture(t); const initial=plan(); save();
  assert.throws(()=>save('production',initial),/изменились/);
  const current=plan();
  db.prepare("UPDATE items SET quantity=99 WHERE id='steel'").run();
  assert.equal(plan().decision.stale,true);
  assert.throws(()=>save('production',current),/изменились/);
  assert.throws(()=>createProductionOrderFromDemand(db,1,demand.id),/устарело/);
  assert.equal(saveFulfillmentDecision(db,2,demand.id,{strategy:'stock'},{}),null);
  assert.equal(plan().decisionHistory.length,1);
});
test('competing finished reservations invalidate the preview without taking somebody else’s stock', t => {
  const {db,product,plan,save}=fixture(t); const initial=plan();
  const other=createProductionDemand(db,1,{productId:product.id,title:'Другой',quantity:2});
  reserveDemandFinishedStock(db,1,other.id,2);
  assert.throws(()=>save('production',initial),/изменились/);
  assert.equal(save().decision.stockQuantity,0); assert.equal(getFinishedReservation(db,1,other.id).quantity,2);
});
test('decision insert failure rolls back the stock reservation', t => {
  const {db,demand,plan,save}=fixture(t);
  db.exec("CREATE TRIGGER fail_decision BEFORE INSERT ON production_fulfillment_decisions BEGIN SELECT RAISE(ABORT,'write failed'); END");
  assert.throws(()=>save(),/write failed/);
  assert.equal(getFinishedReservation(db,1,demand.id),null); assert.equal(plan().decision,null);
});
test('unit mismatch cannot reserve finished stock through a dispatcher decision', t => {
  const {db,demand,save}=fixture(t);
  updateProductionDemand(db,1,demand.id,{uom:'кг'});
  assert.throws(()=>save(),/Единица потребности/);
  assert.equal(getFinishedReservation(db,1,demand.id),null);
});
test('stock coverage and procurement validate their real prerequisites', t => {
  const {db,demand,plan,save}=fixture(t,5);
  assert.throws(()=>save(),/Дефицита нет/);
  assert.equal(save('stock').decision.productionQuantity,0);
  assert.equal(getFinishedReservation(db,1,demand.id).quantity,5);
  updateProductionDemand(db,1,demand.id,{status:'cancelled'});
  assert.throws(()=>save('stock'),/закрытой/);
  assert.equal(plan().decisionHistory.length,1);
});
test('procurement choice requires a material deficit and prevents production until reconfirmed', t => {
  const {db,demand,plan,save}=fixture(t);
  assert.throws(()=>save('stock'),/недостаточно/);
  assert.throws(()=>save('procurement'),/Нет непокрытого/);
  db.prepare("UPDATE items SET quantity=0 WHERE id='steel'").run(); save('procurement');
  assert.throws(()=>createProductionOrderFromDemand(db,1,demand.id),/не разрешает производство/);
  db.prepare("UPDATE items SET quantity=100 WHERE id='steel'").run();
  assert.equal(plan().decision.stale,true); save('production');
  createMrpRunForDemand(db,1,demand.id); createCrpRunForDemand(db,1,demand.id,{startDate:'2026-11-19'});
  const order=createProductionOrderFromDemand(db,1,demand.id);
  assert.equal(order.quantity,3);
  assert.throws(()=>save(),/активный производственный заказ/);
});
