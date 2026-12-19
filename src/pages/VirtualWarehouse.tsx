import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { quickPrint } from '@/lib/quickPrint';
import { QuickPrinterSettings } from '@/components/warehouse/QuickPrinterSettings';
import QRCode from 'react-qr-code';
import { Printer, ScanLine } from 'lucide-react';
import { WarehouseHeader } from '@/components/warehouse/WarehouseHeader';
import { canUser, useAuthStore } from '@/store/authStore';

import { batchTotals, makeSeries, prepareBatch, type Entry, type LabelKind, type SpecInput } from '@/lib/virtualLabelBatch';
import { labelDetails } from '../../shared/virtualLabel.mjs';
export { makeSeries } from '@/lib/virtualLabelBatch';
type Label = Entry & { code:string; applied_at:string|null; applied_by:string|null };
type Batch = { batch:string; name:string; kind:string; first_id:string; created_at:string; created_by:string; total:number; done:number };
const endpoint='/api/warehouse/virtual-labels';
const field='block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900';
const action='flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50';
const card='rounded-2xl border border-blue-100 bg-white p-5 shadow-sm';
const title=(kind:string)=>kind==='box'?'Коробка':'Товар';
const date=(value:string)=>new Date(value).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'});

function Measurements({ kind, value, onChange }: {
  kind: LabelKind;
  value: SpecInput;
  onChange: (next: SpecInput) => void;
}) {
  const box = kind === 'box';
  const input = (key: keyof SpecInput, label: string, placeholder: string) => (
    <label className="block min-w-0 text-xs font-medium text-slate-600">{label}
      <input className={field + ' mt-1 px-2.5 tabular-nums'} inputMode={key === 'unitsPerBox' ? 'numeric' : 'decimal'}
        value={value[key] ?? ''} placeholder={placeholder} maxLength={20}
        onChange={event => onChange({...value, [key]: event.target.value})}/>
    </label>
  );
  return <fieldset className="space-y-2 border-t border-slate-100 pt-3">
    <div className="flex items-center justify-between gap-2">
      <span className="font-semibold">{box ? 'Одна коробка' : 'Одна штука'}</span>
      <span className="text-xs text-slate-500">Необязательно</span>
    </div>
    <div className={box ? 'grid grid-cols-2 gap-3' : ''}>
      {box && input('unitsPerBox', 'Товаров, шт.', '24')}
      {input('weightKg', box ? 'Масса брутто, кг' : 'Масса, кг', box ? '8,5' : '0,25')}
    </div>
    <div className="text-xs font-medium text-slate-600">{box ? 'Внешние размеры, мм' : 'Размеры, мм'}</div>
    <div className="grid grid-cols-3 gap-2">
      {input('widthMm', 'Ширина', box ? '400' : '50')}
      {input('depthMm', 'Глубина', box ? '300' : '40')}
      {input('heightMm', 'Высота', box ? '200' : '30')}
    </div>
  </fieldset>;
}

