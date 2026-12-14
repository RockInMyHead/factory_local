import {useCallback,useEffect,useRef,useState} from 'react';
import {toast} from 'sonner';
type Batch={id:number;good:number;scrap:number;reverses_id:number|null;reason:string;actor_label:string;created_at:string};
type State={orderId:number;good:number;scrap:number;version:number;batches:Batch[];closure:{reason:string;actor_label:string}|null};
export function OrderOutput({order,canEdit,requestJson,onChanged}:{order:{id:number;status:string;quantity:number;uom:string;executionTracked:boolean;finishedSkuItemId:string};
 canEdit:boolean;requestJson:<T>(url:string,options?:RequestInit)=>Promise<T>;onChanged:()=>Promise<void>}){
 const[state,setState]=useState<State|null>(null),[good,setGood]=useState(''),[scrap,setScrap]=useState('0'),[reason,setReason]=useState(''),[busy,setBusy]=useState(false);
 const pending=useRef<{signature:string;key:string}|null>(null);
 const load=useCallback(async()=>{const data=await requestJson<{state?:State}>(`/api/production/orders/${order.id}/output`);setState(data.state||null);},[order.id,requestJson]);
 useEffect(()=>{void load().catch(e=>toast.error(e.message));},[load,order.status]);
 async function act(action:string,batchId?:number){
  const body={version:state?.version||0,goodQuantity:Number(good),scrapQuantity:Number(scrap),reason,...(batchId?{batchId}:{})},signature=JSON.stringify({action,body});
  if(pending.current?.signature!==signature)pending.current={signature,key:crypto.randomUUID()};
  setBusy(true);try{const data=await requestJson<{state:State}>(`/api/production/orders/${order.id}/output/${action}`,{method:'POST',body:JSON.stringify({...body,requestKey:pending.current.key})});setState(data.state);pending.current=null;await onChanged();toast.success('Производственный выпуск проведён');}catch(e){toast.error(e instanceof Error?e.message:'Не удалось провести выпуск');}finally{setBusy(false);}
 }
 if(!state)return null;
 const editable=canEdit&&!busy;
 const field='mt-1 w-full rounded-xl border border-slate-300 bg-white p-2 text-sm text-slate-950';
 return <section aria-label={`Частичные выпуски заказа ${order.id}`} className="mt-4 space-y-3 rounded-2xl border border-blue-200 bg-blue-50 p-3 text-slate-950">
  <h4 className="font-bold">Выпуски и исправления</h4><p className="text-sm">Проведено годного: {state.good} · Брак: {state.scrap} · Не обработано: {Math.max(0,Math.round((order.quantity-state.good-state.scrap)*1000)/1000)} {order.uom}</p>
  {state.closure&&<p className="text-sm font-bold">Досрочно закрыто: {state.closure.reason} · {state.closure.actor_label}</p>}
  <p className="text-xs">Каждый выпуск сразу проводит склад и долю материалов. Введите количество новой порции, а для исправления — новые значения выбранного выпуска. Повторное закрытие не дублирует приход. Отгруженный выпуск исправляется после возврата.</p>
  {canEdit&&<div className="space-y-2"><div className="grid gap-2 sm:grid-cols-2"><label className="text-xs">Годный объём операции<input className={field} type="number" min="0" step="0.001" disabled={!editable} value={good} onChange={e=>setGood(e.target.value)}/></label><label className="text-xs">Брак операции<input className={field} type="number" min="0" step="0.001" disabled={!editable} value={scrap} onChange={e=>setScrap(e.target.value)}/></label></div>
   <label className="block text-xs">Причина выпуска или исправления<textarea className={field} maxLength={2000} value={reason} disabled={!editable} onChange={e=>setReason(e.target.value)}/></label>
   {order.status==='in_progress'&&<div className="flex flex-wrap gap-2"><button type="button" disabled={!editable} onClick={()=>void act('batch')} className="rounded-xl bg-blue-700 px-3 py-2 text-sm font-bold text-white">Провести частичный выпуск</button><button type="button" disabled={!editable||!reason.trim()} onClick={()=>void act('close')} className="rounded-xl border border-amber-500 bg-white px-3 py-2 text-sm font-bold">Закрыть необработанный остаток партии</button></div>}
  </div>}
  {!!state.batches.length&&<details><summary className="cursor-pointer text-sm font-bold">История выпусков и исправлений</summary><ul className="mt-2 space-y-2">{state.batches.map(b=><li key={b.id} className="break-words rounded-lg bg-white p-3 text-xs">
   #{b.id} · {b.reverses_id?`Сторно #${b.reverses_id}`:'Выпуск'} · Годное {b.good} · Брак {b.scrap} · {b.actor_label} · {new Date(b.created_at).toLocaleString('ru-RU')}<p>{b.reason}</p>
   {canEdit&&!b.reverses_id&&!state.batches.some(r=>r.reverses_id===b.id)&&<button type="button" disabled={!editable||!reason.trim()} onClick={()=>void act('correct',b.id)} className="mt-2 rounded-lg border border-rose-300 p-2 text-xs">Исправить выпуск #{b.id}</button>}
  </li>)}</ul></details>}
 </section>;
}
