import {useCallback,useEffect,useState}from 'react';
import {toast}from 'sonner';
type Resource={id:number;code:string;name:string;work_center:string;minutes_per_day:number;active:number;version:number};
type Exception={id:number;resource_id:number;date:string;available_minutes:number;reason:string;code:string;work_center:string};
type Data={resources:Resource[];exceptions:Exception[]};
export function ResourceCalendar({canEdit,requestJson,onChanged}:{canEdit:boolean;requestJson:<T>(url:string,options?:RequestInit)=>Promise<T>;onChanged:()=>void}){
 const[data,setData]=useState<Data>({resources:[],exceptions:[]}),[centers,setCenters]=useState<string[]>([]),[busy,setBusy]=useState(false);
 const[center,setCenter]=useState(''),[code,setCode]=useState(''),[name,setName]=useState(''),[minutes,setMinutes]=useState('480'),[active,setActive]=useState(true);
 const[resourceId,setResourceId]=useState(''),[date,setDate]=useState(''),[available,setAvailable]=useState('0'),[reason,setReason]=useState('');
 const load=useCallback(async()=>{const[res,cap]=await Promise.all([requestJson<{state?:Data}>('/api/production/resources'),requestJson<{centers?:Array<{name:string}>}>('/api/production/capacity')]);setData(res.state||{resources:[],exceptions:[]});setCenters((cap.centers||[]).map(c=>c.name));},[requestJson]);
 useEffect(()=>{void load().catch(e=>toast.error(e.message));},[load]);
 async function save(exception:boolean){
  setBusy(true);try{
   const previous=data.exceptions.find(e=>e.resource_id===Number(resourceId)&&e.date===date),current=data.resources.find(r=>r.work_center===center&&r.code===code);
   const body=exception?{resourceId:Number(resourceId),date,availableMinutes:Number(available),reason,previousId:previous?.id??null,previousMinutes:previous?.available_minutes??null,previousReason:previous?.reason??null}:{workCenter:center,code,name,minutesPerDay:Number(minutes),active,version:current?.version||0};
   const response=await requestJson<{state:Data}>(`/api/production/resources${exception?'/exceptions':''}`,{method:'POST',body:JSON.stringify(body)});
   setData(response.state);onChanged();toast.success('Ресурс и календарь сохранены');
  }catch(e){toast.error(e instanceof Error?e.message:'Не удалось сохранить ресурс');}finally{setBusy(false);}
 }
 const field='mt-1 w-full rounded-xl border border-slate-300 bg-white p-2 text-sm text-slate-950';
 return <section aria-label="Ресурсы и простои" className="mt-4 space-y-3 rounded-2xl border border-blue-200 bg-blue-50 p-4 text-slate-950">
  <h3 className="text-xl font-bold">Оборудование и простои</h3><p className="text-sm">Код ресурса должен совпадать с Routing. Если центр содержит именованные ресурсы, его мощность считается по их календарям вместо общего числа ресурсов. Простой центра дополнительно ограничивает суммарную мощность.</p>
  <button type="button" disabled={busy} onClick={()=>void load().catch(e=>toast.error(e.message))} className="text-xs font-bold text-blue-800">Обновить ресурсы</button>
  <div className="space-y-2">{data.resources.map(r=><button key={r.id} type="button" disabled={!canEdit||busy} onClick={()=>{setCenter(r.work_center);setCode(r.code);setName(r.name);setMinutes(String(r.minutes_per_day));setActive(Boolean(r.active));setResourceId(String(r.id));}} className="block w-full rounded-xl border border-blue-100 bg-white p-3 text-left text-sm">
   <strong>{r.work_center} · {r.code} · {r.name}</strong><p>{r.minutes_per_day} мин/рабочий день · {r.active?'Действует':'Выключен'}</p>
  </button>)}</div>
  {canEdit&&<div className="space-y-4"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
   <label className="text-xs">Центр ресурса<select className={field} value={center} disabled={busy} onChange={e=>setCenter(e.target.value)}><option value="">Выберите центр</option>{centers.map(c=><option key={c}>{c}</option>)}</select></label>
   <label className="text-xs">Код оборудования<input className={field} value={code} maxLength={100} disabled={busy} onChange={e=>setCode(e.target.value)}/></label>
   <label className="text-xs">Название оборудования<input className={field} value={name} maxLength={300} disabled={busy} onChange={e=>setName(e.target.value)}/></label>
   <label className="text-xs">Минут ресурса в рабочий день<input className={field} type="number" min="1" max="1440" value={minutes} disabled={busy} onChange={e=>setMinutes(e.target.value)}/></label>
  </div><label className="block text-sm"><input type="checkbox" checked={active} disabled={busy} onChange={e=>setActive(e.target.checked)}/> Ресурс действует</label><button type="button" disabled={busy} onClick={()=>void save(false)} className="rounded-xl bg-blue-700 px-3 py-2 text-sm font-bold text-white">Сохранить оборудование</button>
  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><label className="text-xs">Ресурс исключения<select className={field} value={resourceId} disabled={busy} onChange={e=>setResourceId(e.target.value)}><option value="">Выберите ресурс</option>{data.resources.map(r=><option key={r.id} value={r.id}>{r.work_center} · {r.code}</option>)}</select></label>
   <label className="text-xs">Дата простоя<input className={field} type="date" value={date} disabled={busy} onChange={e=>setDate(e.target.value)}/></label>
   <label className="text-xs">Доступно минут в исключение<input className={field} type="number" min="0" max="1440" value={available} disabled={busy} onChange={e=>setAvailable(e.target.value)}/></label>
   <label className="text-xs">Причина простоя<input className={field} value={reason} maxLength={1000} disabled={busy} onChange={e=>setReason(e.target.value)}/></label>
  </div><button type="button" disabled={busy} onClick={()=>void save(true)} className="rounded-xl border border-blue-300 bg-white px-3 py-2 text-sm font-bold">Сохранить простой оборудования</button></div>}
  {!!data.exceptions.length&&<details><summary className="cursor-pointer font-bold">Исключения ресурсов</summary><ul className="space-y-2 text-sm">{data.exceptions.map(e=><li key={e.id} className="break-words rounded-lg bg-white p-2">{e.work_center} · {e.code} · {e.date}: {e.available_minutes} мин · {e.reason}</li>)}</ul></details>}
 </section>;
}
