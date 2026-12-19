import http from 'node:http';
import https from 'node:https';
import {randomInt} from 'node:crypto';
import {onLink} from './printerDiscovery.js';

const wanted=['document-format-supported','printer-is-accepting-jobs','printer-uuid',
  'pwg-raster-document-resolution-supported','pwg-raster-document-type-supported',
  'printer-resolution-default','urf-supported','media-supported','print-scaling-supported'];

function field(tag,name,value){
  const key=Buffer.from(name),v=Buffer.from(value);
  const bytes=Buffer.alloc(5+key.length+v.length);
  bytes[0]=tag;bytes.writeUInt16BE(key.length,1);key.copy(bytes,3);
  bytes.writeUInt16BE(v.length,3+key.length);v.copy(bytes,5+key.length);
  return bytes;
}

export function encodeRequest(device,id,job){
  const header=Buffer.from([1,1,0,job?2:11,0,0,0,0,1]);
  header.writeUInt32BE(id,4);
  const uri=(device.secure?'ipps':'ipp')+'://'+device.host+':'+device.port+device.path;
  const bytes=[header,field(0x47,'attributes-charset','utf-8'),field(0x48,'attributes-natural-language','en'),
    field(0x45,'printer-uri',uri),field(0x42,'requesting-user-name','OpenFactory')];
  if(job){
    bytes.push(field(0x42,'job-name','OpenFactory '+id),field(0x49,'document-format',job.format));
    if(job.media||job.noScale)bytes.push(Buffer.from([2]));
    if(job.media)bytes.push(field(0x44,'media',job.media));
    if(job.noScale)bytes.push(field(0x44,'print-scaling','none'));
  }else{
    wanted.forEach((name,i)=>bytes.push(field(0x44,i?'':'requested-attributes',name)));
  }
  bytes.push(Buffer.from([3]));
  if(job)bytes.push(job.content);
  return Buffer.concat(bytes);
}

// Decode just the scalar attributes used here. Ignore collection members and
// unsupported attribute groups, and require the matching request id.
export function decodeResponse(buffer,id){
  if(buffer.length<9||![1,2].includes(buffer[0])||buffer.readUInt32BE(4)!==id)throw Error('Invalid IPP response');
  const status=buffer.readUInt16BE(2);
  let pos=8,group=0,attr='',depth=0;
  const fields=Object.create(null);
  function part(){
    const count=buffer.readUInt16BE(pos);pos+=2;
    if(pos+count>buffer.length)throw Error('Invalid IPP length');
    const value=buffer.subarray(pos,pos+count);pos+=count;
    return value;
  }
  while(pos<buffer.length){
    const tag=buffer[pos++];
    if(tag===3){
      if(status===0x0507&&!fields['job-id']&&group===1&&depth===0){
        throw Object.assign(Error('Printer busy'),{code:'IPP_BUSY'});
      }
      if(status>0xff)throw Error('IPP refused request');
      return fields;
    }
    if(tag<16){group=tag;attr='';continue}
    const name=part().toString();
    const val=part();
    if(tag===0x34){depth++;continue}
    if(tag===0x37){depth--;continue}
    if(depth||![2,4].includes(group))continue;
    if(name)attr=name;
    if(!wanted.includes(attr)&&attr!=='job-id')continue;
    let value;
    if(tag===0x21&&val.length===4)value=val.readInt32BE(0);
    else if(tag===0x22&&val.length===1)value=Boolean(val[0]);
    else if(tag===0x32&&val.length===9&&val.readUInt32BE(0)===val.readUInt32BE(4)){
      value=Math.round(val.readUInt32BE(0)*(val[8]===4?2.54:1));
    }else if(tag>=0x40&&tag<=0x49)value=val.toString().toLowerCase();
    if(value!==undefined)(fields[attr]??=[]).push(value);
  }
  throw Error('Incomplete IPP response');
}

export async function ippRequest(device,job,timeout=job?20000:1800){
  if(!onLink(device.address))throw Error('Printer no longer on local network');
  const id=randomInt(1,0x7fffffff),bytes=encodeRequest(device,id,job);
  const transport=device.secure?https:http;
  return new Promise((resolve,reject)=>{
    const req=transport.request({
      // Pin to the IP of the mDNS responder. Never resolve a URL from clients or follow redirects.
      hostname:device.address,port:device.port,path:device.path,method:'POST',
      servername:device.host,agent:false,signal:AbortSignal.timeout(timeout),
      headers:{Host:device.host+':'+device.port,'Content-Type':'application/ipp','Content-Length':bytes.length}
    },res=>{
      const chunks=[];
      let length=0;
      res.on('error',reject);
      res.on('data',chunk=>{
        length+=chunk.length;
        if(length>512*1024)res.destroy(Error('IPP response too large'));
        else chunks.push(chunk);
      });
      res.on('end',()=>{
        try{
          if(res.statusCode!==200||!/^application\/ipp\b/i.test(res.headers['content-type']||''))throw Error('Invalid IPP response');
          resolve(decodeResponse(Buffer.concat(chunks),id));
        }catch(e){reject(e)}
      });
    });
    req.on('error',reject);
    req.end(bytes);
  });
}
