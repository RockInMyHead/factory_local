import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import * as p from '../src/production.js';
import * as s from '../src/productionSupply.js';
import {saveWorkCenter} from '../src/productionCapacity.js';
import {createCustomerOrder,confirmCustomerOrder,getCustomerOrder} from '../src/customerOrders.js';
function fixture(t){
 const db=new Database(':memory:');t.after(()=>db.close());
 db.exec("CREATE TABLE companies(id INTEGER PRIMARY KEY,name TEXT);INSERT INTO companies VALUES(1,'A'),(2,'B');CREATE TABLE items(id TEXT PRIMARY KEY,company_id INTEGER,name TEXT,quantity REAL);INSERT INTO items VALUES('pump',1,'Насос',10),('steel',1,'Сталь',100)");
 p.initProductionSchema(db);saveWorkCenter(db,1,{name:'Цех',shiftMinutes:480,shiftsPerDay:1,resourceCount:1,workingDays:[1,2,3,4,5,6,7]});
 const product=p.createProductionProduct(db,1,{name:'Насос',skuItemId:'pump',bomItems:[{materialItemId:'steel',materialName:'Сталь',quantityPerUnit:2,uom:'кг'}],routings:[{operations:[{name:'Сборка',workCenter:'Цех',runMinutesPerUnit:2}]}]});
 const demand=p.createProductionDemand(db,1,{title:'Спрос',productId:product.id,quantity:10,status:'confirmed',dueDate:'2026-12-20'});
 const plan=()=>p.planDemandFulfillment(db,1,demand.id);
 const allocation=(stock,make,buy)=>s.saveSupplyAllocation(db,1,demand.id,{planToken:plan().planToken,version:s.getSupplyState(db,1,demand.id).allocation?.version||0,stockQuantity:stock,productionQuantity:make,purchaseQuantity:buy},{id:1,label:'Иван'});
 return{db,product,demand,plan,allocation};
}
test('explicit full production ignores unselected free stock and plans the selected BOM and capacity',t=>{
 const{db,demand,plan,allocation}=fixture(t);
 assert.equal(plan().inventory.shortageQuantity,0);
 allocation(0,10,0);
 assert.equal(plan().inventory.shortageQuantity,10);assert.equal(plan().materialRequirements[0].requiredQuantity,20);
 assert.equal(plan().capacityPreview[0].runMinutes,20);
 p.createMrpRunForDemand(db,1,demand.id);p.createCrpRunForDemand(db,1,demand.id);
 assert.equal(p.createProductionOrderFromDemand(db,1,demand.id).quantity,10);
});

test('shipping history pins demand identity and product SKU so full returns remain possible',t=>{
 const{db,product,demand,allocation}=fixture(t);allocation(10,0,0);
 const state=s.shipDemand(db,1,demand.id,{quantity:10,shippedQuantity:0,requestKey:'identity-shipment'});
 assert.throws(()=>p.updateProductionDemand(db,1,demand.id,{quantity:1}),/истори/);
 assert.throws(()=>p.updateProductionDemand(db,1,demand.id,{uom:'кг'}),/истори/);
 db.exec("INSERT INTO items VALUES('other',1,'Другой SKU',0)");
 assert.throws(()=>p.updateProductionProduct(db,1,product.id,{skuItemId:'other'}),/истори/);
 s.returnShipment(db,1,demand.id,{shipmentId:state.events[0].id,quantity:10,reason:'Полный возврат',requestKey:'identity-return'});
 assert.equal(s.shippedQuantity(db,1,demand.id),0);
 assert.equal(p.getFinishedReservation(db,1,demand.id).quantity,10);
});

