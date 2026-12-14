import { useRef, useState } from 'react';
import { toast } from 'sonner';

type Allocation={version:number;stock_quantity:number;production_quantity:number;purchase_quantity:number;remainingProduction:number;remainingPurchase:number;stale:boolean;actor_label:string;notes:string};
type Purchase={id:number;quantity:number;received:number;supplier:string;expected_date:string;status:string;version:number};
type Event={id:number;kind:string;quantity:number;created_at:string;actor_label:string;reverses_id:number|null};
export type SupplyState={demandId:number;remainingQuantity:number;shippedQuantity:number;allocation:Allocation|null;purchases:Purchase[];events:Event[]};
type Plan={planToken?:string;demand:{id?:number;uom:string;status:string;dueDate?:string};inventory:{fromStockQuantity:number;shortageQuantity:number;reservedQuantity:number};supply?:SupplyState};
const field='mt-1 w-full rounded-xl border border-slate-300 bg-white p-2 text-sm text-slate-950 disabled:bg-slate-100';
export function DemandSupply({plan,canEdit,disabled,requestJson,onChanged}:{plan:Plan;canEdit:boolean;disabled:boolean;
  requestJson:<T>(url:string,options?:RequestInit)=>Promise<T>;onChanged:()=>Promise<void>}){
  const state=plan.supply;
  const [stock,setStock]=useState(String(state?.allocation?.stock_quantity??plan.inventory.fromStockQuantity));
  const [make,setMake]=useState(String(state?.allocation?.remainingProduction??plan.inventory.shortageQuantity));
  const [buy,setBuy]=useState(String(state?.allocation?.remainingPurchase??0));
  const [notes,setNotes]=useState('');
  const [supplier,setSupplier]=useState('');
  const [expectedDate,setExpectedDate]=useState('');
  const [amount,setAmount]=useState('');
  const [reason,setReason]=useState('');
  const [busy,setBusy]=useState(false);
  const pending=useRef<{signature:string;requestKey:string}|null>(null);
  const editable=canEdit&&!disabled&&plan.demand.status!=='cancelled'&&!busy;
  async function act(action:string,payload:Record<string,unknown>){
    const signature=JSON.stringify({action,payload});
    if(pending.current?.signature!==signature)pending.current={signature,requestKey:crypto.randomUUID()};
    setBusy(true);
    try{
      await requestJson(`/api/production/demands/${plan.demand.id}/supply/${action}`,{method:'POST',body:JSON.stringify({...payload,requestKey:pending.current.requestKey})});
      pending.current=null;await onChanged();toast.success('Операция обеспечения сохранена');
    }catch(e){toast.error(e instanceof Error?e.message:'Не удалось выполнить операцию');}
    finally{setBusy(false);}
  }
  if(!state)return null;
  return <section aria-label="Обеспечение и отгрузки" className="mt-4 space-y-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-slate-950">
    <h4 className="font-bold">Обеспечение и отгрузки</h4>
    <p className="text-sm">Не отгружено: {state.remainingQuantity} {plan.demand.uom} · Отгружено: {state.shippedQuantity} · Резерв: {plan.inventory.reservedQuantity}</p>
    {state.allocation&&<p className="text-sm">Распределение #{state.allocation.version} · {state.allocation.actor_label}{state.allocation.stale?' · Требуется повторное подтверждение':''}</p>}
    {canEdit&&state.remainingQuantity>0&&<div className="space-y-3">
      <p className="text-xs">Укажите, какую часть оставшегося объёма взять со склада, произвести и купить готовой. Сумма должна совпадать с неотгруженным объёмом. MRP и CRP рассчитываются на выбранное производство.</p>
      <div className="grid gap-3 sm:grid-cols-3">{[['Со склада',stock,setStock],['Произвести',make,setMake],['Купить готовую продукцию',buy,setBuy]].map(([label,value,set])=><label key={String(label)} className="text-xs">{String(label)}<input className={field} type="number" min="0" step="0.001" disabled={!editable} value={value as string} onChange={e=>(set as (value:string)=>void)(e.target.value)}/></label>)}</div>
      <label className="block text-xs">Комментарий распределения<textarea className={field} maxLength={2000} disabled={!editable} value={notes} onChange={e=>setNotes(e.target.value)}/></label>
      <button type="button" disabled={!editable||!plan.planToken} onClick={()=>void act('allocation',{version:state.allocation?.version||0,planToken:plan.planToken,stockQuantity:Number(stock),productionQuantity:Number(make),purchaseQuantity:Number(buy),notes})} className="rounded-xl bg-emerald-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-40">Подтвердить распределение объёма</button>
      {disabled&&<p className="text-xs">Сохраните потребность и пересчитайте план.</p>}
    </div>}
    {canEdit&&<label className="block text-xs">Количество операции<input className={field} type="number" min="0.001" step="0.001" value={amount} disabled={!editable} onChange={e=>setAmount(e.target.value)}/></label>}
    {state.allocation&&canEdit&&state.allocation.remainingPurchase>0&&<div className="space-y-3 rounded-xl bg-white p-3">
      <h5 className="font-bold">Закупка готовой продукции</h5><p className="text-xs">Осталось купить: {state.allocation.remainingPurchase} {plan.demand.uom}. Заказ поставщику не создаёт складской приход до приёмки.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs">Поставщик готовой продукции<input className={field} maxLength={300} value={supplier} disabled={!editable} onChange={e=>setSupplier(e.target.value)}/></label>
        <label className="text-xs">Дата поставки готовой продукции<input className={field} type="date" value={expectedDate} disabled={!editable} onChange={e=>setExpectedDate(e.target.value)}/></label>
      </div>
      <button type="button" disabled={!editable||state.allocation.stale||state.allocation.remainingPurchase<=0} onClick={()=>void act('purchase',{version:state.allocation!.version,quantity:Number(amount),supplier,expectedDate})} className="rounded-xl border border-emerald-400 px-3 py-2 text-sm font-bold">Создать заказ готовой продукции</button>
    </div>}
    {!!state.purchases.length&&<div className="space-y-2">{state.purchases.map(p=><div key={p.id} className="rounded-xl bg-white p-3 text-sm">
      <p className="font-bold">Поставка #{p.id} · {p.supplier}</p><p>{p.expected_date} · Принято {p.received} из {p.quantity} · {p.status==='received'?'Принята':p.status==='cancelled'?'Отменена':'Ожидается'}</p>
      {p.status==='ordered'&&plan.demand.dueDate&&p.expected_date>plan.demand.dueDate&&<p className="font-bold text-amber-900">Поставка позже срока потребности: согласуйте срок или другой вариант обеспечения.</p>}
      {canEdit&&p.status==='ordered'&&<div className="mt-2 flex flex-wrap gap-2">
        <button type="button" disabled={!editable} onClick={()=>void act('receive',{purchaseId:p.id,version:p.version,quantity:Number(amount)})} className="rounded-lg bg-blue-700 px-3 py-2 text-xs font-bold text-white">Принять поставку #{p.id} на количество операции</button>
        <button type="button" disabled={!editable} onClick={()=>void act('cancel-purchase',{purchaseId:p.id,version:p.version})} className="rounded-lg border border-rose-300 px-3 py-2 text-xs">Отменить остаток поставки #{p.id}</button>
      </div>}
    </div>)}</div>}
    {canEdit&&<div className="space-y-2 border-t border-emerald-200 pt-3">
      <button type="button" disabled={!editable||state.remainingQuantity<=0} onClick={()=>void act('ship',{quantity:Number(amount),shippedQuantity:state.shippedQuantity})} className="rounded-xl bg-blue-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-40">Отгрузить из резерва</button>
      <label className="block text-xs">Причина возврата отгрузки<input className={field} maxLength={1000} disabled={!editable} value={reason} onChange={e=>setReason(e.target.value)}/></label>
    </div>}
    {!!state.events.length&&<details><summary className="cursor-pointer text-sm font-bold">История приёмок и отгрузок</summary>
      <ul className="mt-2 space-y-2">{state.events.map(e=><li key={e.id} className="break-words rounded-xl bg-white p-3 text-xs">
        #{e.id} · {e.kind==='shipment'?'Отгрузка':e.kind==='shipment_return'?'Возврат отгрузки':'Приёмка'} · {e.quantity} {plan.demand.uom} · {e.actor_label} · {new Date(e.created_at).toLocaleString('ru-RU')}
        {canEdit&&e.kind==='shipment'&&<button type="button" disabled={!editable} onClick={()=>void act('return',{shipmentId:e.id,quantity:Number(amount),reason})} className="mt-2 block rounded-lg border border-rose-300 p-2 text-xs">Оформить возврат по отгрузке #{e.id}</button>}
      </li>)}</ul>
    </details>}
  </section>;
}
