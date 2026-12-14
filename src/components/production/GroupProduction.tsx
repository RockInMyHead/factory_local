import {useRef,useState}from 'react';
import {toast}from 'sonner';
type Demand={id?:number;title:string;status:string;productName:string};
type Preview={token:string;quantity:number;dueDate:string;rows:Array<{demandId:number;title:string;quantity:number}>};
export function GroupProduction({demands,canEdit,requestJson,onChanged}:{demands:Demand[];canEdit:boolean;requestJson:<T>(url:string,options?:RequestInit)=>Promise<T>;onChanged:()=>Promise<void>}){
 const[ids,setIds]=useState<number[]>([]),[startDate,setStartDate]=useState(''),[preview,setPreview]=useState<Preview|null>(null),[busy,setBusy]=useState(false);
 const requestKey=useRef(crypto.randomUUID());
 async function act(create:boolean){setBusy(true);try{
  const data=await requestJson<{state:Preview}>(`/api/production/group-orders${create?'':'/preview'}`,{method:'POST',body:JSON.stringify({demandIds:ids,startDate,...(create?{token:preview?.token,requestKey:requestKey.current}:{})})});
  if(create){requestKey.current=crypto.randomUUID();setPreview(null);setIds([]);await onChanged();toast.success('Общая партия создана');}else setPreview(data.state);
 }catch(e){toast.error(e instanceof Error?e.message:'Не удалось создать общую партию');}finally{setBusy(false);}}
 if(!canEdit)return null;
 return <details className="mb-4 rounded-2xl border border-blue-200 bg-blue-50 p-4 text-slate-950"><summary className="cursor-pointer font-bold">Общая партия на несколько потребностей</summary>
  <p className="mt-2 text-sm">Выберите потребности одного изделия с подтверждённым распределением объёма. Партия проходит общий MRP/CRP, годный выпуск закрепляется за потребностями по срокам. Материалы и мощности не резервируются дважды.</p>
  <div className="mt-3 max-h-64 space-y-2 overflow-auto">{demands.filter(d=>d.id&&!['done','cancelled'].includes(d.status)).map(d=><label key={d.id} className="flex gap-2 text-sm"><input type="checkbox" disabled={busy} checked={ids.includes(d.id!)} onChange={e=>{setIds(current=>e.target.checked?[...current,d.id!]:current.filter(id=>id!==d.id));setPreview(null);requestKey.current=crypto.randomUUID();}}/>{d.title} · {d.productName}</label>)}</div>
  <label className="mt-3 block text-xs">Начало планирования общей партии<input className="mt-1 w-full rounded-xl border border-slate-300 bg-white p-2 text-sm" type="date" value={startDate} disabled={busy} onChange={e=>{setStartDate(e.target.value);setPreview(null);requestKey.current=crypto.randomUUID();}}/></label>
  <button type="button" disabled={busy||ids.length<2||ids.length>20} onClick={()=>void act(false)} className="mt-3 rounded-xl border border-blue-300 bg-white px-3 py-2 text-sm font-bold">Проверить общую партию</button>
  {preview&&<div className="mt-3 space-y-2 rounded-xl bg-white p-3"><p className="font-bold">Всего произвести: {preview.quantity} · Срок: {preview.dueDate||'Не указан'}</p><ul className="text-xs">{preview.rows.map(row=><li key={row.demandId}>{row.title}: {row.quantity}</li>)}</ul><button type="button" disabled={busy} onClick={()=>void act(true)} className="rounded-xl bg-blue-700 px-3 py-2 text-sm font-bold text-white">Создать общую производственную партию</button></div>}
 </details>;
}
