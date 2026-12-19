import {beforeEach,afterEach,describe,it,vi,expect} from 'vitest';
import {quickPrint,printerKey} from './quickPrint';
vi.mock('./localWarehouse',()=>({localWarehouse:true}));
vi.mock('sonner',()=>({toast:{loading:vi.fn(),success:vi.fn(),dismiss:vi.fn()}}));
const request=vi.fn();
const options={token:'test',codes:['a'],count:1};
beforeEach(()=>{
  vi.stubGlobal('fetch',request);
  vi.stubGlobal('AbortSignal',{timeout:()=>new AbortController().signal});
  localStorage.setItem(printerKey,'auto');
});
afterEach(()=>{vi.unstubAllGlobals();request.mockReset();localStorage.removeItem(printerKey)});
describe('печать из склада',()=>{
  it('без принтеров возвращает управление обычной печати',async()=>{
    request.mockResolvedValueOnce(Response.json({printers:[]}));
    expect(await quickPrint(options)).toBe(false);
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('не повторяет задание при потере подтверждения',async()=>{
    request.mockResolvedValueOnce(Response.json({printers:[{name:'Label'}]})).mockRejectedValueOnce(new Error());
    await expect(quickPrint(options)).rejects.toThrow(/Нет подтверждения/);
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('не печатает на случайном принтере после отключения сохранённого',async()=>{
    localStorage.setItem(printerKey,'A');
    request.mockResolvedValueOnce(Response.json({printers:[{name:'B'}]}));
    await expect(quickPrint(options)).rejects.toThrow(/недоступен/);
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('сохраняет порядок и передаёт 1000 этикеток по одному разу',async()=>{
    const codes=Array.from({length:1000},(_,i)=>String(i));
    const received:string[]=[];
    request.mockResolvedValueOnce(Response.json({printers:[{name:'USB_Label'}]})).mockImplementation(async (_,init)=>{
      const body=JSON.parse(init.body);
      expect(body.printer).toBe('USB_Label');
      received.push(...body.codes);
      return Response.json({count:body.codes.length});
    });
    expect(await quickPrint({...options,codes,count:codes.length})).toBe(true);
    expect(received).toEqual(codes);
  });
});

describe('сетевые принтеры',()=>{
  const network={name:'NET_123',network:'IPP',label:'Приёмка',address:'192.168.1.5',usb:false};
  it('показывает выбор даже для единственного сетевого принтера и ждёт подтверждения',async()=>{
    const proto=Object.getPrototypeOf(document.createElement('dialog'));
    const old=Object.getOwnPropertyDescriptor(proto,'showModal');
    Object.defineProperty(proto,'showModal',{configurable:true,value:function(this:HTMLDialogElement){
      expect(this.textContent).toContain('Приёмка · IPP · 192.168.1.5');
      expect(request).toHaveBeenCalledTimes(1);
      this.returnValue=network.name;
      this.dispatchEvent(new Event('close'));
    }});
    try{
      request.mockResolvedValueOnce(Response.json({printers:[network]})).mockResolvedValueOnce(Response.json({count:1}));
      expect(await quickPrint(options)).toBe(true);
      expect(localStorage.getItem(printerKey)).toBe(network.name);
      expect(JSON.parse(request.mock.calls[1][1].body).printer).toBe(network.name);
    }finally{
      if(old)Object.defineProperty(proto,'showModal',old);
      else delete proto.showModal;
    }
  });
  it('после смены IP отправляет только на сохранённое устройство',async()=>{
    localStorage.setItem(printerKey,network.name);
    request.mockResolvedValueOnce(Response.json({printers:[{name:'other'},{...network,address:'192.168.1.6'}]}))
      .mockResolvedValueOnce(Response.json({count:1}));
    expect(await quickPrint(options)).toBe(true);
    expect(JSON.parse(request.mock.calls[1][1].body).printer).toBe(network.name);
  });
});