test('purchased replenishment stays free and cannot be covered by reserving existing stock',t=>{
 const{db,demand,allocation}=fixture(t);
 p.updateProductionDemand(db,1,demand.id,{sourceType:'stock_replenishment'});
 assert.throws(()=>allocation(10,0,0),/Пополнение/);
 allocation(0,0,10);
 let state=s.createFinishedPurchase(db,1,demand.id,{version:1,quantity:10,supplier:'Поставщик',expectedDate:'2026-12-10',requestKey:'refill-purchase'});
 state=s.receiveFinishedPurchase(db,1,demand.id,{purchaseId:state.purchases[0].id,version:1,quantity:10,requestKey:'refill-receipt1'});
 assert.equal(state.allocation.remainingPurchase,0);
 assert.equal(p.getFinishedReservation(db,1,demand.id).quantity,0);
 assert.equal(p.getStockQuantity(db,1,{itemId:'pump'}),20);
 assert.equal(p.getProductionDemand(db,1,demand.id).status,'done');
});
test('mixed plan permits partial purchase receipts, reserves them, ships partially and returns without duplicate movements',t=>{
 const{db,demand,allocation}=fixture(t);allocation(2,3,5);
 const purchase={version:1,quantity:5,supplier:'Поставщик',expectedDate:'2026-12-10',requestKey:'purchase-0001'};
 let state=s.createFinishedPurchase(db,1,demand.id,purchase);const id=state.purchases[0].id;
 assert.equal(s.createFinishedPurchase(db,1,demand.id,purchase).purchases.length,1);
 const receipt={purchaseId:id,version:1,quantity:2,requestKey:'receipt-0001'};
 state=s.receiveFinishedPurchase(db,1,demand.id,receipt);
 assert.equal(state.purchases[0].received,2);assert.equal(state.allocation.remainingPurchase,3);
 assert.equal(p.getFinishedReservation(db,1,demand.id).quantity,4); // only the selected stock plus received goods
 const before=db.prepare("SELECT quantity FROM items WHERE id='pump'").get().quantity;
 s.receiveFinishedPurchase(db,1,demand.id,receipt);assert.equal(db.prepare("SELECT quantity FROM items WHERE id='pump'").get().quantity,before);
 const shipment={quantity:4,shippedQuantity:0,requestKey:'shipment-0001'};
 state=s.shipDemand(db,1,demand.id,shipment);assert.equal(state.remainingQuantity,6);
 s.shipDemand(db,1,demand.id,shipment);assert.equal(s.shippedQuantity(db,1,demand.id),4);
 assert.throws(()=>s.shipDemand(db,1,demand.id,{...shipment,requestKey:'shipment-0002'}),/изменились/);
 const shipmentId=state.events.find(e=>e.kind==='shipment').id;
 const ret={shipmentId,quantity:1,reason:'Возврат покупателя',requestKey:'return-00001'};
 s.returnShipment(db,1,demand.id,ret);s.returnShipment(db,1,demand.id,ret);
 assert.equal(s.shippedQuantity(db,1,demand.id),3);
 assert.throws(()=>s.returnShipment(db,1,demand.id,{...ret,quantity:4,requestKey:'return-00002'}),/превышает/);
 assert.equal(s.getSupplyState(db,2,demand.id),null);
 assert.throws(()=>s.receiveFinishedPurchase(db,1,demand.id,{...receipt,quantity:4,version:2,requestKey:'receipt-0002'}),/превышает/);
});
test('shipments close a commercial order by actual quantity and returns reopen its fulfillment',t=>{
 const{db,product}=fixture(t);
 const draft=createCustomerOrder(db,1,{number:'КО',customerName:'Покупатель',dueDate:'2026-12-20',lines:[{productId:product.id,rawName:'Насос',quantity:3,uom:'шт'}]});
 const order=confirmCustomerOrder(db,1,draft.id,draft.version);const demandId=order.lines[0].demandId;
 p.reserveDemandFinishedStock(db,1,demandId,3);
 let state=s.shipDemand(db,1,demandId,{quantity:3,shippedQuantity:0,requestKey:'ship-order01'});
 assert.equal(getCustomerOrder(db,1,order.id).fulfillmentStatus,'shipped');
 const event=state.events[0];
 s.returnShipment(db,1,demandId,{shipmentId:event.id,quantity:1,reason:'Ошибка',requestKey:'return-order1'});
 assert.equal(getCustomerOrder(db,1,order.id).fulfillmentStatus,'partial');
 assert.equal(p.planDemandFulfillment(db,1,demandId).inventory.demandQuantity,1);
});
test('invalid/stale allocation or movement failure leaves stock and reservations unchanged',t=>{
 const{db,demand,plan,allocation}=fixture(t);
 assert.throws(()=>allocation(2,3,4),/Сумма/);
 const old=plan();allocation(2,3,5);
 assert.throws(()=>s.saveSupplyAllocation(db,1,demand.id,{planToken:old.planToken,version:0,stockQuantity:10,productionQuantity:0,purchaseQuantity:0}),/изменились/);
 db.exec("CREATE TRIGGER fail_event BEFORE INSERT ON production_supply_events BEGIN SELECT RAISE(ABORT,'failure');END");
 assert.throws(()=>s.shipDemand(db,1,demand.id,{quantity:1,shippedQuantity:0,requestKey:'failure-test'}),/failure/);
 assert.equal(p.getFinishedReservation(db,1,demand.id).quantity,2);
 assert.equal(db.prepare("SELECT quantity FROM items WHERE id='pump'").get().quantity,10);
});
test('MRP requires receipts by production start rather than merely by the final demand deadline',t=>{
 const{db,demand,plan}=fixture(t);
 db.prepare("UPDATE items SET quantity=0 WHERE id IN ('steel','pump')").run();
 p.createExpectedReceipt(db,1,demand.id,{materialItemId:'steel',materialName:'Сталь',quantity:20,uom:'кг',expectedDate:'2026-12-19',supplier:'Металл'});
 assert.equal(plan().materialRequirements[0].expectedQuantity,20);
 p.updateProductionDemand(db,1,demand.id,{planningStartDate:'2026-12-10'});
 assert.equal(plan().materialRequirements[0].expectedQuantity,0);
 const run=p.createMrpRunForDemand(db,1,demand.id);
 assert.equal(run.materialNeedDate,'2026-12-10');assert.equal(run.items[0].projectedShortageQuantity,20);
});
