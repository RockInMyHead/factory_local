import { networkInterfaces } from 'node:os';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createGateway } from './terminal-api.mjs';

function credentials(ip) {
  const cwd=process.env.TSD_DATA_DIR ? process.env.TSD_DATA_DIR+'/' : fileURLToPath(new URL('.local/',import.meta.url));
  const ssl=(...args)=>execFileSync(process.env.TSD_OPENSSL||'openssl',args,{cwd,stdio:'pipe'});
  const read=file=>readFileSync(cwd+file);
  if (!existsSync(cwd+'wifi.pem') || !existsSync(cwd+'wifi-ip') ||
      read('wifi-ip').toString()!==ip || new Date(new X509Certificate(read('wifi.pem')).validTo).getTime()<Date.now()+86400000) {
    writeFileSync(cwd+'wifi.ext',`subjectAltName=IP:${ip}\nbasicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\n`);
    ssl('req','-new','-newkey','rsa:2048','-nodes','-subj','/CN=Open Factory WiFi Gateway','-keyout','wifi.key','-out','wifi.csr');
    ssl('x509','-req','-in','wifi.csr','-CA','server.pem','-CAkey','server.key','-CAcreateserial',
        '-days','365','-sha256','-extfile','wifi.ext','-out','wifi.pem');
    writeFileSync(cwd+'wifi-ip',ip);
  }
  return {key:read('wifi.key'),cert:read('wifi.pem')};
}
import { X509Certificate } from 'node:crypto';

import { mkdirSync, renameSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

function localIdentity(ips,cwd) {
  mkdirSync(cwd,{recursive:true,mode:0o700});
  const keyFile=join(cwd,'wifi.key'), certFile=join(cwd,'wifi.pem');
  const openssl=(...args)=>execFileSync(process.env.TSD_OPENSSL || 'openssl',args,{cwd,stdio:'pipe',timeout:5000});
  if(!existsSync(keyFile)){
    openssl('genpkey','-algorithm','RSA','-pkeyopt','rsa_keygen_bits:2048','-out','wifi.key.new');
    renameSync(keyFile+'.new',keyFile);
  }
  const key=readFileSync(keyFile);
  openssl('req','-new','-x509','-key','wifi.key','-days','365','-sha256',
    '-subj','/CN=Open Factory Terminal','-addext','basicConstraints=critical,CA:FALSE',
    '-addext','extendedKeyUsage=serverAuth','-addext','subjectAltName='+ips.map(ip=>'IP:'+ip).join(','),
    '-out','wifi.pem.new');
  renameSync(certFile+'.new',certFile);
  const cert=readFileSync(certFile);
  const spki=new X509Certificate(cert).publicKey.export({format:'der',type:'spki'});
  return {tls:{key,cert},pin:createHash('sha256').update(spki).digest('hex').slice(0,32)};
}

export function startWifi({host='127.0.0.1',port=3101,identityDir=process.env.TSD_DATA_DIR}={}){
  const iface=process.env.TSD_INTERFACE || (identityDir ? 'auto' : 'en1');
  const servers=new Map();
  let identity, signature='', issue='network', renew=0;
  function refresh(){
    const ips=[...new Set(Object.entries(networkInterfaces())
      .filter(([name])=>iface==='auto'
        ? !/^(lo$|docker|veth|br-|virbr|tun|tap|tailscale|wg\d)/.test(name)
        : name===iface)
      .flatMap(([,entries])=>entries||[])
      .filter(n=>n.family==='IPv4'&&!n.internal&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address))
      .map(n=>n.address))];
    if(!identityDir)ips.splice(1);
    if(signature!==ips.join(',') || Date.now()>=renew){
      for(const s of servers.values()){s.close();s.closeAllConnections();}
      servers.clear();identity=null;signature=ips.join(',');issue='network';
      renew=Date.now()+180*86400000;
    }
    if(!ips.length)return;
    if(!identity){
      try{
        identity=identityDir?localIdentity(ips,identityDir):{tls:credentials(ips[0]),pin:''};
      }catch(e){issue='tls';console.error('ТСД TLS',e.code);return;}
    }
    for(const ip of ips){
      if(servers.has(ip))continue;
      try{
        const server=createGateway(identity.tls,{host,port});
        servers.set(ip,server);
        server.on('error',e=>{
          if(servers.get(ip)!==server)return;
          servers.delete(ip);issue=e.code==='EADDRINUSE'?'port':'bind';
          console.error('ТСД HTTPS',e.code);
        });
        server.listen(3443,ip,()=>console.log('ТСД HTTPS',ip+':3443'));
      }catch(e){servers.delete(ip);issue='tls';identity=null;console.error('ТСД TLS',e.code);break;}
    }
  }
  refresh();setInterval(refresh,10000).unref();
  return ()=>{
    const addresses=[...servers].filter(([,s])=>s.listening).map(([ip])=>ip+':3443');
    return {address:addresses[0]||'',addresses,pin:identity?.pin||'',issue:addresses.length?'':issue};
  };
}
