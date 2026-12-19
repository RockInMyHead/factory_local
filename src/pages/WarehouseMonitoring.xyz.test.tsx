import {act, cleanup, fireEvent, render,screen,waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import WarehouseMonitoring from './WarehouseMonitoring';

vi.hoisted(()=>vi.stubEnv('VITE_SCLAD_LIVE_RANGES','true'));
vi.mock('@/components/warehouse/WarehouseHeader',()=>({WarehouseHeader:()=>null}));
vi.mock('@/store/authStore',()=>({useAuthStore:selector=>selector({token:'test',user:{id:5,role:'director',companyId:1}})}));

const pins=[[0,.3,0],[0,2.4,5],[2,.3,5],[2,2.4,0]].map(([x,height,z],i)=>({id:21+i,x,height,z}));
const xyz={version:1,mode:'xyz',tagId:15,tagHeight:0,centerX:1,centerZ:2.5,anchors:pins};
const plan={roomId:'room',floorIndex:0,width:4,depth:7,updatedAt:'2026-12-17',elements:[],uwbSurvey:xyz};
const snapshot={warehouse2DPlans:{'room:0':plan},rooms:[{id:'room',name:'Test',floors:1}],
    activeRoomId:'room',activeFloorIndex:0,shelves:[],floorZones:[]};
beforeEach(()=>{
    localStorage.clear();
    vi.spyOn(document,'hidden','get').mockReturnValue(false);
    if (!AbortSignal.any) vi.stubGlobal('AbortSignal',{any:signals=>signals[0],timeout:()=>new AbortController().signal});
    vi.stubGlobal('ResizeObserver',class {observe(){} disconnect(){}});
});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});
async function openPage(pinsOnPlan=pins,tagId=15){
    let seq=1;
    const writes=[];
    const state={...snapshot,warehouse2DPlans:{'room:0':{...plan,uwbSurvey:{...xyz,anchors:pinsOnPlan}}}};
    vi.stubGlobal('fetch',vi.fn(async (url:string,init:RequestInit)=>{
        if(url==='/api/warehouse/state')return {ok:true,json:async()=>state};
        if(url==='/api/warehouse/uwb-survey'&&init.method==='PUT'){
            writes.push(JSON.parse(String(init.body)));return {ok:false,status:409};
        }
        if(url!=='/api/uwb/ranges')throw Error('Unexpected request');
        const frame={tag_id:tagId,boot:'1234abcd',wifi_connected:true,received_at:Date.now()/1000,
            ranges:pins.map(a=>({anchor_id:a.id,seq:seq++,age_ms:85,m:Math.hypot(a.x-1.1,a.height-1.55,a.z-2.2)}))};
        return {ok:true,json:async()=>({state:'connected',frame})};
    }));
    await act(async()=>{render(<MemoryRouter><WarehouseMonitoring/></MemoryRouter>)});
    return writes;
}
it('shows XYZ in drawing axes, displays the true spheres and only saves the chosen floor on demand',async()=>{
    const writes=await openPage();
    const marker=()=>document.querySelector<HTMLElement>('.uwb-survey-position');
    await waitFor(()=>expect(Number(marker()?.dataset.y)).toBeCloseTo(1.55,7));
    expect(Number(marker().dataset.x)).toBeCloseTo(1.1,7);
    expect(Number(marker().dataset.z)).toBeCloseTo(2.2,7);
    expect(document.querySelectorAll('[data-sphere]')).toHaveLength(4);
    expect(screen.queryByLabelText('Высота метки, м')).not.toBeInTheDocument();
    fireEvent.click(document.querySelector('.uwb-anchor-list button'));
    fireEvent.change(screen.getByLabelText('Y, м'),{target:{value:'0.45'}});
    expect(writes).toEqual([]);
    fireEvent.click(screen.getByRole('button',{name:'Сохранить на складе'}));
    expect(await screen.findByText(/План изменился на сервере/)).toBeInTheDocument();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({roomId:'room',floorIndex:0,expectedSurvey:xyz,expectedUpdatedAt:plan.updatedAt});
    expect(writes[0].survey.anchors[0]).toEqual({id:21,x:0,z:0,height:.45});
    expect(screen.getByLabelText('Y, м')).toHaveValue(.45);
});
it('holds a new spatial floor until every antenna height is measured, including zero',async()=>{
    const writes=await openPage(pins.map(a=>({...a,height:null})));
    expect(document.querySelector('.uwb-geometry-warning')).toHaveTextContent('Задайте высоту Y');
    expect(document.querySelector('.uwb-survey-position')).toBeNull();
    expect(screen.getByRole('button',{name:'3D · Сферы'})).toBeDisabled();
    for(const [i,y] of [0,2.4,.3,2.4].entries()){
        fireEvent.click(document.querySelectorAll('.uwb-anchor-list button')[i]);
        const field=screen.getByLabelText('Y, м');
        expect(field).toHaveValue(null);
        fireEvent.change(field,{target:{value:String(y)}});
    }
    expect(screen.getByRole('button',{name:'Сохранить на складе'})).toBeEnabled();
    expect(writes).toEqual([]);
});
it('does not silently use the preset height on a coplanar survey',async()=>{
    await openPage(pins.map(a=>({...a,height:2})));
    expect(document.querySelector('.uwb-geometry-warning')).toHaveTextContent('плоскости');
    expect(document.querySelector('[data-y]')).toBeNull();
    expect(screen.getByRole('button',{name:'Сохранить на складе'})).toBeDisabled();
});
it('does not place a foreign tag on the selected survey',async()=>{
    await openPage(pins,16);
    expect(document.querySelector('.uwb-survey-position')).toBeNull();
    expect(document.querySelector('[data-tag]')).toBeNull();
});
