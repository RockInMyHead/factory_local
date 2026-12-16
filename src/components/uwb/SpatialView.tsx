import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Grid3X3, Maximize, Minus, Plus, RotateCcw } from 'lucide-react';
import './SpatialView.css';

type XYZ = { x:number; y:number; z:number };
type Screen = { x:number; y:number };
type SpatialProps = {
    anchors: (XYZ & {id:number})[];
    ranges: {anchor_id:number; m:number}[];
    position: (XYZ & {approximate?:boolean}) | null;
    trail: (XYZ & {breakBefore?:boolean})[];
    showSpheres: boolean;
};

const colors: Record<number,string> = {21:'#1f70bc',22:'#bd5810',23:'#7850bd',24:'#0c7a86'};
const camera = { yaw:.92, pitch:.57, zoom:1, fit:false };
const height = 410;
const valid = (p:XYZ) => [p.x,p.y,p.z].every(Number.isFinite);
const clamp = (n:number, min:number, max:number) => Math.max(min, Math.min(n,max));
const metres = (n:number) => n.toLocaleString('ru-RU',{maximumFractionDigits:2})+' м';
const xy = (p:Screen) => p.x.toFixed(2)+' '+p.y.toFixed(2);
const floor = (p:XYZ) => ({...p,y:0});

function scene(anchors:SpatialProps['anchors'], radii:Map<number,number>, width:number, view:typeof camera) {
    const {yaw,pitch,zoom,fit} = view;
    const c=Math.cos(yaw), s=Math.sin(yaw), u=Math.cos(pitch), v=Math.sin(pitch);
    // Orthographic world basis. X and Z span the floor. Positive Y projects upward.
    const X={x:c,y:s*v}, Y={x:0,y:-u}, Z={x:-s,y:c*v};
    const rotate = (p:XYZ) => ({x:c*p.x-s*p.z, y:v*(s*p.x+c*p.z)-u*p.y});
    const xs=anchors.map(a=>a.x), zs=anchors.map(a=>a.z);
    const span=Math.max(2,Math.max(...xs)-Math.min(...xs),Math.max(...zs)-Math.min(...zs));
    const decade=10**Math.floor(Math.log10(span/8));
    const step=[1,2,5,10].find(d=>d*decade>=span/8)!*decade;
    const limits = (values:number[]) => [
        Math.floor(Math.min(...values)/step-.35)*step,
        Math.ceil(Math.max(...values)/step+.35)*step
    ];
    const [x0,x1]=limits(xs), [z0,z1]=limits(zs);
    const corners=[{x:x0,y:0,z:z0},{x:x1,y:0,z:z0},{x:x1,y:0,z:z1},{x:x0,y:0,z:z1}];
    const bounds=corners.map(rotate);
    anchors.forEach(a=>{
        const {x,y}=rotate(a);
        const r=fit ? radii.get(a.id)??0 : 0;
        bounds.push({x:x-r,y:y-r},{x:x+r,y:y+r});
    });
    const sx=bounds.map(p=>p.x), sy=bounds.map(p=>p.y);
    const left=Math.min(...sx), right=Math.max(...sx), top=Math.min(...sy), bottom=Math.max(...sy);
    const scale=zoom*Math.min(Math.max(80,width-90)/(right-left),(height-86)/(bottom-top));
    const project = (point:XYZ) => {
        const p=rotate(point);
        return {x:width/2+(p.x-(left+right)/2)*scale,y:height/2+(p.y-(top+bottom)/2)*scale};
    };
    const grid=[];
    for (let i=0;i<=Math.round((x1-x0)/step);i++) {
        const x=x0+i*step;
        grid.push('M'+xy(project({x,y:0,z:z0}))+'L'+xy(project({x,y:0,z:z1})));
    }
    for (let i=0;i<=Math.round((z1-z0)/step);i++) {
        const z=z0+i*step;
        grid.push('M'+xy(project({x:x0,y:0,z}))+'L'+xy(project({x:x1,y:0,z})));
    }
    return {X,Y,Z,project,scale,step,grid:grid.join(''),floorPoints:corners.map(p=>xy(project(p))).join(' ')};
}

