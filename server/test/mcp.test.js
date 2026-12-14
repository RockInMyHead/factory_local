import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import express from 'express';
import { installMcp } from '../src/mcpRoutes.js';
import { initWarehouseSchema, saveWarehouseState } from '../src/warehouse.js';
import { openAuditDatabase } from '../src/audit.js';
import { authenticateMcp, createConnection, issueToken, hashSecret, pkceChallenge, validRedirect } from '../src/mcpAccess.js';

async function fixture(t) {
  const db = new Database(':memory:');
  const auditDb = openAuditDatabase(':memory:');
  db.exec(`CREATE TABLE companies(id INTEGER PRIMARY KEY,name TEXT);
    INSERT INTO companies VALUES(1,'A'),(2,'B');
    CREATE TABLE users(id INTEGER PRIMARY KEY,company_id INTEGER,role TEXT,permissions TEXT);
    INSERT INTO users VALUES(11,1,'director','[]'),(22,2,'director','[]'),(33,1,'employee','["view_warehouse"]');`);
  initWarehouseSchema(db);
  for (const company of [1,2]) saveWarehouseState(db,company,{
    shelves:[],pallets:[],boxes:[],floorZones:[],items:[{id:'shared-id',name:`Resistor ${company}`,description:'stock',quantity:10,color:'#ffffff',layer:0,position:0,sizeW:.01,sizeD:.01,sizeH:.01}],
  });
  const app = express(); app.use(express.json()); app.use(express.urlencoded({extended:false}));
  const server = app.listen(0,'127.0.0.1');
  await new Promise(resolve => server.once('listening',resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const authMiddleware = (req,res,next) => {
    const user = db.prepare('SELECT * FROM users WHERE id=?').get(Number(req.headers['x-test-user']));
    if (!user) return res.status(401).end();
    req.user = {...user,sub:user.id,companyId:user.company_id}; next();
  };
  installMcp(app,{db,auditDb,authMiddleware,publicUrl:origin});
  t.after(async () => { await new Promise(resolve => server.close(resolve)); db.close();auditDb.close(); });
  async function request(path,body,headers={},method='POST') {
    const response = await fetch(origin+path,{method,headers:{'Content-Type':'application/json',...headers},...(body!==undefined?{body:JSON.stringify(body)}:{})});
    const data = await response.json().catch(()=>null); return {status:response.status,data,headers:response.headers};
  }
  return {db,origin,request};
}

test('MCP authorization is tenant-bound, hashed, revocable and follows current user permissions',async t=>{
  const {db}=await fixture(t);
  const user=db.prepare('SELECT * FROM users WHERE id=11').get();
  const c=createConnection(db,user,{name:'test',scopes:'warehouse:read'});
  const token=issueToken(db,c.id,'access',60000);
  assert.notEqual(db.prepare('SELECT hash FROM mcp_tokens').get().hash,token);
  assert.equal(authenticateMcp(db,token).grant.company_id,1);
  db.prepare('UPDATE users SET company_id=2 WHERE id=11').run();
  assert.equal(authenticateMcp(db,token),null);
  db.prepare('UPDATE users SET company_id=1 WHERE id=11').run();
  db.prepare('UPDATE mcp_connections SET revoked=1 WHERE id=?').run(c.id);
  assert.equal(authenticateMcp(db,token),null);
  assert.equal(validRedirect('https://client.example/callback'),true);
  assert.equal(validRedirect('http://evil.example/callback'),false);
  assert.equal(validRedirect('https://client.example/callback#fragment'),false);
});

test('OAuth PKCE, consent ownership, single-use code, refresh rotation and revocation',async t=>{
  const {db,origin,request}=await fixture(t);
  const metadata = await request('/.well-known/oauth-protected-resource/api/mcp',undefined,{},'GET');
  assert.equal(metadata.data.resource,origin+'/api/mcp');
  const discovery = await request('/.well-known/oauth-authorization-server/api/mcp/oauth',undefined,{},'GET');
  assert.ok(discovery.data.code_challenge_methods_supported.includes('S256'));
  assert.equal((await request('/api/mcp/oauth/register',{redirect_uris:['http://evil.example/callback']})).status,400);
  const reg=await request('/api/mcp/oauth/register',{client_name:'Claude test',redirect_uris:['https://client.example/callback']});
  assert.equal(reg.status,201);
  const verifier='a'.repeat(43);
  const data={client_id:reg.data.client_id,redirect_uri:'https://client.example/callback',response_type:'code',code_challenge:pkceChallenge(verifier),code_challenge_method:'S256',state:'test-state',scope:'warehouse:read',resource:origin+'/api/mcp'};
  assert.equal((await request('/api/ai-connections/consent-preview',{...data,resource:'https://other.example/mcp'},{'x-test-user':'11'})).status,400);
  const preview=await request('/api/ai-connections/consent-preview',data,{'x-test-user':'11'});
  assert.equal(preview.status,200);
  assert.equal((await request('/api/ai-connections/consent',{ticket:preview.data.ticket,allow:true},{'x-test-user':'22'})).status,400);
  const consent=await request('/api/ai-connections/consent',{ticket:preview.data.ticket,allow:true},{'x-test-user':'11'});
  const callback=new URL(consent.data.redirect);
  assert.equal(callback.searchParams.get('state'),'test-state');
  const exchange={grant_type:'authorization_code',client_id:data.client_id,code:callback.searchParams.get('code'),redirect_uri:data.redirect_uri,resource:data.resource,code_verifier:verifier};
  assert.equal((await request('/api/mcp/oauth/token',{...exchange,code_verifier:'b'.repeat(43)})).status,400);
  const pair=await request('/api/mcp/oauth/token',exchange);
  assert.equal(pair.status,200);
  assert.equal((await request('/api/mcp/oauth/token',exchange)).status,400);
  assert.equal(authenticateMcp(db,pair.data.access_token).grant.company_id,1);
  const refresh={grant_type:'refresh_token',client_id:data.client_id,resource:data.resource,refresh_token:pair.data.refresh_token};
  const rotated=await request('/api/mcp/oauth/token',refresh);
  assert.equal(rotated.status,200);
  assert.equal((await request('/api/mcp/oauth/token',refresh)).status,400);
  assert.equal(authenticateMcp(db,rotated.data.access_token),null);
});

test('Real MCP transport tools only expose the authorized company, reject writes and restrict movement history',async t=>{
  const {db,request}=await fixture(t);
  const c=createConnection(db,db.prepare('SELECT * FROM users WHERE id=11').get(),{name:'OpenClaw',scopes:'warehouse:read'});
  const token=issueToken(db,c.id,'access',60000);
  const headers={Authorization:`Bearer ${token}`,Accept:'application/json, text/event-stream','MCP-Protocol-Version':'2025-11-25'};
  let id=1;
  const rpc=(method,params={})=>request('/api/mcp',{jsonrpc:'2.0',id:id++,method,params},headers);
  const init=await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'test',version:'1'}});
  assert.equal(init.status,200);
  const list=await rpc('tools/list');
  assert.equal(list.data.result.tools.length,5);
  assert.ok(list.data.result.tools.every(tool=>tool.annotations.readOnlyHint));
  const fetch=await rpc('tools/call',{name:'fetch',arguments:{id:'shared-id'}});
  assert.equal(fetch.data.result.structuredContent.item.name,'Resistor 1');
  assert.ok(!JSON.stringify(fetch.data).includes('Resistor 2'));
  const search=await rpc('tools/call',{name:'search',arguments:{query:'Resistor'}});
  assert.equal(search.data.result.structuredContent.results.length,1);
  const movements=await rpc('tools/call',{name:'warehouse_movements',arguments:{}});
  assert.equal(movements.data.result.isError,true);
  const write=await rpc('tools/call',{name:'delete_item',arguments:{id:'shared-id'}});
  assert.ok(write.data.error||write.data.result?.isError);
  const missingAuth = await request('/api/mcp',{jsonrpc:'2.0',id:7,method:'tools/list'});
  assert.equal(missingAuth.status,401);
  assert.match(missingAuth.headers.get('www-authenticate'),/resource_metadata=/);
  assert.equal((await request('/api/mcp',{jsonrpc:'2.0',id:8,method:'tools/list'},{...headers,Origin:'https://evil.example'})).status,403);
  assert.ok(db.prepare('SELECT COUNT(*) n FROM mcp_calls').get().n>=2);
  const connections=await request('/api/ai-connections',undefined,{'x-test-user':'22'},'GET');
  assert.equal(connections.data.connections.length,0);
  await request(`/api/ai-connections/${c.id}`,undefined,{'x-test-user':'22'},'DELETE');
  assert.ok(authenticateMcp(db,token));
  await request(`/api/ai-connections/${c.id}`,undefined,{'x-test-user':'11'},'DELETE');
  assert.equal((await rpc('tools/list')).status,401);
});

test('Employees cannot self-grant movement access and connection expiry is enforced',async t=>{
  const {db,request}=await fixture(t);
  assert.equal((await request('/api/ai-connections/keys',{name:'Hermes',scopes:'warehouse:read movements:read'},{'x-test-user':'33'})).status,400);
  const key=await request('/api/ai-connections/keys',{name:'Hermes',scopes:'warehouse:read'},{'x-test-user':'33'});
  assert.equal(key.status,201);
  db.prepare('UPDATE mcp_tokens SET expires_at=0 WHERE hash=?').run(hashSecret(key.data.token));
  assert.equal(authenticateMcp(db,key.data.token),null);
});
