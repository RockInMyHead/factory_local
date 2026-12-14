import {useCallback,useEffect,useRef,useState} from 'react';
import {toast} from 'sonner';
type Source={id:number;type:string;title:string;quantity:number;due_date:string;status:string;version:number;demand_id:number|null;product_name?:string};
type Preview={source:Source;quantity:number;available:number;token:string};
export function DemandSources({products,canEdit,requestJson,onChanged,onDemand}:{products:Array<{id?:number;name:string;status:string}>;canEdit:boolean;
 requestJson:<T>(url:string,options?:RequestInit)=>Promise<T>;onChanged:()=>Promise<void>;onDemand:(id:number)=>void}){
 const[sources,setSources]=useState<Source[]>([]),[preview,setPreview]=useState<Preview|null>(null);
 const[type,setType]=useState('forecast'),[productId,setProductId]=useState(''),[quantity,setQuantity]=useState(''),[dueDate,setDueDate]=useState('');
 const[title,setTitle]=useState(''),[notes,setNotes]=useState(''),[useHistory,setUseHistory]=useState(false),[historyDays,setHistoryDays]=useState('30'),[horizonDays,setHorizonDays]=useState('30');
 const[busy,setBusy]=useState(false);
 const pending=useRef<{signature:string;key:string}|null>(null);
 const load=useCallback(async()=>{const data=await requestJson<{state?:{sources:Source[]}}>('/api/production/demand-sources');setSources(data.state?.sources||[]);},[requestJson]);
 useEffect(()=>{void load().catch(e=>toast.error(e.message));},[load]);
 async function create(){
  const body={type,productId:Number(productId),quantity:Number(quantity),dueDate,title,notes,useHistory:useHistory&&type==='forecast',historyDays:Number(historyDays),horizonDays:Number(horizonDays)};
  const signature=JSON.stringify(body);if(pending.current?.signature!==signature)pending.current={signature,key:crypto.randomUUID()};
  setBusy(true);try{await requestJson('/api/production/demand-sources',{method:'POST',body:JSON.stringify({...body,requestKey:pending.current.key})});pending.current=null;await load();toast.success('Черновик источника создан');}catch(e){toast.error(e instanceof Error?e.message:'Не удалось создать источник');}finally{setBusy(false);}
 }
 async function inspect(source:Source){setBusy(true);try{const data=await requestJson<{state:Preview}>(`/api/production/demand-sources/${source.id}/preview`);setPreview(data.state);}catch(e){toast.error(e instanceof Error?e.message:'Не удалось рассчитать источник');}finally{setBusy(false);}}
 async function transition(source:Source,action:string){
  setBusy(true);try{await requestJson(`/api/production/demand-sources/${source.id}/${action}`,{method:'POST',body:JSON.stringify({version:source.version,token:preview?.token})});setPreview(null);await load();await onChanged();toast.success('Источник обновлён');}catch(e){toast.error(e instanceof Error?e.message:'Не удалось подтвердить источник');}finally{setBusy(false);}
 }
 const field='mt-1 w-full rounded-xl border border-slate-300 bg-white p-2 text-sm text-slate-950';
 return <section aria-label="Источники спроса" className="space-y-4 p-4 text-slate-950">
  <h2 className="text-2xl font-black">Прогнозы и пополнение склада</h2><p className="text-sm">Черновики становятся потребностями только после проверки и подтверждения. Пополнение рассчитывает дефицит до целевого свободного остатка; прогноз задаёт ожидаемый спрос.</p>
  {canEdit&&<div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
   <label className="text-xs">Тип источника<select className={field} value={type} disabled={busy} onChange={e=>setType(e.target.value)}><option value="forecast">Прогноз продаж</option><option value="stock_replenishment">Пополнение склада</option></select></label>
   <label className="text-xs">Изделие источника<select className={field} value={productId} disabled={busy} onChange={e=>setProductId(e.target.value)}><option value="">Выберите изделие</option>{products.filter(p=>p.status!=='archived').map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
   <label className="text-xs">{type==='forecast'?'Прогнозный объём':'Целевой свободный остаток'}<input className={field} value={quantity} disabled={busy||(useHistory&&type==='forecast')} type="number" min="0.001" step="0.001" onChange={e=>setQuantity(e.target.value)}/></label>
   <label className="text-xs">Срок источника<input className={field} type="date" value={dueDate} disabled={busy} onChange={e=>setDueDate(e.target.value)}/></label>
  </div>
  {type==='forecast'&&<div className="space-y-2"><label className="text-sm"><input type="checkbox" checked={useHistory} disabled={busy} onChange={e=>setUseHistory(e.target.checked)}/> Рассчитать по средней фактической отгрузке</label>{useHistory&&<div className="grid gap-2 sm:grid-cols-2"><label className="text-xs">Дней истории<input className={field} type="number" min="1" max="366" value={historyDays} onChange={e=>setHistoryDays(e.target.value)}/></label><label className="text-xs">Дней прогноза<input className={field} type="number" min="1" max="366" value={horizonDays} onChange={e=>setHorizonDays(e.target.value)}/></label></div>}</div>}
  <label className="block text-xs">Название источника<input className={field} maxLength={300} value={title} onChange={e=>setTitle(e.target.value)}/></label>
  <label className="block text-xs">Комментарий источника<textarea className={field} maxLength={2000} value={notes} onChange={e=>setNotes(e.target.value)}/></label>
  <button type="button" disabled={busy} onClick={()=>void create()} className="rounded-xl bg-blue-700 px-3 py-2 text-sm font-bold text-white">Сохранить черновик источника</button></div>}
  {preview&&<div className="space-y-2 rounded-xl border border-blue-200 bg-blue-50 p-4"><p className="font-bold">{preview.source.title}</p><p className="text-sm">Свободный остаток: {preview.available} · Будет создана потребность: {preview.quantity}</p><p className="text-xs">Для пополнения текущий остаток не вычитается повторно при MRP: подтверждение задаёт производство рассчитанного дефицита.</p>
    {canEdit&&preview.source.status==='draft'&&<button type="button" disabled={busy||preview.quantity<=0} onClick={()=>void transition(preview.source,'confirm')} className="rounded-xl bg-emerald-700 px-3 py-2 text-sm font-bold text-white">Подтвердить источник и создать потребность</button>}</div>}
  <div className="space-y-2">{sources.map(source=><div key={source.id} className="space-y-2 rounded-xl border border-slate-200 bg-white p-3"><p className="font-bold">{source.title} · {source.product_name}</p><p className="text-xs">{source.quantity} · {source.due_date} · {source.status==='confirmed'?'Подтверждён':source.status==='cancelled'?'Отменён':'Черновик'}</p><div className="flex flex-wrap gap-2">
    <button type="button" disabled={busy} onClick={()=>void inspect(source)} className="rounded-lg border border-blue-200 p-2 text-xs font-bold">Проверить источник #{source.id}</button>
    {canEdit&&source.status==='draft'&&<button type="button" disabled={busy} onClick={()=>void transition(source,'cancel')} className="rounded-lg border border-rose-200 p-2 text-xs">Отменить источник #{source.id}</button>}
    {source.demand_id&&<button type="button" disabled={busy} onClick={()=>onDemand(source.demand_id!)} className="rounded-lg border border-blue-200 p-2 text-xs font-bold">Потребность #{source.demand_id}</button>}
   </div></div>)}</div>{!sources.length&&<p className="text-sm">Источников пока нет.</p>}
 </section>;
}
