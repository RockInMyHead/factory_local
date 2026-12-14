import * as p from './production.js';
import {saveSupplyAllocation} from './productionSupply.js';
import {createHash} from 'node:crypto';
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const round=n=>Math.round(n*1000)/1000;
export function initDemandSourceSchema(db){
 db.exec(`CREATE TABLE IF NOT EXISTS production_demand_sources(
  id INTEGER PRIMARY KEY AUTOINCREMENT,company_id INTEGER NOT NULL REFERENCES companies(id),
  type TEXT NOT NULL CHECK(type IN ('forecast','stock_replenishment')),product_id INTEGER NOT NULL REFERENCES production_products(id),
  quantity REAL NOT NULL,due_date TEXT NOT NULL,title TEXT NOT NULL,notes TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',version INTEGER NOT NULL DEFAULT 1,
  demand_id INTEGER REFERENCES production_demands(id) ON DELETE RESTRICT,request_key TEXT NOT NULL,payload_json TEXT NOT NULL,
  actor_label TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(company_id,request_key));`);
}
export function listDemandSources(db,companyId){
 return db.prepare(`SELECT s.*,p.name product_name,d.status demand_status FROM production_demand_sources s
  JOIN production_products p ON p.company_id=s.company_id AND p.id=s.product_id
  LEFT JOIN production_demands d ON d.company_id=s.company_id AND d.id=s.demand_id
  WHERE s.company_id=? ORDER BY s.id DESC LIMIT 100`).all(companyId);
}
export function createDemandSource(db,companyId,payload,actor={}){
 return db.transaction(()=>{
  const requestKey=String(payload.requestKey||'');
  if(!/^[\w-]{8,100}$/.test(requestKey))throw new Error('Нужен идентификатор источника');
  const prior=db.prepare('SELECT * FROM production_demand_sources WHERE company_id=? AND request_key=?').get(companyId,requestKey);
  if(prior){if(prior.payload_json!==JSON.stringify(payload))throw new Error('Идентификатор источника уже использован');return prior;}
  if(!['forecast','stock_replenishment'].includes(payload.type))throw new Error('Выберите источник спроса');
  const product=p.getProductionProduct(db,companyId,Number(payload.productId));
  if(!product||product.status==='archived'||!product.skuItemId)throw new Error('Выберите действующее изделие со складским SKU');
  let n=Number(payload.quantity);
  if(payload.useHistory){
   const historyDays=Number(payload.historyDays),horizonDays=Number(payload.horizonDays);
   if(!Number.isInteger(historyDays)||historyDays<1||historyDays>366||!Number.isInteger(horizonDays)||horizonDays<1||horizonDays>366)throw new Error('Периоды прогноза должны быть от 1 до 366 дней');
   const since=new Date(Date.now()-historyDays*86400000).toISOString();
   const shipped=db.prepare("SELECT COALESCE(SUM(CASE WHEN kind='shipment' THEN quantity WHEN kind='shipment_return' THEN -quantity ELSE 0 END),0) n FROM production_supply_events WHERE company_id=? AND sku=? AND created_at>=?").get(companyId,product.skuItemId,since).n;
   n=round(Math.max(0,shipped)/historyDays*horizonDays);
  }
  if(!Number.isFinite(n)||n<=0||n>1e9||Math.abs(n-round(n))>1e-8)throw new Error('Нужно положительное количество или ненулевая история отгрузок');
  const due=String(payload.dueDate||'');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(due)||!Number.isFinite(Date.parse(due))||new Date(due).toISOString().slice(0,10)!==due)throw new Error('Укажите корректный срок');
  const title=String(payload.title||'').trim().slice(0,300)||`${payload.type==='forecast'?'Прогноз':'Пополнение'}: ${product.name}`;
  const result=db.prepare(`INSERT INTO production_demand_sources(company_id,type,product_id,quantity,due_date,title,notes,request_key,payload_json,actor_label,created_at)
   VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(companyId,payload.type,product.id,n,due,title,String(payload.notes||'').slice(0,2000),requestKey,JSON.stringify(payload),String(actor.label||''),new Date().toISOString());
  return db.prepare('SELECT * FROM production_demand_sources WHERE company_id=? AND id=?').get(companyId,Number(result.lastInsertRowid));
 }).immediate();
}
export function previewDemandSource(db,companyId,id){
 const source=db.prepare('SELECT * FROM production_demand_sources WHERE company_id=? AND id=?').get(companyId,id);if(!source)return null;
 const product=p.getProductionProduct(db,companyId,source.product_id);
 if(!product||product.status==='archived'||!product.skuItemId)throw new Error('Изделие недоступно для планирования');
 const available=p.getStockQuantity(db,companyId,{itemId:product.skuItemId});
 const quantity=source.type==='forecast'?source.quantity:round(Math.max(0,source.quantity-available));
 return{source,available,quantity,token:hash([source.version,source.quantity,source.type,source.due_date,product.id,product.skuItemId,product.uom,available])};
}
export function confirmDemandSource(db,companyId,id,payload,actor={}){
 return db.transaction(()=>{
  const preview=previewDemandSource(db,companyId,id);if(!preview)return null;
  const{source,quantity}=preview;
  if(source.status==='confirmed')return{source,demand:p.getProductionDemand(db,companyId,source.demand_id)};
  if(source.status!=='draft')throw new Error('Источник отменён');
  if(payload.version!==source.version||payload.token!==preview.token)throw new Error('Расчёт источника изменился — обновите его');
  if(!quantity)throw new Error('Пополнение не требуется: свободный остаток достиг цели');
  const active=db.prepare(`SELECT 1 FROM production_demand_sources s JOIN production_demands d ON d.id=s.demand_id AND d.company_id=s.company_id
   WHERE s.company_id=? AND s.product_id=? AND s.type=? AND s.due_date=? AND s.status='confirmed' AND d.status NOT IN ('done','cancelled')`)
   .get(companyId,source.product_id,source.type,source.due_date);
  if(active)throw new Error('Для этого изделия, источника и срока уже есть незакрытая потребность');
  const product=p.getProductionProduct(db,companyId,source.product_id);
  const demand=p.createProductionDemand(db,companyId,{productId:product.id,quantity,uom:product.uom,title:source.title,dueDate:source.due_date,sourceType:source.type,sourceRef:`demand-source:${source.id}`,status:'confirmed',notes:source.notes});
  if(source.type==='stock_replenishment'){
   const plan=p.planDemandFulfillment(db,companyId,demand.id);
   saveSupplyAllocation(db,companyId,demand.id,{version:0,planToken:plan.planToken,stockQuantity:0,productionQuantity:quantity,purchaseQuantity:0,notes:'Подтверждено пополнение свободного остатка'},actor);
  }
  db.prepare("UPDATE production_demand_sources SET status='confirmed',version=version+1,demand_id=?,actor_label=? WHERE company_id=? AND id=?").run(demand.id,String(actor.label||''),companyId,id);
  return{source:db.prepare('SELECT * FROM production_demand_sources WHERE company_id=? AND id=?').get(companyId,id),demand};
 }).immediate();
}
export function cancelDemandSource(db,companyId,id,payload){
 return db.transaction(()=>{
  const source=db.prepare('SELECT * FROM production_demand_sources WHERE company_id=? AND id=?').get(companyId,id);if(!source)return null;
  if(source.status==='cancelled')return source;
  if(source.version!==payload.version)throw new Error('Источник изменился — обновите его');
  if(source.demand_id)throw new Error('Подтверждённый источник связан с потребностью: управляйте её статусом');
  db.prepare("UPDATE production_demand_sources SET status='cancelled',version=version+1 WHERE company_id=? AND id=?").run(companyId,id);
  return db.prepare('SELECT * FROM production_demand_sources WHERE company_id=? AND id=?').get(companyId,id);
 }).immediate();
}
