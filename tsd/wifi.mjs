import { networkInterfaces } from 'node:os';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createGateway } from './terminal-api.mjs';

function credentials(ip) {
  const cwd=fileURLToPath(new URL('.local/',import.meta.url));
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

export function startWifi(){
  let active, address='', binding='';
  function refresh(){
    const ip=networkInterfaces()[process.env.TSD_INTERFACE||'en1']?.find(n=>n.family==='IPv4'&&!n.internal&&
      /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address))?.address;
    if(binding===(ip||''))return;
    active?.close(); active?.closeAllConnections(); active=null; address=''; binding='';
    if(!ip)return;
    try {
      const server=createGateway(credentials(ip));
      active=server; binding=ip;
      server.on('error',e=>{if(active===server){address='';binding='';}console.error('ТCД',e.code);});
      server.listen(3443,ip,()=>{if(active===server) {address=ip+':3443';console.log('ТCД HTTPS',address);}});
    } catch(e) { console.error('ТCД TLS',e.message); }
  }
  refresh(); setInterval(refresh,10000).unref();
  return ()=>address;
}