function Sphere({basis,radius}:{basis:ReturnType<typeof scene>; radius:number}) {
    const {X,Y,Z}=basis;
    // Circles in each of the three coordinate planes, plus two parallels.
    // The projected silhouette of a sphere is a circle at every camera angle.
    const ring=(a:Screen,b:Screen,level=0)=>(
        <circle r={radius*Math.sqrt(1-level*level)} vectorEffect="non-scaling-stroke"
            transform={`matrix(${a.x} ${a.y} ${b.x} ${b.y} 0 ${Y.y*radius*level})`}/>
    );
    return <g stroke="currentColor" fill="none" strokeWidth="1">
        <circle r={radius} strokeOpacity=".66" fill="currentColor" fillOpacity=".025"/>
        <g strokeOpacity=".34">{ring(X,Y)}{ring(Z,Y)}{ring(X,Z)}</g>
        <g strokeOpacity=".24" strokeDasharray="4 4">{ring(X,Z,.5)}{ring(X,Z,-.5)}</g>
    </g>;
}

// Route callouts around nearby labels and keep them legible on a narrow view.
function calloutLayout(items: (Screen & {key:string; text:string; color:string; tag:boolean})[], width:number) {
    const used=[{x:48,y:height-50,w:88,h:88},...items.map(p=>({x:p.x,y:p.y,w:20,h:20}))];
    return items.filter(p=>p.x>=0&&p.x<=width&&p.y>=0&&p.y<=height).map(p=>{
        const w=Math.ceil(p.text.length*7+18);
        const side=(w/2+18)*(p.x>width/2?1:-1);
        const offsets=p.tag?[[-side,0],[side,0],[0,-28],[0,28]]:[[0,-28],[0,28],[side,0],[-side,0]];
        for(const h of [-30,30,-60,60,-90,90]) {
            offsets.push([side,h],[-side,h],[0,h]);
        }
        let x=0,y=0,best=Infinity;
        for(const [dx,dy] of offsets) {
            const cx=clamp(p.x+dx,w/2+5,width-w/2-5), cy=clamp(p.y+dy,16,height-16);
            const overlap=used.reduce((sum,q)=>sum+Math.max(0,(w+q.w)/2+4-Math.abs(q.x-cx))*
                Math.max(0,(22+q.h)/2+3-Math.abs(q.y-cy)),0);
            if(overlap<best){x=cx;y=cy;best=overlap}
            if(!overlap)break;
        }
        used.push({x,y,w,h:22});
        return <g key={p.key}>
            <line x1={p.x} y1={p.y} x2={x} y2={y} stroke={p.color} opacity=".6" strokeDasharray="2 2"/>
            <rect x={x-w/2} y={y-11} width={w} height="22" rx="6"
                  fill={p.tag?p.color:'#fff'} stroke={p.color} strokeOpacity=".55"/>
            <text x={x} y={y+4} fill={p.tag?'white':p.color} textAnchor="middle">{p.text}</text>
        </g>;
    });
}

