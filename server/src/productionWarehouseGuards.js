const exists=(db,table)=>Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table));
function conflict(message){const error=new Error(message);error.code='PRODUCTION_STOCK_CONFLICT';throw error;}
export function productionStockVersion(db,companyId){
 return exists(db,'production_stock_movements')?db.prepare('SELECT COALESCE(MAX(id),0) n FROM production_stock_movements WHERE company_id=?').get(companyId).n:0;
}
export function warehouseQuantity(value){
 const n=Number(value??1);
 if(!Number.isFinite(n)||n<0||n>1e12||Math.abs(n*1000-Math.round(n*1000))>0.0001)throw new Error('Складское количество должно быть неотрицательным числом с точностью до 0,001');
 return Math.round(n*1000)/1000;
}
function constraints(db,companyId){
 const referenced=new Set(),reserved=new Map();
 for(const[table,column]of[
  ['production_products','sku_item_id'],['production_bom_items','material_item_id'],
  ['production_orders','finished_sku_item_id'],['production_order_materials','material_item_id'],
  ['production_expected_receipts','material_item_id'],['production_finished_purchases','sku'],
  ['production_supply_events','sku'],['production_stock_movements','item_id'],
  ['production_purchase_order_items','material_item_id'],['production_supply_allocations','sku'],
 ]){
  if(exists(db,table))for(const row of db.prepare(`SELECT DISTINCT ${column} id FROM ${table} WHERE company_id=?`).all(companyId))if(row.id)referenced.add(String(row.id));
 }
 const add=(id,n)=>reserved.set(String(id),(reserved.get(String(id))||0)+n);
 if(exists(db,'production_finished_reservations'))for(const row of db.prepare('SELECT item_id,SUM(quantity) n FROM production_finished_reservations WHERE company_id=? GROUP BY item_id').all(companyId))add(row.item_id,row.n);
 if(exists(db,'production_order_materials'))for(const row of db.prepare(`SELECT m.material_item_id,SUM(m.reserved_quantity) n FROM production_order_materials m
  JOIN production_orders o ON o.company_id=m.company_id AND o.id=m.order_id WHERE m.company_id=? AND o.status IN ('released','in_progress') AND COALESCE(o.wms_applied_at,'')='' GROUP BY m.material_item_id`).all(companyId))add(row.material_item_id,row.n);
 return{referenced,reserved};
}
export function assertProductionStockChange(db,companyId,itemId,quantity,{deleting=false}={}){
 const{referenced,reserved}=constraints(db,companyId),id=String(itemId);
 if(deleting&&referenced.has(id))conflict('SKU связан с производством — сохраните карточку с нулевым остатком вместо удаления');
 if(quantity+1e-8<(reserved.get(id)||0))conflict('Остаток нельзя уменьшить ниже действующих производственных резервов');
 return referenced.has(id);
}
export function assertProductionWarehouseSnapshot(db,companyId,body,items){
 const version=productionStockVersion(db,companyId);
 if(version>0&&body.productionStockVersion!==version)conflict('Остатки изменились в производстве. Обновите склад перед сохранением; устаревший снимок отклонён');
 const{referenced,reserved}=constraints(db,companyId),incoming=new Map(items.map(i=>[String(i.id),i.quantity]));
 for(const current of db.prepare('SELECT id FROM items WHERE company_id=?').all(companyId)){
  if(!incoming.has(current.id)&&referenced.has(current.id))conflict('Снимок удаляет SKU, связанный с производством. Сохраните карточку с нулевым остатком');
  if((incoming.get(current.id)||0)+1e-8<(reserved.get(current.id)||0))conflict('Снимок уменьшает остаток ниже действующих производственных резервов');
 }
}
