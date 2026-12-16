import {updateMotion} from './motion.mjs';
import {createSweeps, MAX_AGE} from './sweeps.mjs';
const readSweeps = createSweeps(updateMotion, Geo);
const $=id=>document.getElementById(id);
const ids=[21,22,23,24];
const colors={21:'#69cdfc',22:'#fdaf63',23:'#bc9bff',24:'#4ee0bf'};
const laser={21:3.338,22:1.832,23:1.349,24:3.491};
const pairs=['21-22','21-23','21-24','22-23','22-24','23-24'];
const measured={'21-22':4.849,'21-23':4.308,'21-24':1.868,'22-23':1.174,'22-24':4.765,'23-24':null};
const defaultSide=-1, confirmed=true;
const fmt=(v,k=2)=>Number.isFinite(v)?v.toFixed(k).replace('.',','):'—';
const signed=(v,k=1)=>!Number.isFinite(v)?'—':(v>0?'+':v<0?'−':'')+fmt(Math.abs(v),k);
const clock=t=>[Math.floor(t/60000),Math.floor(t/1000)%60].map(x=>('0'+x).slice(-2)).join(':');
const paths={
 radio:'M8 8a6 6 0 0 0 0 8M16 8a6 6 0 0 1 0 8M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
 history:'M3 11a9 9 0 1 1 2.4 7M3 4v7h6M12 7v5l4 2',
 pause:'M8 5v14M16 5v14',play:'M6 4l13 8L6 20z',more:'M5 11a1 1 0 1 0 .1 0M12 11a1 1 0 1 0 .1 0M19 11a1 1 0 1 0 .1 0',
 download:'M4 15v5h16v-5M12 3v12m-5-5 5 5 5-5', power:'M12 2v10M6 5a9 9 0 1 0 12 0',
 tune:'M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 0-5 0 2.5 2.5 0 1 0 5 0M18 17a2.5 2.5 0 1 0-5 0 2.5 2.5 0 1 0 5 0',
 circle:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0',fit:'M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
 plus:'M4 12h16M12 4v16',minus:'M4 12h16',close:'M5 5l14 14m0-14L5 19',
 map:'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15',warn:'M12 3 2 21h20ZM12 10v4m0 3v.2'
};
function icon(k){return '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="'+(k==='pause'?3:1.7)+'" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path '+(k==='circle'?'stroke-dasharray="3 4" ':'')+'d="'+paths[k]+'"/></svg>'}
document.querySelectorAll('[data-icon]').forEach(x=>x.outerHTML=icon(x.dataset.icon));
const zeros=()=>Object.fromEntries(ids.map(id=>[id,0]));
function defaultConfig(){
 return {mode:'sides',side:defaultSide,sure:confirmed,laser:{...laser},z:zeros(),tol:20,compare:true,sides:{...measured},xy:{}};
}
// The upper edge runs from 24 to 21.
function orient(points) {
 const a=points[24],b=points[21],dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);
 if(len<.01)throw Error('Проверьте положение №21 и №24.');
 const along=p=>((p.x-a.x)*dx+(p.y-a.y)*dy)/len;
 const up=p=>((p.y-a.y)*dx-(p.x-a.x)*dy)/len;
 const sign=up(points[22])>0?-1:1;
 return Object.fromEntries(ids.map(id=>[id,{x:along(points[id]),y:sign*(up(points[id])-up(points[22]))}]));
}
function fromSides(c) {
 const a={};
 for(const k of pairs) {
   const d=c.sides[k];if(d==null&&k==='23-24') continue;
   const [i,j]=k.split('-'),dz=c.z[i]-c.z[j];
   if(!Number.isFinite(d)||d<=Math.abs(dz)) throw Error('Проверьте длину и высоты для '+k);
   a[k]=Math.sqrt(d*d-dz*dz);
 }
 if(a['23-24']){
   const res=Geo.layoutFromSides(a);
   if(!res)throw Error('С этими длинами не удалось восстановить план.');
   if(res.maxError>.4) throw Error('Длины расходятся более чем на 40 см. Перепроверьте стороны.');
   return {...res,points:orient(res.points)};
 }
 const L=a['21-22'],points={21:{x:0,y:0},22:{x:L,y:0}};
 for(const id of [23,24]){
   const u=a['21-'+id],v=a['22-'+id];
   const x=(L*L+u*u-v*v)/(2*L);
   const h2=u*u-x*x;
   if(h2<1e-6)throw Error('Длины 21–22, 21–'+id+' и 22–'+id+' не образуют треугольник.');
   points[id]={x,y:Math.sqrt(h2)*(id===23?1:c.side)};
 }
 return {points:orient(points),maxError:0};
}
function demo(c){
 const obj={};
 for(const [id,angle] of [[21,155],[22,40],[23,-125],[24,-25]]){
   const r=c.laser[id];obj[id]={x:r*Math.cos(angle*Math.PI/180),y:r*Math.sin(angle*Math.PI/180)};
 }
 return obj;
}
function layout(c){return c.mode==='xy'?c.xy:c.mode==='demo'?demo(c):fromSides(c).points}
function modelOnly(c){return c.mode==='demo'||(c.mode==='sides'&&!c.sides['23-24']&&!c.sure)}
function horizontal(distance,z){return distance>Math.abs(z)?Math.sqrt(distance*distance-z*z):NaN}
function solveRefs(c,refs) {
 const points=layout(c);
 const rows=ids.map(id=>({id,...points[id],m:refs[id],r:horizontal(refs[id],c.z[id])}));
 return field==='d'?Geo.solveRanges(rows):Geo.solve(rows);
}
let cfg=defaultConfig();
const storeKey='kontur:room:v1';
try {const saved=JSON.parse(localStorage.getItem(storeKey)); if(saved&&layout(saved)&&ids.every(id=>Number.isFinite(layout(saved)[id].x)&&Number.isFinite(saved.laser[id])))cfg=saved;}catch{}
let sample=[],buffer=[],replay=false,pausedView=null,field='d',run=null,after=0,mode='loading',port='',tag=null;
let link='',usbPaused=false,wifiIp='',portalSsid='',wifiEnabled=false,liveStream='',expiry;
let liveTime=0,received=0,cursor=120000,speed=1,playing=false,stamp=0,focus=null,refsOn=false,closed=false;
let config=cfg, view={},zoom=1,pan={x:0,y:0},chartHit=null, drag=null,toastTimer;
const holdBtn=$('hold');
function toast(s){$('toast').hidden=false;$('toast').textContent=s;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,3600)}
function select(b,s){b.classList.toggle('selected',s);b.setAttribute('aria-pressed',String(s))}
function setIcon(button,k){if(button.dataset.state!==k){button.innerHTML=icon(k);button.dataset.state=k}}
function on(id,fn){$(id).onclick=fn}
function parity(c){return c.side>0?'По одну сторону':'По разные стороны'}
function dataModel(){
 const t=replay?cursor:pausedView?pausedView.t:liveTime+(performance.now()-received);
 const data=replay?sample:pausedView?pausedView.rows:buffer;
 const compare=replay||config.compare, ref=replay?laser:config.laser;
 const limit=config.tol/100;
 const current=data.filter(s=>s.t<=t&&s.t>=t-120000&&ids.includes(s.id));
 const validSource=replay||pausedView||mode==='connected';
 const groups={},points=layout(config);
 let good=0,total=0;
 for(const id of ids){
   const series=current.filter(s=>s.id===id);
   const last=series.at(-1), age=last?t-last.t:Infinity;
   const fresh=!!(validSource&&last&&age<MAX_AGE);
   const dist=fresh?last[field]:NaN, r=horizontal(dist,config.z[id]);
   const pass=series.filter(s=>Math.abs(s[field]-ref[id])<=limit+1e-7).length;
   groups[id]={series,last,age,fresh,dist,r,delta:dist-ref[id],pass};
   if(!focus||id===focus){good+=pass;total+=series.length}
 }
 const active=ids.filter(id=>groups[id].fresh).length;
 const stream=replay?'demo':pausedView?.stream??liveStream;
 const sweep=validSource?readSweeps(current,t,stream,points,config.z,field==='raw')
   :{rows:[],fix:null,coherent:false,holding:false};
 return {t,current,ref,compare,limit,groups,points,...sweep,total,good,active};
}
function shownTag(){return replay?15:pausedView?pausedView.tag:tag}
function updateButtons(){
 select($('now'),!replay);select($('record'),replay);select($('filtered'),field==='d');select($('raw'),field==='raw');
 $('playback').hidden=!replay;document.body.classList.toggle('record',replay);
 const radio=link==='wifi'&&mode==='connected';
 const source=radio?'Wi-Fi · '+wifiIp:'USB · '+port;
 $('link').textContent=({connected:source,unpaired:'Нет привязки',busy:'Порт занят',paused:wifiEnabled?'Поиск по Wi-Fi':'USB отключён',missing:wifiEnabled?'Поиск по Wi-Fi':'Нет тэга',loading:'Поиск',error:'Ошибка USB',offline:'Нет связи',closed:'Остановлено'})[mode]||mode;
 $('link').title=radio?'Данные с тэга через роутер · локальный UDP':mode==='connected'?'Данные с тэга через USB'+(wifiEnabled?' · ждём связь по Wi-Fi':''):'';
 $('link').style.setProperty('--lamp',mode==='connected'?'#9ae97b':mode==='paused'?'#aab4bf':'#ffb67e');
 const paused=usbPaused;
 $('control').title=paused?'Возобновить чтение USB':'Освободить COM-порт'+(wifiEnabled?' · Wi-Fi продолжит работать':'');
 $('control').setAttribute('aria-label',$('control').title);
 setIcon($('control'),paused?'play':'pause');
 $('control').disabled=['offline','closed','loading','unpaired'].includes(mode);
 $('tagID').textContent='ID '+(shownTag()??'—');
 $('kind').innerHTML=icon(modelOnly(config)?'warn':'map')+(config.mode==='demo'?'Условная схема':modelOnly(config)?'Схема · уточните сторону':config.mode==='sides'?'План по замерам':'План по координатам');
 $('kind').classList.toggle('warn',modelOnly(config));
 $('refs').hidden=!view.compare;select($('refs'),refsOn);
 let note='';
 if(replay)note='';
 else if(pausedView) note='Кадр зафиксирован. Чтобы вернуться к текущим замерам, нажмите здесь.';
 else if(mode==='unpaired')note='Привяжите тэг через Pair-Tag.ps1 и перезапустите приложение. Без платы можно открыть «Запись теста».';
 else if(portalSsid&&mode==='connected'&&!radio)note='На телефоне выберите сеть '+portalSsid+' и откройте http://192.168.4.1 для настройки Wi-Fi.';
 else if(wifiEnabled&&['missing','paused','busy','error'].includes(mode))note=(paused?'USB отключён. ':'')+'Идёт поиск тэга по Wi-Fi. Проверьте, что тэг и ПК в одной локальной сети.';
 else if(mode!=='connected')note=({paused:'COM-порт свободен. Нажмите ▶ вверху, чтобы вернуться к измерениям.',busy:'Порт занят другим приложением. Подключение повторится автоматически.',offline:'Нет связи с приложением. Запустите UwbRoom.exe.',closed:'Приложение остановлено, порт освобождён.',missing:'Тэг не найден. Подключите плату по USB или откройте запись теста.',error:'Ошибка чтения USB. Идёт повторное подключение.'})[mode]||'';
 $('notice').textContent=note;$('notice').hidden=!note;$('notice').style.cursor=pausedView?'pointer':'default';
 holdBtn.hidden=replay;
 holdBtn.innerHTML=icon(pausedView?'play':'pause')+(pausedView?'Вернуться в эфир':'Заморозить экран');
}
function tableInit(){
 for(const id of ids){
   const row=document.createElement('div');row.className='anchor';row.id='a'+id;row.style.setProperty('--c',colors[id]);
   row.tabIndex=0;row.setAttribute('role','button');row.setAttribute('aria-label','Выделить якорь '+id);
   row.innerHTML='<span class="id">'+id+'</span><span class="distance"></span><span class="reference"></span><span class="diff"></span>';
   row.onclick=()=>{focus=focus===id?null:id;render()};
   row.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();row.click()}};
   $('anchors').appendChild(row);
 }
}
function render(){
 view=dataModel();const v=view;
 // A slow or stalled HTTP request must not keep an old marker on screen.
 clearTimeout(expiry);
 if(!replay&&!pausedView&&mode==='connected'){
   const times=ids.map(id=>v.groups[id].last?.t).concat(v.fix?.at)
     .filter(t=>Number.isFinite(t)&&v.t-t<MAX_AGE);
   if(times.length)expiry=setTimeout(render,Math.ceil(Math.min(...times)+MAX_AGE-v.t));
 }
 updateButtons();
 $('connected').textContent=v.active+' / 4';
 $('connected').style.setProperty('--lamp',v.active===4?'#b8ee7b':'#ffb27b');
 $('columns').children[2].textContent=v.compare?'Лазер, м':'RX, дБм';
 $('columns').children[3].textContent=v.compare?'Разница':'Качество';
 for(const id of ids){
   const g=v.groups[id],el=$('a'+id),[,dist,ref,diff]=el.children;
   el.classList.toggle('stale',!g.fresh);el.classList.toggle('focus',id===focus);
   el.setAttribute('aria-pressed',String(id===focus));
   dist.innerHTML=g.fresh?fmt(g.dist)+'<small> м</small>':'—';
   ref.textContent=v.compare?fmt(v.ref[id],3):g.fresh?fmt(g.last.rx,1):'—';
   diff.textContent=!g.fresh?'Нет связи':v.compare?signed(g.delta*100)+' см':fmt(g.last.q,0);
   diff.classList.toggle('over',v.compare&&Math.abs(g.delta)>v.limit+1e-7);
   el.title='Якорь '+id+(g.series.length?' · '+g.series.length+' замеров'+(v.compare?' · в допуске '+fmt(g.pass/g.series.length*100,1)+'%':''):'')+' · нажмите для выделения';
 }
 $('rangefoot').textContent=focus?'Выделен №'+focus+' · повторный клик сбросит выбор':'Нажмите на строку, чтобы выделить якорь';
 $('limit').textContent=v.compare?'±'+fmt(config.tol,0)+' см':'метры';
 document.querySelector('.chart h2').textContent=(v.compare?'В допуске':'Измерения')+(focus?' · №'+focus:'');
 $('percent').textContent=v.total?(v.compare?fmt(100*v.good/v.total,1)+'%':v.total):'—';
 $('counts').textContent=v.total?(v.compare?v.good+' из '+v.total+' замеров':'за период'):'Нет данных';
 const windowMs=v.current.length?Math.min(120000,Math.max(0,v.t-v.current[0].t)):0;
 $('period').innerHTML='<span>'+(v.compare?'Отклонение, см':'Дальность, м')+'</span><span>'+(replay?'Запись теста':pausedView?'Кадр':'За '+Math.round(windowMs/1000)+' с')+'</span>';
 const solution=v.fix;
 v.refPoint=refsOn&&v.compare?solveRefs(config,v.ref):null;
 const rms=solution?' · невязка '+fmt(solution.rms*100,1)+' см':'';
 const reason=field==='d'?(v.coherent?'Дальности не согласуются':'Жду 4 замера одного цикла'):(v.rows.length<3?'Жду 3 замера одного цикла':'Проверьте геометрию');
 $('pos').innerHTML=!solution?reason:(modelOnly(config)?'<b>Оценка на схеме</b>':'<b>X '+fmt(solution.x)+' &nbsp; Y '+fmt(solution.y)+' м</b>')+rms;
 if(v.holding)$('pos').innerHTML+='<small>Прошлая позиция · '+fmt((v.t-solution.at)/1000,1)+' с назад · жду новый цикл</small>';
 if(field==='d'&&v.coherent&&!v.holding&&solution?.excludedAnchor!=null){
   $('pos').innerHTML+='<small>Скачок №'+solution.excludedAnchor+' · смещение по 3 якорям, невязка по 4</small>';
 }else if(field==='d'&&v.coherent&&!v.holding&&solution?.localBias!=null){
   $('pos').innerHTML+='<small>Приблизительно · устойчивое расхождение '+fmt(solution.consistency*100,1)+' см</small>';
 }else if(field==='d'&&v.coherent&&!v.holding&&solution?.trust){
   const reduced=ids.flatMap((id,i)=>{
     const w=solution.trust[i];
     return Number.isFinite(w)&&w>=0&&w<=.95?['№'+id+'&nbsp;×'+fmt(w)]:[];
   });
   if(reduced.length)$('pos').innerHTML+='<small>Вес '+reduced.join(' · ')+'</small>';
 }
 if(field==='d'&&v.coherent&&!v.holding&&solution?.maxResidual>.20)
   $('pos').innerHTML+='<small>Наибольшая невязка радиуса '+fmt(solution.maxResidual*100,1)+' см</small>';
 if(solution&&v.refPoint&&!modelOnly(config)){
    const gap=Math.hypot(solution.x-v.refPoint.x,solution.y-v.refPoint.y);
    $('pos').innerHTML+='<small>До точки по лазеру <b style="color:'+(gap>v.limit?'var(--red)':'var(--green)')+'">'+fmt(gap*100,1)+' см</b></small>';
 }
 $('empty').hidden=v.active>0;
 $('empty').textContent=replay?'До первого замера':mode==='connected'?'Жду данные от якорей':'Нет свежих дальностей';
 $('hint').textContent=modelOnly(config)?'План предварительный. Уточните расстановку в настройках.':(config.mode==='sides'?'Ось X вдоль 24→21, ноль по Y на уровне №22. ':'Координаты заданы в метрах. ')+(v.compare?'Отклонение от лазера проверяется для неподвижного тэга.':'Сравнение с лазером отключено.');
 if(replay){$('seek').value=cursor;$('passed').textContent=clock(cursor);setIcon($('play'),playing?'pause':'play')}
 paintMap();paintPlot();
}


