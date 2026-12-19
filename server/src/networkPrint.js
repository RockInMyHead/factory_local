import {setTimeout as sleep} from 'node:timers/promises';
import {createConnection} from 'node:net';
import {discoverPrinters,onLink} from './printerDiscovery.js';
import {ippRequest} from './ippClient.js';
import {printRaster} from './printerRaster.js';

function resolution(values){
  const valid=(values||[]).filter(d=>Number.isInteger(d)&&d>=100&&d<=600);
  return valid.sort((a,b)=>Math.abs(a-203)-Math.abs(b-203))[0];
}

export function formatFor(attrs){
  if(attrs['printer-is-accepting-jobs']?.[0]===false)return null;
  const formats=attrs['document-format-supported']||[];
  if(formats.includes('application/pdf'))return {format:'application/pdf'};
  const types=attrs['pwg-raster-document-type-supported'];
  if(formats.includes('image/pwg-raster')&&(!types||types.includes('sgray_8'))){
    const dpi=resolution(attrs['pwg-raster-document-resolution-supported']||attrs['printer-resolution-default']);
    if(dpi)return {format:'image/pwg-raster',dpi};
  }
  if(formats.includes('image/urf')){
    const urf=(attrs['urf-supported']||[]).join(',').split(',').filter(Boolean);
    const resolutions=urf.find(v=>/^rs\d/.test(v));
    const dpi=resolution(resolutions?.slice(2).split('-').map(Number)||attrs['printer-resolution-default']);
    if(dpi&&(!urf.length||urf.includes('w8')))return {format:'image/urf',dpi};
  }
  return null;
}

export async function inspectGroup(group,request=ippRequest){
  // Probe only announced printer endpoints. Pick the transport before submitting any pages.
  const candidates=await Promise.all(group.map(async device=>{
    if(device.language)return device;
    try{
      const attrs=await request(device);
      const capabilities=formatFor(attrs);
      const id=attrs['printer-uuid']?.[0]?.replace(/^urn:uuid:/,'');
      if(!capabilities||(device.uuid&&id&&device.uuid!==id)||(device.verifiedUuid&&!id))return null;
      return {...device,...capabilities,uuid:id||device.uuid,verifiedUuid:Boolean(id),media:attrs['media-supported'],
        noScale:attrs['print-scaling-supported']?.includes('none')};
    }catch{return null}
  }));
  return candidates.find(c=>c?.secure)||candidates.find(c=>c&&!c.language)||candidates.find(Boolean);
}

let pending,cache=[],until=0;
export async function networkDevices(refresh=false){
  if(!refresh&&Date.now()<until)return cache.filter(d=>onLink(d.address));
  if(!pending)pending=(async()=>{
    const groups=await discoverPrinters(refresh);
    const devices=await Promise.all(groups.slice(0,24).map(g=>inspectGroup(g)));
    cache=devices.filter(Boolean);
    until=Date.now()+15000;
    return cache;
  })().finally(()=>{pending=null});
  return pending;
}

function sendStream(device,bytes){
  return new Promise((resolve,reject)=>{
    const socket=createConnection({host:device.address,port:9100,family:4});
    const timer=setTimeout(()=>socket.destroy(Error('Printer timeout')),25000);
    socket.on('error',reject);
    socket.on('connect',()=>socket.end(bytes,()=>{
      if(socket.bytesWritten===bytes.length)resolve(device.name);
      else reject(Error('Incomplete job'));
      socket.destroy();
    }));
    socket.on('close',()=>{clearTimeout(timer);reject(Error('Printer closed connection'))});
  });
}

function matchingMedia(names,width,height){
  return names?.find(name=>{
    const m=name.match(/_(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)(mm|in)$/);
    if(!m)return false;
    const factor=m[3]==='mm'?1:25.4;
    return Math.abs(factor*Number(m[1])-width)<0.25&&Math.abs(factor*Number(m[2])-height)<0.25;
  });
}

// RFC 8011 B.1.5.8 explicitly refuses the job. A lost reply, a partial
// response or another error never permits another submission.
export async function submitJob(device,job,request=ippRequest,wait=sleep){
  const deadline=Date.now()+31000;
  for(let attempt=0;;attempt++){
    const remaining=deadline-Date.now();
    if(remaining<1000)throw Error('Printer busy');
    try{
      return await request(device,job,Math.min(remaining,20000));
    }catch(error){
      if(error.code!=='IPP_BUSY'||attempt>=9)throw error;
      await wait(Math.min(600*2**attempt,3500));
    }
  }
}

const jobs=new Map();
export async function printNetwork(device,pages,width,height,copies,encode,pdf){
  const prev=jobs.get(device.name)||Promise.resolve();
  const work=prev.catch(()=>{}).then(async()=>{
    if(!onLink(device.address))throw Error('Printer no longer on local network');
    if(device.language){
      const data=Buffer.concat(pages.map(page=>encode(page,{...device,protocol:device.language},copies)));
      return sendStream(device,data);
    }
    // Refuse a different printer at a recycled address. Verify identity before submitting the job.
    const current=await inspectGroup([device]);
    if(!current||current.format!==device.format)throw Error('Printer changed');
    const allPages=Array.from({length:copies},()=>pages).flat();
    const content=current.format==='application/pdf'
      ?await pdf(allPages,width,height)
      :printRaster(allPages,width,height,current.dpi,current.format==='image/urf');
    const result=await submitJob(current,{format:current.format,content,
      media:matchingMedia(current.media,width,height),noScale:current.noScale});
    const id=result['job-id']?.[0];
    if(!Number.isInteger(id)||id<=0)throw Error('Missing IPP job id');
    return current.label+' · '+id;
  });
  jobs.set(device.name,work);
  try{return await work}finally{if(jobs.get(device.name)===work)jobs.delete(device.name)}
}
