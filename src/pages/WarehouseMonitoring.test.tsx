import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WarehouseMonitoring from './WarehouseMonitoring';
import { useAuthStore, DEFAULT_COMPANY_FEATURES } from '@/store/authStore';
import type { PlanState } from '@/lib/uwb/model';
// These tests exercise the manual connection. The signed LAN flow lives in
// WarehouseMonitoring.live.test.tsx and is enabled independently of .env.
vi.hoisted(() => vi.stubEnv('VITE_SCLAD_LIVE_RANGES', 'false'));
// Notification polling belongs to the shared header, not the monitoring transport.
vi.mock('@/hooks/useTaskNotifications', () => ({ useTaskNotifications: () => 0 }));
const plan={roomId:'room',floorIndex:0,width:20,depth:20,elements:[{id:'w',kind:'wall',label:'Стена',x:0,z:-8,width:12,depth:.2,rotation:0}],updatedAt:'2026-11-12'};
const snapshot={warehouse2DPlans:{'room:0':plan},rooms:[{id:'room',name:'Основной',floors:2}],activeRoomId:'room',activeFloorIndex:0,shelves:[{id:'s',name:'Стеллаж',roomId:'room',floorIndex:0,position:[2,0,3],width:4,depth:2,rotation:.5}],floorZones:[]};
const origins='openfactory:uwb:v1:7:8:room:0';
const layout={anchors:[{id:1,x:0,y:0,z:2},{id:2,x:10,y:0,z:2},{id:11,x:0,y:10,z:2}],tagHeight:1.2,signalSeconds:10,stillSeconds:120};
const ranges=layout.anchors.map(a=>({anchor_id:a.id,m:Math.hypot(3-a.x,4-a.y,1.2-a.z),age_ms:0}));
function page(){return render(<MemoryRouter><WarehouseMonitoring/></MemoryRouter>);}
beforeEach(()=>{
  localStorage.clear();
  useAuthStore.setState({token:'local-test',ready:true,user:{id:8,login:'test',role:'director',companyId:7,companyName:'Тест',companyFeatures:DEFAULT_COMPANY_FEATURES,permissions:['view_warehouse']}});
  vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}});
  vi.spyOn(SVGElement.prototype,'getBoundingClientRect').mockReturnValue({left:0,top:0,width:900,height:560,right:900,bottom:560,x:0,y:0,toJSON(){}});
});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();vi.useRealTimers();});
function response(data:unknown){return {ok:true,json:async()=>data} as Response;}
function seedLayout(){localStorage.setItem(origins,JSON.stringify({origin:'-10:10:10:-10',layout}));}
describe('warehouse monitoring',()=>{
  it('loads the saved drawing and actual rack geometry with warehouse navigation and no footer or writes',async()=>{
    const fetchMock=vi.fn().mockResolvedValue(response(snapshot));vi.stubGlobal('fetch',fetchMock);
    const {container}=page();await screen.findByRole('heading',{name:'План и устройства'});
    expect(screen.getAllByRole('banner')).toHaveLength(1);expect(screen.getByRole('banner')).toHaveAttribute('aria-label','Навигация склада');expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument();
    expect(container.querySelector('[data-drawing-id="w"]')).toBeInTheDocument();expect(container.querySelector('[data-drawing-id="s"]')).toHaveAttribute('transform','translate(2 3) rotate(28.64788975654116)');
    fireEvent.click(screen.getByRole('button',{name:'На план'}));
    expect(screen.getByText(/Нажмите на плане в месте установки/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);expect(fetchMock.mock.calls[0][0]).toBe('/api/warehouse/state');expect(fetchMock.mock.calls[0][1].method).toBeUndefined();
  });
  it('keeps an empty room empty and reports API failure instead of showing demo paths',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response({...snapshot,activeRoomId:'missing'})));page();
    await screen.findByRole('heading',{name:'Выберите 2D-план склада'});expect(screen.queryByRole('heading',{name:'План и устройства'})).not.toBeInTheDocument();
    cleanup();vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:false}));page();expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось получить');
  });
  it('reuses this user’s anchors but isolates another floor and does not write the warehouse',async()=>{
    seedLayout();const other={...plan,floorIndex:1};vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response({...snapshot,warehouse2DPlans:{'room:0':plan,'room:1':other}})));page();
    await screen.findByRole('button',{name:'Выбрать якорь 11'});
    fireEvent.change(screen.getByLabelText('Помещение и этаж'),{target:{value:'room:1'}});
    expect(screen.queryByRole('button',{name:'Выбрать якорь 11'})).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Помещение и этаж'),{target:{value:'room:0'}});expect(screen.getByRole('button',{name:'Выбрать якорь 11'})).toBeInTheDocument();
  });
  it('computes the live tag and clears it on connection failure without changing quantities or history APIs',async()=>{
    seedLayout();let healthy=true;
    const fetchMock=vi.fn(async(url:string)=>url==='/api/warehouse/state'?response(snapshot):healthy?response({tag_id:0,wifi_connected:true,firmware:'FIX45',ranges}):Promise.reject(Error('offline')));vi.stubGlobal('fetch',fetchMock);page();
    await screen.findByRole('heading',{name:'План и устройства'});fireEvent.click(screen.getByRole('button',{name:'Подключение'}));fireEvent.click(screen.getByRole('button',{name:'Подключить'}));
    await screen.findByText('Позиция рассчитана');expect(screen.getByText('3 / 4 м')).toBeInTheDocument();
    healthy=false;await waitFor(()=>expect(screen.getByText('Координаты недоступны')).toBeInTheDocument(),{timeout:2500});
    expect(screen.queryByText('3 / 4 м')).not.toBeInTheDocument();expect(fetchMock.mock.calls.every(([u])=>u==='/api/warehouse/state'||u==='http://127.0.0.1:8788/api/state')).toBe(true);
  });
  it('retries with a new abort signal after a timed-out request',async()=>{
    seedLayout();let calls=0;
    vi.stubGlobal('fetch',vi.fn((url:string,options:RequestInit)=>{
      if(url==='/api/warehouse/state')return Promise.resolve(response(snapshot));
      calls++;if(calls===1)return new Promise((_resolve,reject)=>options.signal!.addEventListener('abort',()=>reject(Error('timeout'))));
      expect(options.signal!.aborted).toBe(false);return Promise.resolve(response({tag_id:0,wifi_connected:true,ranges}));
    }));
    page();await screen.findByRole('heading',{name:'План и устройства'});vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button',{name:'Подключение'}));fireEvent.click(screen.getByRole('button',{name:'Подключить'}));
    await act(async()=>{await vi.advanceTimersByTimeAsync(5200);});
    expect(calls).toBe(2);expect(screen.getByText('Позиция рассчитана')).toBeInTheDocument();
  });
});
