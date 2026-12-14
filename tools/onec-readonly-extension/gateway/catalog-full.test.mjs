import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from './store.mjs';
import { createGateway } from './server.mjs';
test('warehouse receives all products and saved balances beyond 100; chat remains bounded; reading preserves snapshot', async () => {
 const directory = await mkdtemp(join(tmpdir(), 'of-full-'));
 const connectionId='00000000-0000-0000-0000-000000000001', secret='s'.repeat(64);
 const store=new Store(directory);
 const products=Array.from({length:150},(_,i)=>({id:`00000000-0000-0000-0000-${String(i+1).padStart(12,'0')}`, code:String(i+1).padStart(9,'0')+'  ', name:'Товар '+i,article:'ART-'+i}));
 products[149].code='000000562  ';
 products[149].balance={warehouseId:connectionId,warehouseName:'Производственный склад',unitId:connectionId,unitName:'шт',quantity:263};
 // Old snapshots must retain their last known quantities, with stale explicitly true.
 await store.begin(connectionId,'r',new Date(Date.now()-7200000).toISOString());
 await store.put(connectionId,'r',{version:1,index:0,products});
 await store.commit(connectionId,'r',{pageCount:1,productCount:150,finishedAt:new Date().toISOString()});
 const file=join(directory,connectionId,'catalog.json');
 const before=await readFile(file,'utf8');
 const {server}=createGateway({directory,scopes:[{connectionId,role:'reader',token:'r'.repeat(32)}],pairingSecret:secret});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try {
  const url=`http://127.0.0.1:${server.address().port}/internal/balances?connectionId=${connectionId}`;
  const read=async suffix=>(await fetch(url+suffix,{headers:{Authorization:`Bearer ${secret}`}})).json();
  assert.equal((await read('')).catalog.products.length,100);
  const full=await read('&catalog=all');
  assert.equal(full.catalog.products.length,150);
  assert.equal(full.catalog.products.find(p=>p.code.trim()==='000000562').article,'ART-149');
  assert.equal(full.balances[0].balance.quantity,263);
  assert.equal(full.balances.length,1); // Missing balance never becomes zero.
  assert.equal(await readFile(file,'utf8'),before);
  assert.equal((await fetch(url+'&catalog=all')).status,401);
 } finally { await new Promise(r=>server.close(r)); await rm(directory,{recursive:true,force:true}); }
});