// Render in small chunks so a thousand symbols never enter the interactive table.
async function printLabels(rows:Label[],kind:string,a4:boolean,progress:(n:number)=>void){
  const frame=document.createElement('iframe');
  frame.style.cssText='position:fixed;left:-2000px;top:0;width:800px;height:1100px;border:0';
  document.body.append(frame);
  const doc=frame.contentDocument!, win=frame.contentWindow!;
  const css=doc.createElement('style');
  css.textContent=`
    @page {size:${a4?'A4':'60mm 30mm'};margin:0}
    body{margin:0;color:black;font-family:Arial,sans-serif}
    section{display:grid;grid-template-columns:repeat(${a4?3:1},60mm);padding:${a4?'12mm 15mm':'0'};break-after:page}
    main:last-child section:last-child{break-after:auto}
    article{box-sizing:border-box;display:flex;align-items:center;width:60mm;height:30mm;padding:2mm;gap:3mm;overflow:hidden;${a4?'outline:0.15mm dashed #ccc;':''}}
    svg{flex:none;width:21mm;height:21mm;margin-left:1mm}
    div{overflow-wrap:anywhere;font-size:8pt;line-height:1.1}
    strong{display:block;margin:0.5mm 0}small{display:block;text-transform:uppercase;font-size:6pt}
    .details{margin-top:0.7mm;font-size:6.5pt;font-weight:bold;line-height:1.15}
    .measured{display:flex;flex-direction:column;max-height:26mm;min-width:0}
    .measured span{overflow:hidden;min-height:0}
    .measured .details,.measured strong,.measured small{flex:none}
  `;
  doc.head.append(css);
  const roots:ReturnType<typeof createRoot>[]=[];
  const cleanup=()=>{roots.forEach(root=>root.unmount());frame.remove()};
  try{
    const size=27;
    for(let i=0;i<rows.length;i+=size){
      const page=doc.createElement('main');doc.body.append(page);
      const root=createRoot(page);roots.push(root);
      const cards=rows.slice(i,i+size).map(r=><article key={r.code}>
        <QRCode value={r.code} level="M" size={100}/>
        <div className="measured" style={{fontSize:r.name.length+r.id.length>85?'5pt':r.name.length+r.id.length>48?'6pt':'8pt'}}>
          <small>{title(kind)}</small><strong>{r.id}</strong><span>{r.name}</span>
          {labelDetails(r).map(line => <div key={line} className="details">{line}</div>)}
        </div>
      </article>);
      flushSync(()=>root.render(a4?<section>{cards}</section>:<>{cards.map(c=><section key={c.key}>{c}</section>)}</>));
      progress(Math.min(i+size,rows.length));await new Promise(resolve=>setTimeout(resolve,0));
    }
    win.addEventListener('afterprint',()=>setTimeout(cleanup,0),{once:true});
    win.print();
  }catch(e){cleanup();throw e}
}

