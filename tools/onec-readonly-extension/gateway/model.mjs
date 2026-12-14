import { createHash } from 'node:crypto';
export const hash = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');
export const guid = x => typeof x === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
export const fail = code => { throw new Error(code); };
const str = (x, max=500, empty=true) => typeof x === 'string' && x.length<=max && (empty || x.trim()) ? x : fail('invalid_text');
function balance(raw) {
  if (raw == null) return null;
  if (!guid(raw.warehouseId) || !guid(raw.unitId) || !Number.isFinite(raw.quantity)) {
    fail('invalid_balance');
  }
  return {
    warehouseId: raw.warehouseId.toLowerCase(),
    warehouseName: str(raw.warehouseName, 500, false),
    unitId: raw.unitId.toLowerCase(),
    unitName: str(raw.unitName, 100, false),
    quantity: raw.quantity,
  };
}
export function product(p) {
  if (!p || !guid(p.id)) fail('invalid_product_id');
  return { id:p.id.toLowerCase(), code:str(p.code), name:str(p.name,500,false), article:str(p.article),
    ...(p.balance == null ? {} : { balance: balance(p.balance) }),
    unit:p.unit == null ? null : {id:guid(p.unit.id) ? p.unit.id.toLowerCase() : fail('invalid_unit'),label:str(p.unit.label,100,false)},
    barcodes:p.barcodes == null ? null : Array.isArray(p.barcodes) && p.barcodes.length<=100 ? p.barcodes.map(b=>str(b,200,false)) : fail('invalid_barcodes') };
}
export function page(raw) {
  if (!raw || raw.version!==1 || !Number.isSafeInteger(raw.index) || raw.index<0 || !Array.isArray(raw.products) || raw.products.length>500) fail('invalid_page');
  const products=raw.products.map(product);
  if (new Set(products.map(p=>p.id)).size!==products.length) fail('duplicate_id');
  return {version:1,index:raw.index,products};
}
const catalogProduct = ({ balance, ...product }) => product;

export function toolsFor(snapshot, now=Date.now()) {
  const receivedAt = Date.parse(snapshot?.receivedAt);
  const source={runId:snapshot?.runId ?? null, connectionId:snapshot?.connectionId ?? null, receivedAt:snapshot?.receivedAt ?? null,
    startedAt:snapshot?.startedAt ?? null, finishedAt:snapshot?.finishedAt ?? null,
    stale:!Number.isFinite(receivedAt) || now-receivedAt>3600000, consistency:'paged-read-not-transaction-snapshot'};
  return (name,args={})=>{
    if (!args || typeof args!=='object' || Array.isArray(args)) fail('invalid_arguments');
    if (!['get_status','list_products','search_products','get_product','get_balances','get_catalog_chart'].includes(name)) fail('tool_not_allowed');
    if (name==='get_status') return {source,available:!!snapshot,count:snapshot?.products.length ?? null,stockAvailable:!source.stale && Boolean(snapshot?.products.some(p => p.balance))};
    if (!snapshot) fail('no_catalog');
    if (name==='list_products') {
      const { offset=0, limit=20 } = args;
      if (Object.keys(args).some(k=>!['offset','limit'].includes(k)) ||
          !Number.isSafeInteger(offset) || offset<0 ||
          !Number.isSafeInteger(limit) || limit<1 || limit>20) fail('invalid_arguments');
      const total = snapshot.products.length;
      const products = snapshot.products.slice(offset, offset+limit)
        .map(({ id, code, name, article }) => ({ id, code, name, article }));
      const nextOffset = offset+products.length;
      return {source,total,offset,products,nextOffset:nextOffset<total ? nextOffset : null};
    }
    if(name==='get_catalog_chart') {
      if(Object.keys(args).length)fail('invalid_arguments');
      const known=snapshot.products.filter(p=>p.unit?.label).length;
      return {source,chart:{title:'Единицы измерения в каталоге',values:[{label:'Указаны',value:known},{label:'Не указаны',value:snapshot.products.length-known}],note:'Количество карточек товаров. Это не остатки на складе.'}};
    }
    if (name === 'get_balances') {
      if (Object.keys(args).some(key => key !== 'id') || (args.id !== undefined && !guid(args.id))) {
        fail('invalid_arguments');
      }
      if (!args.id || source.stale) {
        return { source, available: false, reason: source.stale ? 'stale_snapshot' : 'product_id_required' };
      }
      const product = snapshot.products.find(p => p.id === args.id.toLowerCase());
      return product?.balance
        ? { source, available: true, id: product.id, name: product.name, balance: product.balance }
        : { source, available: false, reason: 'balance_not_received' };
    }
    if (name==='get_product') {
      if (Object.keys(args).some(k=>k!=='id') || !guid(args.id)) fail('invalid_arguments');
      const product = snapshot.products.find(p => p.id === args.id.toLowerCase());
      return { source, product: product ? catalogProduct(product) : null };
    }
    if (Object.keys(args).some(k=>!['query','limit'].includes(k)) || typeof args.query!=='string' || args.query.length>200 ||
      (args.limit!==undefined && (!Number.isInteger(args.limit)||args.limit<1||args.limit>20))) fail('invalid_arguments');
    const q=args.query.toLowerCase();
    const found=snapshot.products.filter(p=>[p.id,p.name,p.code,p.article,...(p.barcodes||[])].some(v=>v.toLowerCase().includes(q)));
    return {source,total:found.length,products:found.slice(0,args.limit ?? 10).map(catalogProduct)};
  };
}
