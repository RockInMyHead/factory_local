import { labelDetails } from '../../shared/virtualLabel.mjs';
import { specColumns } from './virtualLabels.js';
import {printNetwork} from './networkPrint.js';
import {destinations,labelBitmap,readLabel,sendUsb,encodeUsb} from './labelDevices.js';
import {PNG} from 'pngjs';
import {randomUUID} from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

const exec = promisify(execFile);
const font = createRequire(import.meta.url).resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf');
const options = {env:{...process.env, LC_ALL:'C'}, timeout:2500};
const printerName = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,126}$/;
const mm = 72/25.4;

export async function printers() {
  return (await destinations()).map(d=>d.name);
}

// Generate the entire label from warehouse data. Terminals cannot submit raw print commands.
export function renderLabel(label) {
  const {code,id,name,kind} = label;
  const details = labelDetails(label);
  const qr=QRCode.create(code,{errorCorrectionLevel:'M'}).modules;
  if(qr.size>73) throw new Error('QR too dense');
  const doc=new PDFDocument({size:[60*mm,30*mm],margin:0});
  const chunks=[];
  const result=new Promise((resolve,reject)=>{
    doc.on('data',c=>chunks.push(c)).on('end',()=>resolve(Buffer.concat(chunks))).on('error',reject);
  });
  const unit=27*mm/(qr.size+8);
  for(let y=0;y<qr.size;y++) for(let x=0;x<qr.size;x++){
    if(qr.get(y,x)) doc.rect(mm+(4+x)*unit,1.5*mm+(4+y)*unit,unit,unit);
  }
  doc.fill();
  doc.font(font);
  const x=29*mm,width=29*mm;
  doc.fontSize(7).text(kind==='box'?'КОРОБКА':'ТОВАР',x,6,{width,lineBreak:false});
  const lineHeight = details.length ? 12 : 0;
  const available = 62 - details.length * lineHeight;
  let top=18;
  for(const value of [id,name]){
    const text=String(value).replace(/\s+/g,' ').trim();
    let size=9;
    while(size>4 && doc.fontSize(size).heightOfString(text,{width})>available/2-2) size-=0.5;
    doc.fontSize(size).text(text,x,top,{width,height:available/2-2,ellipsis:true});
    top+=available/2;
  }
  for (const line of details) {
    const size = Math.min(7, 7 * width / doc.fontSize(7).widthOfString(line));
    doc.fontSize(size).text(line,x,top,{lineBreak:false});
    top+=lineHeight;
  }
  doc.end();
  return result;
}

async function spool(label,printer,copies,id) {
  const device=(await destinations()).find(d=>d.name===printer);
  if(!device)throw Error('Printer disconnected');
  if(device.network)return printNetwork(device,[labelBitmap(label)],60,30,copies,encodeUsb,bitmapPdf);
  if(device.protocol)return sendUsb(device,labelBitmap(label),copies);
  return spoolPdf(await renderLabel(label),printer,copies,id,60,30);
}

async function spoolPdf(pdf,printer,copies,id,width,height){
  const dir=await mkdtemp(join(tmpdir(),'of-label-'));
  try {
    const file=join(dir,'label.pdf');
    await writeFile(file,pdf,{mode:0o600});
    const {stdout}=await exec('lp',['-d',printer,'-n',String(copies),'-t','OF-'+id,
      '-o',`media=Custom.${width}x${height}mm`,'-o','print-scaling=none',file],{...options,timeout:4500});
    return stdout.match(/request id is (\S+)/)?.[1] || printer;
  } finally { await rm(dir,{recursive:true,force:true}).catch(()=>{}); }
}

function lookup(db,company,type,code) {
  if(type==='virtual') return db.prepare(`SELECT code,label_id AS id,name,kind,${specColumns} FROM virtual_labels WHERE company_id=? AND code=?`).get(company,code);
  const table=type==='item'?'items':'boxes';
  const row=db.prepare('SELECT id,name FROM '+table+' WHERE company_id=? AND id=?').get(company,code);
  return row && {...row,kind:type,code:'warehouse-object:'+company+':'+type+':'+row.id};
}

