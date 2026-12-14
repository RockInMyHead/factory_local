import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import * as p from '../src/production.js';
import * as out from '../src/productionOutput.js';
import {updateOrderOperation}from '../src/productionExecution.js';
import {saveWorkCenter}from '../src/productionCapacity.js';
function fixture(t){
 const db=new Database(':memory:');t.after(()=>db.close());
 db.exec("CREATE TABLE companies(id INTEGER PRIMARY KEY,name TEXT);INSERT INTO companies VALUES(1,'A'),(2,'B');CREATE TABLE items(id TEXT PRIMARY KEY,company_id INTEGER,name TEXT,quantity REAL);INSERT INTO items VALUES('pump',1,'Насос',0),('steel',1,'Сталь',100)");
 p.initProductionSchema(db);saveWorkCenter(db,1,{name:'Цех',shiftMinutes:480,shiftsPerDay:1,resourceCount:1,workingDays:[1,2,3,4,5,6,7]});
 const product=p.createProductionProduct(db,1,{name:'Насос',skuItemId:'pump',bomItems:[{materialItemId:'steel',materialName:'Сталь',quantityPerUnit:2,uom:'кг'}],routings:[{operations:[{name:'Сборка',workCenter:'Цех',runMinutesPerUnit:1}]}]});
 const demand=p.createProductionDemand(db,1,{productId:product.id,title:'Партия',quantity:5,status:'confirmed',dueDate:'2026-12-20'});
 p.createMrpRunForDemand(db,1,demand.id);p.createCrpRunForDemand(db,1,demand.id);
 let order=p.createProductionOrderFromDemand(db,1,demand.id);p.updateProductionOrderStatus(db,1,order.id,'released');order=p.updateProductionOrderStatus(db,1,order.id,'in_progress');
 updateOrderOperation(db,1,order.id,order.operations[0].id,{status:'in_progress'},{label:'Иван'});
 const stock=sku=>db.prepare('SELECT quantity FROM items WHERE id=?').get(sku).quantity;
 return{db,demand,order,stock};
}
test('partial receipts consume proportional materials and final closure never repeats receipts',t=>{
 const{db,order,stock}=fixture(t);
 const first={version:0,goodQuantity:2,scrapQuantity:1,requestKey:'partial-test01'};
 let state=out.postOutputBatch(db,1,order.id,first);
 assert.equal(stock('steel'),94);assert.equal(stock('pump'),2);
 out.postOutputBatch(db,1,order.id,first);assert.equal(stock('pump'),2);
 assert.throws(()=>out.postOutputBatch(db,1,order.id,{...first,requestKey:'partial-test02'}),/изменились/);
 state=out.postOutputBatch(db,1,order.id,{version:state.version,goodQuantity:2,scrapQuantity:0,requestKey:'partial-test03'});
 assert.equal(stock('steel'),90);assert.equal(stock('pump'),4);
 updateOrderOperation(db,1,order.id,order.operations[0].id,{status:'done',actualMinutes:10,goodQuantity:4,scrapQuantity:1});
 p.updateProductionOrderStatus(db,1,order.id,'done');p.updateProductionOrderStatus(db,1,order.id,'done');
 assert.equal(stock('steel'),90);assert.equal(stock('pump'),4);
 assert.equal(out.outputState(db,2,order.id),null);
});
test('early closure returns only unused issued material and preserves unfinished operation status',t=>{
 const{db,order,stock}=fixture(t);
 p.issueProductionOrderMaterials(db,1,order.id,{items:[{materialId:order.materials[0].id,quantity:10}]});
 let state=out.postOutputBatch(db,1,order.id,{version:0,goodQuantity:2,scrapQuantity:1,requestKey:'early-output1'});
 assert.equal(stock('steel'),90);
 assert.throws(()=>p.returnProductionOrderMaterials(db,1,order.id,{items:[{materialId:order.materials[0].id,quantity:5}]}),/превышает/);
 state=out.closePartialOrder(db,1,order.id,{version:state.version,reason:'Поломка'});
 assert.equal(stock('steel'),94);assert.equal(stock('pump'),2);
 const closed=p.getProductionOrder(db,1,order.id);
 assert.equal(closed.status,'done');assert.equal(closed.operations[0].status,'in_progress');
 out.closePartialOrder(db,1,order.id,{version:state.version,reason:'Поломка'});assert.equal(stock('steel'),94);
});
test('corrections keep a reversal history and cannot consume another demand’s reserve',t=>{
 const{db,order,stock,demand}=fixture(t);
 let state=out.postOutputBatch(db,1,order.id,{version:0,goodQuantity:3,scrapQuantity:0,requestKey:'correct-output'});
 const batch=state.batches[0];
 const correction={version:state.version,batchId:batch.id,goodQuantity:2,scrapQuantity:0,reason:'Ошибка ввода',requestKey:'correct-action'};
 state=out.correctOutputBatch(db,1,order.id,correction);out.correctOutputBatch(db,1,order.id,correction);
 assert.equal(stock('steel'),96);assert.equal(stock('pump'),2);assert.equal(state.batches.length,3);
 const other=p.createProductionDemand(db,1,{productId:demand.productId,title:'Другой',quantity:2});
 out.closePartialOrder(db,1,order.id,{version:state.version,reason:'Остановка'});
 p.reserveDemandFinishedStock(db,1,demand.id,0);
 p.reserveDemandFinishedStock(db,1,other.id,2);
 const replacement=state.batches.find(b=>!b.reverses_id&&b.id!==batch.id);
 assert.throws(()=>out.correctOutputBatch(db,1,order.id,{...correction,version:state.version,batchId:replacement.id,requestKey:'correct-blocked'}),/зарезервирован/);
 assert.equal(stock('pump'),2);
});
test('failed warehouse posting rolls back the batch, materials and stock',t=>{
 const{db,order,stock}=fixture(t);
 db.exec("CREATE TRIGGER fail_batch BEFORE INSERT ON production_output_batches BEGIN SELECT RAISE(ABORT,'failure');END");
 assert.throws(()=>out.postOutputBatch(db,1,order.id,{version:0,goodQuantity:2,scrapQuantity:0,requestKey:'failed-batch1'}),/failure/);
 assert.equal(stock('steel'),100);assert.equal(stock('pump'),0);assert.equal(out.outputState(db,1,order.id).version,0);
});

