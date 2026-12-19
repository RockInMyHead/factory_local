import { useEffect, useState } from 'react';
import QRCode from 'react-qr-code';
import { Check, Copy, Wifi } from 'lucide-react';
import { WarehouseHeader } from '@/components/warehouse/WarehouseHeader';
import { useAuthStore } from '@/store/authStore';

type Row = { note?:string; login:string; kind:string; code:string; received_at:string; status:string };
const labels:Record<string,string> = {print_label:'Печать QR',apply_label:'Наклейка QR',login:'Вход',logout:'Выход',scan:'Сканирование',card:'Карточка',search:'Поиск',catalog:'Каталог',add_one:'Приход +1',remove_one:'Расход −1',cancel:'Отмена'};

export default function TerminalWifi() {
  const token=useAuthStore(s=>s.token);
  const [info,setInfo]=useState<{address:string;addresses?:string[];pin?:string;issue?:string;historyError?:boolean;rows:Row[]}>();
  const [error,setError]=useState('');
  const [selected,select]=useState('');
  const issues:Record<string,string>={network:'Нет локального IPv4. Подключите компьютер к сети склада по кабелю или Wi-Fi.',tls:'Не удалось создать сертификат ТСД. Проверьте OpenSSL и права записи в папку склада.',port:'Порт 3443 занят. Закройте вторую копию шлюза ТСД.',bind:'Не удалось открыть порт 3443 на сетевом интерфейсе.'};
  const [copied,setCopied]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    let timer:number;
    async function poll(){
      try {
        const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(6000)]);
        const get=(path:string)=>fetch(path,{headers:{Authorization:'Bearer '+token},signal,cache:'no-store'});
        let r=await get('/api/terminal/status');
        if(r.status===404) r=await get('/api/warehouse/terminal-status');
        if(!r.ok) throw Error(({401:'Сеанс завершён. Войдите снова. Для ТСД используйте отдельную учётную запись.',403:'Нет доступа к складу. Проверьте права сотрудника.',404:'Сервер '+window.location.host+' не нашёл API ТСД (404). Проверьте версию сервера и проксирование /api/.'} as Record<number,string>)[r.status] || 'Ошибка сервера склада (HTTP '+r.status+').');
        if(!r.headers.get('content-type')?.includes('application/json'))throw Error('Сервер не поддерживает подключение ТСД. Проверьте версию склада.');
        const data=await r.json();
        if(!controller.signal.aborted){setInfo(data);setError('');}
       } catch(e) {if(!controller.signal.aborted){setInfo(undefined);setError(e instanceof Error&&e.name==='Error'?e.message:'Локальный сервер не ответил. Повторяем подключение…');}}
      if(!controller.signal.aborted)timer=window.setTimeout(poll,4000);
    }
    void poll();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[token]);
  const sameHost=window.location.hostname+':3443';
  const address=info?.addresses?.includes(selected)?selected:info?.addresses?.includes(sameHost)?sameHost:info?.address;
  return <div className="min-h-screen bg-[#edf3fb] text-[#263e66]">
    <WarehouseHeader/>
    <main className="mx-auto max-w-4xl px-4 py-8">
      <h1 className="mb-5 text-3xl font-bold tracking-tight">Подключение ТСД</h1>
      <section className="flex flex-wrap items-center justify-between gap-6 rounded-2xl border border-blue-100 bg-white p-6 shadow-sm">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-semibold"><Wifi size={18}/> Адрес сервера</p>
          {address ? <>
            {(info?.addresses?.length??0)>1 && <select aria-label="Сеть ТСД" className="mt-3 block rounded border p-2" value={address} onChange={e=>select(e.target.value)}>{info?.addresses?.map(a=><option key={a}>{a}</option>)}</select>}
            <button className="my-3 flex items-center gap-3 break-all text-2xl font-bold text-blue-700 sm:text-4xl" title="Скопировать адрес"
              onClick={async e=>{try{await navigator.clipboard.writeText(address);setCopied(true);setTimeout(()=>setCopied(false),1800);}catch{window.prompt('Скопируйте адрес',address);}}}>
              {address}{copied?<Check size={20}/>:<Copy size={20}/>}
            </button>
            {info?.pin && <p className="mb-3 text-sm">Код для ручного ввода<br/><code className="break-all">{info.pin.match(/.{4}/g)?.join(' ')}</code></p>}
            <ol className="list-inside list-decimal space-y-1 text-sm leading-6">
              <li>Подключите ТСД к сети склада.</li>
              <li>В «Склад ТСД» отсканируйте QR или введите адрес{info?.pin?' и код':''}.</li>
              <li>Нажмите «Подключиться» и войдите как сотрудник.</li>
            </ol>
          </> : <p role="status" className="mt-4">{error||issues[info?.issue||'']||'Проверяем сеть…'}</p>}
        </div>
        {address && <QRCode value={info?.pin?address+'#'+info.pin:address} size={176} fgColor="#193857" title="Адрес сервера ТСД"/>}
      </section>
      <h2 className="mb-3 mt-8 text-xl font-bold">Последние действия ТСД</h2>
      <section className="divide-y divide-slate-100 rounded-2xl border border-blue-100 bg-white px-5 shadow-sm">
        {info && !info.rows.length && <p className="py-5 text-sm">{info.historyError?'Журнал временно недоступен.':'Здесь появятся действия после первой синхронизации.'}</p>}
        {info?.rows.map((r,i)=><div key={i} className="grid grid-cols-2 items-center gap-2 py-3 text-sm sm:grid-cols-4">
          <span className="break-all">{r.login}</span><span>{labels[r.kind]??r.kind}{r.kind==='print_label'&&<small className="block">{r.note}</small>}</span>
          <span className="truncate" title={r.code}>{r.code||'—'}</span>
          <span className="text-right">{r.status==='processing'?'Отправка… ':r.status!=='ok' && <b className="text-orange-700">Не проведено · </b>}{new Date(r.received_at).toLocaleString('ru-RU')}</span>
        </div>)}
      </section>
    </main>
  </div>;
}
