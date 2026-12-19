// The desktop stays loopback-only. Expose only the terminal operations on the LAN.
import {createServer} from 'node:https';
import {readFileSync} from 'node:fs';
const local = file => readFileSync(new URL('.local/' + file, import.meta.url), 'utf8').trim();
const attempts = new Map();
setInterval(() => attempts.clear(), 60000).unref();

export function createGateway(tls={cert:local('server.pem'), key:local('server.key')},
  {host='127.0.0.1',port=3101}={}){
  // Use the configured listener only. Never take the upstream from an HTTP Host header.
  const target=host==='0.0.0.0'?'127.0.0.1':host==='::'?'::1':host;
  const origin='http://'+(target.includes(':')?'['+target+']':target)+':'+port;
async function upstream(path, auth, body) {
  const response = await fetch(origin + '/api/' + path, {
    method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(path==='terminal/sync' && body?.packets?.some?.(p=>p?.kind==='print_label') ? 45000 : 9000),
    headers: {'Content-Type':'application/json', Authorization:auth},
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || 'Ошибка склада'), {status:response.status});
  return data;
}

async function catalog(auth, query) {
  const state = await upstream('warehouse/state', auth);
  const results = [];
  const q = query.toLowerCase();
  for (const [type, list] of [['shelf',state.shelves],['zone',state.floorZones],['pallet',state.pallets],['box',state.boxes],['item',state.items]]) {
    for (const row of list || []) {
      const {id,name,quantity,oneCId} = row;
      if ([id,name,oneCId].some(x => x && String(x).toLowerCase().includes(q))) {
        results.push({id,name:name || id,type,quantity,exact:[id,name,oneCId].some(x => x && String(x).toLowerCase() === q)});
      }
    }
  }
  results.sort((a,b) => Number(b.exact)-Number(a.exact));
  return {results:results.slice(0,60), count:results.length};
}

return createServer({...tls,minVersion:'TLSv1.2'},async (req,res) => {
  function reply(status,data) {
    res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
    res.end(JSON.stringify(data));
  }
  try {
    if (req.method !== 'POST' || !['/printers','/labels','/login','/catalog','/card','/sync','/logout','/ping'].includes(req.url)
        || !req.headers['content-type']?.startsWith('application/json')) return reply(404,{});
    const address = req.socket.remoteAddress;
    if (req.url === '/login') {
      attempts.set(address,1+(attempts.get(address)||0));
      if (attempts.get(address)>12) return reply(429,{error:'Повторите вход через минуту'});
    }
    const chunks=[];
    let length=0;
    for await (const chunk of req) {
      if ((length+=chunk.length)>65536) return reply(413,{error:'Слишком длинный код'});
      chunks.push(chunk);
    }
    let body;
    try { body=JSON.parse(Buffer.concat(chunks).toString()); } catch {return reply(400,{});}
    if (!body || typeof body!=='object') return reply(400,{});
    if(req.url==='/ping') {
      await upstream('health','');
      return reply(200,{terminal:2});
    }
    if (req.url === '/login') {
      const {token,user}=await upstream('auth/login','',{login:String(body.login||''),password:String(body.password||'')});
      if(!user.companyId || !user.permissions?.includes('view_warehouse')) return reply(403,{error:'Нет доступа к складу'});
      return reply(200,{token,owner:user.companyId+':'+user.id,company:user.companyName,editable:user.permissions?.includes('edit_warehouse')});
    }
    const auth = req.headers.authorization;
    if (!auth?.startsWith('Bearer ')) return reply(401,{error:'Войдите в склад'});
    if (req.url==='/printers') return reply(200,await upstream('terminal/printers',auth));
    if (req.url==='/labels') return reply(200,await upstream('terminal/labels',auth,{query:body.query}));
    if (req.url==='/sync') return reply(200,await upstream('terminal/sync',auth,body));
    if (req.url==='/logout') {await upstream('auth/logout',auth,{});return reply(200,{});}
    if (req.url==='/catalog') return reply(200,await catalog(auth,String(body.query||'').trim()));
    let code=String(body.code||'').trim(), suffix='';
    if (/^(https?:\/\/|\/?public\/item\/)/i.test(code)) {
      let url;
      try {url=new URL(code,'https://local/');code=decodeURIComponent(url.pathname.split('/public/item/')[1]||'');}
      catch {code='';}
      const company=url?.searchParams.get('companyId');
      if (company && !/^\d+$/.test(company)) return reply(400,{error:'Некорректный склад'});
      if (company) suffix='?companyId='+company;
    }
    if (!code || /^\.{1,2}$/.test(code)) return reply(400,{error:'Неверный код склада'});
    if(/^OFV-[A-F0-9]{32}$/.test(code))
      return reply(200,await upstream('warehouse/virtual-labels/scan/'+code,auth));
    const path='mobile/item/'+encodeURIComponent(code);
    const data=await upstream(path+suffix,auth);
    return reply(200,{item:data.item,type:data.objectType});
  } catch (e) {
    reply(e.status || 502,{error:e.status ? e.message : 'Сервер склада недоступен'});
  }
});
}
