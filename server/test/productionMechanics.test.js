import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import * as p from '../src/production.js';
import {saveWorkCenter} from '../src/productionCapacity.js';
import {updateOrderOperation} from '../src/productionExecution.js';
import {postOutputBatch} from '../src/productionOutput.js';

// Planning fixtures use fixed November and December 2026 due dates.
test.beforeEach(t => t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-15T12:00:00Z') }));

function fixture(t){
 const db=new Database(':memory:');t.after(()=>db.close());
 db.exec("CREATE TABLE companies(id INTEGER PRIMARY KEY,name TEXT);INSERT INTO companies VALUES(1,'A'),(2,'B');CREATE TABLE items(id TEXT PRIMARY KEY,company_id INTEGER,name TEXT,quantity REAL);INSERT INTO items VALUES('finished',1,'Изделие',0),('part',1,'Узел',0),('raw',1,'Сырьё',100)");
 p.initProductionSchema(db);
 saveWorkCenter(db,1,{name:'Цех',shiftMinutes:480,shiftsPerDay:1,resourceCount:1,workingDays:[1,2,3,4,5,6,7]});
 const route=[{operations:[{name:'Сборка',workCenter:'Цех',runMinutesPerUnit:1}]}];
 const part=p.createProductionProduct(db,1,{name:'Узел',skuItemId:'part',bomItems:[{materialItemId:'raw',materialName:'Сырьё',quantityPerUnit:1}],routings:route});
 const finished=p.createProductionProduct(db,1,{name:'Изделие',skuItemId:'finished',bomItems:[{componentProductId:part.id,quantityPerUnit:2}],routings:route});
 const demand=p.createProductionDemand(db,1,{productId:finished.id,title:'Заказ',quantity:2,dueDate:'2026-12-20',planningStartDate:'2026-12-15',status:'confirmed'});
 const make=id=>{p.createMrpRunForDemand(db,1,id);p.createCrpRunForDemand(db,1,id);return p.createProductionOrderFromDemand(db,1,id);};
 const finish=order=>{
  p.updateProductionOrderStatus(db,1,order.id,'released');p.updateProductionOrderStatus(db,1,order.id,'in_progress');
  for(const op of order.operations){updateOrderOperation(db,1,order.id,op.id,{status:'in_progress'});updateOrderOperation(db,1,order.id,op.id,{status:'done',actualMinutes:5,goodQuantity:order.quantity,scrapQuantity:0});}
  return p.updateProductionOrderStatus(db,1,order.id,'done');
 };
 return{db,part,finished,demand,make,finish};
}

test('semi-finished output is consumable by its parent without manually releasing a child reservation',t=>{
 const{db,demand,make,finish}=fixture(t);
 const expanded=p.expandSemiFinishedDemands(db,1,demand.id),childId=expanded.createdDemandIds[0];
 finish(make(childId));
 const plan=p.planDemandFulfillment(db,1,demand.id);
 assert.equal(plan.materialRequirements[0].availableQuantity,4);
 assert.equal(plan.materialRequirements[0].shortageQuantity,0);
 finish(make(demand.id));
 assert.equal(db.prepare("SELECT quantity FROM items WHERE id='part'").get().quantity,0);
 assert.equal(db.prepare("SELECT quantity FROM items WHERE id='finished'").get().quantity,2);
 assert.equal(db.prepare("SELECT quantity FROM items WHERE id='raw'").get().quantity,96);
 assert.equal(db.pragma('foreign_key_check').length,0);
});

test('expansion uses the parent material need date and rejects duplicate components without changing the BOM',t=>{
 const{db,finished,part,demand}=fixture(t);
 assert.throws(()=>p.updateProductionProduct(db,1,finished.id,{bomItems:[{componentProductId:part.id,quantityPerUnit:2},{componentProductId:part.id,quantityPerUnit:3}]}),/повторяется/);
 const result=p.expandSemiFinishedDemands(db,1,demand.id);
 assert.equal(result.createdDemandIds.length,1);
 const child=p.getProductionDemand(db,1,result.createdDemandIds[0]);
 assert.equal(child.quantity,4);assert.equal(child.dueDate,'2026-12-15');
 assert.equal(p.expandSemiFinishedDemands(db,1,demand.id).createdDemandIds.length,0);
});

test('timely expected semi-finished receipts are not duplicated by a new manufacturing demand',t=>{
 const{db,demand}=fixture(t);
 p.createExpectedReceipt(db,1,demand.id,{materialItemId:'part',quantity:3,expectedDate:'2026-12-15'});
 const result=p.expandSemiFinishedDemands(db,1,demand.id);
 assert.equal(p.getProductionDemand(db,1,result.createdDemandIds[0]).quantity,1);
});

test('MRP material rows and supplier deadlines use the production start date',t=>{
 const{db,demand}=fixture(t);
 const run=p.createMrpRunForDemand(db,1,demand.id);
 assert.equal(run.items[0].neededBy,'2026-12-15');
 assert.throws(()=>p.createMaterialPurchaseOrderFromMrp(db,1,run.id,{supplierName:'Поставщик',expectedOn:'2026-12-19'}),/позже/);
 assert.equal(p.listMaterialPurchaseOrders(db,1).length,0);
});

test('changing a demand start invalidates a CRP calculated for an earlier window',t=>{
 const{db,part}=fixture(t);
 const d=p.createProductionDemand(db,1,{productId:part.id,title:'Узел',quantity:4,status:'confirmed',dueDate:'2026-12-20',planningStartDate:'2026-12-10'});
 p.createMrpRunForDemand(db,1,d.id);p.createCrpRunForDemand(db,1,d.id);
 p.updateProductionDemand(db,1,d.id,{planningStartDate:'2026-12-19'});
 p.createMrpRunForDemand(db,1,d.id);
 assert.throws(()=>p.createProductionOrderFromDemand(db,1,d.id),/CRP/);
 assert.equal(p.listProductionOrders(db,1,d.id).length,0);
});

test('invalid product save cannot leave a partial card or partially update the existing card',t=>{
 const{db,finished}=fixture(t);
 const before=p.getProductionProduct(db,1,finished.id),count=p.listProductionProducts(db,1).length;
 assert.throws(()=>p.createProductionProduct(db,1,{name:'Ошибка',bomItems:[{componentProductId:999999,quantityPerUnit:1}]}));
 assert.equal(p.listProductionProducts(db,1).length,count);
 assert.throws(()=>p.updateProductionProduct(db,1,finished.id,{name:'Не должно сохраниться',bomItems:[{componentProductId:999999,quantityPerUnit:1}]}));
 assert.deepEqual(p.getProductionProduct(db,1,finished.id),before);
 db.exec("CREATE TRIGGER fail_route BEFORE INSERT ON production_routing_operations BEGIN SELECT RAISE(ABORT,'failure'); END");
 assert.throws(()=>p.updateProductionProduct(db,1,finished.id,{name:'Не должно сохраниться',bomItems:[],routings:[{operations:[{name:'Ошибка',runMinutesPerUnit:1}]}]}),/failure/);
 assert.deepEqual(p.getProductionProduct(db,1,finished.id),before);
});

test('schema migration releases obsolete internal holds once without changing physical stock or customer holds',t=>{
 const{db,demand,part}=fixture(t);
 const childId=p.expandSemiFinishedDemands(db,1,demand.id).createdDemandIds[0];
 db.prepare("UPDATE items SET quantity=10 WHERE id='part'").run();
 const customer=p.createProductionDemand(db,1,{productId:part.id,title:'Клиент',quantity:2});
 p.reserveDemandFinishedStock(db,1,customer.id,2);
 // Isolated fixture represents the automatically reserved output in the preceding release.
 p.writeFinishedReservation(db,1,childId,part,4,{});
 db.prepare('DELETE FROM production_mechanics_migrations WHERE key=?').run('internal_component_reservations_v1');
 p.initProductionSchema(db);p.initProductionSchema(db);
 assert.equal(p.getFinishedReservation(db,1,childId).quantity,0);
 assert.equal(p.getFinishedReservation(db,1,customer.id).quantity,2);
 assert.equal(db.prepare("SELECT quantity FROM items WHERE id='part'").get().quantity,10);
 assert.equal(db.pragma('foreign_key_check').length,0);
});

test('partial posting after the final operation preserves its declared totals and completion posts only the remainder',t=>{
 const{db,part,make}=fixture(t);
 const d=p.createProductionDemand(db,1,{productId:part.id,title:'Узлы',quantity:5,status:'confirmed',dueDate:'2026-12-20'});
 const order=make(d.id),op=order.operations[0];
 p.updateProductionOrderStatus(db,1,order.id,'released');p.updateProductionOrderStatus(db,1,order.id,'in_progress');
 updateOrderOperation(db,1,order.id,op.id,{status:'in_progress'});
 updateOrderOperation(db,1,order.id,op.id,{status:'done',actualMinutes:5,goodQuantity:5,scrapQuantity:0});
 assert.throws(()=>postOutputBatch(db,1,order.id,{version:0,goodQuantity:1,scrapQuantity:1,requestKey:'final-contradiction'}),/факт|операци/);
 postOutputBatch(db,1,order.id,{version:0,goodQuantity:2,scrapQuantity:0,requestKey:'after-final-partial'});
 assert.equal(p.getProductionOrder(db,1,order.id).goodQuantity,5);
 p.updateProductionOrderStatus(db,1,order.id,'done');p.updateProductionOrderStatus(db,1,order.id,'done');
 assert.equal(db.prepare("SELECT quantity FROM items WHERE id='part'").get().quantity,5);
 assert.equal(db.prepare("SELECT quantity FROM items WHERE id='raw'").get().quantity,95);
});

test('a parent may consume posted semi-finished output before the child order is administratively closed',t=>{
 const{db,demand,make,finish}=fixture(t);
 const childId=p.expandSemiFinishedDemands(db,1,demand.id).createdDemandIds[0],order=make(childId),op=order.operations[0];
 p.updateProductionOrderStatus(db,1,order.id,'released');p.updateProductionOrderStatus(db,1,order.id,'in_progress');
 updateOrderOperation(db,1,order.id,op.id,{status:'in_progress'});
 postOutputBatch(db,1,order.id,{version:0,goodQuantity:4,scrapQuantity:0,requestKey:'parent-before-close'});
 finish(make(demand.id));
 updateOrderOperation(db,1,order.id,op.id,{status:'done',actualMinutes:4,goodQuantity:4,scrapQuantity:0});
 p.updateProductionOrderStatus(db,1,order.id,'done');
 assert.equal(p.getProductionDemand(db,1,childId).status,'done');
 assert.equal(db.prepare("SELECT quantity FROM items WHERE id='part'").get().quantity,0);
});

test('re-expansion after partial child output reuses its remaining quantity without duplicate demands',t=>{
 const{db,demand,make}=fixture(t),childId=p.expandSemiFinishedDemands(db,1,demand.id).createdDemandIds[0],order=make(childId);
 p.updateProductionOrderStatus(db,1,order.id,'released');p.updateProductionOrderStatus(db,1,order.id,'in_progress');
 updateOrderOperation(db,1,order.id,order.operations[0].id,{status:'in_progress'});
 postOutputBatch(db,1,order.id,{version:0,goodQuantity:2,scrapQuantity:0,requestKey:'repeat-expansion'});
 assert.equal(p.expandSemiFinishedDemands(db,1,demand.id).createdDemandIds.length,0);
 assert.equal(p.getProductionDemand(db,1,childId).quantity,4);
 assert.equal(p.listProductionDemands(db,1).length,2);
});

test('parent edits and deletion cannot orphan the linked semi-finished work',t=>{
 const{db,demand,make}=fixture(t),childId=p.expandSemiFinishedDemands(db,1,demand.id).createdDemandIds[0];
 assert.throws(()=>p.deleteProductionDemand(db,1,demand.id),/полуфабрикат/);
 assert.throws(()=>p.updateProductionDemand(db,1,demand.id,{quantity:3}),/полуфабрикат/);
 assert.throws(()=>p.updateProductionDemand(db,1,demand.id,{status:'cancelled'}),/полуфабрикат/);
 assert.equal(p.getProductionDemand(db,1,childId).parentDemandId,demand.id);
 assert.equal(p.getProductionDemand(db,1,demand.id).quantity,2);
 const order=make(childId);
 assert.throws(()=>p.updateProductionDemand(db,1,childId,{status:'cancelled'}),/активный/);
 p.updateProductionOrderStatus(db,1,order.id,'cancelled');
 p.updateProductionDemand(db,1,childId,{status:'cancelled'});
 assert.equal(p.updateProductionDemand(db,1,demand.id,{status:'cancelled'}).status,'cancelled');
});
