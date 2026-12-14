import {createGateway} from './terminal-api.mjs';
import {readFileSync} from 'node:fs';
import {request} from 'node:https';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

const item={id:'test1',name:'Тестовый товар',quantity:4,location:'Стеллаж 1, ярус 2'};
const token='test-terminal';
const seen=new Map();
let drop=true;
global.fetch=async (url,{headers,body})=>{
  const path=new URL(url).pathname;
  if(path==='/api/health')return Response.json({ok:true});
  if(path==='/api/auth/login')return Response.json({token,user:{id:1,companyId:99999,companyName:'Тестовый склад',permissions:['view_warehouse','edit_warehouse']}});
  if(headers.Authorization!=='Bearer '+token)return Response.json({error:'Нет доступа'},{status:401});
  if(path==='/api/terminal/sync'){
    const packets=JSON.parse(body).packets;
    const acks=packets.map(({kind,id,expected})=>{
      if(seen.has(id)){console.log('replay',kind,item.quantity);return seen.get(id);}
      const ack={id,status:'ok'};
      if(kind==='add_one'||kind==='remove_one'){
        if(item.quantity!==expected)ack.status='conflict';
        else item.quantity+=kind==='add_one'?1:-1;
        ack.quantity=item.quantity;
        console.log('apply',kind,item.quantity);
      }
      seen.set(id,ack);return ack;
    });
    if(drop && packets.some(p=>p.kind==='add_one')){
      drop=false;
      throw Error('Lost reply after commit');
    }
    return Response.json({acks});
  }
  if(path==='/api/mobile/item/test1')return Response.json({item,objectType:'item'});
  return Response.json({error:'Нет товара'},{status:404});
};
const server=createGateway();
const emulator=process.argv.includes('--emulator');
server.listen(emulator?3444:0,'127.0.0.1');
await new Promise(resolve=>server.once('listening',resolve));
const send=(path,body,auth=token)=>new Promise((resolve,reject)=>{
  const req=request({host:'127.0.0.1',port:server.address().port,path,ca:readFileSync(new URL('.local/server.pem',import.meta.url)),
    method:'POST',headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'}},res=>{
    let text='';res.on('data',d=>text+=d);res.on('end',()=>resolve([res.statusCode,JSON.parse(text)]));
  });
  req.on('error',reject);req.end(JSON.stringify(body));
});
if(!emulator)try{
  assert.equal((await send('/card',{code:'test1'},'wrong'))[0],401);
  assert.equal((await send('/card',{code:'http://example.org/public/item/test1?companyId=7'}))[1].item.quantity,4);
  assert.equal((await send('/change',{code:'test1'}))[0],404);
  const packet={id:randomUUID(),kind:'add_one',expected:4,code:'test1',at:Date.now()};
  const body={owner:'99999:1',packets:[packet]};
  assert.equal((await send('/sync',body))[0],502);
  assert.equal((await send('/sync',body))[1].acks[0].quantity,5);
  assert.equal(item.quantity,5);
  console.log('OK: auth, QR, legacy mutation disabled, lost acknowledgement');
}finally{server.close();}
