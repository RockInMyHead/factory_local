import * as production from './production.js';
import { createHash } from 'node:crypto';
import {assertNoDemandOrder} from './productionGroups.js';
const round = n => Math.round(n * 1000) / 1000;
const timestamp = () => new Date().toISOString();
function quantity(value, allowZero = false) {
  const n = Number(value);
  if (!['string','number'].includes(typeof value) || String(value).trim() === '' || !Number.isFinite(n) || n < 0 || (!allowZero && !n) || n > 1e9 || Math.abs(n-round(n)) > 1e-8) throw new Error('Количество должно быть положительным числом с точностью до 0,001');
  return round(n);
}
function key(payload) {
  if (typeof payload.requestKey !== 'string' || !/^[\w-]{8,100}$/.test(payload.requestKey)) throw new Error('Требуется уникальный идентификатор операции');
  return payload.requestKey;
}
function date(value) {
  const text = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(Date.parse(text)) || new Date(text).toISOString().slice(0,10) !== text) throw new Error('Укажите корректную дату');
  return text;
}
export function initSupplySchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS production_supply_allocations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id),
    demand_id INTEGER NOT NULL REFERENCES production_demands(id) ON DELETE RESTRICT,
    version INTEGER NOT NULL, product_id INTEGER NOT NULL, sku TEXT NOT NULL, context TEXT NOT NULL,
    stock_quantity REAL NOT NULL, production_quantity REAL NOT NULL, purchase_quantity REAL NOT NULL,
    baseline_good REAL NOT NULL, baseline_received REAL NOT NULL, notes TEXT NOT NULL,
    actor_label TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(company_id,demand_id,version));
  CREATE TABLE IF NOT EXISTS production_finished_purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id),
    demand_id INTEGER NOT NULL REFERENCES production_demands(id) ON DELETE RESTRICT,
    allocation_version INTEGER NOT NULL, sku TEXT NOT NULL, quantity REAL NOT NULL, received REAL NOT NULL DEFAULT 0,
    supplier TEXT NOT NULL, expected_date TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ordered',
    version INTEGER NOT NULL DEFAULT 1, request_key TEXT NOT NULL, actor_label TEXT NOT NULL, created_at TEXT NOT NULL,
    UNIQUE(company_id,request_key));
  CREATE TABLE IF NOT EXISTS production_supply_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id),
    demand_id INTEGER NOT NULL REFERENCES production_demands(id) ON DELETE RESTRICT,
    kind TEXT NOT NULL, reference_id INTEGER, sku TEXT NOT NULL, quantity REAL NOT NULL,
    reverses_id INTEGER REFERENCES production_supply_events(id), request_key TEXT NOT NULL,
    payload_json TEXT NOT NULL, actor_label TEXT NOT NULL, created_at TEXT NOT NULL,
    UNIQUE(company_id,request_key));
  CREATE INDEX IF NOT EXISTS idx_supply_events_demand ON production_supply_events(company_id,demand_id,id);
  CREATE INDEX IF NOT EXISTS idx_finished_purchases_demand ON production_finished_purchases(company_id,demand_id,id);`);
}
export function shippedQuantity(db, companyId, demandId) {
  return round(db.prepare("SELECT COALESCE(SUM(CASE WHEN kind='shipment' THEN quantity WHEN kind='shipment_return' THEN -quantity ELSE 0 END),0) n FROM production_supply_events WHERE company_id=? AND demand_id=?").get(companyId,demandId).n);
}
export function producedQuantity(db, companyId, demandId) {
  const own=db.prepare(`SELECT COALESCE(SUM(CASE WHEN status='done' THEN CASE WHEN execution_tracked <> 0 THEN COALESCE(actual_good_quantity,0) ELSE quantity END
    ELSE COALESCE((SELECT SUM(b.good) FROM production_output_batches b WHERE b.company_id=o.company_id AND b.order_id=o.id),0) END),0) n
    FROM production_orders o WHERE company_id=? AND demand_id=? AND status!='cancelled'`).get(companyId,demandId).n;
  const grouped=db.prepare(`SELECT COALESCE(SUM(a.good_quantity),0) n FROM production_order_allocations a JOIN production_orders o ON o.company_id=a.company_id AND o.id=a.order_id WHERE a.company_id=? AND a.demand_id=? AND o.status!='cancelled'`).get(companyId,demandId).n;
  return round(own+grouped);
}
function receivedQuantity(db, companyId, demandId) {
  return round(db.prepare('SELECT COALESCE(SUM(received),0) n FROM production_finished_purchases WHERE company_id=? AND demand_id=?').get(companyId,demandId).n);
}
function context(demand, product) {
  return createHash('sha256').update(JSON.stringify([demand.productId,demand.quantity,demand.uom,demand.dueDate,demand.planningStartDate,
    product.skuItemId,product.status,product.bomItems,product.routings])).digest('hex');
}
export function getSupplyState(db, companyId, demandId) {
  const demand = production.getProductionDemand(db,companyId,demandId);
  if (!demand) return null;
  const product = demand.productId ? production.getProductionProduct(db,companyId,demand.productId) : null;
  const allocation = db.prepare('SELECT * FROM production_supply_allocations WHERE company_id=? AND demand_id=? ORDER BY version DESC LIMIT 1').get(companyId,demandId) || null;
  const shipped = shippedQuantity(db,companyId,demandId);
  const good = producedQuantity(db,companyId,demandId);
  const received = receivedQuantity(db,companyId,demandId);
  const remainingProduction=allocation?round(Math.max(0,allocation.production_quantity-good+allocation.baseline_good)):0;
  const remainingPurchase=allocation?round(Math.max(0,allocation.purchase_quantity-received+allocation.baseline_received)):0;
  const readyNeeded=Math.max(0,demand.quantity-shipped-remainingProduction-remainingPurchase);
  const available=product?.skuItemId?production.getStockQuantity(db,companyId,{itemId:product.skuItemId,excludeDemandId:demandId}):0;
  return { demandId, shippedQuantity: shipped, remainingQuantity: round(Math.max(0,demand.quantity-shipped)),
    allocation: allocation ? { ...allocation, stale: !product || allocation.context !== context(demand,product) || readyNeeded-available>1e-8,
      remainingProduction, remainingPurchase } : null,
    purchases: db.prepare('SELECT * FROM production_finished_purchases WHERE company_id=? AND demand_id=? ORDER BY id DESC').all(companyId,demandId),
    events: db.prepare('SELECT * FROM production_supply_events WHERE company_id=? AND demand_id=? ORDER BY id DESC LIMIT 100').all(companyId,demandId),
    history: db.prepare('SELECT * FROM production_supply_allocations WHERE company_id=? AND demand_id=? ORDER BY version DESC LIMIT 10').all(companyId,demandId) };
}
function assertOpen(demand) {
  if (!demand || demand.status === 'cancelled') throw new Error('Потребность отменена или не найдена');
}
function noActive(db,companyId,demandId) {
  assertNoDemandOrder(db,companyId,demandId);
  if (db.prepare("SELECT 1 FROM production_orders WHERE company_id=? AND demand_id=? AND status IN ('planned','released','in_progress')").get(companyId,demandId)) throw new Error('Сначала завершите или отмените активный производственный заказ');
}
export function saveSupplyAllocation(db,companyId,demandId,payload,actor={}) {
  return db.transaction(()=>{
    const plan = production.planDemandFulfillment(db,companyId,demandId);
    if (!plan) return null;
    const state = getSupplyState(db,companyId,demandId);
    assertOpen(plan.demand); noActive(db,companyId,demandId);
    if (!Number.isInteger(payload.version) || payload.version !== (state.allocation?.version || 0) || payload.planToken !== plan.planToken) throw new Error('Расчёт или распределение изменились — обновите план');
    if (state.purchases.some(p=>p.status==='ordered' && p.received<p.quantity)) throw new Error('Сначала примите или отмените ожидаемые закупки готовой продукции');
    const product = production.getProductionProduct(db,companyId,plan.product.id);
    if (!product.skuItemId || product.status==='archived' || product.uom!==plan.demand.uom) throw new Error('Нужно действующее изделие со складским SKU и совпадающей единицей');
    const stock=quantity(payload.stockQuantity,true), make=quantity(payload.productionQuantity,true), buy=quantity(payload.purchaseQuantity,true);
    if (round(stock+make+buy)!==state.remainingQuantity || !state.remainingQuantity) throw new Error('Сумма склада, производства и закупки должна равняться неотгруженному объёму');
    production.reserveDemandFinishedStock(db,companyId,demandId,plan.demand.parentDemandId?0:stock,actor);
    db.prepare(`INSERT INTO production_supply_allocations
      (company_id,demand_id,version,product_id,sku,context,stock_quantity,production_quantity,purchase_quantity,baseline_good,baseline_received,notes,actor_label,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(companyId,demandId,(state.allocation?.version||0)+1,product.id,product.skuItemId,
      context(plan.demand,product),stock,make,buy,producedQuantity(db,companyId,demandId),receivedQuantity(db,companyId,demandId),
      String(payload.notes||'').slice(0,2000),String(actor.label||''),timestamp());
    return getSupplyState(db,companyId,demandId);
  }).immediate();
}
function appendEvent(db,companyId,demandId,kind,reference,sku,n,payload,actor,reverses=null) {
  const result=db.prepare(`INSERT INTO production_supply_events
    (company_id,demand_id,kind,reference_id,sku,quantity,reverses_id,request_key,payload_json,actor_label,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(companyId,demandId,kind,reference,sku,n,reverses,key(payload),JSON.stringify(payload),String(actor.label||''),timestamp());
  return Number(result.lastInsertRowid);
}
function replay(db,companyId,payload) {
  const prior=db.prepare('SELECT * FROM production_supply_events WHERE company_id=? AND request_key=?').get(companyId,key(payload));
  if (prior && prior.payload_json!==JSON.stringify(payload)) throw new Error('Идентификатор операции уже использован с другими данными');
  return prior;
}
function movement(db,companyId,sku,n,type,reference,actor) {
  const item=db.prepare('SELECT * FROM items WHERE company_id=? AND id=?').get(companyId,sku);
  if (!item || item.quantity+n < -1e-8) throw new Error('Складской SKU не найден или недостаточно физического остатка');
  db.prepare('UPDATE items SET quantity=quantity+? WHERE company_id=? AND id=?').run(n,companyId,sku);
  const movementType=type==='customer_shipment'?'material_issue':type==='customer_return'?'material_return':type;
  production.recordProductionMovement(db,companyId,sku,item.name,n,movementType,type.startsWith('customer_')?type:'production_supply_event',reference,actor);
}
function reserveAvailable(db,companyId,demandId,actor) {
  const demand=production.getProductionDemand(db,companyId,demandId), product=production.getProductionProduct(db,companyId,demand.productId);
  if (!product?.skuItemId) throw new Error('У изделия нет складского SKU');
  const remaining=Math.max(0,demand.quantity-shippedQuantity(db,companyId,demandId));
  const free=production.getStockQuantity(db,companyId,{itemId:product.skuItemId,excludeDemandId:demandId});
  const state=getSupplyState(db,companyId,demandId);
  const target=state?.allocation?Math.max(0,remaining-state.allocation.remainingProduction-state.allocation.remainingPurchase):remaining;
  production.writeFinishedReservation(db,companyId,demandId,product,production.shouldReserveDemandOutput(demand)?round(Math.min(target,free)):0,actor);
  if(!production.shouldReserveDemandOutput(demand))db.prepare('UPDATE production_demands SET status=?,updated_at=? WHERE company_id=? AND id=?')
    .run(target>=remaining&&free>=remaining?'done':'planned',timestamp(),companyId,demandId);
}
export function createFinishedPurchase(db,companyId,demandId,payload,actor={}) {
  return db.transaction(()=>{
    const state=getSupplyState(db,companyId,demandId); if(!state)return null;
    const prior=db.prepare('SELECT * FROM production_finished_purchases WHERE company_id=? AND request_key=?').get(companyId,key(payload));
    if(prior) {
      if(prior.demand_id!==demandId || prior.quantity!==Number(payload.quantity) || prior.supplier!==String(payload.supplier||'').trim() || prior.expected_date!==payload.expectedDate) throw new Error('Идентификатор заказа использован с другими данными');
      return state;
    }
    const demand=production.getProductionDemand(db,companyId,demandId);assertOpen(demand);
    if(!state.allocation || state.allocation.stale || state.allocation.version!==payload.version)throw new Error('Подтвердите актуальное распределение обеспечения');
    const n=quantity(payload.quantity), supplier=String(payload.supplier||'').trim().slice(0,300);
    if(!supplier)throw new Error('Укажите поставщика');
    const ordered=state.purchases.filter(p=>p.status==='ordered').reduce((s,p)=>s+p.quantity-p.received,0);
    if(n+ordered-state.allocation.remainingPurchase>1e-8)throw new Error('Объём закупки превышает выбранный план');
    db.prepare(`INSERT INTO production_finished_purchases (company_id,demand_id,allocation_version,sku,quantity,supplier,expected_date,request_key,actor_label,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(companyId,demandId,state.allocation.version,state.allocation.sku,n,supplier,date(payload.expectedDate),key(payload),String(actor.label||''),timestamp());
    return getSupplyState(db,companyId,demandId);
  }).immediate();
}
export function receiveFinishedPurchase(db,companyId,demandId,payload,actor={}) {
  return db.transaction(()=>{
    const state=getSupplyState(db,companyId,demandId);if(!state)return null;
    const prior=replay(db,companyId,payload);if(prior){if(prior.demand_id!==demandId||prior.kind!=='purchase_receipt')throw new Error('Идентификатор принадлежит другой операции');return state;}
    const purchase=state.purchases.find(p=>p.id===payload.purchaseId);
    if(!purchase || purchase.status!=='ordered')throw new Error('Ожидаемый заказ поставщику не найден');
    if(payload.version!==purchase.version)throw new Error('Заказ изменился — обновите данные');
    const n=quantity(payload.quantity);
    if(n>round(purchase.quantity-purchase.received))throw new Error('Приёмка превышает остаток заказа');
    const demand=production.getProductionDemand(db,companyId,demandId);assertOpen(demand);
    if(production.getProductionProduct(db,companyId,demand.productId)?.skuItemId!==purchase.sku)throw new Error('Изделие изменилось после создания закупки');
    const event=appendEvent(db,companyId,demandId,'purchase_receipt',purchase.id,purchase.sku,n,payload,actor);
    movement(db,companyId,purchase.sku,n,'purchase_receipt',event,actor);
    db.prepare('UPDATE production_finished_purchases SET received=received+?,version=version+1,status=CASE WHEN received+?>=quantity THEN ? ELSE status END WHERE company_id=? AND id=?')
      .run(n,n,'received',companyId,purchase.id);
    reserveAvailable(db,companyId,demandId,actor);
    return getSupplyState(db,companyId,demandId);
  }).immediate();
}
export function cancelFinishedPurchase(db,companyId,demandId,payload) {
  return db.transaction(()=>{
    const state=getSupplyState(db,companyId,demandId);if(!state)return null;
    const p=state.purchases.find(p=>p.id===payload.purchaseId);
    if(!p)throw new Error('Заказ не найден');
    if(p.status==='cancelled')return state;
    if(p.version!==payload.version || p.status==='received')throw new Error('Заказ изменился или уже принят');
    db.prepare("UPDATE production_finished_purchases SET status='cancelled',version=version+1 WHERE company_id=? AND id=?").run(companyId,p.id);
    return getSupplyState(db,companyId,demandId);
  }).immediate();
}
export function shipDemand(db,companyId,demandId,payload,actor={}) {
  return db.transaction(()=>{
    const state=getSupplyState(db,companyId,demandId);if(!state)return null;
    const prior=replay(db,companyId,payload);if(prior){if(prior.demand_id!==demandId||prior.kind!=='shipment')throw new Error('Идентификатор принадлежит другой операции');return state;}
    const demand=production.getProductionDemand(db,companyId,demandId);assertOpen(demand);
    const n=quantity(payload.quantity), reservation=production.getFinishedReservation(db,companyId,demandId);
    if(payload.shippedQuantity!==state.shippedQuantity)throw new Error('Отгрузки изменились — обновите данные');
    if(n>state.remainingQuantity || !reservation || n>reservation.quantity)throw new Error('Недостаточно резерва или превышен неотгруженный объём');
    const free=production.getStockQuantity(db,companyId,{itemId:reservation.itemId,excludeDemandId:demandId});
    if(n>free)throw new Error('Недостаточно свободного физического остатка для отгрузки');
    const event=appendEvent(db,companyId,demandId,'shipment',null,reservation.itemId,n,payload,actor);
    movement(db,companyId,reservation.itemId,-n,'customer_shipment',event,actor);
    const product=production.getProductionProduct(db,companyId,demand.productId);
    production.writeFinishedReservation(db,companyId,demandId,product,round(reservation.quantity-n),actor);
    db.prepare('UPDATE production_demands SET status=?,updated_at=? WHERE company_id=? AND id=?').run(n===state.remainingQuantity?'done':'planned',timestamp(),companyId,demandId);
    return getSupplyState(db,companyId,demandId);
  }).immediate();
}
export function returnShipment(db,companyId,demandId,payload,actor={}) {
  return db.transaction(()=>{
    const state=getSupplyState(db,companyId,demandId);if(!state)return null;
    const prior=replay(db,companyId,payload);if(prior){if(prior.demand_id!==demandId||prior.kind!=='shipment_return')throw new Error('Идентификатор принадлежит другой операции');return state;}
    const original=db.prepare("SELECT * FROM production_supply_events WHERE company_id=? AND demand_id=? AND id=? AND kind='shipment'").get(companyId,demandId,payload.shipmentId);
    if(!original)throw new Error('Отгрузка не найдена');
    const returned=db.prepare("SELECT COALESCE(SUM(quantity),0) n FROM production_supply_events WHERE company_id=? AND reverses_id=?").get(companyId,original.id).n;
    const n=quantity(payload.quantity);
    if(n>round(original.quantity-returned))throw new Error('Возврат превышает отгруженное количество');
    const demand=production.getProductionDemand(db,companyId,demandId);assertOpen(demand);
    if(production.getProductionProduct(db,companyId,demand.productId)?.skuItemId!==original.sku)throw new Error('Изделие изменено — требуется сверка возврата');
    if(!String(payload.reason||'').trim())throw new Error('Укажите причину возврата');
    const event=appendEvent(db,companyId,demandId,'shipment_return',original.id,original.sku,n,payload,actor,original.id);
    movement(db,companyId,original.sku,n,'customer_return',event,actor);reserveAvailable(db,companyId,demandId,actor);
    db.prepare("UPDATE production_demands SET status='planned',updated_at=? WHERE company_id=? AND id=?").run(timestamp(),companyId,demandId);
    return getSupplyState(db,companyId,demandId);
  }).immediate();
}
