// Read-only consumer. Never imports physical quantities or overwrites WMS layout.
export async function readCatalog({endpoint,token,fetchImpl=fetch}) {
 const url=new URL(endpoint);
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!='/api/onec-readonly/v1/catalog')throw Error('https_catalog_endpoint_required');
 if(typeof token!=='string'||token.length<32)throw Error('reader_token_required');
 let offset=0,source=null,products=[],seen=new Set();
 do {
  const request=new URL(url);request.searchParams.set('offset',String(offset));
  const res=await fetchImpl(request,{headers:{Authorization:`Bearer ${token}`},redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!res.ok)throw Error('catalog_http_'+res.status);
  const data=await res.json();
  if(!data.source||!Array.isArray(data.products)||data.products.length>500||typeof data.source.runId!=='string')throw Error('invalid_catalog_response');
  if(source && (source.runId!==data.source.runId||source.connectionId!==data.source.connectionId))throw Error('catalog_changed_retry');
  source=data.source;
  for(const p of data.products){if(!p?.id||seen.has(p.id))throw Error('duplicate_product');seen.add(p.id);products.push(p);}
  if(data.nextOffset!==null && (!Number.isSafeInteger(data.nextOffset)||data.nextOffset!==offset+500||data.products.length!==500))throw Error('invalid_cursor');
  offset=data.nextOffset;
 }while(offset!==null);
 return {source,products};
}
export function enrichPlacements(placements,catalog) {
 const products=new Map(catalog.products.map(p=>[p.id.toLowerCase(),p]));
 return placements.map(item=>({...item,oneC:products.get(String(item.oneCId||'').toLowerCase())??null,oneCSource:catalog.source}));
}