function ctxFor(canvas) {
 const box=canvas.getBoundingClientRect(),width=box.width,height=box.height;
 const dpr=window.devicePixelRatio||1;
 if(!width||!height)return null;
 if(canvas.width!==Math.round(width*dpr)||canvas.height!==Math.round(height*dpr)){
   canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
 }
 const c=canvas.getContext('2d');c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,width,height);
 c.lineCap='round';c.lineJoin='round';
 return {c,width,height};
}
function stroked(c,a,b,color,w=1,dash=[]){
 c.beginPath();c.setLineDash(dash);c.moveTo(...a);c.lineTo(...b);c.strokeStyle=color;c.lineWidth=w;c.stroke();c.setLineDash([]);
}
function ring(c,x,y,r,stroke,fill,width=1,dash=[]){
 if(!Number.isFinite(r)||r<=0) return;
 c.beginPath();c.arc(x,y,r,0,2*Math.PI);
 if(fill){c.fillStyle=fill;c.fill()}
 if(stroke){c.setLineDash(dash);c.lineWidth=width;c.strokeStyle=stroke;c.stroke();c.setLineDash([])}
}
function label(c,x,y,text,bg,fg,size=13,h=25){
 c.font='600 '+size+'px "Segoe UI",sans-serif';
 const w=c.measureText(text).width+18;
 c.fillStyle=bg;c.beginPath();c.roundRect(x-w/2,y-h/2,w,h,7);c.fill();
 c.textAlign='center';c.textBaseline='middle';c.fillStyle=fg;c.fillText(text,x,y+.5);
}
let viewport=null,customFit=false;
function paintMap(){
 const out=ctxFor($('floor'));if(!out)return;
 const {c,width:W,height:H}=out,{points,groups,fix,ref,compare}=view;
 let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
 for(const id of ids){
   const {x,y}=points[id],radius=customFit&&groups[id].fresh?groups[id].r:horizontal(ref[id],config.z[id]);
   const r=Number.isFinite(radius)?radius:1;
   x0=Math.min(x0,x-r);x1=Math.max(x1,x+r);y0=Math.min(y0,y-r);y1=Math.max(y1,y+r);
 }
 // Scale stays constant between frames, including when a radio drops out.
 const base=Math.min((W-45)/Math.max(x1-x0,.5),(H-58)/Math.max(y1-y0,.5));
 let s=base*zoom,cx=(x0+x1)/2,cy=(y0+y1)/2;
 if(customFit){customFit=false;locked={s:base,cx,cy,W,H}}
 if(locked&&W===locked.W&&H===locked.H){s=locked.s*zoom;cx=locked.cx;cy=locked.cy}
 const ox=W/2-cx*s+pan.x,oy=H/2+cy*s+pan.y;
 const project=p=>[ox+p.x*s,oy-p.y*s];
 viewport={s,ox,oy,pins:ids.map(id=>[id,...project(points[id])])};
 const grid=[.05,.1,.2,.25,.5,1,2,5,10,20,50,100].find(x=>x*s>=41)||100;
 const unit=grid*s;
 if(!(unit>0)||!Number.isFinite(unit))return;
 const fade=c.createRadialGradient(W*.5,H*.55,0,W*.5,H*.55,Math.max(W,H)*.8);
 fade.addColorStop(0,'#1b232c');fade.addColorStop(1,'#10151a');c.fillStyle=fade;c.fillRect(0,0,W,H);
 const snap=n=>Math.floor(n)+.5;
 for(let i=0;i<2;i++){
   const dim=i?H:W,o=i?oy:ox;
   for(let p=o%unit;p<=dim;p+=unit){
     if(p<0)continue;
     const n=Math.round((p-o)/unit);
     const color=n===0?'#34424e':'#2a333d';
     stroked(c,i?[0,snap(p)]:[snap(p),0],i?[W,snap(p)]:[snap(p),H],color,.75);
     const h=p+unit/2;
     stroked(c,i?[0,snap(h)]:[snap(h),0],i?[W,snap(h)]:[snap(h),H],'#232c34',.55);
   }
 }
 for(let x=ox%unit;x<=W;x+=unit)for(let y=oy%unit;y<=H;y+=unit){
   c.fillStyle='#455260';c.fillRect(x-1,y-1,2,2);
 }
 let rulerUnits=grid;
 if(rulerUnits*s<48)rulerUnits*=2;
 $('ruler').textContent=String(rulerUnits).replace('.',',')+' м';$('ruler').style.width=rulerUnits*s+'px';
 const order=ids.slice().sort((i,j)=>(i===focus)-(j===focus));
 for (const id of order){
   const [x,y]=project(points[id]),g=groups[id],col=colors[id],is=focus===id;
   c.globalAlpha=focus&&!is?.21:1;
   if(compare&&refsOn){
     const rr=horizontal(ref[id],config.z[id])*s;
     if(Number.isFinite(rr))ring(c,x,y,rr,col+'bf',null,1.15,[4,5]);
   }
   if(!g.fresh||!view.rows.some(row=>row.id===id))continue;
   ring(c,x,y,g.r*s,col+(focus===id?'ff':'d9'),col+(is?'16':'08'),is?2.8:1.55);
 }
 c.globalAlpha=1;
 const orderPins=[24,21,23,22].map(id=>project(points[id]));
 c.beginPath();orderPins.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.closePath();
 c.fillStyle='#b9ccdc0a';c.fill();c.setLineDash([4,5]);c.strokeStyle='#c2d6e151';c.lineWidth=1;c.stroke();c.setLineDash([]);
 if(fix&&!view.holding){
   const a=project(fix);
   for(const id of ids){
     const g=groups[id];if(!g.fresh||!Number.isFinite(g.r)||!view.rows.some(row=>row.id===id))continue;
     const b=project(points[id]),col=colors[id];
     stroked(c,b,a,focus===id?col:col+'85',focus===id?1.8:1,[3,4]);
     const len=Math.hypot(a[0]-b[0],a[1]-b[1]);
     if(focus===id&&len>45)label(c,(a[0]+b[0])/2,(a[1]+b[1])/2,fmt(g.r)+' м','#10151af5',col);
   }
 }
 let tagPoint=fix&&project(fix);
 for(const id of ids){
   const [x,y]=project(points[id]),g=groups[id],col=g.fresh?colors[id]:'#929ba5';
   const radius=focus===id?19:16;
   c.shadowColor='#080a0f66';c.shadowBlur=8;
   ring(c,x,y,radius+4,null,'#10141a');c.shadowBlur=0;
   ring(c,x,y,radius,col,col,1);
   c.font='700 14px "Segoe UI",sans-serif';c.textAlign='center';c.textBaseline='middle';c.fillStyle='#11161b';c.fillText(id,x,y);
   if(focus===id)ring(c,x,y,26,col+'94',null,1.4);
 }
 if(tagPoint){
   const [x,y]=tagPoint;
   ring(c,x,y,22,'#c6f47645','#bfff660d');ring(c,x,y,14,'#c6f47690','#c6f47629');
   ring(c,x,y,8.5,'#182115','#c6f476',3);
   const spots=[[0,-36],[0,36],[-59,0],[59,0],[-47,-30],[47,-30]];
   const chosen=spots.find(([i,j])=>x+i>40&&x+i<W-40&&y+j>19&&y+j<H-19&&viewport.pins.every(([,a,b])=>Math.abs(a-x-i)>58||Math.abs(b-y-j)>34));
   if(chosen) label(c,x+chosen[0],y+chosen[1],view.holding?'Прошлая':'Тэг '+(shownTag()??'—'),'#c6f476','#182115',13,26);
 }
 if(view.refPoint){
   const [a,b]=project(view.refPoint);
   if(tagPoint)stroked(c,tagPoint,[a,b],'#ffffffad',1.2,[2,3]);
   for(const [w,col] of [[4.5,'#10151ad9'],[2.2,'#fff']]){
     stroked(c,[a-6,b],[a+6,b],col,w);stroked(c,[a,b-6],[a,b+6],col,w);
   }
 }
}
let locked=null;
function fit(){locked=null;customFit=true;zoom=1;pan={x:0,y:0};paintMap()}
function changeZoom(f,x=$('floor').clientWidth/2,y=$('floor').clientHeight/2){
 const n=Math.min(9,Math.max(.35,zoom*f)),factor=n/zoom;
 pan.x=pan.x*factor+(1-factor)*(x-$('floor').clientWidth/2);
 pan.y=pan.y*factor+(1-factor)*(y-$('floor').clientHeight/2);
 zoom=n;paintMap();
}
const floor=$('floor');
floor.addEventListener('wheel',e=>{e.preventDefault();changeZoom(e.deltaY<0?1.12:1/1.12,e.offsetX,e.offsetY)},{passive:false});
floor.onpointerdown=e=>{
 if(!viewport||e.button!==0)return;
 const pin=viewport.pins.find(([,x,y])=>Math.hypot(x-e.offsetX,y-e.offsetY)<23);
 drag={x:e.clientX,y:e.clientY,...{px:pan.x,py:pan.y},pin:pin?.[0],moved:false,original:structuredClone(view.points)};
 floor.setPointerCapture(e.pointerId);
};
floor.onpointermove=e=>{
 if(!drag||!floor.hasPointerCapture(e.pointerId))return;
 const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
 if(!drag.moved&&Math.hypot(dx,dy)<5)return;
 drag.moved=true;
 if(drag.pin&&config.mode==='xy'){
   const v=drag.original[drag.pin];const step=viewport.s;
   if(!drag.frame){drag.frame={s:step/zoom,cx:(floor.clientWidth/2+pan.x-viewport.ox)/step,cy:(viewport.oy-floor.clientHeight/2-pan.y)/step,W:floor.getBoundingClientRect().width,H:floor.getBoundingClientRect().height};locked=drag.frame}
   config.xy[drag.pin]={x:+(v.x+dx/step).toFixed(3),y:+(v.y-dy/step).toFixed(3)};
   render();
 } else {pan={x:drag.px+dx,y:drag.py+dy};paintMap()}
};
floor.onpointerup=e=>{
 if(!drag)return;
 if(!drag.moved){focus=focus===drag.pin?null:drag.pin||null;render()}
 else if(drag.pin&&config.mode==='xy'){cfg=config;persist()}
 else if(drag.pin)toast('Для перемещения якорей выберите «По координатам» в настройках.');
 drag=null;
};
floor.onpointercancel=()=>{if(drag?.pin&&config.mode==='xy')config.xy=drag.original;drag=null;render()};
on('plus',()=>changeZoom(1.25));on('minus',()=>changeZoom(.8));on('fit',fit);
floor.ondblclick=fit;
on('refs',()=>{refsOn=!refsOn;render();if(refsOn)toast('Пунктир — лазерные радиусы. Белый крест — расчёт по лазеру.')});
function paintPlot(){
 const el=$('plot'),o=ctxFor(el);if(!o)return;
 const {c,width:W,height:H}=o,v=view;
 const left=34,right=W-4,base=H-11,top=10;
 const second=Math.max(15,Math.min(120,Math.ceil((v.t-(v.current[0]?.t??v.t))/15000)*15));
 const start=v.t-1000*second,range=v.compare?v.limit:1;
 const displayed=ids.filter(id=>!focus||focus===id);
 const data=displayed.flatMap(id=>v.groups[id].series.map(p=>v.compare?p[field]-v.ref[id]:p[field]));
 const max=Math.max(v.compare?range*1.35:1,...data.map(a=>Math.abs(a)*1.13));
 const a=v.compare?-max:0;
 const X=t=>left+(right-left)*(t-start)/(1000*second);
 const Y=n=>base-(base-top)*(n-a)/(max-a);
 c.font='11px "Segoe UI",sans-serif';c.textBaseline='middle';c.textAlign='right';
 if(v.compare){c.fillStyle='#b5e6720b';c.fillRect(left,Y(range),right-left,Y(-range)-Y(range))}
 for(const u of v.compare?[range,0,-range]:[0,max/2,max]){
   const y=Y(u);
   stroked(c,[left,y],[right,y],u===0?'#51606a':'#445040',1,u===0?[]:[4,4]);
   c.fillStyle='#a8b2bc';c.fillText(v.compare?(u?signed(100*u,0):'0'):fmt(u,1),left-6,y);
 }
 for(const id of displayed){
   const seq=v.groups[id].series;
   c.beginPath();c.strokeStyle=colors[id];c.lineWidth=focus?2.2:1.5;
   let prev=null,vx,vy;
   for(const p of seq){
     if(p.t<start)continue;
     vx=X(p.t);vy=Y(v.compare?p[field]-v.ref[id]:p[field]);
     if(!prev||p.t-prev.t>2500)c.moveTo(vx,vy);else c.lineTo(vx,vy);
     prev=p;
   }
   c.stroke();if(prev)ring(c,vx,vy,2.4,null,colors[id]);
 }
 if(chartHit!=null&&v.current.length){
   const sx=Math.max(left,Math.min(right,chartHit)),at=start+(sx-left)/(right-left)*second*1000;
   stroked(c,[sx,top],[sx,base],'#e1ebf777');
   const lines=[];
   for(const id of displayed){
     const near=v.groups[id].series.reduce((a,b)=>!a||Math.abs(b.t-at)<Math.abs(a.t-at)?b:a,null);
     if(near&&Math.abs(near.t-at)<1200)lines.push([id,v.compare?signed((near[field]-v.ref[id])*100)+' см':fmt(near[field])+' м']);
   }
   const z=sx>W/2?sx-104:sx+6;
   if(lines.length){c.fillStyle='#0c1015ed';c.beginPath();c.roundRect(z,3,98,Math.min(H-4,lines.length*18+10),6);c.fill();
    c.font='12px "Segoe UI"';c.textAlign='left';lines.forEach(([id,value],i)=>{c.fillStyle=colors[id];c.fillText(id+'   '+value,z+8,15+i*Math.min(18,(H-12)/lines.length))})}
 }
}
$('plot').onpointermove=e=>{chartHit=e.offsetX;paintPlot()};
$('plot').onpointerleave=()=>{chartHit=null;paintPlot()};


