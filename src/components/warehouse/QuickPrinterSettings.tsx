import { useEffect,useState } from 'react';
import { Printer,Wifi } from 'lucide-react';
import { useAuthStore } from '@/store/authStore';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { type Destination, listDestinations, preferredPrinter, printerKey, printerTitle, onServerComputer } from '@/lib/quickPrint';

export function QuickPrinterSettings({open,onOpenChange}:{open:boolean;onOpenChange:(open:boolean)=>void}){
  const token=useAuthStore(s=>s.token);
  const [printers,setPrinters]=useState<Destination[]>([]);
  const [selected,select]=useState(preferredPrinter);
  const [message,setMessage]=useState('');
  const [scan,refresh]=useState(0);
  const [searching,setSearching]=useState(true);
  useEffect(()=>{
    if(!open||!token)return;
    let ignore=false;
    select(preferredPrinter());
    const find=(force:boolean)=>{
      if(force)setSearching(true);
      listDestinations(token,force).then(devices=>{
        if(ignore)return;
        setPrinters(devices);
        setMessage(devices.length?'':'Принтеры не найдены. Проверьте питание и подключение.');
      }).catch(e=>{if(!ignore){setPrinters([]);setMessage(e.message)}})
        .finally(()=>{if(!ignore)setSearching(false)});
    };
    find(true);
    const timer=setInterval(()=>{if(!document.hidden)find(false)},20000);
    return ()=>{ignore=true;clearInterval(timer)};
  },[open,token,scan]);
  const modes=[
    {value:'auto',title:'Автоматически',description:printers.length===1&&!printers[0].network?printerTitle(printers[0]):'Если найден сетевой принтер, склад предложит выбрать устройство.'},
    ...printers.map(p=>({value:p.name,title:p.network?<span className="inline-flex items-center gap-2"><Wifi size={16}/>{p.label}</span>:printerTitle(p),
      description:p.network?['Сеть',p.address,p.network,p.format?.split('/')[1]?.toUpperCase()].filter(Boolean).join(' · '):
        (p.usb?'Прямое подключение':'Системная очередь')+(p.maxWidth?' · до '+p.maxWidth+' мм':'')})),
    {value:'dialog',title:'Обычное окно печати',description:'Выбор устройства на этом компьютере или сохранение в PDF.'}
  ];
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-h-[90vh] max-w-md overflow-auto rounded-2xl border-slate-200 bg-white text-slate-900">
    <DialogTitle className="flex gap-2"><Printer size={20}/>Печать этикеток</DialogTitle>
    <DialogDescription className="text-slate-600">{onServerComputer()?'Выберите принтер один раз. Кнопка «Печать» сразу отправит на него этикетку.':'Для печати на сервере склада выберите его принтер. Для печати на этом ПК оставьте обычное окно.'}</DialogDescription>
    {(searching||message)&&<p className="text-sm text-slate-600">{searching?'Ищем принтеры по USB и в локальной сети…':message}</p>}
    {!searching&&!modes.some(m=>m.value===selected)&&<p className="text-sm text-amber-700">Сохранённый принтер недоступен</p>}
    <div className="space-y-2">{modes.map(m=><label key={m.value} className={'flex cursor-pointer items-center gap-3 rounded-xl border p-3 '+(selected===m.value?'border-blue-400 bg-blue-50':'border-slate-200')}>
      <input type="radio" name="printer" checked={selected===m.value} onChange={()=>{select(m.value);localStorage.setItem(printerKey,m.value)}}/>
      <span className="min-w-0 break-words text-sm font-semibold">{m.title}<span className="mt-1 block text-xs font-normal text-slate-600">{m.description}</span></span>
    </label>)}</div>
    {!searching&&!printers.some(p=>p.network)&&<details className="text-sm text-slate-600">
      <summary className="cursor-pointer text-blue-700">Почему не видно принтер по Wi-Fi?</summary>
      <p className="mt-2">Подключите принтер к той же локальной сети, что и сервер склада. В настройках принтера включите Bonjour (mDNS) и сетевую печать, затем обновите список. В гостевой сети поиск может быть заблокирован.</p>
    </details>}
    <div className="flex justify-between"><button disabled={searching} onClick={()=>refresh(n=>n+1)} className="text-sm text-blue-700 disabled:opacity-50">Обновить список</button>
      <button onClick={()=>onOpenChange(false)} className="rounded-lg bg-blue-600 px-5 py-2 text-sm text-white">Готово</button></div>
  </DialogContent></Dialog>;
}
