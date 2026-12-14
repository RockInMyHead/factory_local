import * as p from './production.js';
import {shippedQuantity,getSupplyState} from './productionSupply.js';
import {listGroupAllocations,syncGroupOutput} from './productionGroups.js';
const round=n=>Math.round(n*1000)/1000;
const now=()=>new Date().toISOString();
const q=value=>{const n=Number(value);if(!['number','string'].includes(typeof value)||String(value).trim()===''||!Number.isFinite(n)||n<0||n>1e9||Math.abs(round(n)-n)>1e-8)throw new Error('Некорректное количество выпуска');return round(n);};
export function initOutputSchema(db){
 db.exec(`CREATE TABLE IF NOT EXISTS production_output_batches(
  id INTEGER PRIMARY KEY AUTOINCREMENT,company_id INTEGER NOT NULL REFERENCES companies(id),order_id INTEGER NOT NULL REFERENCES production_orders(id),
  good REAL NOT NULL,scrap REAL NOT NULL,materials_json TEXT NOT NULL,reverses_id INTEGER REFERENCES production_output_batches(id),
  request_key TEXT NOT NULL,payload_json TEXT NOT NULL,reason TEXT NOT NULL,actor_label TEXT NOT NULL,created_at TEXT NOT NULL,
  UNIQUE(company_id,request_key));
 CREATE UNIQUE INDEX IF NOT EXISTS idx_output_reverse ON production_output_batches(company_id,reverses_id) WHERE reverses_id IS NOT NULL;
 CREATE INDEX IF NOT EXISTS idx_output_order ON production_output_batches(company_id,order_id,id);
 CREATE TABLE IF NOT EXISTS production_order_closures(
  company_id INTEGER NOT NULL,order_id INTEGER NOT NULL REFERENCES production_orders(id),reason TEXT NOT NULL,actor_label TEXT NOT NULL,created_at TEXT NOT NULL,
  PRIMARY KEY(company_id,order_id));`);
 const columns=db.pragma('table_info(production_order_materials)').map(r=>r.name);
 if(!columns.includes('posted_consumed_quantity'))db.exec('ALTER TABLE production_order_materials ADD COLUMN posted_consumed_quantity REAL NOT NULL DEFAULT 0');
}
export function outputState(db,companyId,orderId){
 const order=p.getProductionOrder(db,companyId,orderId);if(!order)return null;
 const batches=db.prepare('SELECT * FROM production_output_batches WHERE company_id=? AND order_id=? ORDER BY id DESC').all(companyId,orderId);
 return{orderId,good:round(batches.reduce((s,b)=>s+b.good,0)),scrap:round(batches.reduce((s,b)=>s+b.scrap,0)),
  version:batches[0]?.id||0,batches,closure:db.prepare('SELECT * FROM production_order_closures WHERE company_id=? AND order_id=?').get(companyId,orderId)||null};
}
function replay(db,companyId,orderId,payload){
 if(!/^[\w:-]{8,150}$/.test(String(payload.requestKey||'')))throw new Error('Нужен уникальный идентификатор выпуска');
 const prior=db.prepare('SELECT * FROM production_output_batches WHERE company_id=? AND request_key=?').get(companyId,payload.requestKey);
 if(prior&&(prior.order_id!==orderId||prior.payload_json!==JSON.stringify(payload)))throw new Error('Идентификатор выпуска использован с другими данными');
 return prior;
}
function append(db,companyId,orderId,good,scrap,materials,payload,actor,reverses=null){
 const row=db.prepare(`INSERT INTO production_output_batches(company_id,order_id,good,scrap,materials_json,reverses_id,request_key,payload_json,reason,actor_label,created_at)
 VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(companyId,orderId,good,scrap,JSON.stringify(materials),reverses,payload.requestKey,JSON.stringify(payload),String(payload.reason||'').slice(0,2000),String(actor.label||''),now());
 return Number(row.lastInsertRowid);
}
export function syncOutputDemand(db,companyId,orderId,actor={}){
 if(syncGroupOutput(db,companyId,orderId,actor))return;
 const order=db.prepare('SELECT * FROM production_orders WHERE company_id=? AND id=?').get(companyId,orderId);
 if(!order?.demand_id)return;
 const demand=p.getProductionDemand(db,companyId,order.demand_id);if(!demand||demand.status==='cancelled')return;
 const product=p.getProductionProduct(db,companyId,demand.productId);
 if(!product?.skuItemId||product.skuItemId!==order.finished_sku_item_id)return;
 const state=getSupplyState(db,companyId,demand.id);
 const available=p.getStockQuantity(db,companyId,{itemId:product.skuItemId,excludeDemandId:demand.id});
 const target=state.allocation?Math.max(0,state.remainingQuantity-state.allocation.remainingProduction-state.allocation.remainingPurchase):state.remainingQuantity;
 p.writeFinishedReservation(db,companyId,demand.id,product,p.shouldReserveDemandOutput(demand)?round(Math.min(target,available)):0,actor);
 if(!['planned','released','in_progress'].includes(order.status)){
  const fulfilled=p.shouldReserveDemandOutput(demand)?available>=Math.max(0,demand.quantity-shippedQuantity(db,companyId,demand.id)):
   state.allocation?target>=state.remainingQuantity:Number(order.actual_good_quantity)>=order.quantity;
  db.prepare('UPDATE production_demands SET status=?,updated_at=? WHERE company_id=? AND id=?')
   .run(fulfilled?'done':'planned',now(),companyId,demand.id);
 }
}
function post(db,companyId,order,payload,actor,allowClosed=false){
 const prior=replay(db,companyId,order.id,payload);if(prior)return outputState(db,companyId,order.id);
 const state=outputState(db,companyId,order.id);
 if(!order.execution_tracked||(!allowClosed&&order.status!=='in_progress'))throw new Error('Выпуск доступен только для отслеживаемого заказа в работе');
 if(payload.version!==state.version)throw new Error('Выпуски изменились — обновите заказ');
 const good=q(payload.goodQuantity),scrap=q(payload.scrapQuantity),processed=round(good+scrap),before=round(state.good+state.scrap);
 if(processed<=0||round(before+processed)>round(order.quantity))throw new Error('Выпуск превышает необработанный остаток партии');
 const operations=db.prepare('SELECT * FROM production_order_operations WHERE company_id=? AND order_id=? ORDER BY position').all(companyId,order.id);
 if(!allowClosed&&(!operations.length||operations.slice(0,-1).some(o=>o.status!=='done')||!['in_progress','done'].includes(operations.at(-1).status)))throw new Error('Перед выпуском завершите предыдущие операции и начните последнюю');
 const final=operations.at(-1);
 if(!allowClosed&&final?.status==='done'&&(round(state.good+good)>round(final.good_quantity)||round(state.scrap+scrap)>round(final.scrap_quantity)))throw new Error('Выпуск противоречит зафиксированному факту последней операции');
 const sku=order.finished_sku_item_id;if(!sku)throw new Error('Для частичного выпуска нужен сохранённый складской SKU готового изделия');
 const finished=db.prepare('SELECT * FROM items WHERE company_id=? AND id=?').get(companyId,sku);
 if(!finished)throw new Error('SKU готового изделия не найден');
 const materials=db.prepare('SELECT * FROM production_order_materials WHERE company_id=? AND order_id=?').all(companyId,order.id),used=[];
 for(const m of materials){
  if(m.required_quantity<=0)continue;
  const target=round(m.required_quantity*(before+processed)/order.quantity);
  const consumption=round(Math.max(0,target-m.posted_consumed_quantity));
  const netIssued=round(m.issued_quantity-m.returned_quantity);
  const issue=round(Math.max(0,target-netIssued));
  if(!m.material_item_id)throw new Error('У материала не указан складской SKU');
  if(issue>p.getStockQuantity(db,companyId,{itemId:m.material_item_id,excludeOrderId:order.id})+1e-8)throw new Error(`Недостаточно материала «${m.material_name}» для выпуска`);
  if(issue>0){
   const result=db.prepare('UPDATE items SET quantity=quantity-? WHERE company_id=? AND id=? AND quantity>=?').run(issue,companyId,m.material_item_id,issue);
   if(result.changes!==1)throw new Error('Остаток материала изменился');
   p.recordProductionMovement(db,companyId,m.material_item_id,m.material_name,-issue,'material_issue','production_output_material',m.id,actor);
  }
  db.prepare('UPDATE production_order_materials SET issued_quantity=issued_quantity+?,posted_consumed_quantity=?,consumed_quantity=?,reserved_quantity=MAX(0,required_quantity-(issued_quantity+?-returned_quantity)),updated_at=? WHERE company_id=? AND id=?')
   .run(issue,target,target,issue,now(),companyId,m.id);
  used.push({id:m.id,sku:m.material_item_id,name:m.material_name,quantity:consumption});
 }
 const id=append(db,companyId,order.id,good,scrap,used,payload,actor);
 if(good>0){
  db.prepare('UPDATE items SET quantity=quantity+? WHERE company_id=? AND id=?').run(good,companyId,sku);
  p.recordProductionMovement(db,companyId,sku,finished.name,good,'finished_receipt','production_output_batch',id,actor);
 }
 if(allowClosed||final?.status!=='done')db.prepare('UPDATE production_orders SET actual_good_quantity=?,actual_scrap_quantity=?,updated_at=? WHERE company_id=? AND id=?').run(round(state.good+good),round(state.scrap+scrap),now(),companyId,order.id);
 syncOutputDemand(db,companyId,order.id,actor);
 return outputState(db,companyId,order.id);
}
export function postOutputBatch(db,companyId,orderId,payload,actor={}){
 return db.transaction(()=>{const order=db.prepare('SELECT * FROM production_orders WHERE company_id=? AND id=?').get(companyId,orderId);return order?post(db,companyId,order,payload,actor):null;}).immediate();
}
export function finalizeTrackedOutput(db,companyId,order,actor={}){
 // Normal full-batch completion is routed through the same ledger as partial receipts.
 const state=outputState(db,companyId,order.id);
 const good=round(Number(order.actual_good_quantity)-state.good),scrap=round(Number(order.actual_scrap_quantity)-state.scrap);
 if(good<0||scrap<0)throw new Error('Факт операции меньше уже проведённых выпусков — сначала исправьте выпуск');
 if(good+scrap>0)post(db,companyId,order,{version:state.version,goodQuantity:good,scrapQuantity:scrap,requestKey:`final-output:${companyId}:${order.id}`,reason:'Закрытие партии'},actor);
}
function closeUnusedMaterials(db,companyId,orderId,actor){
 for(const m of db.prepare('SELECT * FROM production_order_materials WHERE company_id=? AND order_id=?').all(companyId,orderId)){
  const unused=round(Math.max(0,m.issued_quantity-m.returned_quantity-m.posted_consumed_quantity));
  if(unused>0){
   db.prepare('UPDATE items SET quantity=quantity+? WHERE company_id=? AND id=?').run(unused,companyId,m.material_item_id);
   p.recordProductionMovement(db,companyId,m.material_item_id,m.material_name,unused,'material_return','production_order_material',m.id,actor);
  }
  db.prepare('UPDATE production_order_materials SET returned_quantity=returned_quantity+?,reserved_quantity=0,consumed_quantity=posted_consumed_quantity,updated_at=? WHERE company_id=? AND id=?').run(unused,now(),companyId,m.id);
 }
}
export function closePartialOrder(db,companyId,orderId,payload,actor={}){
 return db.transaction(()=>{
  const order=db.prepare('SELECT * FROM production_orders WHERE company_id=? AND id=?').get(companyId,orderId);if(!order)return null;
  const state=outputState(db,companyId,orderId);
  if(state.closure){if(state.closure.reason!==String(payload.reason||'').slice(0,2000))throw new Error('Заказ уже досрочно закрыт с другой причиной');return state;}
  if(order.status!=='in_progress'||!order.execution_tracked)throw new Error('Досрочное закрытие доступно только у заказа в работе');
  if(state.version!==payload.version)throw new Error('Выпуски изменились — обновите заказ');
  if(!String(payload.reason||'').trim())throw new Error('Укажите причину досрочного закрытия');
  closeUnusedMaterials(db,companyId,orderId,actor);
  db.prepare("UPDATE production_orders SET status='done',wms_applied_at=?,actual_good_quantity=?,actual_scrap_quantity=?,updated_at=? WHERE company_id=? AND id=?").run(now(),state.good,state.scrap,now(),companyId,orderId);
  db.prepare('INSERT INTO production_order_closures(company_id,order_id,reason,actor_label,created_at) VALUES(?,?,?,?,?)').run(companyId,orderId,String(payload.reason).slice(0,2000),String(actor.label||''),now());
  syncOutputDemand(db,companyId,orderId,actor);
  return outputState(db,companyId,orderId);
 }).immediate();
}
export function correctOutputBatch(db,companyId,orderId,payload,actor={}){
 return db.transaction(()=>{
  const order=db.prepare('SELECT * FROM production_orders WHERE company_id=? AND id=?').get(companyId,orderId);if(!order)return null;
  if(replay(db,companyId,orderId,payload))return outputState(db,companyId,orderId);
  if(!['in_progress','done'].includes(order.status))throw new Error('Коррекция выпуска недоступна');
  const state=outputState(db,companyId,orderId);
  if(state.version!==payload.version)throw new Error('Выпуски изменились — обновите заказ');
  const original=state.batches.find(b=>b.id===payload.batchId);
  if(!original||original.reverses_id||state.batches.some(b=>b.reverses_id===original.id))throw new Error('Выпуск уже исправлен или не найден');
  if(!String(payload.reason||'').trim())throw new Error('Укажите причину исправления');
  const newGood=q(payload.goodQuantity),newScrap=q(payload.scrapQuantity);
  if(round(state.good+state.scrap-original.good-original.scrap+newGood+newScrap)>round(order.quantity))throw new Error('Исправленный выпуск превышает объём партии');
  const sku=order.finished_sku_item_id;
  const links=listGroupAllocations(db,companyId,orderId);
  if([order.demand_id,...links.map(l=>l.demand_id)].filter(Boolean).some(id=>shippedQuantity(db,companyId,id)>0))throw new Error('Выпуск связан с отгрузкой — сначала оформите возврат');
  if(links.length){
   for(const link of links)db.prepare('UPDATE production_finished_reservations SET quantity=0 WHERE company_id=? AND demand_id=?').run(companyId,link.demand_id);
  }
  if(original.good>p.getStockQuantity(db,companyId,{itemId:sku,excludeDemandId:order.demand_id})+1e-8)throw new Error('Выпуск уже отгружен или зарезервирован другим спросом — сначала оформите возврат');
  // Recalculate from the remaining cumulative output: an earlier batch's rounded
  // consumption is no longer its marginal consumption after later receipts.
  const remainingProcessed=round(state.good+state.scrap-original.good-original.scrap);
  const materials=db.prepare('SELECT * FROM production_order_materials WHERE company_id=? AND order_id=?').all(companyId,orderId)
   .filter(m=>m.required_quantity>0).map(m=>({id:m.id,sku:m.material_item_id,name:m.material_name,
    quantity:round(Math.max(0,m.posted_consumed_quantity-round(m.required_quantity*remainingProcessed/order.quantity)))}));
  if(original.good>0){
   db.prepare('UPDATE items SET quantity=quantity-? WHERE company_id=? AND id=?').run(original.good,companyId,sku);
   p.recordProductionMovement(db,companyId,sku,order.title,-original.good,'material_issue','production_output_correction',original.id,actor);
  }
  for(const m of materials){
   db.prepare('UPDATE items SET quantity=quantity+? WHERE company_id=? AND id=?').run(m.quantity,companyId,m.sku);
   db.prepare('UPDATE production_order_materials SET returned_quantity=returned_quantity+?,posted_consumed_quantity=MAX(0,posted_consumed_quantity-?) WHERE company_id=? AND id=?').run(m.quantity,m.quantity,companyId,m.id);
   if(m.quantity>0)p.recordProductionMovement(db,companyId,m.sku,m.name,m.quantity,'material_return','production_output_correction',original.id,actor);
  }
  append(db,companyId,orderId,-original.good,-original.scrap,materials,payload,actor,original.id);
  db.prepare('UPDATE production_orders SET actual_good_quantity=?,actual_scrap_quantity=? WHERE company_id=? AND id=?').run(round(state.good-original.good),round(state.scrap-original.scrap),companyId,orderId);
  if(newGood+newScrap>0)post(db,companyId,order,{version:outputState(db,companyId,orderId).version,goodQuantity:newGood,scrapQuantity:newScrap,reason:payload.reason,requestKey:`${payload.requestKey}:replacement`},actor,true);
  db.prepare('UPDATE production_order_materials SET consumed_quantity=posted_consumed_quantity,reserved_quantity=CASE WHEN ? THEN 0 ELSE MAX(0,required_quantity-(issued_quantity-returned_quantity)) END WHERE company_id=? AND order_id=?').run(order.status==='done'?1:0,companyId,orderId);
  if(order.status==='done')closeUnusedMaterials(db,companyId,orderId,actor);
  const totals=outputState(db,companyId,orderId);
  const final=db.prepare('SELECT id FROM production_order_operations WHERE company_id=? AND order_id=? ORDER BY position DESC LIMIT 1').get(companyId,orderId);
  if(final)db.prepare("UPDATE production_order_operations SET good_quantity=?,scrap_quantity=? WHERE company_id=? AND id=? AND status='done'").run(totals.good,totals.scrap,companyId,final.id);
  syncOutputDemand(db,companyId,orderId,actor);return totals;
 }).immediate();
}
