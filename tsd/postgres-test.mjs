import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PostgresDatabase } from '../server/src/postgres/database.js';
import { syncPacket,installTerminalLog } from '../server/src/terminalSync.js';
import { attachProductDatabase } from '../server/src/productDatabase.js';
import { createProductLifecycle } from '../server/src/productLifecycle.js';
import {issueLabels} from '../server/src/virtualLabels.js';
const db=new PostgresDatabase();
const product=createProductLifecycle(attachProductDatabase(db,'',{postgres:true}));
const rollback=new Error('rollback');
try {
  db.transaction(()=>{
    installTerminalLog(db);
    const {id:sub,company_id:companyId,login}=db.prepare("SELECT id,company_id,login FROM users WHERE role='director' LIMIT 1").get();
    const user={sub,companyId,login,permissions:['edit_warehouse']};
    const code=randomUUID();
    db.prepare("INSERT INTO items(id,company_id,name,color,layer,position,size_w,size_d,size_h,quantity) VALUES(?,?,?,'blue',0,0,1,1,1,4)").run(code,companyId,code);
    const send=packet=>syncPacket(db,product,user,packet);
    const first={id:randomUUID(),code,kind:'add_one',expected:4,at:Date.now()};
    assert.equal(send(first).quantity,5);
    assert.equal(send(first).quantity,5);
    assert.equal(send({...first,kind:'remove_one'}).status,'rejected');
    const stale={...first,id:randomUUID()};
    assert.equal(send(stale).status,'conflict');
    assert.equal(send({...first,id:randomUUID(),parent:stale.id,expected:5}).status,'conflict');
    assert.equal(send({...first,id:randomUUID(),parent:first.id,expected:5,kind:'remove_one'}).quantity,4);
    assert.equal(send(stale).status,'conflict');
    assert.equal(db.prepare('SELECT quantity FROM items WHERE id=?').get(code).quantity,4);
    assert.equal(db.prepare('SELECT count(*) n FROM warehouse_audit.warehouse_movements WHERE item_id=?').get(code).n,2);
    assert.equal(db.prepare('SELECT count(*) n FROM warehouse_audit.audit_events WHERE entity_id=?').get(code).n,2);
    const issue=(n,kind='item')=>issueLabels(db,user,{kind,rows:Array.from({length:n},(_,i)=>({id:code+kind+i,name:'Проверка'}))});
    assert.throws(()=>issue(1001),/1000/);
    const {batch}=issue(1000);
    const specs={unitsPerBox:24,weightKg:8.5,widthMm:400,depthMm:300,heightMm:200};
    const boxes=issueLabels(db,user,{kind:'box',rows:Array.from({length:500},(_,i)=>({
      id:code+'box'+i,name:'Гайка М8',...specs,
    }))});
    const aggregate=db.prepare(`SELECT count(*) AS labels,sum(units_per_box) AS units,
      sum(weight_kg) AS mass FROM virtual_labels WHERE batch=?`).get(boxes.batch);
    assert.deepEqual(aggregate,{labels:500,units:12000,mass:4250});
    const box=db.prepare(`SELECT code,width_mm,depth_mm,height_mm FROM virtual_labels WHERE batch=? AND seq=0`).get(boxes.batch);
    assert.deepEqual([box.width_mm,box.depth_mm,box.height_mm],[400,300,200]);
    const confirmBox={id:randomUUID(),code:box.code,kind:'apply_label',at:Date.now()};
    assert.equal(send(confirmBox).status,'ok');
    assert.equal(send(confirmBox).status,'ok');
    assert.equal(db.prepare('SELECT sum(units_per_box) AS units FROM virtual_labels WHERE batch=? AND applied_at IS NOT NULL').get(boxes.batch).units,24);
    assert.equal(db.prepare('SELECT count(*) AS n FROM boxes WHERE id=?').get(box.code).n,0);
    assert.throws(()=>db.transaction(()=>issue(2))(),{code:'23505'});
    const labels=db.prepare('SELECT code FROM virtual_labels WHERE batch=?').all(batch);
    assert.equal(new Set(labels.map(row=>row.code)).size,1000);
    const apply={id:randomUUID(),code:labels[0].code,kind:'apply_label',at:Date.now()};
    assert.equal(syncPacket(db,product,{...user,permissions:[]},{...apply,id:randomUUID()}).status,'conflict');
    assert.equal(syncPacket(db,product,{...user,companyId:companyId+12345},{...apply,id:randomUUID()}).status,'conflict');
    assert.equal(send(apply).status,'ok');
    assert.equal(send(apply).status,'ok');
    assert.equal(send({...apply,id:randomUUID()}).status,'conflict');
    assert.equal(db.prepare('SELECT count(applied_at) AS n FROM virtual_labels WHERE batch=?').get(batch).n,1);
    assert.equal(db.prepare('SELECT count(*) AS n FROM items WHERE id=?').get(labels[0].code).n,0);
    console.log('OK: 1500 labels, duplicate, permissions, isolation, apply, retry, no stock');
    throw rollback;
  })();
} catch(e){if(e!==rollback)throw e; console.log('OK: replay, mismatch, conflict chain, quantity, audit, rollback');}
finally{db.close();}
