import * as p from './production.js';
import {saveSupplyAllocation,getSupplyState,shippedQuantity} from './productionSupply.js';
import {createHash}from 'node:crypto';
import {validatePlanningDate}from './productionCapacity.js';
const round=n=>Math.round(n*1000)/1000;
export function initGroupSchema(db){
 db.exec(`CREATE TABLE IF NOT EXISTS production_order_groups(
 company_id INTEGER NOT NULL,order_id INTEGER NOT NULL REFERENCES production_orders(id),request_key TEXT NOT NULL,payload_json TEXT NOT NULL,actor_label TEXT NOT NULL,
 PRIMARY KEY(company_id,order_id),UNIQUE(company_id,request_key));
 CREATE TABLE IF NOT EXISTS production_order_allocations(
 company_id INTEGER NOT NULL,order_id INTEGER NOT NULL REFERENCES production_orders(id),demand_id INTEGER NOT NULL REFERENCES production_demands(id) ON DELETE RESTRICT,
 quantity REAL NOT NULL,good_quantity REAL NOT NULL DEFAULT 0,base_ready REAL NOT NULL,baseline_shipped REAL NOT NULL,
 PRIMARY KEY(company_id,order_id,demand_id));
 CREATE INDEX IF NOT EXISTS idx_order_allocations_demand ON production_order_allocations(company_id,demand_id,order_id);`);
 if(!db.pragma('table_info(production_order_allocations)').some(c=>c.name==='allocation_position')){
  db.exec('ALTER TABLE production_order_allocations ADD COLUMN allocation_position INTEGER NOT NULL DEFAULT 0');
  // Legacy links were inserted in the confirmed priority order. Preserve it
  // before allowing subsequent edits to the live demand deadlines.
  db.exec(`UPDATE production_order_allocations AS a SET allocation_position=(
   SELECT COUNT(*) FROM production_order_allocations b WHERE b.company_id=a.company_id AND b.order_id=a.order_id AND b.rowid<=a.rowid)`);
  db.prepare(`UPDATE production_finished_reservations AS r SET quantity=0,updated_at=? WHERE quantity>0 AND EXISTS(
   SELECT 1 FROM production_order_groups g JOIN production_orders o ON o.company_id=g.company_id AND o.id=g.order_id
   WHERE g.company_id=r.company_id AND o.demand_id=r.demand_id)`).run(new Date().toISOString());
 }
}
export function listGroupAllocations(db,companyId,orderId){
 return db.prepare(`SELECT a.*,d.title,d.due_date FROM production_order_allocations a JOIN production_demands d ON d.id=a.demand_id AND d.company_id=a.company_id
 WHERE a.company_id=? AND a.order_id=? ORDER BY a.allocation_position,a.demand_id`).all(companyId,orderId);
}
export function assertNoDemandOrder(db,companyId,demandId){
 if(db.prepare(`SELECT 1 FROM production_orders o WHERE o.company_id=? AND o.status IN ('planned','released','in_progress')
 AND (o.demand_id=? OR EXISTS(SELECT 1 FROM production_order_allocations a WHERE a.company_id=o.company_id AND a.order_id=o.id AND a.demand_id=?)) LIMIT 1`).get(companyId,demandId,demandId))throw new Error('У потребности уже есть активный производственный заказ — сначала завершите или отмените его');
}
export function previewGroup(db,companyId,payload){
 const ids=payload.demandIds;
 if(!Array.isArray(ids)||ids.length<2||ids.length>20||new Set(ids).size!==ids.length||ids.some(id=>!Number.isSafeInteger(id)||id<=0))throw new Error('Выберите от 2 до 20 разных потребностей');
 const plans=ids.map(id=>{
  const plan=p.planDemandFulfillment(db,companyId,id);
  if(!plan)throw new Error('Потребность не найдена в компании');
  if(['done','cancelled'].includes(plan.demand.status)||plan.demand.sourceRef.startsWith('production-group:'))throw new Error('Закрытую или служебную потребность нельзя объединить');
  assertNoDemandOrder(db,companyId,id);
  if(!plan.supply?.allocation||plan.supply.allocation.stale||plan.inventory.shortageQuantity<=0)throw new Error('Для каждой потребности подтвердите распределение с ненулевым производством');
  return plan;
 }).sort((a,b)=>(a.demand.dueDate||'9999').localeCompare(b.demand.dueDate||'9999')||a.demand.id-b.demand.id);
 if(plans.some(plan=>plan.product.id!==plans[0].product.id||plan.demand.uom!==plans[0].demand.uom))throw new Error('Объединять можно только одно изделие с одинаковой единицей');
 const rows=plans.map(plan=>({demandId:plan.demand.id,title:plan.demand.title,quantity:plan.inventory.shortageQuantity,stock:plan.inventory.fromStockQuantity,planToken:plan.planToken,dueDate:plan.demand.dueDate,shipped:plan.supply.shippedQuantity}));
 if(round(rows.reduce((s,r)=>s+r.quantity,0))>1e9)throw new Error('Объём общей партии превышает 1 000 000 000 — разделите её');
 const startDate=String(payload.startDate||'');
 if(startDate)validatePlanningDate(startDate);
 const dueDate=rows.map(r=>r.dueDate).filter(Boolean).sort()[0]||'';
 if(startDate&&dueDate&&startDate>dueDate)throw new Error('Начало общей партии позже её срока');
 return{rows,productId:plans[0].product.id,quantity:round(rows.reduce((s,r)=>s+r.quantity,0)),dueDate,startDate,
  token:createHash('sha256').update(JSON.stringify([rows,startDate])).digest('hex')};
}
export function createGroupOrder(db,companyId,payload,actor={}){
 return db.transaction(()=>{
  if(!/^[\w-]{8,100}$/.test(String(payload.requestKey||'')))throw new Error('Нужен идентификатор общей партии');
  const prior=db.prepare('SELECT * FROM production_order_groups WHERE company_id=? AND request_key=?').get(companyId,payload.requestKey);
  if(prior){if(prior.payload_json!==JSON.stringify(payload))throw new Error('Идентификатор партии уже использован с другими данными');return{order:p.getProductionOrder(db,companyId,prior.order_id),allocations:listGroupAllocations(db,companyId,prior.order_id)};}
  const preview=previewGroup(db,companyId,payload);
  if(payload.token!==preview.token)throw new Error('Планы потребностей изменились — обновите общую партию');
  const product=p.getProductionProduct(db,companyId,preview.productId);
  const root=p.createProductionDemand(db,companyId,{productId:product.id,title:`Общая партия: ${product.name} (${preview.rows.length} потребностей)`,quantity:preview.quantity,uom:product.uom,dueDate:preview.dueDate,planningStartDate:preview.startDate,status:'confirmed',sourceRef:`production-group:${payload.requestKey}`});
  const plan=p.planDemandFulfillment(db,companyId,root.id);
  saveSupplyAllocation(db,companyId,root.id,{version:0,planToken:plan.planToken,stockQuantity:0,productionQuantity:preview.quantity,purchaseQuantity:0,notes:'Сводная потребность общей партии'},actor);
  p.createMrpRunForDemand(db,companyId,root.id);p.createCrpRunForDemand(db,companyId,root.id,{startDate:preview.startDate||undefined});
  const order=p.createProductionOrderFromDemand(db,companyId,root.id,{...actor,groupRoot:true});
  db.prepare('INSERT INTO production_order_groups(company_id,order_id,request_key,payload_json,actor_label) VALUES(?,?,?,?,?)').run(companyId,order.id,payload.requestKey,JSON.stringify(payload),String(actor.label||''));
  for(const [position,row] of preview.rows.entries()){
   db.prepare('INSERT INTO production_order_allocations(company_id,order_id,demand_id,quantity,base_ready,baseline_shipped,allocation_position) VALUES(?,?,?,?,?,?,?)').run(companyId,order.id,row.demandId,row.quantity,row.stock,row.shipped,position+1);
   db.prepare("UPDATE production_demands SET status='planned',updated_at=? WHERE company_id=? AND id=?").run(new Date().toISOString(),companyId,row.demandId);
  }
  return{order,allocations:listGroupAllocations(db,companyId,order.id)};
 }).immediate();
}
export function syncGroupOutput(db,companyId,orderId,actor={}){
 const links=listGroupAllocations(db,companyId,orderId);if(!links.length)return false;
 const order=db.prepare('SELECT * FROM production_orders WHERE company_id=? AND id=?').get(companyId,orderId);
 let remaining=order.status==='done'?Number(order.actual_good_quantity||0):db.prepare('SELECT COALESCE(SUM(good),0) n FROM production_output_batches WHERE company_id=? AND order_id=?').get(companyId,orderId).n;
 for(const link of links){
  const allocated=round(Math.min(link.quantity,Math.max(0,remaining)));remaining=round(remaining-allocated);
  db.prepare('UPDATE production_order_allocations SET good_quantity=? WHERE company_id=? AND order_id=? AND demand_id=?').run(allocated,companyId,orderId,link.demand_id);
 }
 for(const link of listGroupAllocations(db,companyId,orderId)){
  const demand=p.getProductionDemand(db,companyId,link.demand_id);if(demand.status==='cancelled')continue;
  const product=p.getProductionProduct(db,companyId,demand.productId);if(product?.skuItemId!==order.finished_sku_item_id)throw new Error('Изделие связанной потребности изменилось');
  const state=getSupplyState(db,companyId,demand.id);
  const available=p.getStockQuantity(db,companyId,{itemId:product.skuItemId,excludeDemandId:demand.id});
  const target=state.allocation?Math.max(0,state.remainingQuantity-state.allocation.remainingProduction-state.allocation.remainingPurchase):
   Math.max(0,link.base_ready+link.good_quantity-(shippedQuantity(db,companyId,demand.id)-link.baseline_shipped));
  p.writeFinishedReservation(db,companyId,demand.id,product,p.shouldReserveDemandOutput(demand)?round(Math.min(target,available)):0,actor);
  if(order.status==='done')db.prepare('UPDATE production_demands SET status=?,updated_at=? WHERE company_id=? AND id=?').run(target>=state.remainingQuantity?'done':'planned',new Date().toISOString(),companyId,demand.id);
 }
 if(order.status==='done')db.prepare("UPDATE production_demands SET status='done',updated_at=? WHERE company_id=? AND id=?").run(new Date().toISOString(),companyId,order.demand_id);
 return true;
}
