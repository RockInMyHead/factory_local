import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import * as p from '../src/production.js';
import * as r from '../src/productionResources.js';
import {saveWorkCenter}from '../src/productionCapacity.js';
function fixture(t){
 const db=new Database(':memory:');t.after(()=>db.close());
 db.exec("CREATE TABLE companies(id INTEGER PRIMARY KEY,name TEXT);INSERT INTO companies VALUES(1,'A'),(2,'B');CREATE TABLE items(id TEXT PRIMARY KEY,company_id INTEGER,name TEXT,quantity REAL)");
 p.initProductionSchema(db);saveWorkCenter(db,1,{name:'Цех',shiftMinutes:480,shiftsPerDay:1,resourceCount:3,workingDays:[1,2,3,4,5,6,7]});
 const product=p.createProductionProduct(db,1,{name:'Корпус',routings:[{operations:[{name:'Резка',workCenter:'Цех',resourceCode:'A',runMinutesPerUnit:1}]}]});
 const demand=(quantity=60)=>p.createProductionDemand(db,1,{productId:product.id,title:'Спрос',quantity,dueDate:'2026-12-20',status:'confirmed'});
 const resource=(code,minutes=100)=>r.saveResource(db,1,{workCenter:'Цех',code,name:'Станок '+code,minutesPerDay:minutes,version:0});
 return{db,product,demand,resource};
}
test('CRP checks the named machine rather than borrowing another machine’s capacity',t=>{
 const{db,demand,resource}=fixture(t);const d=demand();
 assert.equal(p.createCrpRunForDemand(db,1,d.id,{startDate:'2026-12-20'}).status,'overloaded');
 resource('A',30);resource('B',500);
 const run=p.createCrpRunForDemand(db,1,d.id,{startDate:'2026-12-20'});
 assert.equal(run.status,'overloaded');assert.equal(run.items[0].grossMinutes,530);
 assert.equal(run.items[0].resources[0].overloadMinutes,30);
});
test('resource downtime restricts CRP and optimistic resource edits are tenant scoped',t=>{
 const{db,demand,resource}=fixture(t);resource('A');
 const item=r.listResources(db,1).resources[0];
 r.saveResourceException(db,1,{resourceId:item.id,date:'2026-12-20',availableMinutes:0,reason:'Ремонт'});
 const d=demand();
 assert.equal(p.createCrpRunForDemand(db,1,d.id,{startDate:'2026-12-20'}).status,'overloaded');
 assert.throws(()=>r.saveResource(db,1,{workCenter:'Цех',code:'A',name:'Другой',minutesPerDay:100,version:0}),/изменился/);
 assert.throws(()=>r.saveResourceException(db,2,{resourceId:item.id,date:'2026-12-20',availableMinutes:0}),/не найден/);
 assert.throws(()=>r.saveResourceException(db,1,{resourceId:item.id,date:'2026-12-20',availableMinutes:100}),/изменился/);
});
test('release revalidates a named resource against another active order and rolls back on overload',t=>{
 const{db,demand,resource}=fixture(t);resource('A');resource('B');
 const orders=[demand(),demand()].map(d=>{p.createMrpRunForDemand(db,1,d.id);p.createCrpRunForDemand(db,1,d.id,{startDate:'2026-12-20'});return p.createProductionOrderFromDemand(db,1,d.id);});
 p.updateProductionOrderStatus(db,1,orders[0].id,'released');
 assert.throws(()=>p.updateProductionOrderStatus(db,1,orders[1].id,'released'),/мощности/);
 assert.equal(p.getProductionOrder(db,1,orders[1].id).status,'planned');
 assert.equal(db.prepare('SELECT COUNT(*) n FROM production_operation_calendar_slots WHERE order_id=?').get(orders[1].id).n,0);
});
