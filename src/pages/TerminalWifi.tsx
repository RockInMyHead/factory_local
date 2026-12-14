import { useEffect, useState } from 'react';
import QRCode from 'react-qr-code';
import { Check, Copy, Wifi } from 'lucide-react';
import { WarehouseHeader } from '@/components/warehouse/WarehouseHeader';
import { useAuthStore } from '@/store/authStore';

type Row = { login:string; kind:string; code:string; received_at:string; status:string };
const labels:Record<string,string> = {login:'Вход',logout:'Выход',scan:'Сканирование',card:'Карточка',search:'Поиск',catalog:'Каталог',add_one:'Приход +1',remove_one:'Расход −1',cancel:'Отмена'};

export default function TerminalWifi() {
  const token=useAuthStore(s=>s.token);
  const [info,setInfo]=useState<{address:string;rows:Row[]}>();
  const [error,setError]=useState(false);
  const [copied,setCopied]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    let timer:number;
    async function poll(){
      try {
        const r=await fetch('/api/terminal/status',{headers:{Authorization:'Bearer '+token},
          signal:AbortSignal.any([controller.signal,AbortSignal.timeout(6000)])});
        if(!r.ok) throw Error();
        const data=await r.json();
        if(!controller.signal.aborted){setInfo(data);setError(false);}
      } catch {if(!controller.signal.aborted)setError(true);}
      if(!controller.signal.aborted)timer=window.setTimeout(poll,4000);
    }
    void poll();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[token]);
  const address=error?'':info?.address;
  return <div className="min-h-screen bg-[#edf3fb] text-[#263e66]">
    <WarehouseHeader/>
    <main className="mx-auto max-w-4xl px-4 py-8">
      <h1 className="mb-5 text-3xl font-bold tracking-tight">Подключение ТСД</h1>
      <section className="flex flex-wrap items-center justify-between gap-6 rounded-2xl border border-blue-100 bg-white p-6 shadow-sm">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-semibold"><Wifi size={18}/> Адрес сервера</p>
          {address ? <>
            <button className="my-3 flex items-center gap-3 break-all text-2xl font-bold text-blue-700 sm:text-4xl" title="Скопировать адрес"
              onClick={async e=>{try{await navigator.clipboard.writeText(address);setCopied(true);setTimeout(()=>setCopied(false),1800);}catch{window.prompt('Скопируйте адрес',address);}}}>
              {address}{copied?<Check size={20}/>:<Copy size={20}/>}
            </button>
            <ol className="list-inside list-decimal space-y-1 text-sm leading-6">
              <li>Подключите ТСД к сети склада.</li>
              <li>В «Склад ТСД» отсканируйте QR или введите адрес.</li>
              <li>Нажмите «Подключиться» и войдите как сотрудник.</li>
            </ol>
          </> : <p role="status" className="mt-4">{error?'Сервер недоступен. Проверьте локальный склад.':info?'Нет подключения. Проверьте сеть Mac и запуск шлюза.':'Проверяем сеть…'}</p>}
        </div>
        {address && <QRCode value={address} size={152} fgColor="#193857" title="Адрес сервера ТСД"/>}
      </section>
      <h2 className="mb-3 mt-8 text-xl font-bold">Последние действия ТСД</h2>
      <section className="divide-y divide-slate-100 rounded-2xl border border-blue-100 bg-white px-5 shadow-sm">
        {!info?.rows.length && <p className="py-5 text-sm">Здесь появятся действия после первой синхронизации.</p>}
        {info?.rows.map((r,i)=><div key={i} className="grid grid-cols-2 items-center gap-2 py-3 text-sm sm:grid-cols-4">
          <span className="break-all">{r.login}</span><span>{labels[r.kind]??r.kind}</span>
          <span className="truncate" title={r.code}>{r.code||'—'}</span>
          <span className="text-right">{r.status!=='ok' && <b className="text-orange-700">Не проведено · </b>}{new Date(r.received_at).toLocaleString('ru-RU')}</span>
        </div>)}
      </section>
    </main>
  </div>;
}