test('reversing earlier fractional batches preserves cumulative material rounding',t=>{
 const{db,order,stock}=fixture(t);
 db.prepare('UPDATE production_order_materials SET required_quantity=0.007,reserved_quantity=0.007 WHERE order_id=?').run(order.id);
 let state=out.postOutputBatch(db,1,order.id,{version:0,goodQuantity:1,scrapQuantity:0,requestKey:'fraction-first'});
 const first=state.batches[0].id;
 state=out.postOutputBatch(db,1,order.id,{version:state.version,goodQuantity:1,scrapQuantity:0,requestKey:'fraction-second'});
 const second=state.batches[0].id;
 state=out.correctOutputBatch(db,1,order.id,{version:state.version,batchId:first,goodQuantity:0,scrapQuantity:0,reason:'Отмена',requestKey:'fraction-reverse1'});
 assert.equal(p.getProductionOrder(db,1,order.id).materials[0].consumedQuantity,0.001);
 assert.ok(Math.abs(stock('steel')-99.999)<1e-8);
 state=out.correctOutputBatch(db,1,order.id,{version:state.version,batchId:second,goodQuantity:0,scrapQuantity:0,reason:'Отмена',requestKey:'fraction-reverse2'});
 assert.equal(state.good,0);assert.equal(stock('pump'),0);
 assert.ok(Math.abs(stock('steel')-100)<1e-8);
});

test('status retries preserve partial consumption and net material reservations after returns',t=>{
 const{db,order}=fixture(t);
 p.issueProductionOrderMaterials(db,1,order.id,{items:[{materialId:order.materials[0].id,quantity:10}]});
 p.returnProductionOrderMaterials(db,1,order.id,{items:[{materialId:order.materials[0].id,quantity:4}]});
 out.postOutputBatch(db,1,order.id,{version:0,goodQuantity:1,scrapQuantity:0,requestKey:'status-partial1'});
 const before=p.getProductionOrder(db,1,order.id).materials[0];
 assert.equal(before.reservedQuantity,4);assert.equal(before.consumedQuantity,2);
 const after=p.updateProductionOrderStatus(db,1,order.id,'in_progress').materials[0];
 assert.equal(after.reservedQuantity,4);assert.equal(after.consumedQuantity,2);
});
