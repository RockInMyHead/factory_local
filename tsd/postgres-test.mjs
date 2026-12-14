import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PostgresDatabase } from '../server/src/postgres/database.js';
import { syncPacket,installTerminalLog } from '../server/src/terminalSync.js';
import { attachProductDatabase } from '../server/src/productDatabase.js';
import { createProductLifecycle } from '../server/src/productLifecycle.js';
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
    throw rollback;
  })();
} catch(e){if(e!==rollback)throw e; console.log('OK: replay, mismatch, conflict chain, quantity, audit, rollback');}
finally{db.close();}