export default function SpatialView({anchors,ranges,position,trail,showSpheres}:SpatialProps) {
    const svg=useRef<SVGSVGElement>(null);
    const drag=useRef<{id:number; x:number; y:number; yaw:number; pitch:number}|null>(null);
    const [width,setWidth]=useState(760);
    const [view,setView]=useState(camera);
    const zoomBy=(factor:number)=>setView(v=>({...v,zoom:clamp(v.zoom*factor,.2,6)}));
    useEffect(()=>{
        const el=svg.current;
        if(!el)return;
        const resize=()=>{if(el.clientWidth>0)setWidth(el.clientWidth)};
        const watcher=typeof ResizeObserver==='undefined'?null:new ResizeObserver(resize);
        watcher?.observe(el);
        resize();
        const wheel=(e:WheelEvent)=>{
            if(document.activeElement!==el || e.ctrlKey)return;
            e.preventDefault();
            zoomBy(Math.exp(clamp(-e.deltaY*.002,-.3,.3)));
        };
        el.addEventListener('wheel',wheel,{passive:false});
        return ()=>{watcher?.disconnect();el.removeEventListener('wheel',wheel)};
    },[]);

    function start(e:PointerEvent<SVGSVGElement>) {
        if(e.button!==0 || drag.current)return;
        e.currentTarget.focus({preventScroll:true});
        e.currentTarget.setPointerCapture?.(e.pointerId);
        drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,yaw:view.yaw,pitch:view.pitch};
    }
    function rotate(e:PointerEvent<SVGSVGElement>) {
        const p=drag.current;
        if(!p||e.pointerId!==p.id)return;
        setView(v=>({...v,yaw:p.yaw+(e.clientX-p.x)*.009,pitch:clamp(p.pitch+(e.clientY-p.y)*.007,.06,1.56)}));
    }
    function stop(e:PointerEvent<SVGSVGElement>) {
        if(drag.current?.id===e.pointerId)drag.current=null;
    }
    function keys(e:KeyboardEvent<SVGSVGElement>){
        const {key}=e;
        if(key==='Home')setView(camera);
        else if(key==='+'||key==='=')zoomBy(1.25);
        else if(key==='-')zoomBy(.8);
        else if(key==='ArrowLeft'||key==='ArrowRight')setView(v=>({...v,yaw:v.yaw+(key==='ArrowLeft'?-.13:.13)}));
        else if(key==='ArrowDown'||key==='ArrowUp')setView(v=>({...v,pitch:clamp(v.pitch+(key==='ArrowDown'?-.1:.1),.06,1.56)}));
        else return;
        e.preventDefault();
    }

    const stations=anchors.filter(valid);
    const radii=new Map(ranges.filter(r=>Number.isFinite(r.m)&&r.m>0).map(r=>[r.anchor_id,r.m]));
    const show=showSpheres && stations.some(a=>radii.has(a.id));
    const basis=scene(stations.length?stations:[{id:0,x:0,y:0,z:0}],radii,width,{...view,fit:view.fit&&show});
    const {project,scale,step}=basis;
    const pins=stations.map(a=>({...project(a),id:a.id,foot:project(floor(a)),m:radii.get(a.id),color:colors[a.id]??'#397fc8'}));
    const tag=position&&valid(position)?{...project(position),foot:project(floor(position)),
        color:position.approximate?'#98530d':'#113965',text:(position.approximate?'≈ ':'')+'Тэг · Y '+metres(position.y)}:null;
    const labels=calloutLayout([
        ...(tag?[{...tag,key:'tag',tag:true}]:[]),
        ...pins.map(a=>({...a,key:String(a.id),tag:false,text:'№'+a.id+(a.m!=null?' · '+metres(a.m):'')}))
    ],width);
    let path='',pen=false;
    for(const p of trail) {
        if(!valid(p)){pen=false;continue}
        path+=(pen&&!p.breakBefore?'L':'M')+xy(project(p));
        pen=true;
    }
    const scaleLength=step*scale;
    return <div className="uwb-space">
        <div className="uwb-space-tools">
            <span><Grid3X3 size={15}/>Шаг {metres(step)}</span>
            <div>
                <button type="button" aria-label="Вписать сферы" title="Вписать сферы" aria-pressed={show&&view.fit}
                        disabled={!show} onClick={()=>setView(v=>({...v,fit:!v.fit,zoom:1}))}><Maximize size={16}/></button>
                <button type="button" aria-label="Уменьшить масштаб" disabled={view.zoom<=.2} onClick={()=>zoomBy(.8)}><Minus size={16}/></button>
                <output aria-label="Масштаб вида">{Math.round(view.zoom*100)}%</output>
                <button type="button" aria-label="Увеличить масштаб" disabled={view.zoom>=6} onClick={()=>zoomBy(1.25)}><Plus size={16}/></button>
                <button type="button" aria-label="Сбросить вид" title="Сбросить вид" onClick={()=>setView(camera)}><RotateCcw size={16}/></button>
            </div>
        </div>
        <svg ref={svg} className="uwb-space-scene" role="img" aria-label="Якоря и тэг в пространстве XYZ"
             tabIndex={0} viewBox={`0 0 ${width} ${height}`} onPointerDown={start} onPointerMove={rotate}
             onPointerCancel={stop} onPointerUp={stop} onLostPointerCapture={stop} onKeyDown={keys}>
            <desc>Перетащите для поворота или используйте стрелки. После выбора вида колесо меняет масштаб. Home сбрасывает вид.</desc>
            <polygon points={basis.floorPoints} fill="#e2edf7" stroke="#90b0ca"/>
            <path d={basis.grid} stroke="#afc7dc" fill="none"/>
            {show&&pins.map(a=>a.m!=null&&<g key={a.id} color={a.color} transform={`translate(${xy(a)})`} data-sphere={a.id}>
                <Sphere basis={basis} radius={scale*a.m}/>
            </g>)}
            {pins.map(a=><g key={a.id} stroke={a.color} opacity=".68">
                <path d={'M'+xy(a)+'L'+xy(a.foot)} strokeDasharray="4 3"/>
                <ellipse cx={a.foot.x} cy={a.foot.y} rx="5" ry={5*Math.sin(view.pitch)} fill="white"/>
            </g>)}
            {path&&<path data-trail="" d={path} fill="none" stroke="#1364ae" strokeWidth="2.6" strokeLinejoin="round" strokeLinecap="round"/>}
            {pins.map(a=><g key={a.id} data-anchor={a.id}>
                <circle cx={a.x} cy={a.y} r="6" fill={a.color} stroke="white" strokeWidth="2"/>
            </g>)}
            {tag&&<g data-tag="">
                <path d={'M'+xy(tag)+'L'+xy(tag.foot)} stroke={tag.color} strokeWidth="1.5" strokeDasharray="3 3"/>
                <ellipse cx={tag.foot.x} cy={tag.foot.y} rx="8" ry={8*Math.sin(view.pitch)} fill={tag.color} opacity=".3"/>
                <circle cx={tag.x} cy={tag.y} r="12" fill={tag.color} opacity=".2"/>
                <circle cx={tag.x} cy={tag.y} r="7" stroke="white" strokeWidth="2.5" fill={tag.color}/>
            </g>}
            {labels}
            <g transform={`translate(48 ${height-48})`}>
                <circle r="42" stroke="#c9dcea" fill="white" fillOpacity=".92"/>
                {(['X','Y','Z'] as const).map((axis,i)=>{
                    const {x,y}=basis[axis],color=['#af491c','#007364','#245caa'][i];
                    return <g key={axis} fill={color}>
                        <line x2={23*x} y2={23*y} stroke={color} strokeWidth="2"/>
                        <circle cx={23*x} cy={23*y} r="2.5"/>
                        <text textAnchor="middle" x={33*x} y={33*y+4}>{axis}</text>
                    </g>;
                })}
            </g>
            {scaleLength>=24&&scaleLength<width/3&&<g transform={`translate(${width-20-scaleLength} ${height-20})`}>
                <path d={`M0 -5 V0 H${scaleLength} V-5`} fill="none" stroke="#365572" strokeWidth="1.5"/>
                <text x={scaleLength/2} y="-10" textAnchor="middle" fill="#365572">{metres(step)}</text>
            </g>}
            {!stations.length&&<text x={width/2} y={height/2} textAnchor="middle" fill="#365572">Задайте координаты якорей</text>}
        </svg>
    </div>;
}
