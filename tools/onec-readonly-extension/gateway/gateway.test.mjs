import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from './store.mjs';
import { toolsFor } from './model.mjs';
import { answer } from './ai.mjs';
import { createGateway } from './server.mjs';
const p=(n=1)=>({id:`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`,name:'Тестовый товар '+n,code:String(n),article:'A'+n});
const start=()=>new Date(Date.now()-10000).toISOString();
async function temp(fn){const dir=await mkdtemp(join(tmpdir(),'of-1c-'));try{await fn(dir);}finally{await rm(dir,{recursive:true,force:true});}}
test('atomic completed catalogue, repeat/conflict/order, preserved last snapshot, tenant isolation and restart',()=>temp(async dir=>{
 const s=new Store(dir),t=start();await s.begin('a','r1',t);
 assert.equal(await s.catalog('a'),null);
 const page={version:1,index:0,products:[p()]};
 await s.put('a','r1',page);assert.equal((await s.put('a','r1',page)).duplicate,true);
 await assert.rejects(s.put('a','r1',{...page,products:[p(2)]}),/page_conflict/);
 await assert.rejects(s.put('a','r1',{...page,index:2}),/out_of_order/);
 await assert.rejects(s.put('a','r1',{...page,index:1}),/duplicate_id/);
 await assert.rejects(s.commit('a','r1',{pageCount:2,productCount:1,finishedAt:new Date().toISOString()}),/incomplete/);
 assert.equal(await s.catalog('a'),null);
 await s.commit('a','r1',{pageCount:1,productCount:1,finishedAt:new Date().toISOString()});
 assert.equal((await s.catalog('a')).products.length,1);assert.equal(await s.catalog('b'),null);
 assert.equal((await new Store(dir).catalog('a')).products[0].id,p().id);
 await s.begin('a','r2',new Date(Date.now()-5000).toISOString());await s.put('a','r2',{version:1,index:0,products:[]});
 await assert.rejects(s.commit('a','r2',{pageCount:1,productCount:0,finishedAt:new Date().toISOString()}),/empty/);
 assert.equal((await s.catalog('a')).runId,'r1');
}));
test('501 products across pages, cursor-free receiver count and duplicate protection',()=>temp(async dir=>{
 const s=new Store(dir);await s.begin('a','many',start());
 await s.put('a','many',{version:1,index:0,products:Array.from({length:500},(_,i)=>p(i+1))});
 await s.put('a','many',{version:1,index:1,products:[p(501)]});
 await s.commit('a','many',{pageCount:2,productCount:501,finishedAt:new Date().toISOString()});assert.equal((await s.catalog('a')).products.length,501);
}));
test('tools deny arbitrary operations and preserve unknown stock/units',()=>{
 const tool=toolsFor({products:[{...p(),barcodes:null,unit:null}],receivedAt:start()});
 assert.throws(()=>tool('execute_sql',{sql:'delete'}),/not_allowed/);
 assert.throws(()=>tool('search_products',{query:'',limit:1000}),/invalid/);
 assert.equal(tool('get_balances').available,false);assert.equal(tool('search_products',{query:'Тест'}).products[0].unit,null);
 assert.equal(toolsFor(null)('get_status').count,null);
});
test('AI disabled without disclosure, real tool loop, rejects forged write tool',async()=>{
 const config={enabled:true,disclosureApproved:true,apiKey:'not-a-real-key',model:'test'};
 await assert.rejects(answer({question:'x',config:{...config,disclosureApproved:false}}),/not_enabled/);
 let calls=0;const fetchImpl=async (_url,opts)=>{
  assert.equal(JSON.parse(opts.body).tools.some(t=>t.function.name==='execute_sql'),false);
  return {ok:true,json:async()=>({choices:[{message:++calls===1?{tool_calls:[{id:'c1',type:'function',function:{name:'search_products',arguments:'{"query":"Тест"}'}}]}:{content:'Найден тестовый товар.'}}]})};
 };
 const result=await answer({snapshot:{products:[p()],receivedAt:start()},question:'Найди товар',config,fetchImpl});
 assert.equal(result.evidence[0].tool,'search_products');assert.equal(result.sources.length,1);assert.equal(calls,2);
 await assert.rejects(answer({question:'x',config,fetchImpl:async()=>({ok:true,json:async()=>({choices:[{message:{tool_calls:[{id:'x',type:'function',function:{name:'delete_document',arguments:'{}'}}]}}]})})}),/tool_call_rejected/);
});
test('HTTP roles, scope isolation, auth, unknown catalogue and AI default disabled',()=>temp(async directory=>{
 const connectionId = p(90).id;
 const pairingSecret = 'internal-secret-'.repeat(3);
 const scopes=[{connectionId,token:'p'.repeat(32),role:'publisher'},{connectionId,token:'r'.repeat(32),role:'reader'},{connectionId:'b',token:'b'.repeat(32),role:'reader'},{connectionId,token:'c'.repeat(32),role:'chat'}];
 const {server}=createGateway({directory,scopes,pairingSecret});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const url=`http://127.0.0.1:${server.address().port}`;
 const req=(path,role,body)=>fetch(url+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+role.repeat(32),'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
 try{
  assert.equal((await fetch(url+'/v1/catalog')).status,401);
  assert.equal((await req('/v1/catalog','r')).status,503);
  assert.equal((await req('/v1/catalog/begin','r',{runId:'r',startedAt:start()})).status,403);
  const startedAt=start();assert.equal((await req('/v1/catalog/begin','p',{runId:'r',startedAt})).status,200);
  const balance = { warehouseId: p(3).id, warehouseName: 'Основной', unitId: p(4).id, unitName: 'шт.', quantity: 0 };
  assert.equal((await req('/v1/catalog/page','p',{runId:'r',page:{version:1,index:0,products:[{...p(),balance}]}})).status,200);
  assert.equal((await req('/v1/catalog/commit','p',{runId:'r',pageCount:1,productCount:1,finishedAt:new Date().toISOString()})).status,200);
  assert.equal((await (await req('/v1/catalog','r')).json()).products.length,1);
  assert.equal((await req('/v1/catalog','b')).status,503);
  const balancePath = '/v1/balance?id=' + p().id;
  assert.deepEqual((await (await req(balancePath,'r')).json()).balance, balance);
  assert.equal((await req(balancePath,'b')).status,503);
  assert.equal((await req(balancePath,'p')).status,403);
  assert.equal((await req(balancePath,'c')).status,403);
  const internalPath = '/internal/balances?connectionId=' + connectionId + '&id=' + p().id;
  assert.equal((await req(internalPath,'r')).status,401);
  const internal = await fetch(url + internalPath, { headers: { Authorization: 'Bearer ' + pairingSecret } });
  const internalData = await internal.json();
  assert.deepEqual(internalData.balances[0].balance, balance);
  assert.deepEqual(internalData.catalog, { total: 1, products: [p()] });
  const catalogOnly = await fetch(url + internalPath.split('&')[0], { headers: { Authorization: 'Bearer ' + pairingSecret } });
  const catalogOnlyData = await catalogOnly.json();
  assert.deepEqual(catalogOnlyData.catalog, internalData.catalog);
  assert.equal(catalogOnlyData.stockAvailable, true);
  assert.deepEqual(catalogOnlyData.balances[0].balance, balance);
  assert.equal((await req('/v1/chat','c',{question:'x'})).status,503);
 }finally{await new Promise(r=>server.close(r));}
}));


test('WMS enrichment preserves cells, containers and quantities for repeated product placements',async()=>{
 const {enrichPlacements,readCatalog}=await import('./warehouse-client.mjs');
 const placements=[{id:'x',oneCId:p().id,quantity:1,cell:'A1'},{id:'y',oneCId:p().id,quantity:2,cell:'A2'}];
 const result=enrichPlacements(placements,{source:{runId:'r'},products:[p()]});
 assert.deepEqual(result.map(({oneC,oneCSource,...rest})=>rest),placements);
 assert.equal(result[0].oneC.id,result[1].oneC.id);assert.equal(placements[0].oneC,undefined);
 await assert.rejects(readCatalog({endpoint:'http://localhost/api/onec-readonly/v1/catalog',token:'x'.repeat(32)}),/https/);
 let calls=0;
 await assert.rejects(readCatalog({endpoint:'https://example.test/api/onec-readonly/v1/catalog',token:'x'.repeat(32),fetchImpl:async()=>({ok:true,json:async()=> ++calls===1?{source:{runId:'a',connectionId:'c'},products:Array.from({length:500},(_,i)=>p(i+1)),nextOffset:500}:{source:{runId:'b',connectionId:'c'},products:[p(501)],nextOffset:null}})}),/catalog_changed/);
});

test('DeepSeek uses fixed official endpoint without OpenRouter parameters',async()=>{
 let n=0;
 const result=await answer({snapshot:null,question:'Привет',config:{enabled:true,disclosureApproved:true,provider:'deepseek',apiKey:'test',model:'deepseek-flash'},fetchImpl:async(url,opts)=>{
  assert.equal(url,'https://api.deepseek.com/chat/completions');
  const body=JSON.parse(opts.body);assert.equal(body.provider,undefined);assert.deepEqual(body.thinking,{type:'disabled'});
  return {ok:true,json:async()=>({choices:[{message:++n===1?{tool_calls:[{id:'s',type:'function',function:{name:'get_status',arguments:'{}'}}]}:{content:'Здравствуйте! Каталог пока не подключён.'}}]})};
 }});assert.match(result.answer,/Здравствуйте/);
});

test('rich text escapes active content; charts use catalogue counts only',async()=>{
 const {richText,chartHTML}=await import('./presentation.mjs');
 assert.match(richText('**Товар**\n<script>alert(1)</script>'),/<strong>Товар<\/strong>/);
 assert.equal(richText('<img src=x onerror=alert(1)>').includes('<img'),false);
 assert.match(richText('| Товар | Код |\n| --- | --- |\n| Гайка | 1 |'),/<table>/);
 const chart=toolsFor({products:[{...p(),unit:null}],receivedAt:start()})('get_catalog_chart').chart;
 assert.equal(chart.values[1].value,1);assert.match(chartHTML(chart),/не остатки/);
});
test('real SSE deltas are delivered before completion',async()=>{
 const enc=new TextEncoder(),deltas=[];let n=0;
 const fetchImpl=async()=>{
  const pieces=++n===1?[
   {tool_calls:[{index:0,id:'s',type:'function',function:{name:'get_status',arguments:'{}'}}]}
  ]:[{content:'Привет'},{content:'!'}];
  const bytes=enc.encode(pieces.map(delta=>'data: '+JSON.stringify({choices:[{delta}]})+'\n\n').join('')+'data: [DONE]\n\n');
  return {ok:true,body:new ReadableStream({start(c){c.enqueue(bytes.slice(0,25));c.enqueue(bytes.slice(25));c.close();}})};
 };
 const r=await answer({snapshot:null,question:'Привет',config:{enabled:true,disclosureApproved:true,apiKey:'test',model:'test'},fetchImpl,onDelta:t=>deltas.push(t)});
 assert.deepEqual(deltas,['Привет','Привет!']);assert.equal(r.answer,'Привет!');assert.match(r.html,/<p>/);
});
test('stream jobs isolate tokens and support incremental polling',()=>temp(async directory=>{
 const tokens=['c'.repeat(32),'d'.repeat(32)];let n=0;
 const fetchImpl=async()=>({ok:true,body:new ReadableStream({start(c){const delta=++n===1?{tool_calls:[{index:0,id:'s',type:'function',function:{name:'get_status',arguments:'{}'}}]}:{content:'Ответ'};c.enqueue(new TextEncoder().encode('data: '+JSON.stringify({choices:[{delta}]})+'\n\ndata: [DONE]\n\n'));c.close();}})});
 const {server}=createGateway({directory,scopes:tokens.map(token=>({token,connectionId:'a',role:'chat'})),ai:{enabled:true,disclosureApproved:true,apiKey:'test',model:'test'},fetchImpl});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const request=async(path,body,token=tokens[0])=>fetch('http://127.0.0.1:'+server.address().port+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
 try{
  const job=await(await request('/v1/chat/start',{question:'Привет',history:[]})).json();assert.ok(job.jobId);
  assert.equal((await request('/v1/chat/poll',{jobId:job.jobId},tokens[1])).status,404);
  const result=await(await request('/v1/chat/poll',{jobId:job.jobId})).json();assert.equal(result.state,'complete');assert.equal(result.text,'Ответ');assert.match(result.html,/<p>/);
 }finally{await new Promise(r=>server.close(r));}
}));

test('published balances preserve zero and leave missing or stale balances unknown', () => temp(async dir => {
  const store = new Store(dir);
  const balance = { warehouseId: p(3).id, warehouseName: 'Основной', unitId: p(4).id, unitName: 'шт.', quantity: 0 };
  await store.begin('company', 'balances', start());
  await assert.rejects(store.put('company', 'balances', {
    version: 1, index: 0, products: [{ ...p(), balance: { ...balance, quantity: '' } }],
  }), /invalid_balance/);
  await store.put('company', 'balances', {
    version: 1, index: 0, products: [{ ...p(), balance }, p(2)],
  });
  await store.commit('company', 'balances', { pageCount: 1, productCount: 2, finishedAt: new Date().toISOString() });
  const snapshot = await store.catalog('company');
  const tool = toolsFor(snapshot);
  assert.equal(tool('get_status').stockAvailable, true);
  assert.deepEqual(tool('get_balances', { id: p().id }).balance, balance);
  assert.equal(tool('get_balances', { id: p(2).id }).available, false);
  assert.equal(tool('get_product', { id: p().id }).product.balance, undefined);
  assert.equal(toolsFor(snapshot, Date.now() + 3_600_001)('get_balances', { id: p().id }).available, false);
}));
