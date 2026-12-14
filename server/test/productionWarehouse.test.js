import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import * as w from '../src/warehouse.js';
import * as p from '../src/production.js';
import {saveWorkCenter} from '../src/productionCapacity.js';
import {updateOrderOperation} from '../src/productionExecution.js';
import {postOutputBatch} from '../src/productionOutput.js';
function fixture(t){
 const db=new Database(':memory:');t.after(()=>db.close());
 db.exec("CREATE TABLE companies(id INTEGER PRIMARY KEY,name TEXT);INSERT INTO companies VALUES(1,'A'),(2,'B')");
 w.initWarehouseSchema(db);
 w.saveWarehouseState(db,1,{items:[{id:'raw',name:'Сырьё',quantity:10.5},{id:'finished',name:'Изделие',quantity:0}]});
 p.initProductionSchema(db);saveWorkCenter(db,1,{name:'Цех',shiftMinutes:480,shiftsPerDay:1,resourceCount:1,workingDays:[1,2,3,4,5,6,7]});
 const product=p.createProductionProduct(db,1,{name:'Изделие',skuItemId:'finished',bomItems:[{materialItemId:'raw',materialName:'Сырьё',quantityPerUnit:1}],routings:[{operations:[{name:'Сборка',workCenter:'Цех',runMinutesPerUnit:1}]}]});
 const demand=p.createProductionDemand(db,1,{productId:product.id,title:'Заказ',quantity:5,status:'confirmed',dueDate:'2026-12-20'});
 const start=()=>{p.createMrpRunForDemand(db,1,demand.id);p.createCrpRunForDemand(db,1,demand.id);let order=p.createProductionOrderFromDemand(db,1,demand.id);p.updateProductionOrderStatus(db,1,order.id,'released');order=p.updateProductionOrderStatus(db,1,order.id,'in_progress');updateOrderOperation(db,1,order.id,order.operations[0].id,{status:'in_progress'});return order;};
 const stock=id=>db.prepare('SELECT quantity FROM items WHERE company_id=1 AND id=?').get(id)?.quantity;
 return{db,product,demand,start,stock};
}
test('warehouse round trip preserves fractional and zero production quantities',t=>{
 const{db,stock}=fixture(t);
 assert.equal(stock('raw'),10.5);assert.equal(stock('finished'),0);
 w.saveWarehouseState(db,1,w.getWarehouseState(db,1));
 assert.equal(stock('raw'),10.5);assert.equal(stock('finished'),0);
});
test('an old warehouse snapshot cannot undo a posted production movement',t=>{
 const{db,start,stock}=fixture(t),old=w.getWarehouseState(db,1),order=start();
 postOutputBatch(db,1,order.id,{version:0,goodQuantity:2,scrapQuantity:0,requestKey:'warehouse-output1'});
 assert.throws(()=>w.saveWarehouseState(db,1,old),/устаревший/);
 assert.equal(stock('raw'),8.5);assert.equal(stock('finished'),2);
 const fresh=w.getWarehouseState(db,1);w.saveWarehouseState(db,1,fresh);
 assert.equal(stock('raw'),8.5);assert.equal(stock('finished'),2);
});
test('warehouse, mobile and public actions protect material and finished reservations atomically',t=>{
 const{db,start,stock}=fixture(t),order=start();
 let snapshot=w.getWarehouseState(db,1);snapshot.items.find(i=>i.id==='raw').quantity=4;
 assert.throws(()=>w.saveWarehouseState(db,1,snapshot),/резерв/);assert.equal(stock('raw'),10.5);
 assert.throws(()=>w.logPublicAction(db,'raw','update_qty','QA',-6),/резерв/);
 postOutputBatch(db,1,order.id,{version:0,goodQuantity:2,scrapQuantity:0,requestKey:'warehouse-holds1'});
 assert.throws(()=>w.applyMobileItemAction(db,1,'finished','remove_one','QA'),/резерв/);
 assert.throws(()=>w.logPublicAction(db,'finished','remove','QA'),/производств/);
 assert.equal(stock('finished'),2);assert.equal(db.prepare('SELECT COUNT(*) n FROM item_actions').get().n,0);
});
test('referenced empty SKUs survive mobile depletion and cannot disappear from a warehouse snapshot',t=>{
 const{db,stock}=fixture(t);
 db.prepare("UPDATE items SET quantity=1 WHERE id='raw'").run();
 w.applyMobileItemAction(db,1,'raw','remove_one','QA');assert.equal(stock('raw'),0);
 const snapshot=w.getWarehouseState(db,1);snapshot.items=snapshot.items.filter(i=>i.id!=='raw');
 assert.throws(()=>w.saveWarehouseState(db,1,snapshot),/SKU/);assert.equal(stock('raw'),0);
});
test('production snapshot versions and constraints are isolated by company',t=>{
 const{db,start}=fixture(t),order=start();
 postOutputBatch(db,1,order.id,{version:0,goodQuantity:1,scrapQuantity:0,requestKey:'warehouse-tenant'});
 w.saveWarehouseState(db,2,{items:[{id:'tenant2',name:'Другой склад',quantity:0.125}]});
 assert.equal(w.getWarehouseState(db,2).productionStockVersion,0);
 assert.equal(db.prepare("SELECT quantity FROM items WHERE company_id=2 AND id='tenant2'").get().quantity,0.125);
 assert.equal(db.pragma('foreign_key_check').length,0);
});
