import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import * as p from '../src/production.js';
import * as g from '../src/productionGroups.js';
import * as s from '../src/productionSupply.js';
import * as out from '../src/productionOutput.js';
import {updateOrderOperation}from '../src/productionExecution.js';
import {saveWorkCenter}from '../src/productionCapacity.js';
function fixture(t){
 const db=new Database(':memory:');t.after(()=>db.close());
 db.exec("CREATE TABLE companies(id INTEGER PRIMARY KEY,name TEXT);INSERT INTO companies VALUES(1,'A'),(2,'B');CREATE TABLE items(id TEXT PRIMARY KEY,company_id INTEGER,name TEXT,quantity REAL);INSERT INTO items VALUES('pump',1,'Насос',0),('steel',1,'Сталь',100)");
 p.initProductionSchema(db);saveWorkCenter(db,1,{name:'Цех',shiftMinutes:480,shiftsPerDay:1,resourceCount:1,workingDays:[1,2,3,4,5,6,7]});
 const product=p.createProductionProduct(db,1,{name:'Насос',skuItemId:'pump',bomItems:[{materialItemId:'steel',materialName:'Сталь',quantityPerUnit:2,uom:'кг'}],routings:[{operations:[{name:'Сборка',workCenter:'Цех',setupMinutes:5,runMinutesPerUnit:1}]}]});
 const demands=[2,3].map((quantity,i)=>{
  const d=p.createProductionDemand(db,1,{title:'Заказ '+i,productId:product.id,quantity,dueDate:'2026-12-20',status:'confirmed'});
  const plan=p.planDemandFulfillment(db,1,d.id);s.saveSupplyAllocation(db,1,d.id,{planToken:plan.planToken,version:0,stockQuantity:0,productionQuantity:quantity,purchaseQuantity:0});return d;
 });
 const body={demandIds:demands.map(d=>d.id),startDate:'2026-12-19'};
 const preview=g.previewGroup(db,1,body);
 const create=()=>g.createGroupOrder(db,1,{...body,token:preview.token,requestKey:'group-test001'},{label:'Диспетчер'});
 return{db,demands,product,body,preview,create};
}
test('one group runs one MRP/CRP with one setup and blocks independent duplicate orders',t=>{
 const{db,demands,create}=fixture(t);
 const result=create(),order=result.order;
 assert.equal(order.quantity,5);assert.equal(order.operations[0].plannedMinutes,10);
 assert.equal(order.materials[0].requiredQuantity,10);
 assert.equal(create().order.id,order.id);
 assert.equal(p.listProductionOrders(db,1,demands[0].id)[0].id,order.id);
 assert.equal(p.listProductionDemands(db,1).length,2);
 assert.throws(()=>p.updateProductionDemand(db,1,order.demandId,{status:'cancelled'}),/Служебная/);
 assert.throws(()=>p.createProductionOrderFromDemand(db,1,demands[0].id),/активный/);
 assert.throws(()=>p.updateProductionDemand(db,1,demands[0].id,{status:'cancelled'}),/общей партией/);
});

