import {createRoot} from 'react-dom/client';
import {useEffect,useRef,useState} from 'react';
import {Radio, Download, Upload, Box, X} from 'lucide-react';
import SpatialView from '../../../src/components/uwb/SpatialView.tsx';
import {spatialLayoutIssue,spatialLayoutWarning} from '../../../shared/uwbSpatial.mjs';
import {anchors as example} from '../../uwb-bench/uwb.xyz.example.json';
import {ids,axes,readSurvey,receiver} from './receiver.mjs';
import './style.css';

const storage='contour.xyz.v1';
const empty={position:null,trail:[],ranges:[]};
const initial=()=>{
    try {return readSurvey(JSON.parse(localStorage.getItem(storage)))}
    catch {return ids.map(id=>({id,x:'',y:'',z:''}))}
};
const fmt=v=>Number.isFinite(v)?v.toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:3}):'—';
const save=(name,body,type)=>{
    const a=document.createElement('a'),url=URL.createObjectURL(new Blob([body],{type}));
    a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
};
async function host(path,method='GET'){
    const r=await fetch(path,{method,cache:'no-store',signal:AbortSignal.timeout(4500)});
    if(!r.ok)throw Error('Приёмник не ответил.');
    return r.json();
}
function App(){
    const file=useRef(null);
    const [survey,setSurvey]=useState(initial);
    const [demo,setDemo]=useState(false),[busy,setBusy]=useState(false);
    const [notice,setNotice]=useState(''),[offline,setOffline]=useState(false);
    const [snapshot,setSnapshot]=useState(null),[view,setView]=useState(empty);
    const [spheres,setSpheres]=useState(true);
    const [clear,setClear]=useState(0);
    const anchors=demo?example:survey;
    const valid=anchors.every(a=>axes.every(k=>Number.isFinite(a[k])&&Math.abs(a[k])<=10000)&&a.y>=0&&a.y<=100);
    const issue=valid?spatialLayoutIssue(anchors):'Укажите X, Y, Z четырёх антенн. Высота Y от 0 до 100 м.';
    const warning=valid?spatialLayoutWarning(anchors):null;
    const mode=demo?'demo':snapshot?.transport??'off';
    const active=mode!=='off';
    const epoch=useRef(0);

    useEffect(()=>{
        let cancelled=false,timer,run,after=0,frame=0,read=receiver(anchors);
        setView(empty);
        const loop=async()=>{
            try{
                if(demo){
                    const t=Date.now(),a=frame/14,point=[1+.65*Math.sin(a),1.4+.62*Math.sin(1.7*a),2.5+1.6*Math.cos(a)];
                    frame++;
                    const samples=anchors.map((p,i)=>({id:p.id,link:'demo',t:t-78+22*i,sweepId:frame,
                       d:Math.hypot(p.x-point[0],p.y-point[1],p.z-point[2])}));
                    setView(read(samples,t));
                }else{
                    const stamp=epoch.current;
                    const s=await host('/data?after='+after);
                    if(cancelled || stamp!==epoch.current)return;
                    if(s.run!==run){read=receiver(anchors);run=s.run;setView(empty);}
                    after=s.seq;
                    setSnapshot(s);
                    setOffline(false);
                    // On reset, ignore the historical prefix. Never reproject
                    // readings made before an edit onto the new geometry.
                    if(!s.connected){
                        read=receiver(anchors);
                        setView(old=>({...empty,trail:old.trail}));
                    }else setView(read(s.samples.filter(v=>v.t>=opened),s.now));
                }
            }catch{
                if(!cancelled){setOffline(true);setView(empty);read=receiver(anchors);}
            }finally{
                if(!cancelled)timer=setTimeout(loop,demo?160:120);
            }
        };
        const opened=Date.now();
        loop();
        return ()=>{cancelled=true;clearTimeout(timer)};
    },[demo,anchors,clear]);

    async function switchTo(next){
        if(busy)return;
        setBusy(true);setNotice('');epoch.current++;
        try{
            const live=next==='usb'||next==='wifi';
            await host('/'+(live?next:'off'),'POST');
            const s=await host('/data');
            setSnapshot(s);setOffline(false);setDemo(next==='demo');
            setView(empty);setClear(v=>v+1);
            if(live&&s.status==='unpaired')setNotice('Нет привязки устройства. Проверьте device.id в папке UwbRoom.');
        }catch(e){setNotice(e.message);}
        finally{setBusy(false);}
    }
    function edit(id,k,number){
        setNotice('');
        setSurvey(prev=>prev.map(a=>a.id===id?{...a,[k]:Number.isFinite(number)?number:''}:a));
    }
    function remember(){
        try{
            localStorage.setItem(storage,JSON.stringify({mode:'xyz',anchors:survey}));
            setNotice('Координаты сохранены в этом браузере.');
        }catch{setNotice('Сохранение недоступно. Экспортируйте расстановку.');}
    }
    async function load(f){
        if(!f)return;
        try{
            if(f.size>100000)throw Error('Файл слишком большой.');
            const next=readSurvey(JSON.parse(await f.text()));
            setSurvey(next);setNotice('Координаты загружены. Проверьте их перед сохранением.');
        }catch(e){setNotice(e instanceof SyntaxError?'Не удалось прочитать JSON.':e.message);}
    }
    function csv(){
        const rows=view.trail.map(p=>[new Date(p.at).toISOString(),p.link,p.tag,p.x,p.y,p.z,p.rms,p.gdop,p.approximate,...p.distances].join(','));
        save('uwb-xyz-'+mode+'.csv',['utc,source,tag_id,x_m,y_m,z_m,rms_m,gdop,approximate,m21,m22,m23,m24',...rows].join('\n'),'text/csv');
    }
    const p=view.position;
    const state=demo?'Демо · синтетические данные':offline?'Приёмник недоступен':
        mode==='off'?'Приём выключен':!snapshot?.connected?(snapshot?.status==='busy'?'COM-порт занят':'Ожидание тэга'):
        (mode==='wifi'?'Wi-Fi':snapshot.port||'USB')+' · '+(snapshot.tag!=null?'тэг №'+snapshot.tag:'подключено');
    const quality=view.holding?'Прошлая позиция':p?.approximate?'Приблизительно':p?'XYZ рассчитаны':
        issue?'Нужны координаты':!active?'Выберите источник':view.ranges.length===4?'Нет согласованной точки':'Дальностей '+view.ranges.length+' из 4';
    return <>
      <header><div className="brand"><img src="/mark.svg" alt="" width="34"/>Контур <span>XYZ</span></div>
        <div className={'indicator '+(demo?'demo':active&&!offline?'live':'')}><Radio size={16}/>{state}</div></header>
      <div className="body">
        <section className="bar">
          <div className="buttons">{[['usb','USB'],['wifi','Wi-Fi'],['demo','Демо'],['off','Отключить']].map(([key,title])=>
            <button key={key} disabled={busy||key===mode} aria-pressed={key===mode} onClick={()=>switchTo(key)}>{title}</button>)}</div>
          <small>Перед прямым опросом по Wi-Fi остановите другие опросы этого тэга.</small>
        </section>
        {notice&&<div role="status">{notice}<button onClick={()=>setNotice('')} aria-label="Закрыть"><X size={14}/></button></div>}
        <div className="layout">
          <section className="stage">
            <div className="heading"><h2><Box size={18}/>Положение тэга</h2>
             <span className="quality">{quality}</span></div>
            <div className="metrics">{axes.map(k=><div key={k}><span>{k.toUpperCase()}{k==='y'?' · высота':''}</span><strong>{fmt(p?.[k])}</strong> м</div>)}</div>
            <SpatialView anchors={valid?anchors:[]} ranges={view.ranges} position={p} trail={view.trail} showSpheres={spheres}/>
            <div className="footer">
              <label><input type="checkbox" checked={spheres} onChange={e=>setSpheres(e.target.checked)}/> Сферы</label>
              <span>RMS {fmt(p?.rms*100)} см</span><span>GDOP {fmt(p?.gdop)}</span><span>Точек {view.trail.length}</span>
            </div>
            <div className="buttons">
              <button disabled={!view.trail.length} onClick={csv}><Download size={15}/>Маршрут CSV</button>
              <button disabled={!view.trail.length} onClick={()=>setClear(v=>v+1)}>Очистить след</button>
            </div>
          </section>
          <section className="settings"><h2>Якоря</h2>
            <p>X и Z на плане, Y — высота центра антенны от пола. Все значения в метрах.</p>
            <div className="grid"><span>№</span><span>X</span><span>Y</span><span>Z</span><span>Радиус</span>
             {anchors.map(a=><div className="row" key={a.id}><b>{a.id}</b>
               {axes.map(k=><input type="number" step=".001" key={k} value={a[k]} aria-label={a.id+' '+k.toUpperCase()}
                 disabled={demo} onChange={e=>edit(a.id,k,e.target.valueAsNumber)}/>)}
               <strong>{fmt(view.ranges.find(r=>r.anchor_id===a.id)?.m)}</strong>
             </div>)}
            </div>
            {demo?<p className="alert">Демонстрационная расстановка. Для ввода своих координат выберите «Отключить».</p>:
            <>
              {(issue||warning)&&<p className="alert">{issue||warning}</p>}
              <button className="primary" onClick={remember} disabled={!!issue}>Сохранить координаты</button>
              <div className="buttons">
                <button onClick={()=>file.current.click()}><Upload size={15}/>Импорт</button>
                <input hidden ref={file} type="file" accept=".json,application/json" onChange={e=>{load(e.target.files[0]);e.target.value=''}}/>
                <button disabled={!!issue} onClick={()=>save('uwb-xyz.json',JSON.stringify({mode:'xyz',anchors},null,2),'application/json')}><Download size={15}/>Экспорт</button>
              </div>
              <small>Можно импортировать JSON из мониторинга склада в режиме XYZ. Изменения хранятся на этом ПК.</small>
            </>}
          </section>
        </div>
      </div>
    </>;
}
createRoot(document.getElementById('root')).render(<App/>);
