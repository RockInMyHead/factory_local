import { labelDetails } from '../../shared/virtualLabel.mjs';
import {networkDevices} from './networkPrint.js';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { make, registerFont } from 'pureimage';
import QRCode from 'qrcode';
import { PNG } from 'pngjs';
import { encodeTspl } from './labelTspl.js';

const execute=promisify(execFile);
const backend=process.platform==='darwin'?'/usr/libexec/cups/backend/usb':'/usr/lib/cups/backend/usb';
const options={env:{...process.env,LC_ALL:'C',LANG:'C'},timeout:4000};
const font=registerFont(createRequire(import.meta.url).resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf'),'Warehouse');
let loaded=false;

export function labelBitmap(label){
  const {code,id,name,kind} = label;
  const details = labelDetails(label);
  if(!loaded){font.loadSync();loaded=true}
  const image=make(480,240);
  const ctx=image.getContext('2d');
  ctx.fillStyle='#ffffff'; ctx.fillRect(0,0,480,240);
  ctx.fillStyle='#000000';
  const matrix=QRCode.create(code,{errorCorrectionLevel:'M'}).modules;
  const size=Math.floor(216/(matrix.size+8));
  if(size<2)throw Error('QR too dense');
  const start=Math.floor((216-size*matrix.size)/2);
  for(let y=0;y<matrix.size;y++)for(let x=0;x<matrix.size;x++){
    if(matrix.get(y,x))ctx.fillRect(8+start+x*size,12+start+y*size,size,size);
  }
  ctx.font='19pt Warehouse';
  ctx.fillText(kind==='box'?'КОРОБКА':'ТОВАР',232,34);
  function fit(value,top,space) {
    const text=String(value).replace(/\s+/g,' ').trim().slice(0,160);
    for(let px=26;px>=10;px-=2){
      ctx.font=px+'pt Warehouse';
      if(px>14 && ctx.measureText(text).width<=320 && ctx.measureText(text).width>230)continue;
      const lines=[''];
      for(const ch of text){
        const last=lines.length-1;
        if(ctx.measureText(lines[last]+ch).width>230)lines.push(ch);
        else lines[last]+=ch;
      }
      const n=Math.floor(space/(px+3));
      if(lines.length>n&&px>10)continue;
      if(lines.length>n)lines[n-1]=lines[n-1].slice(0,-2)+'…';
      lines.slice(0,n).forEach((line,i)=>ctx.fillText(line,232,top+px+i*(px+3)));
      break;
    }
  }
  const extra = details.length * 32;
  const idSpace = details.length ? 54 : 70;
  fit(id,44,idSpace);
  fit(name,46 + idSpace,182 - idSpace - extra);
  details.forEach((line,i) => fit(line,228 - extra + i*32,32));
  return image;
}

// Only use printer-class URIs reported by the OS. Never take a URI or commands from clients.
export function usbDestinations(stdout) {
  const rows=[];
  for(const line of stdout.split('\n')){
    const match=line.match(/^direct (usb:\/\/\S+) "([^"]*)"/);
    if(!match)continue;
    const [,uri,model]=match;
    const commands=line.match(/CMD:([^;"]*)/i)?.[1]||'';
    const tspl=/\b(TSPL2?|TSPL-EZ|TSC)\b/i.test(commands);
    const k329=/\bUrovo\s+K329\b/i.test(model);
    const protocol=tspl||k329?'tspl':/\bZPL(?:II|2)?\b/i.test(commands)?'zpl':/\bCPCL\b/i.test(commands)?'cpcl':null;
    if(!protocol)continue;
    const base='USB_'+model.replace(/[^a-zA-Z0-9.-]+/g,'_').slice(0,78);
    rows.push({name:base,uri,protocol,maxWidth:k329?72:108});
  }
  for(const row of rows) {
    const serial=row.uri.match(/[?&]serial=([a-zA-Z0-9_-]+)/i)?.[1];
    if(serial)row.name+='_'+serial.slice(0,36);
  }
  return rows.filter(r=>rows.filter(other=>other.name===r.name).length===1);
}

let discovery;
export async function destinations(refresh=false){
  if(discovery)return discovery;
  discovery=(async()=>{
    const read=async(file,args)=>(await execute(file,args,options).catch(()=>({stdout:''}))).stdout;
    const [queues,ports,usb,network]=await Promise.all([read('lpstat',['-a']),read('lpstat',['-v']),read(backend,[]),
      networkDevices(refresh).catch(()=>[])]);
    const result=queues.split('\n').filter(row=>/^\S+ accepting requests/.test(row))
      .map(row=>({name:row.split(' ')[0]})).filter(d=>/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,126}$/.test(d.name));
    for(const d of usbDestinations(usb)){
      if(!ports.includes(d.uri.split('?')[0])&&!result.some(other=>other.name===d.name))result.push(d);
    }
    for(const d of network){
      const configured=ports.split('\n').some(row=>[d.address,d.host].some(host=>
        [':','/'].some(separator=>row.toLowerCase().includes('//'+host+separator))));
      if(!configured&&!result.some(r=>r.name===d.name))result.push(d);
    }
    return result.filter(d=>!process.env.QR_PRINTER_NAME||d.name===process.env.QR_PRINTER_NAME);
  })();
  try{return await discovery}finally{discovery=null}
}

export function readLabel(data,width,height){
  if(typeof data!=='string'||!data.startsWith('data:image/png;base64,')||data.length>6000000)throw Error('PNG');
  const bytes=Buffer.from(data.slice(22),'base64');
  if(bytes.length<33 || bytes.readUInt32BE(16)!==Math.round(width*8) || bytes.readUInt32BE(20)!==Math.round(height*8)
    || bytes[24]!==8 || ![2,6].includes(bytes[25]))throw Error('Size');
  const png=PNG.sync.read(bytes);
  if(png.width!==Math.round(width*8)||png.height!==Math.round(height*8))throw Error('Size');
  return png;
}

export function encodeUsb(image,device,copies){
  const {width,height,data}=image;
  if(width>device.maxWidth*8||height>2400)throw Error('Size');
  if(device.protocol==='tspl')return Buffer.from(encodeTspl(image,width/8,height/8,copies),'ascii');
  const stride=Math.ceil(width/8);
  const bytes=Buffer.alloc(stride*height);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=(y*width+x)*4;
    if(data[i]<128&&data[i+3]>127)bytes[y*stride+(x>>3)]|=128>>(x%8);
  }
  const hex=bytes.toString('hex').toUpperCase();
  if(device.protocol==='zpl')return Buffer.from(`^XA^PW${width}^LL${height}^FO0,0^GFA,${bytes.length},${bytes.length},${stride},${hex}^FS^PQ${copies}^XZ\r\n`);
  if(device.protocol==='cpcl')return Buffer.from(`! 0 200 200 ${height} ${copies}\r\nEG ${stride} ${height} 0 0 ${hex}\r\nFORM\r\nPRINT\r\n`);
  throw Error('Unknown printer');
}

const queues=new Map();
export async function sendUsb(device,image,copies){
  const data=Array.isArray(image)?Buffer.concat(image.map(page=>encodeUsb(page,device,1))):encodeUsb(image,device,copies);
  const previous=queues.get(device.uri)||Promise.resolve();
  const next=previous.catch(()=>{}).then(()=>new Promise((resolve,reject)=>{
    const job=spawn(backend,['1','warehouse','OpenFactory','1',''],{
      env:{PATH:process.env.PATH,LC_ALL:'C',DEVICE_URI:device.uri},stdio:['pipe','ignore','pipe'],timeout:30000,killSignal:'SIGKILL'
    });
    let failure;
    job.stderr.on('data',chunk=>{if(/ERROR:/.test(chunk.toString()))failure=Error('USB transport')});
    job.on('error',reject);
    job.stdin.on('error',error=>{failure=error});
    job.on('close',code=>code===0&&!failure?resolve(device.name):reject(failure||Error('USB '+code)));
    job.stdin.end(data);
  }));
  queues.set(device.uri,next);
  try{return await next}finally{if(queues.get(device.uri)===next)queues.delete(device.uri)}
}
