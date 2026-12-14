import {fireEvent,render,screen,waitFor}from '@testing-library/react';
import {expect,it,vi}from 'vitest';
import {DemandSupply}from './DemandSupply';
import {DemandSources}from './DemandSources';
import {GroupProduction}from './GroupProduction';
import {OrderOutput}from './OrderOutput';
import {ResourceCalendar}from './ResourceCalendar';
vi.mock('sonner',()=>({toast:{success:vi.fn(),error:vi.fn()}}));
const supply={demandId:1,remainingQuantity:10,shippedQuantity:0,allocation:null,purchases:[],events:[]};
const plan={planToken:'snapshot',demand:{id:1,uom:'шт',status:'confirmed'},inventory:{fromStockQuantity:2,shortageQuantity:8,reservedQuantity:2},supply};
it('supply split requires explicit confirmation and submits all three selected quantities with the preview version',async()=>{
 const writes=vi.fn(),changed=vi.fn(async()=>{});
 const request=async<T,>(url:string,options?:RequestInit):Promise<T>=>{writes(url,options);return{state:supply}as T;};
 render(<DemandSupply plan={plan} canEdit disabled={false} requestJson={request} onChanged={changed}/>);
 expect(writes).not.toHaveBeenCalled();
 fireEvent.change(screen.getByLabelText('Произвести'),{target:{value:'3'}});
 fireEvent.change(screen.getByLabelText('Купить готовую продукцию'),{target:{value:'5'}});
 fireEvent.click(screen.getByRole('button',{name:'Подтвердить распределение объёма'}));
 await waitFor(()=>expect(changed).toHaveBeenCalledOnce());
 const body=JSON.parse(writes.mock.calls[0][1].body);
 expect(body).toMatchObject({stockQuantity:2,productionQuantity:3,purchaseQuantity:5,planToken:'snapshot',version:0});
 expect(writes.mock.calls[0][0]).toBe('/api/production/demands/1/supply/allocation');
});
it('a shipment retry after a network error keeps the same idempotency key',async()=>{
 const bodies:Record<string,unknown>[]=[];
 const request=async<T,>(_url:string,options?:RequestInit):Promise<T>=>{bodies.push(JSON.parse(options!.body as string));throw new Error('Сеть недоступна');};
 render(<DemandSupply plan={plan} canEdit disabled={false} requestJson={request} onChanged={vi.fn()}/>);
 fireEvent.change(screen.getByLabelText('Количество операции'),{target:{value:'2'}});
 fireEvent.click(screen.getByRole('button',{name:'Отгрузить из резерва'}));
 await waitFor(()=>expect(screen.getByRole('button',{name:'Отгрузить из резерва'})).toBeEnabled());
 fireEvent.click(screen.getByRole('button',{name:'Отгрузить из резерва'}));
 await waitFor(()=>expect(bodies).toHaveLength(2));
 expect(bodies[1].requestKey).toBe(bodies[0].requestKey);
});
it('demand sources show a preview and create a demand only after confirmation with its token',async()=>{
 const source={id:7,type:'stock_replenishment',title:'Пополнение насосов',quantity:10,due_date:'2026-12-20',status:'draft',version:1,demand_id:null,product_name:'Насос'};
 const writes=vi.fn(),changed=vi.fn(async()=>{});
 const request=async<T,>(url:string,options?:RequestInit):Promise<T>=>{
  if(options){writes(url,JSON.parse(options.body as string));return{state:{}}as T;}
  return(url.endsWith('/preview')?{state:{source,quantity:6,available:4,token:'source-token'}}:{state:{sources:[source]}})as T;
 };
 render(<DemandSources products={[{id:1,name:'Насос',status:'active'}]} canEdit requestJson={request} onChanged={changed} onDemand={vi.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Проверить источник #7'}));
 await screen.findByText('Свободный остаток: 4 · Будет создана потребность: 6');
 expect(writes).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Подтвердить источник и создать потребность'}));
 await waitFor(()=>expect(changed).toHaveBeenCalledOnce());
 expect(writes).toHaveBeenCalledWith('/api/production/demand-sources/7/confirm',{version:1,token:'source-token'});
});
it('a shared batch is created only after reviewing the selected demand preview',async()=>{
 const writes=vi.fn(),changed=vi.fn(async()=>{});
 const request=async<T,>(url:string,options?:RequestInit):Promise<T>=>{
  writes(url,JSON.parse(options!.body as string));return{state:{token:'group-token',quantity:5,dueDate:'2026-12-20',rows:[{demandId:1,title:'Первый',quantity:2},{demandId:2,title:'Второй',quantity:3}]}}as T;
 };
 render(<GroupProduction demands={[{id:1,title:'Первый',status:'confirmed',productName:'Насос'},{id:2,title:'Второй',status:'confirmed',productName:'Насос'}]} canEdit requestJson={request} onChanged={changed}/>);
 fireEvent.click(screen.getByText('Общая партия на несколько потребностей'));
 const boxes=screen.getAllByRole('checkbox');fireEvent.click(boxes[0]);fireEvent.click(boxes[1]);
 fireEvent.click(screen.getByRole('button',{name:'Проверить общую партию'}));
 fireEvent.click(await screen.findByRole('button',{name:'Создать общую производственную партию'}));
 await waitFor(()=>expect(changed).toHaveBeenCalledOnce());
 expect(writes.mock.calls[1][1]).toMatchObject({demandIds:[1,2],token:'group-token'});
});
it('partial output uses a versioned ledger and read-only users cannot post or correct it',async()=>{
 const state={orderId:5,good:2,scrap:1,version:9,batches:[],closure:null};
 const request=async<T,>():Promise<T>=>({state})as T;
 render(<OrderOutput order={{id:5,status:'in_progress',quantity:5,uom:'шт',executionTracked:true,finishedSkuItemId:'pump'}} canEdit={false} requestJson={request} onChanged={vi.fn()}/>);
 await screen.findByText('Проведено годного: 2 · Брак: 1 · Не обработано: 2 шт');
 expect(screen.queryByRole('button')).not.toBeInTheDocument();
 expect(screen.queryByLabelText('Годный объём операции')).not.toBeInTheDocument();
});
it('resource viewers see calendars without controls that change capacity',async()=>{
 const request=async<T,>(url:string):Promise<T>=>(url.endsWith('/resources')?{state:{resources:[{id:1,code:'A',name:'Станок',work_center:'Цех',minutes_per_day:480,active:1,version:1}],exceptions:[]}}:{centers:[{name:'Цех'}]})as T;
 render(<ResourceCalendar canEdit={false} requestJson={request} onChanged={vi.fn()}/>);
 await screen.findByText('Цех · A · Станок');
 expect(screen.queryByRole('button',{name:'Сохранить оборудование'})).not.toBeInTheDocument();
 expect(screen.queryByLabelText('Код оборудования')).not.toBeInTheDocument();
});