let draft;
function persist(){try{localStorage.setItem(storeKey,JSON.stringify(cfg))}catch{toast('Не удалось сохранить настройки в браузере.')}}
function num(str){str=String(str).trim().replace(',','.');return /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(str)?Number(str):NaN}
function populate(c){
 draft=structuredClone(c);
 if(!ids.every(id=>draft.xy[id]))draft.xy=structuredClone(layout(c));
 $('fields').innerHTML='<span>ID</span><span>X, м</span><span>Y, м</span><span>Высота, м</span><span>Лазер, м</span>'+
 ids.map(id=>'<b style="color:'+colors[id]+'">'+id+'</b>'+['x','y','z','ref'].map((k,j)=>{
   const v=[draft.xy[id].x,draft.xy[id].y,draft.z[id],draft.laser[id]][j];
   return '<input id="'+k+id+'" inputmode="decimal" aria-label="'+['X','Y','Высота','Лазер'][j]+' №'+id+'" value="'+fmt(v,3)+'">';
 }).join('')).join('');
 $('sides').innerHTML=pairs.map(k=>'<label>'+k.replace('-',' ↔ ')+'<input id="s'+k+'" inputmode="decimal" placeholder="необяз." value="'+(draft.sides[k]!=null?fmt(draft.sides[k],3):'')+'"></label>').join('')+
 '<label class="sidesChoice">№23 и №24 относительно линии 21–22<select id="side"><option value="-1">По разные стороны</option><option value="1">По одну сторону</option></select></label>';
 $('side').value=String(draft.side);
 $('tol').value=String(c.tol);$('laserOn').checked=draft.compare;
 $('err').textContent='';
 setMode(draft.mode);
}
function getSettings(){
 const c=structuredClone(draft);
 c.tol=num($('tol').value);
 if(!Number.isInteger(c.tol)||c.tol<1||c.tol>500)throw Error('Укажите целый допуск от 1 до 500 см.');
 c.compare=$('laserOn').checked;
 for(const id of ids){
   const x=num($('x'+id).value), y=num($('y'+id).value), z=num($('z'+id).value), l=num($('ref'+id).value);
   if(!Number.isFinite(z)||Math.abs(z)>100)throw Error('Проверьте высоту №'+id);
   if(!Number.isFinite(l)||l<=Math.abs(z)||l>100)throw Error('Лазерная дальность №'+id+' должна быть больше перепада высот.');
   c.z[id]=z;c.laser[id]=l;
   if(c.mode==='xy'){
     if(![x,y].every(v=>Number.isFinite(v)&&Math.abs(v)<=1000))throw Error('Проверьте координаты №'+id);
     c.xy[id]={x,y};
   }
 }
 if(c.mode==='sides'){
   for(const k of pairs){
     const v=$('s'+k).value;
     c.sides[k]=k==='23-24'&&!v.trim()?null:num(v);
   }
   c.side=Number($('side').value);c.sure=true;
   c.xy=fromSides(c).points;
 }
 const pts=layout(c);
 if(!Geo.solve(ids.map(id=>({...pts[id],r:c.laser[id]}))))throw Error('Якоря должны задавать плоскость. Проверьте координаты.');
 return c;
}
function setMode(m){
 draft.mode=m;
 document.querySelectorAll('[data-mode]').forEach(b=>select(b,b.dataset.mode===m));
 $('sides').hidden=m!=='sides';
 for(const id of ids){$('x'+id).disabled=$('y'+id).disabled=m!=='xy'}
 preview();
}
function preview(){
 try{
   $('side').disabled=$('s23-24').value.trim().length>0;
   const c=getSettings(),p=layout(c);
   if(c.mode!=='xy')for(const id of ids){$('x'+id).value=fmt(p[id].x,3);$('y'+id).value=fmt(p[id].y,3)}
   const sep=Math.hypot(p[23].x-p[24].x,p[23].y-p[24].y);
   const est=solveRefs(c,c.laser);
   let text=c.mode==='sides'?'№24 и №21 сверху. Расчёт 23–24 ≈ '+fmt(sep,3)+' м. ':c.mode==='xy'?'Пины можно двигать мышью прямо на плане. ':'Условные направления. Эта схема не определяет реальную позицию. ';
   if(c.mode==='sides'&&c.sides['23-24'])text+='Максимальное расхождение сторон '+fmt(fromSides(c).maxError*100,1)+' см. ';
   if(c.mode!=='demo'&&est)text+='Невязка по лазеру '+fmt(est.rms*100,1)+' см.';
   $('method').textContent=text;$('err').textContent='';
 }catch(e){$('err').textContent=e.message;$('method').textContent=''}
}
function openSettings(){populate(cfg);$('settings').showModal()}
on('configure',openSettings);on('kind',openSettings);on('cancel',()=>$('settings').close());
on('reset',()=>populate(defaultConfig()));
document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>setMode(b.dataset.mode));
$('form').oninput=preview;
$('form').onsubmit=e=>{
 e.preventDefault();
 try{cfg=getSettings();config=cfg;persist();zoom=1;locked=null;pan={x:0,y:0};$('settings').close();render();toast('Настройки сохранены на этом ПК.')}
 catch(err){$('err').textContent=err.message}
};
function switchSource(recording){
 replay=recording;pausedView=null;playing=false;focus=null;cursor=120000;
 if(recording&&!sample.length)toast('Запись ещё загружается.');
 render()
}
on('now',()=>switchSource(false));on('record',()=>switchSource(true));
on('raw',()=>{field='raw';render()});on('filtered',()=>{field='d';render()});
on('play',()=>{
 playing=!playing;if(cursor>=120000)cursor=0;
 stamp=performance.now();render();
});
$('seek').oninput=e=>{playing=false;cursor=Number(e.target.value);render()};
on('speed',()=>{speed=speed===4?1:speed*2;$('speed').textContent=speed+'×'});
setInterval(()=>{
 if(!playing||!replay)return;
 const t=performance.now();cursor=Math.min(120000,cursor+speed*(t-stamp));stamp=t;
 if(cursor>=120000)playing=false;render();
},100);
function toggleHold(){
 if(!pausedView)pausedView={t:view.t,rows:buffer.slice(),stream:liveStream,tag};
 else pausedView=null;
 render();
}
on('notice',()=>{if(pausedView)toggleHold()});on('hold',toggleHold);
on('options',()=>{$('drop').hidden=!$('drop').hidden});
document.addEventListener('click',e=>{if(!e.target.closest('#options'))$('drop').hidden=true});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){$('drop').hidden=true;focus=null;render()}});
function download(){
 const data=replay?sample:view.current;
 if(!data.length)return toast('Пока нет замеров для выгрузки.');
 const rows=['Время_мс;ID;raw_м;distance_м;лазер_м;raw_ошибка_см;distance_ошибка_см;rx_dbm;fp_dbm;quality;Источник'];
 for(const x of data){
   const ref=view.ref[x.id],show=view.compare&&Number.isFinite(ref);
   rows.push([x.t,x.id,fmt(x.raw),fmt(x.d),show?fmt(ref,3):'',show?fmt((x.raw-ref)*100,1):'',show?fmt((x.d-ref)*100,1):'',fmt(x.rx,1),fmt(x.fp,1),fmt(x.q,1),replay?'Запись':x.link==='wifi'?'Wi-Fi':x.link==='usb'?'USB':''].join(';'))
 }
 const a=document.createElement('a');
 a.href=URL.createObjectURL(new Blob(['\ufeff'+rows.join('\r\n')],{type:'text/csv;charset=utf-8'}));
 a.download='UWB-'+(replay?'demo':'live-'+Date.now())+'.csv';a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
on('savecsv',download);on('export',download);
async function command(k){
 const r=await fetch('/'+k,{method:'POST',signal:AbortSignal.timeout(4000)});
 if(!r.ok)throw Error('Не удалось выполнить команду, код '+r.status);
}
on('control',async()=>{
 const pausing=!usbPaused;
 try{await command(pausing?'pause':'resume');pausedView=null;usbPaused=pausing;if(link!=='wifi')mode=pausing?'paused':'loading';render();toast(pausing?'Чтение USB остановлено. Порт свободен.':'Подключаю USB…')}
 catch(e){toast(e.message)}
});
on('exit',async()=>{
 if(!confirm('Освободить порт и остановить приложение на этом ПК?'))return;
 try{await command('stop');closed=true;mode='closed';pausedView=null;switchSource(false)}catch(e){toast(e.message)}
});
async function poll(){
 if(closed)return;
 try{
   const requested=performance.now();
   const r=await fetch('/data?after='+after,{cache:'no-store',signal:AbortSignal.timeout(2500)});
   if(!r.ok)throw Error();
   const j=await r.json();
   if(closed)return;
   if(run&&run!==j.run){after=0;buffer=[];run=j.run;mode='loading';link='';tag=null;return}
   run=j.run;port=j.port;tag=j.tag;mode=j.status;
   link=j.link||'';wifiIp=j.wifiIp||'';usbPaused=j.usbPaused??(mode==='paused');
   portalSsid=j.portalSsid||'';wifiEnabled=!!j.wifiEnabled;
   // Count the local HTTP wait conservatively so a delayed response cannot
   // rejuvenate a point that already reached its age limit.
   liveTime=j.now;received=requested;
   if(link==='wifi'||link==='usb'){
     const stream=[run,tag,link,link==='wifi'?j.wifiBoot:''].join('/');
     if(liveStream!==stream){buffer=[];liveStream=stream}
     const rows=j.samples.filter(s=>s.link===link&&(s.tag==null||s.tag===tag)&&
       (link!=='wifi'||s.boot===j.wifiBoot)&&ids.includes(s.id));
     buffer=buffer.concat(rows);
   }
   buffer=buffer.filter(x=>x.t>=j.now-120000);
   after=j.seq;
 }catch(e){if(!closed)mode='offline'}
 finally{
   if(!closed){
     if(!replay&&!pausedView)render();else updateButtons();
     setTimeout(poll,document.hidden?1000:190);
   }
 }
}
tableInit();
$('record').disabled=true;
fetch('/sample.json').then(r=>r.json()).then(data=>{sample=data;$('record').disabled=false;if(replay)render()}).catch(()=>toast('Запись теста не найдена'));
new ResizeObserver(()=>{paintMap();paintPlot()}).observe(floor);
new ResizeObserver(()=>paintPlot()).observe($('plot'));
render();poll();
