import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {attachProductDatabase} from './productDatabase.js';
import {createProductLifecycle} from './productLifecycle.js';
test('product state can be created and changed without changing warehouse DB bytes or schema',()=>{
 const dir=mkdtempSync(join(tmpdir(),'of-product-isolation-'));
 const path=join(dir,'warehouse.db');let main=new Database(path);
 main.exec("CREATE TABLE companies(id INTEGER PRIMARY KEY,name TEXT); INSERT INTO companies VALUES(1,'Existing');");main.close();
 const before=readFileSync(path);main=new Database(path,{fileMustExist:true});
 try{
  const productDb=attachProductDatabase(main,join(dir,'product-state.db'));
  const product=createProductLifecycle(productDb);
  product.enroll({id:1,companyId:1},false,'demo');
  product.record({id:1,companyId:1},'rack_created');
  assert.equal(product.status(1).daysLeft,14);
  assert.equal(main.prepare("SELECT count(*) n FROM main.sqlite_master WHERE name LIKE 'product_%'").get().n,0);
  assert.equal(main.prepare('SELECT count(*) n FROM product_state.product_events').get().n,5);
  assert.deepEqual(readFileSync(path),before);
 }finally{main.close();assert.deepEqual(readFileSync(path),before);rmSync(dir,{recursive:true,force:true});}
});