test('existing group migration preserves the original insertion priority and relationships',t=>{
 const{db,demands,body}=fixture(t);
 p.updateProductionDemand(db,1,demands[1].id,{dueDate:'2026-12-19'});
 const d=demands[1],plan=p.planDemandFulfillment(db,1,d.id);
 s.saveSupplyAllocation(db,1,d.id,{version:1,planToken:plan.planToken,stockQuantity:0,productionQuantity:d.quantity,purchaseQuantity:0});
 const preview=g.previewGroup(db,1,body);
 const{order}=g.createGroupOrder(db,1,{...body,token:preview.token,requestKey:'group-migrate1'});
 p.writeFinishedReservation(db,1,order.demandId,p.getProductionProduct(db,1,order.productId),2,{});
 db.exec('ALTER TABLE production_order_allocations DROP COLUMN allocation_position');
 g.initGroupSchema(db);g.initGroupSchema(db);
 assert.equal(p.getFinishedReservation(db,1,order.demandId).quantity,0);
 assert.deepEqual(g.listGroupAllocations(db,1,order.id).map(a=>[a.demand_id,a.allocation_position]),[[demands[1].id,1],[demands[0].id,2]]);
 assert.equal(db.pragma('foreign_key_check').length,0);
});
test('partial and final good output is allocated by due date and leaves scrap deficits open',t=>{
 const{db,demands,create}=fixture(t);let{order}=create();
 p.updateProductionOrderStatus(db,1,order.id,'released');order=p.updateProductionOrderStatus(db,1,order.id,'in_progress');
 updateOrderOperation(db,1,order.id,order.operations[0].id,{status:'in_progress'});
 const state=out.postOutputBatch(db,1,order.id,{version:0,goodQuantity:4,scrapQuantity:1,requestKey:'group-output1'});
 const links=g.listGroupAllocations(db,1,order.id);
 assert.deepEqual(links.map(a=>a.good_quantity),[2,2]);
 assert.equal(p.getFinishedReservation(db,1,demands[0].id).quantity,2);
 assert.equal(p.getFinishedReservation(db,1,demands[1].id).quantity,2);
 updateOrderOperation(db,1,order.id,order.operations[0].id,{status:'done',actualMinutes:10,goodQuantity:state.good,scrapQuantity:state.scrap});
 p.updateProductionOrderStatus(db,1,order.id,'done');
 assert.equal(p.getProductionDemand(db,1,demands[0].id).status,'done');
 assert.equal(p.getProductionDemand(db,1,demands[1].id).status,'planned');
 assert.equal(p.planDemandFulfillment(db,1,demands[1].id).inventory.shortageQuantity,1);
 assert.equal(db.prepare("SELECT quantity FROM items WHERE id='steel'").get().quantity,90);
});
test('preview guards company scope and changed constituent plans; failed grouping leaves no synthetic rows',t=>{
 const{db,demands,body,preview}=fixture(t);
 assert.throws(()=>g.previewGroup(db,2,body),/не найдена/);
 p.updateProductionDemand(db,1,demands[0].id,{dueDate:'2026-12-21'});
 assert.throws(()=>g.createGroupOrder(db,1,{...body,token:preview.token,requestKey:'group-stale01'}),/подтвердите|изменились/);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM production_orders').get().n,0);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM production_demands').get().n,2);
});

test('group completion keeps replenishment output free of synthetic demand reservations',t=>{
 const{db,demands,body}=fixture(t);
 p.updateProductionDemand(db,1,demands[0].id,{sourceType:'stock_replenishment'});
 const preview=g.previewGroup(db,1,body);
 let{order}=g.createGroupOrder(db,1,{...body,token:preview.token,requestKey:'group-replenish'});
 p.updateProductionOrderStatus(db,1,order.id,'released');order=p.updateProductionOrderStatus(db,1,order.id,'in_progress');
 updateOrderOperation(db,1,order.id,order.operations[0].id,{status:'in_progress'});
 updateOrderOperation(db,1,order.id,order.operations[0].id,{status:'done',actualMinutes:10,goodQuantity:5,scrapQuantity:0});
 p.updateProductionOrderStatus(db,1,order.id,'done');
 assert.equal(p.getStockQuantity(db,1,{itemId:'pump'}),2);
 assert.equal(p.getFinishedReservation(db,1,demands[1].id).quantity,3);
 assert.equal(p.getFinishedReservation(db,1,order.demandId)?.quantity||0,0);
});

test('corrections retain confirmed allocation priority after editing a completed demand deadline',t=>{
 const{db,demands,create}=fixture(t);let{order}=create();
 p.updateProductionOrderStatus(db,1,order.id,'released');order=p.updateProductionOrderStatus(db,1,order.id,'in_progress');
 updateOrderOperation(db,1,order.id,order.operations[0].id,{status:'in_progress'});
 let state=out.postOutputBatch(db,1,order.id,{version:0,goodQuantity:4,scrapQuantity:1,requestKey:'priority-output'});
 const batchId=state.batches[0].id;
 out.closePartialOrder(db,1,order.id,{version:state.version,reason:'Закрытие'});
 p.updateProductionDemand(db,1,demands[0].id,{dueDate:'2026-12-25'});
 state=out.correctOutputBatch(db,1,order.id,{version:state.version,batchId,goodQuantity:3,scrapQuantity:2,reason:'Пересчёт',requestKey:'priority-correct'});
 assert.equal(state.good,3);
 assert.deepEqual(g.listGroupAllocations(db,1,order.id).map(a=>[a.demand_id,a.good_quantity]),[[demands[0].id,2],[demands[1].id,1]]);
 assert.equal(p.getFinishedReservation(db,1,demands[0].id).quantity,2);
 assert.equal(p.getFinishedReservation(db,1,demands[1].id).quantity,1);
});
