import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import * as p from '../src/production.js';
import * as source from '../src/productionDemandSources.js';
function fixture(t){
 const db=new Database(':memory:');t.after(()=>db.close());
 db.exec("CREATE TABLE companies(id INTEGER PRIMARY KEY,name TEXT);INSERT INTO companies VALUES(1,'A'),(2,'B');CREATE TABLE items(id TEXT PRIMARY KEY,company_id INTEGER,name TEXT,quantity REAL);INSERT INTO items VALUES('pump',1,'Насос',4)");
 p.initProductionSchema(db);
 const product=p.createProductionProduct(db,1,{name:'Насос',skuItemId:'pump'});
 const create=(type='stock_replenishment',requestKey='source-test001')=>source.createDemandSource(db,1,{type,productId:product.id,quantity:10,dueDate:'2026-12-20',requestKey});
 return{db,product,create};
}
test('replenishment confirms only the deficit and never subtracts existing stock twice',t=>{
 const{db,create}=fixture(t);const draft=create();
 assert.equal(p.listProductionDemands(db,1).length,0);
 const preview=source.previewDemandSource(db,1,draft.id);
 assert.equal(preview.quantity,6);
 const result=source.confirmDemandSource(db,1,draft.id,{version:1,token:preview.token},{label:'Диспетчер'});
 assert.equal(result.demand.quantity,6);
 assert.equal(p.planDemandFulfillment(db,1,result.demand.id).inventory.shortageQuantity,6);
 assert.equal(source.confirmDemandSource(db,1,draft.id,{version:1,token:preview.token}).demand.id,result.demand.id);
 assert.equal(p.listProductionDemands(db,1).length,1);
 assert.throws(()=>p.updateProductionDemand(db,1,result.demand.id,{quantity:8}),/закреплены/);
});
test('changed free stock invalidates confirmation and cancellation is versioned and tenant scoped',t=>{
 const{db,create}=fixture(t);const draft=create();const preview=source.previewDemandSource(db,1,draft.id);
 db.prepare("UPDATE items SET quantity=5 WHERE id='pump'").run();
 assert.throws(()=>source.confirmDemandSource(db,1,draft.id,{version:1,token:preview.token}),/изменился/);
 assert.equal(source.previewDemandSource(db,2,draft.id),null);
 assert.equal(source.confirmDemandSource(db,2,draft.id,{version:1,token:preview.token}),null);
 assert.throws(()=>source.cancelDemandSource(db,1,draft.id,{version:2}),/изменился/);
 source.cancelDemandSource(db,1,draft.id,{version:1});
 assert.throws(()=>source.confirmDemandSource(db,1,draft.id,{version:2,token:source.previewDemandSource(db,1,draft.id).token}),/отменён/);
});
test('forecast demand keeps the forecast volume, rejects duplicate active sources and replay mismatches',t=>{
 const{db,create,product}=fixture(t);const first=create('forecast');
 const preview=source.previewDemandSource(db,1,first.id);
 const result=source.confirmDemandSource(db,1,first.id,{version:1,token:preview.token});
 assert.equal(result.demand.quantity,10);
 assert.equal(p.planDemandFulfillment(db,1,result.demand.id).inventory.shortageQuantity,6);
 const second=create('forecast','source-test002');const secondPreview=source.previewDemandSource(db,1,second.id);
 assert.throws(()=>source.confirmDemandSource(db,1,second.id,{version:1,token:secondPreview.token}),/уже есть/);
 assert.throws(()=>source.createDemandSource(db,1,{type:'forecast',productId:product.id,quantity:99,dueDate:'2026-12-20',requestKey:'source-test001'}),/уже использован/);
 assert.throws(()=>source.createDemandSource(db,1,{type:'forecast',productId:product.id,useHistory:true,historyDays:30,horizonDays:30,dueDate:'2026-12-20',requestKey:'source-history'}),/ненулевая история/);
});
