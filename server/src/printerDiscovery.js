import dgram from 'node:dgram';
import {networkInterfaces} from 'node:os';
import {isIPv4} from 'node:net';
import {createHash,randomInt} from 'node:crypto';
import dns from 'dns-packet';

const services=['_ipp._tcp.local','_ipps._tcp.local','_pdl-datastream._tcp.local'];
const multicast='224.0.0.251';
const key=s=>String(s).replace(/\.$/,'').toLowerCase();
const ipNumber=s=>s.split('.').reduce((a,v)=>(a<<8)|Number(v),0);
const privateIP=s=>isIPv4(s)&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(s);

export function localLinks(){
  return Object.values(networkInterfaces()).flat().filter(i=>
    !i.internal&&i.family==='IPv4'&&privateIP(i.address)&&isIPv4(i.netmask));
}
export function onLink(ip,links=localLinks()){
  if(!privateIP(ip)||links.some(i=>i.address===ip))return false;
  return links.some(({address,netmask})=>{
    const mask=ipNumber(netmask),host=ipNumber(ip)&~mask;
    return host!==0&&host!==~mask&&(ipNumber(ip)&mask)===(ipNumber(address)&mask);
  });
}

function txtFields(buffers){
  const fields=Object.create(null);
  for(const b of buffers||[]){
    const s=b.toString(),idx=s.indexOf('=');
    if(idx>0)fields[s.slice(0,idx).toLowerCase()]=s.slice(idx+1).trim();
  }
  return fields;
}
const clean=s=>String(s||'').replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,90);
export function rawLanguage(txt){
  const hints=[txt['usb_cmd'],txt.cmd,txt.pdl,txt.ty,txt.product].join(' ');
  if(/\b(TSPL2?|TSPL-EZ|K329)\b/i.test(hints))return 'tspl';
  if(/\bZPL(?:II|2)?\b/i.test(hints))return 'zpl';
  if(/\bCPCL\b/i.test(hints))return 'cpcl';
  return null;
}

// Match the service, endpoint and metadata from the same responder. Never follow
// TXT admin URLs, DNS aliases or addresses outside the advertising interface.
export function assemble(records,address){
  const results=[],questions=[];
  const find=(type,name)=>records.find(r=>r.type===type&&key(r.name)===key(name));
  for(const ptr of records.filter(r=>r.type==='PTR'&&services.includes(key(r.name)))){
    const suffix='.'+key(ptr.name);
    if(!key(ptr.data).endsWith(suffix))continue;
    const label=clean(ptr.data.slice(0,-suffix.length));
    const srv=find('SRV',ptr.data)?.data,txt=find('TXT',ptr.data);
    if(!srv)questions.push({type:'SRV',name:ptr.data});
    if(!txt)questions.push({type:'TXT',name:ptr.data});
    if(!label||!srv)continue;
    const host=key(srv.target);
    if(!/^[a-z0-9][a-z0-9.-]{0,244}\.local$/.test(host))continue;
    const addresses=records.filter(r=>r.type==='A'&&key(r.name)===host);
    if(!addresses.length)questions.push({name:host,type:'A'});
    if(!addresses.some(a=>a.data===address))continue;
    const fields=txtFields(txt?.data);
    const port=srv.port;
    const raw=key(ptr.name)===services[2];
    const secure=key(ptr.name)===services[1];
    const language=raw&&rawLanguage(fields);
    if(raw&&(!language||port!==9100))continue;
    if(!raw&&![631,443,80,8631].includes(port))continue;
    const path='/'+(fields.rp||'ipp/print').replace(/^\/+/, '');
    if(!raw&&(!/^\/[a-zA-Z0-9._~%+@/-]{1,220}$/.test(path)||/\.\.|%2e|%0[ad]/i.test(path)))continue;
    const uuid=fields.uuid?.replace(/^urn:uuid:/i,'').toLowerCase();
    const identity=/^[a-f0-9-]{32,36}$/.test(uuid)?uuid:key(label)+'|'+host;
    const fingerprint=createHash('sha256').update(identity).digest('hex').slice(0,16);
    results.push({name:'NET_'+fingerprint,label,uuid:identity===uuid?uuid:undefined,host,address,port,path,secure,language,
      network:raw?language.toUpperCase():secure?'IPPS':'IPP',maxWidth:raw?(/K329/i.test(label+' '+fields.ty)?72:108):undefined});
  }
  return {results,questions};
}

function browse(links){
  return new Promise(resolve=>{
    const sockets=[],bySource=new Map(),asked=new Set();
    const questions=services.map(name=>({name,type:'PTR'}));
    function stop(){
      for(const socket of sockets)try{socket.close()}catch{}
      clearTimeout(repeat);
      const groups=new Map();
      for(const [address,records] of bySource){
        for(const p of assemble(records,address).results){
          if(!groups.has(p.name))groups.set(p.name,[]);
          const g=groups.get(p.name);
          if(!g.some(x=>x.address===p.address&&x.network===p.network&&x.path===p.path))g.push(p);
        }
      }
      // Multiple endpoints for one printer are alternatives, never duplicate jobs.
      resolve([...groups.values()].filter(g=>new Set(g.map(x=>x.address)).size===1));
    }
    function send(socket,qs){
      try{
        const data=dns.encode({type:'query',id:socket.legacy?randomInt(1,65536):0,questions:qs});
        socket.send(data,5353,multicast,()=>{});
      }catch{}
    }
    function receive(message,peer){
      if(peer.port!==5353||message.length<12||message.length>9000||!onLink(peer.address,links))return;
      if([4,6,8,10].some(offset=>message.readUInt16BE(offset)>128))return;
      try{
        const packet=dns.decode(message);
        if(packet.type!=='response')return;
        if(!bySource.has(peer.address)&&bySource.size>=48)return;
        const records=bySource.get(peer.address)||[];
        for(const record of [...packet.answers,...packet.additionals]){
          if(records.length>=128||!record.ttl||!['A','PTR','SRV','TXT'].includes(record.type))continue;
          if(record.type==='PTR'&&!services.includes(key(record.name)))continue;
          records.push(record);
        }
        bySource.set(peer.address,records);
        for(const q of assemble(records,peer.address).questions){
          const id=q.type+':'+q.name;
          if(asked.has(id)||asked.size>=96)continue;
          asked.add(id);
          for(const s of sockets)send(s,[q]);
        }
      }catch{/* An invalid multicast reply cannot disable USB or other printers. */}
    }
    for(const {address} of links){
      for(const legacy of [false,true]){
        const socket=dgram.createSocket({type:'udp4',reuseAddr:true});
        sockets.push(socket);
        socket.legacy=legacy;
        socket.on('error',()=>{});
        socket.on('message',receive);
        try{
          socket.bind(legacy?0:5353,legacy?address:'0.0.0.0',()=>{
            try{
              socket.setMulticastInterface(address);
              socket.setMulticastTTL(255);
              if(!legacy)socket.addMembership(multicast,address);
              send(socket,questions);
            }catch{}
          });
        }catch{}
      }
    }
    const repeat=setTimeout(()=>{for(const s of sockets)send(s,questions)},850);
    setTimeout(stop,1850);
  });
}

let active,expires=0,previous=[];
export async function discoverPrinters(refresh=false){
  const links=localLinks();
  if(!links.length)return [];
  if(!refresh&&Date.now()<expires)return previous.filter(g=>onLink(g[0].address,links));
  if(!active)active=browse(links).then(groups=>{
    previous=groups;
    expires=Date.now()+20000;
    return groups;
  }).finally(()=>{active=null});
  return active;
}