export default function VirtualWarehouse(){
  const {token,user}=useAuthStore();
  const [kind,setKind]=useState<LabelKind>('item'),[first,setFirst]=useState('T-0001'),[name,setName]=useState('');
  const [count,setCount]=useState(500),[list,setList]=useState(false),[text,setText]=useState('');
  const [batches,setBatches]=useState<Batch[]>([]),[selected,select]=useState(''),[rows,setRows]=useState<Label[]>([]);
  const [filter,setFilter]=useState('pending'),[query,setQuery]=useState(''),[a4,setA4]=useState(false);
  const [error,setError]=useState(''),[network,setNetwork]=useState(''),[busy,setBusy]=useState(false),[printing,setPrinting]=useState(0);
  const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  const [settings,setSettings]=useState(false);
  const batch=batches.find(b=>b.batch===selected);
  const [specs, setSpecs] = useState<Record<LabelKind, SpecInput>>({item: {}, box: {}});
  const { entries, error: validation } = useMemo(() => prepareBatch(kind, specs[kind],
    list ? text : makeSeries(first, name, count)), [kind, specs, list, text, first, name, count]);
  const valid = entries.length > 0 && !validation;
  const totals = batchTotals(entries);
  const savedTotals = batchTotals(rows);
  const visible=rows.filter(r=>(filter==='all'||(filter==='done')===!!r.applied_at)&&
    (r.id+' '+r.name+' '+r.code).toLowerCase().includes(query.trim().toLowerCase()));
  function open(id:string){setRows([]);select(id);setQuery('');setFilter('pending');setError('')}
  useEffect(()=>{
    const ctrl=new AbortController();
    let timer:number;
    async function poll(){
      try{
        const get=async(path:string)=>{
          const r=await fetch(endpoint+path,{headers,signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(8000)])});
          if(!r.ok)throw Error();return r.json();
        };
        const [data,labels]=await Promise.all([get(''),selected?get('/batch/'+selected):[]]);
        if(ctrl.signal.aborted)return;
        setBatches(data);setRows(labels);setNetwork('');
        if(!selected&&data.length)select(data[0].batch);
      }catch{if(!ctrl.signal.aborted)setNetwork('Не удалось обновить данные. Проверьте подключение к складу.')}
      if(!ctrl.signal.aborted)timer=window.setTimeout(poll,5000);
    }
    void poll();return ()=>{ctrl.abort();clearTimeout(timer)};
  },[selected,token]);
  async function issue(){
    if (!valid || busy) return;
    setBusy(true);setError('');
    try{
      const r=await fetch(endpoint,{method:'POST',headers,body:JSON.stringify({kind,rows:entries})});
      const result=await r.json();
      if(!r.ok){setError(result.error);return}
      open(result.batch);
      if(list)setText('');else setFirst(makeSeries(entries[entries.length-1].id,name,2)[1]?.id||'');
    }catch{setError('Проверьте список партий перед повторным выпуском.')}finally{setBusy(false)}
  }
  async function print(data:Label[]){
    if(!batch||!data.length||printing)return;
    if(data.some(r=>r.applied_at)&&!window.confirm('В выборке есть уже наклеенные QR. Напечатать копии с теми же кодами?'))return;
    setPrinting(1);
    setError('');
    try{
      if(!a4 && await quickPrint({token,count:data.length,codes:data.map(r=>r.code),progress:setPrinting}))return;
      await printLabels(data,batch.kind,a4,setPrinting);
    }catch(e){setError(e instanceof Error?e.message:'Не удалось подготовить печать.')}finally{setPrinting(0)}
  }
  return <div className="min-h-screen bg-[#f1f5fb] text-slate-900">
    <WarehouseHeader/>
    <main className="mx-auto max-w-7xl px-5 py-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-3xl font-bold tracking-tight">Виртуальный склад</h1>
        <button onClick={()=>setSettings(true)} className="flex items-center gap-2 rounded-xl border border-blue-100 bg-white px-4 py-2 text-sm font-semibold text-blue-700"><Printer size={16}/>Принтер</button>
      </div>
      <QuickPrinterSettings open={settings} onOpenChange={setSettings}/>
      <p className="mt-2 text-sm text-slate-600">Выпустите QR до поставки. После наклейки отсканируйте код на ТСД и подтвердите действие. Остатки изменятся только при отдельном приходе.</p>
      {(network||error)&&<p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-red-700">{network||error}</p>}
      <div className="mt-6 grid items-start gap-5 lg:grid-cols-[356px_minmax(0,1fr)]">
        <aside className="space-y-4">
          {canUser(user,'edit_warehouse')&&<section className={card+' space-y-3 text-sm'}>
            <h2 className="text-lg font-bold">Новая партия</h2>
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">{(['item','box'] as const).map(k=><button key={k} className={'rounded-lg py-2 font-medium '+(k===kind?'bg-white text-blue-700 shadow-sm':'')} onClick={()=>{if(k!==kind){setKind(k);setError('');setFirst(k==='box'?'B-0001':'T-0001')}}}>{title(k)}</button>)}</div>
            <select className={field} aria-label="Способ выпуска" value={list?'list':'series'} onChange={e=>setList(e.target.value==='list')}><option value="series">Серия ID</option><option value="list">Список из Excel</option></select>
            {list?<div className="space-y-1.5">
              <label className="block">ID и наименование
                <textarea className={field+' mt-1 h-24'} value={text} placeholder={kind==='box'?'B-01\tКрепёж\nB-02\tБолты':'A-10\tГайка М8\nA-11\tБолт М8'} onChange={e=>setText(e.target.value)}/>
              </label>
              <details className="text-xs leading-5 text-slate-500">
                <summary className="cursor-pointer font-semibold text-blue-700">Как вставить параметры из Excel</summary>
                Вставьте строки без заголовка. Порядок столбцов — ID, название, {kind==='box'?'штук в коробке, ':''}масса в кг, ширина, глубина и высота в мм. Пустые ячейки берут значения из полей ниже.
              </details>
            </div>:<>
              <label className="block">Наименование<input className={field+' mt-1'} placeholder={kind==='box'?'Коробка крепежа':'Гайка М8'} maxLength={120} value={name} onChange={e=>setName(e.target.value)}/></label>
              <div className="grid grid-cols-2 gap-3"><label>Первый ID<input className={field+' mt-1'} maxLength={48} value={first} onChange={e=>setFirst(e.target.value)}/></label>
              <label>{kind==='box'?'Коробок, шт.':'Этикеток, шт.'}<input className={field+' mt-1'} type="number" min="1" max="1000" value={count||''} onChange={e=>setCount(Number(e.target.value))}/></label></div>
            </>}
            <Measurements kind={kind} value={specs[kind]} onChange={next=>setSpecs({...specs,[kind]:next})}/>
            {validation ? <p role="alert" className="text-xs leading-5 text-red-700">{validation}</p> :
              <div className="break-words text-xs text-slate-500" aria-live="polite">
                {valid?entries[0].id+(entries.length>1?' … '+entries[entries.length-1].id:''):'До 1 000 строк с уникальными ID и названиями'}
                {totals && <p className="mt-1 font-semibold text-blue-800">Всего в партии · {totals}</p>}
              </div>}
            <button className={action+' w-full'} disabled={!valid||busy} onClick={issue}>{busy?'Выпуск…':valid?'Создать QR · '+entries.length:'Создать QR'}</button>
          </section>}
          <section className={card}><h2 className="mb-3 font-bold">Партии · {batches.length}</h2>
            <div className="max-h-96 space-y-2 overflow-auto">{batches.map(b=><button key={b.batch} onClick={()=>{if(selected!==b.batch)open(b.batch)}} className={'block w-full rounded-xl p-3 text-left text-sm '+(selected===b.batch?'bg-blue-50 text-blue-800':'hover:bg-slate-50')}>
              <b className="block truncate">{title(b.kind)} · {b.first_id}</b><span className="block truncate">{b.name}</span>
              <span className="text-xs">{date(b.created_at)} · {b.done} из {b.total}</span></button>)}</div>
          </section>
        </aside>
        <section className={card+' min-w-0'}>
          {!batch?<div className="py-20 text-center text-slate-500"><ScanLine className="mx-auto mb-4 text-blue-600" size={40}/>{selected?'Загрузка партии…':'Здесь появятся этикетки первой партии'}</div>:<>
            <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="break-all text-xl font-bold">{title(batch.kind)} · {batch.first_id}</h2>
              <p className="mt-1 text-xs text-slate-500">{date(batch.created_at)} · {batch.created_by}</p>
              {savedTotals && <p className="mt-1 text-sm font-semibold text-slate-700">В партии · {savedTotals}</p>}</div>
              <strong className="text-emerald-700">Наклеено {batch.done} из {batch.total}</strong></div>
            <div className="my-4 h-1.5 overflow-hidden rounded bg-slate-100"><div className="h-full bg-emerald-500" style={{width:100*batch.done/batch.total+'%'}}/></div>
            <div className="flex flex-wrap gap-2"><input className={field+' min-w-36 flex-1'} placeholder="Поиск по ID или названию" value={query} onChange={e=>setQuery(e.target.value)}/>
              <select aria-label="Статус" className={field+' !w-auto'} value={filter} onChange={e=>setFilter(e.target.value)}><option value="pending">Ожидают наклейки</option><option value="done">Наклеены</option><option value="all">Все</option></select>
              <select aria-label="Бумага" className={field+' !w-auto'} value={a4?'a4':'roll'} onChange={e=>setA4(e.target.value==='a4')}><option value="roll">60 × 30 мм</option><option value="a4">A4 · 27 шт.</option></select>
              <button disabled={!!printing||!visible.length||!!network} className={action} onClick={()=>print(visible)}><Printer size={16}/>{printing?'Подготовка · '+printing:'Печать · '+visible.length}</button></div>
            <div className="mt-4 max-h-[60vh] overflow-auto"><table className="w-full text-left text-sm"><thead className="sticky top-0 bg-slate-50 text-xs text-slate-500"><tr>{['ID','Наименование','Наклейка','QR'].map(t=><th className="p-3" key={t}>{t}</th>)}</tr></thead>
              <tbody>{visible.map(r=><tr key={r.code} className="border-b border-slate-100"><td className="max-w-40 break-words p-3 font-medium">{r.id}</td><td className="max-w-56 break-words p-3">{r.name}
                  {labelDetails(r).map(line=><span key={line} className="mt-0.5 block text-xs tabular-nums text-slate-600">{line}</span>)}</td>
                <td className="p-3">{r.applied_at?<span className="text-emerald-700">{r.applied_by}<br/>{date(r.applied_at)}</span>:<span className="text-slate-500">Ожидает</span>}</td>
                <td><button className="p-2 text-blue-600" disabled={!!printing||!!network} aria-label={'Печать '+r.id} onClick={()=>print([r])}><Printer size={17}/></button></td></tr>)}</tbody></table>
              {!visible.length&&<p className="p-6 text-center text-slate-500">Нет этикеток с такими условиями</p>}
            </div>
          </>}
        </section>
      </div>
    </main>
  </div>
}
