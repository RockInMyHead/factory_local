import { createServer } from 'node:http';
import { createHash, timingSafeEqual, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Store } from './store.mjs';
import { toolsFor } from './model.mjs';
import { present } from './presentation.mjs';
import { answer } from './ai.mjs';
const equal=(a,b)=>timingSafeEqual(createHash('sha256').update(a).digest(),createHash('sha256').update(b).digest());
export function createGateway({directory,scopes,ai={enabled:false},fetchImpl=fetch,resolveScope,pairingSecret}) {
 if(!Array.isArray(scopes)||(!scopes.length&&!resolveScope)||scopes.some(s=>!s.connectionId||!s.token||s.token.length<32||!['publisher','reader','chat'].includes(s.role)))throw Error('invalid_scopes');
 if(new Set(scopes.map(s=>s.token)).size!==scopes.length)throw Error('duplicate_token');
 const store=new Store(directory),busy=new Set(),rates=new Map(),jobs=new Map();
 const server=createServer(async(req,res)=>{
   const send=(code,body)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(body));};
   const authorization = req.headers.authorization || '';
   const requestUrl = new URL(req.url, 'http://localhost');
   if (requestUrl.pathname === '/internal/balances') {
     req.resume();
     if (!pairingSecret || pairingSecret.length < 32 || !equal(authorization, `Bearer ${pairingSecret}`)) {
       return send(401, { error: 'unauthorized' });
     }
     if (req.method !== 'GET') return send(405, { error: 'method_not_allowed' });
     const connectionId = requestUrl.searchParams.get('connectionId');
     const ids = requestUrl.searchParams.getAll('id');
     const fullCatalog = requestUrl.searchParams.get('catalog') === 'all';
     if (!connectionId || !/^[a-f0-9-]{36}$/.test(connectionId) || ids.length > 80) {
       return send(400, { error: 'invalid_request' });
     }
     try {
       const snapshot = await store.catalog(connectionId);
       const read = toolsFor(snapshot);
       const status = read('get_status');
       const balanceIds = ids.length
         ? ids
         : (snapshot?.products || []).filter((product) => product?.balance).slice(0, 100).map((product) => product.id);
       const balances = fullCatalog
         ? (snapshot?.products || []).filter(product => product.balance).map(({ id, name, balance }) => ({ id, name, balance }))
         : status.stockAvailable
           ? balanceIds.map(id => read('get_balances', { id })).filter(row => row.available)
           : [];
       // Для складского чата отдаём больше карточек, чем обычный tool limit=20.
       const products = snapshot
         ? (fullCatalog ? snapshot.products : snapshot.products.slice(0, 100)).map(({ id, code, name, article, unit, barcodes }) => ({ id, code, name, article, ...(unit ? { unit } : {}), ...(barcodes ? { barcodes } : {}) }))
         : [];
       return send(200, {
         source: { receivedAt: status.source.receivedAt, stale: status.source.stale },
         stockAvailable: Boolean(status.stockAvailable),
         catalog: snapshot ? { total: snapshot.products.length, products } : null,
         balances: balances.map(({ id, name, balance }) => ({ id, name, balance })),
       });
     } catch {
       return send(503, { error: 'balances_unavailable' });
     }
   }
   let scope = scopes.find(s => equal(authorization, `Bearer ${s.token}`));
   if (!scope && resolveScope && /^Bearer [a-f0-9]{64}$/.test(authorization)) {
     const token = authorization.slice(7);
     try {
       const resolved = await resolveScope(token);
       if (resolved && ['publisher', 'chat'].includes(resolved.role) && typeof resolved.connectionId === 'string') {
         scope = { ...resolved, token };
       }
     } catch {
       req.resume();
       send(503, { error: 'pairing_unavailable' });
       return;
     }
   }
   if(!scope){req.resume();send(401,{error:'unauthorized'});return;}
   // Fixed windows keyed only by configured credentials: bounded memory, no token/body logging.
   const key=scope.token;const minute=Math.floor(Date.now()/60000);const rate=rates.get(key);
   if (rates.size >= 500) for (const [token, entry] of rates) if (entry.minute < minute) rates.delete(token);
   const count=rate?.minute===minute?rate.count+1:1;rates.set(key,{minute,count});
   if(count>120){req.resume();send(429,{error:'rate_limit'});return;}
   const url=requestUrl;
   try{
     const allowed=scope.role==='publisher'?['/v1/catalog/begin','/v1/catalog/page','/v1/catalog/commit']:scope.role==='chat'?['/v1/chat','/v1/chat/start','/v1/chat/poll','/v1/chat/cancel','/v1/status']:['/v1/catalog','/v1/status','/v1/product','/v1/balance'];
     if(!allowed.includes(url.pathname)){req.resume();send(403,{error:'route_not_allowed'});return;}
     if(req.method==='GET' && ['/v1/catalog','/v1/status','/v1/product','/v1/balance'].includes(url.pathname)){
       const catalog=await store.catalog(scope.connectionId);
       if(url.pathname==='/v1/status'){send(200,toolsFor(catalog)('get_status'));return;}
       if(!catalog){send(503,{error:'no_catalog'});return;}
       if (url.pathname === '/v1/balance') {
         const id = url.searchParams.get('id');
         send(200, toolsFor(catalog)('get_balances', { id }));
         return;
       }
       if(url.pathname==='/v1/product'){send(200,toolsFor(catalog)('get_product',{id:url.searchParams.get('id')}));return;}
       const offset=Number(url.searchParams.get('offset')||0);
       if(!Number.isSafeInteger(offset)||offset<0)throw Error('invalid_offset');
       send(200,{...toolsFor(catalog)('get_status'),products:catalog.products.slice(offset,offset+500),nextOffset:offset+500<catalog.products.length?offset+500:null});return;
     }
     if(req.method!=='POST'){req.resume();send(405,{error:'method_not_allowed'});return;}
     if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')){req.resume();send(415,{error:'json_required'});return;}
     const chunks=[];let size=0;
     for await(const chunk of req){size+=chunk.length;if(size>1024*1024){send(413,{error:'too_large'});return;}chunks.push(chunk);}
     const raw=JSON.parse(Buffer.concat(chunks).toString('utf8'));
     if(url.pathname==='/v1/catalog/begin'){send(200,await store.begin(scope.connectionId,raw.runId,raw.startedAt));return;}
     if(url.pathname==='/v1/catalog/page'){send(200,await store.put(scope.connectionId,raw.runId,raw.page));return;}
     if(url.pathname==='/v1/catalog/commit'){send(200,await store.commit(scope.connectionId,raw.runId,raw));return;}
     if(url.pathname==='/v1/chat/poll'||url.pathname==='/v1/chat/cancel'){
       const job=jobs.get(raw.jobId);
       if(!job||job.owner!==scope.token){send(404,{error:'job_not_found'});return;}
       if(url.pathname.endsWith('/cancel')){job.controller.abort();job.state='cancelled';}
       send(200,{jobId:raw.jobId,state:job.state,text:job.text,html:job.result?.html ?? present(job.text),error:job.error||null});return;
     }
     if(!ai.enabled||!ai.disclosureApproved){send(503,{error:'ai_not_enabled'});return;}
     if(busy.has(scope.connectionId)){send(429,{error:'chat_busy'});return;}
     if(url.pathname==='/v1/chat/start'){
       for(const [id,j] of jobs)if(Date.now()-j.created>600000&&j.state!=='running')jobs.delete(id);
       if(jobs.size>=100){send(429,{error:'job_limit'});return;}
       const jobId=randomUUID(),controller=new AbortController();
       const job={owner:scope.token,created:Date.now(),controller,state:'running',text:''};jobs.set(jobId,job);
       busy.add(scope.connectionId);
       const timer=setTimeout(()=>controller.abort(),60000);
       (async()=>{try{
         job.result=await answer({snapshot:await store.catalog(scope.connectionId),question:raw.question,history:raw.history,config:ai,fetchImpl,signal:controller.signal,onDelta:text=>{if(job.state==='running')job.text=text;}});
         if(job.state==='running'){job.text=job.result.answer;job.state='complete';}
       }catch{if(job.state==='running'){job.state='error';job.error='Не удалось получить ответ. Повторите сообщение.';}}
       finally{clearTimeout(timer);busy.delete(scope.connectionId);}})();
       send(200,{jobId,state:'running'});return;
     }
     busy.add(scope.connectionId);
     try{send(200,await answer({snapshot:await store.catalog(scope.connectionId),question:raw.question,history:raw.history,config:ai,fetchImpl,signal:AbortSignal.timeout(60000)}));}
     finally{busy.delete(scope.connectionId);}
   }catch(error){
     const code=String(error.message);
     // Never expose filenames, tokens, provider bodies or stack traces.
     const known=/^(invalid_|duplicate_|unknown_|page_|run_|out_of_order|older_run|incomplete_run|empty_or_incomplete_catalog|tool_|ai_|no_catalog)/.test(code);
     send(error instanceof SyntaxError?400:known?422:500,{error:known?code:'request_failed'});
   }
 });
 server.requestTimeout=65000;server.headersTimeout=10000;
 return {server,store};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const config=JSON.parse(await readFile(resolve(process.argv[2]||'gateway.local.json'),'utf8'));
 const scopes=(config.scopes ?? []).map(s=>({...s,token:process.env[s.tokenEnv]}));
 const pairingSecret = process.env.OF_1C_PAIRING_SECRET;
 const resolveScope = pairingSecret && config.pairingResolveUrl ? async (token) => {
   const response = await fetch(config.pairingResolveUrl, {
     method: 'POST',
     headers: { Authorization: `Bearer ${pairingSecret}`, 'Content-Type': 'application/json' },
     body: JSON.stringify({ token }),
     redirect: 'error',
     signal: AbortSignal.timeout(5000),
   });
   if (response.status === 404) return null;
   if (!response.ok) throw Error('pairing_unavailable');
   return response.json();
 } : undefined;
 const {server}=createGateway({directory:resolve(config.directory),scopes,resolveScope,pairingSecret,ai:{...config.ai,apiKey:process.env[config.ai?.apiKeyEnv||'OPENROUTER_API_KEY']}});
 server.listen(config.port||3136,'127.0.0.1',()=>console.log('Open Factory read-only gateway listening on loopback'));
}