export async function printPacket(db,user,packet,adapter={printers,spool}) {
  const {id,kind,code,at,printer,copies,type}=packet;
  const reject=error=>({id,status:'rejected',error});
  const {companyId,sub,login}=user;
  if(!companyId || !user.permissions.includes('edit_warehouse')) return reject('Нет прав на печать');
  if(kind!=='print_label'||typeof id!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)||
    !Number.isSafeInteger(at)||typeof code!=='string'||!code||code.length>512||code.includes('\0')||
    !['virtual','item','box'].includes(type)||typeof printer!=='string'||!printerName.test(printer)||
    !Number.isInteger(copies)||copies<1||copies>20) return reject('Проверьте принтер, код и количество копий');
  const payload=JSON.stringify({kind,code,at,printer,copies,type});
  const keys=[companyId,sub,id];
  // Commit the reservation before touching CUPS. Never re-submit an ambiguous job after a crash.
  const inserted=db.prepare(`INSERT INTO terminal_log(company_id,user_id,packet_id,login,kind,code,payload,receipt)
    VALUES (?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`).run(...keys,login,kind,code,payload,JSON.stringify({id,status:'processing'}));
  const where=' WHERE company_id=? AND user_id=? AND packet_id=?';
  if(!inserted.changes){
    const row=db.prepare("SELECT payload,receipt,received_at < now()-interval '120 seconds' AS expired FROM terminal_log"+where).get(...keys);
    if(row.payload!==payload)return reject('Идентификатор уже использован');
    const prior=JSON.parse(row.receipt);
    if(prior.status!=='processing')return prior;
    if(!row.expired)throw new Error('Print in progress');
    return reject('Статус неизвестен. Проверьте очередь '+printer+' перед повторной печатью');
  }
  let receipt;
  try {
    const label=lookup(db,companyId,type,code);
    if(!label)receipt=reject('Объект не найден на этом складе');
    else if(!(await adapter.printers()).includes(printer))receipt=reject('Принтер '+printer+' недоступен');
    else {
      const job=await adapter.spool(label,printer,copies,id);
      receipt={id,status:'ok',job,printer,copies,note:(job===printer?'Передано на ':'В очереди ')+job+' · '+copies+' шт.'};
    }
  }catch(e){
    receipt=reject('Проверьте принтер '+printer+' перед повторной печатью');
  }
  db.prepare('UPDATE terminal_log SET receipt=?'+where).run(JSON.stringify(receipt),...keys);
  return receipt;
}

function bitmapPdf(pages,width,height){
  const doc=new PDFDocument({autoFirstPage:false,margin:0});
  const chunks=[];
  const result=new Promise((resolve,reject)=>{
    doc.on('data',c=>chunks.push(c)).on('end',()=>resolve(Buffer.concat(chunks))).on('error',reject);
  });
  for(const page of pages){
    doc.addPage({size:[width*mm,height*mm],margin:0});
    doc.image(PNG.sync.write(page),0,0,{width:width*mm,height:height*mm});
  }
  doc.end();
  return result;
}

export function installLabelPrinting(app,db,auth,permission,devices=destinations){
  const path='/api/warehouse/label-print';
  const allow=[auth,permission('view_warehouse'),(req,res,next)=>{
    if(req.user.role==='employee'&&!req.user.permissions.some(p=>p==='printer'||p==='edit_warehouse'))return res.sendStatus(403);
    if(!req.user.companyId||!req.headers.authorization?.startsWith('Bearer ')||
      (req.get('origin')&&req.get('origin')!==req.protocol+'://'+req.get('host')))return res.sendStatus(403);
    next();
  }];
  app.get(path,...allow,async(req,res)=>{
    try{
      const found=await devices(req.query.refresh==='1');
      res.json({printers:found.map(({name,protocol,maxWidth,network,label,address,format})=>({name,usb:!!protocol,maxWidth,network,label,address,format}))});
    }catch{res.status(503).json({error:'Не удалось получить список принтеров'})}
  });
  app.post(path,...allow,async(req,res)=>{
    const {printer,images,codes,width=60,height=30}=req.body||{};
    const list=images??codes;
    if(!Array.isArray(list)||list.length<1||list.length>32||!!images===!!codes||
       ![width,height].every(x=>Number.isFinite(x)&&x>=5)||width>210||height>297||
       width*height*64*list.length>5000000 || (codes&&(width!==60||height!==30))){
      return res.status(400).json({error:'Проверьте размер и количество этикеток'});
    }
    try{
      const device=(await devices()).find(d=>d.name===printer);
      if(!device)return res.status(409).json({error:'Выбранный принтер недоступен. Проверьте подключение.'});
      if(width>device.maxWidth)return res.status(400).json({error:'Максимальная ширина '+device.maxWidth+' мм'});
      let pages;
      if(codes){
        if(codes.some(s=>typeof s!=='string'||!/^OFV-[0-9A-F]{32}$/.test(s)))return res.sendStatus(400);
        const labels=codes.map(code=>lookup(db,req.user.companyId,'virtual',code));
        if(labels.some(label=>!label))return res.status(404).json({error:'Этикетка не найдена на складе'});
        pages=labels.map(labelBitmap);
      }else{
        try{pages=images.map(image=>readLabel(image,width,height))}
        catch{return res.status(400).json({error:'Некорректный макет этикетки'})}
      }
      const job=device.network?await printNetwork(device,pages,width,height,1,encodeUsb,bitmapPdf)
        :device.protocol?await sendUsb(device,pages,1)
        :await spoolPdf(await bitmapPdf(pages,width,height),printer,1,randomUUID(),width,height);
      res.json({job,count:pages.length});
    }catch(e){
      console.error('label-print',e.code||e.message);
      res.status(502).json({error:'Нет подтверждения. Проверьте принтер перед повторной печатью.'});
    }
  });
}
