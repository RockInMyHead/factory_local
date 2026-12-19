import { localWarehouse } from './localWarehouse';
import { toast } from 'sonner';

export type Destination = {name:string;usb:boolean;maxWidth?:number;network?:string;label?:string;address?:string;format?:string};
export const printerKey='warehouse.labelPrinter.v1';
export const printerTitle=(p:Destination)=>p.network?(p.label||p.name)+' · '+p.network+' · '+p.address:p.usb?p.name.replace(/^USB_/,'').replace(/_/g,' ')+' · USB':p.name;
const path='/api/warehouse/label-print';
export const onServerComputer=()=>['localhost','127.0.0.1','[::1]'].includes(location.hostname);
export function preferredPrinter(){
  return localStorage.getItem(printerKey)??(onServerComputer()?'auto':'dialog');
}
export async function listDestinations(token:string,refresh=false):Promise<Destination[]>{
  const r=await fetch(path+(refresh?'?refresh=1':''),{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(7000)});
  if(r.status===403||r.status===404)return [];
  if(!r.ok)throw Error('Проверьте подключение к складу и права на печать.');
  return (await r.json()).printers;
}

function choose(options:Destination[]):Promise<string>{
  return new Promise(resolve=>{
    const dialog=document.createElement('dialog');
    dialog.className='pointer-events-auto max-h-[85vh] max-w-[90vw] overflow-auto rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-xl backdrop:bg-slate-900/30';
    const heading=document.createElement('h2');
    heading.textContent='Куда отправить этикетки?';
    heading.className='mb-3 font-bold';
    dialog.append(heading);
    for(const item of [...options,{name:'dialog',usb:false},{name:'',usb:false}]){
      const b=document.createElement('button');
      b.className='block w-full rounded-lg px-4 py-3 text-left text-sm text-blue-700 hover:bg-blue-50';
      b.textContent=item.name==='dialog'?'Обычное окно печати':item.name?printerTitle(item):'Отмена';
      b.onclick=()=>dialog.close(item.name);
      dialog.append(b);
    }
    dialog.onclose=()=>{
      const value=dialog.returnValue;
      dialog.remove();
      if(value)localStorage.setItem(printerKey,value);
      resolve(value);
    };
    document.body.append(dialog);
    dialog.showModal();
  });
}

type Job={token?:string|null; count:number; width?:number; height?:number;
  progress?:(n:number)=>void; codes?:string[]; image?:(index:number)=>Promise<string>|string};
let printing=false;

// Return false only before submission. A lost response must never trigger a second print.
export async function quickPrint({token,count,width=60,height=30,progress,codes,image}:Job){
  if(!localWarehouse||!token||preferredPrinter()==='dialog')return false;
  if(printing)throw Error('Дождитесь окончания предыдущей отправки.');
  printing=true;
  let done=0;
  let notification:string|number|undefined;
  try{
    const choice=preferredPrinter();
    notification=toast.loading('Ищем принтеры…');
    const options=await listDestinations(token);
    toast.dismiss(notification);
    notification=undefined;
    if(choice==='auto'&&!options.length)return false;
    const printer=choice==='auto'
      ? options.length===1&&!options[0].network?options[0].name:await choose(options)
      : choice;
    if(printer==='dialog')return false;
    if(!printer)throw Error('Печать отменена');
    const target=options.find(d=>d.name===printer);
    if(!target)throw Error('Принтер недоступен. Выберите другой в меню «Ещё → Принтер» на плане склада или кнопкой «Принтер» в виртуальном складе.');
    if(target.maxWidth&&width>target.maxWidth)throw Error('Ширина этикетки превышает '+target.maxWidth+' мм. Выберите другой принтер или обычную печать.');
    const chunk=Math.max(1,Math.min(32,Math.floor(5000000/(width*height*64))));
    notification=toast.loading('Отправляем на '+printerTitle(target));
    while(done<count){
      const end=Math.min(count,done+chunk);
      const images:string[]=[];
      if(image)for(let i=done;i<end;i++)images.push(await image(i));
      const payload=codes?{codes:codes.slice(done,end)}:{images};
      const response=await fetch(path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:JSON.stringify({printer,width,height,...payload}),signal:AbortSignal.timeout(90000)})
        .catch(()=>{throw Error('Нет подтверждения. Проверьте принтер перед повторной отправкой.')});
      const data=await response.json().catch(()=>({}));
      if(!response.ok||data.count!==end-done)throw Error(data.error||'Не удалось подтвердить печать. Проверьте принтер.');
      done=end;
      progress?.(done);
    }
    toast.success('Передано на '+printerTitle(target)+' · '+done+' шт.');
    return true;
  }catch(e){
    throw Error((done?'Отправлено '+done+' из '+count+'. ':'')+(e instanceof Error?e.message:'Ошибка печати'));
  }finally{
    printing=false;
    if(notification!==undefined)toast.dismiss(notification);
  }
}

export async function resizeForPrint(png:string,width=60,height=30){
  const img=new Image();img.src=png;await img.decode();
  const canvas=document.createElement('canvas');
  canvas.width=Math.round(width*8);canvas.height=Math.round(height*8);
  const ctx=canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled=false;ctx.drawImage(img,0,0,canvas.width,canvas.height);
  return canvas.toDataURL('image/png');
}
