import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { printPacket, renderLabel } from '../src/terminalPrint.js';

const user={sub:42,companyId:7,login:'operator',permissions:['edit_warehouse']};
const packet={id:randomUUID(),kind:'print_label',at:Date.now(),type:'item',code:'ABC',printer:'Labels',copies:2};

test('terminal print validates before accessing the spooler',async()=>{
  for(const patch of [{copies:0},{copies:21},{copies:1.5},{printer:'-d'},{printer:'a/b'},{type:'sql'}]){
    assert.equal((await printPacket(null,user,{...packet,...patch})).status,'rejected');
  }
  assert.equal((await printPacket(null,{...user,permissions:[]},packet)).status,'rejected');
});

test('a lost response never re-submits a CUPS job',async()=>{
  let saved, calls=0;
  const db={prepare:sql=>({
    run(...args){
      if(sql.startsWith('INSERT')){
        if(saved)return {changes:0};
        saved={payload:args[6],receipt:args[7]};
      }else saved.receipt=args[0];
      return {changes:1};
    },
    get(...args){
      if(sql.includes('FROM items')){
        assert.deepEqual(args,[7,'ABC']);
        return {id:'ABC',name:'Гайка М8'};
      }
      return saved;
    }
  })};
  const adapter={printers:async()=>['Labels'],spool:async(label,queue,count)=>{
    calls++;
    assert.equal(label.code,'warehouse-object:7:item:ABC');
    assert.equal(count,2);
    assert.equal((await renderLabel(label)).subarray(0,4).toString(),'%PDF');
    return queue+'-10';
  }};
  const first=await printPacket(db,user,packet,adapter);
  assert.equal(first.job,'Labels-10');
  assert.deepEqual(await printPacket(db,user,packet,adapter),first);
  assert.equal((await printPacket(db,user,{...packet,copies:1},adapter)).status,'rejected');
  assert.equal(calls,1);
});
