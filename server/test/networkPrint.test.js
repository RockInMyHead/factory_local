import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assemble,onLink,rawLanguage} from '../src/printerDiscovery.js';
import {formatFor,inspectGroup} from '../src/networkPrint.js';
import {encodeRequest,decodeResponse} from '../src/ippClient.js';
import {printRaster} from '../src/printerRaster.js';

const uuid='7d87ac16-a48f-3a59-755e-efdaab2def3d';
const ip='192.168.1.99';
function records(address=ip,service='_ipp',port=631,fields=['rp=ipp/print','UUID='+uuid]){
  const name=service+'._tcp.local';
  const instance='Склад.'+name;
  return [{type:'PTR',name,data:instance},
    {type:'SRV',name:instance,data:{target:'test.local',port}},
    {type:'TXT',name:instance,data:fields.map(v=>Buffer.from(v))},
    {type:'A',name:'test.local',data:address}];
}
test('only allow local printers with matching source address, port and path',()=>{
  const links=[{address:'192.168.1.2',netmask:'255.255.255.0'}];
  assert.ok(onLink(ip,links));
  for(const v of ['127.0.0.1','192.168.1.2','192.168.1.255','10.0.0.1','192.168.1.0','8.8.8.8'])assert.ok(!onLink(v,links));
  assert.equal(assemble(records('10.0.0.1'),ip).results.length,0);
  assert.equal(assemble(records(ip,'_ipp',3101),ip).results.length,0);
  assert.equal(assemble(records(ip,'_ipp',631,['rp=../api']),ip).results.length,0);
  assert.equal(assemble(records().slice(0,-1),ip).questions[0].type,'A');
});
test('one stable identity across DHCP, IPP and IPPS, prefer verified TLS',async()=>{
  const [plain]=assemble(records(),ip).results;
  const [secure]=assemble(records(ip,'_ipps'),ip).results;
  const newIp='192.168.1.101';
  assert.equal(assemble(records(newIp),newIp).results[0].name,plain.name);
  assert.equal(plain.name,secure.name);
  assert.equal(plain.label,'Склад');
  const attrs={'document-format-supported':['application/pdf'],'printer-uuid':['urn:uuid:'+uuid]};
  assert.equal((await inspectGroup([plain,secure],async()=>attrs)).network,'IPPS');
  assert.equal(await inspectGroup([plain],async()=>({...attrs,'printer-uuid':['urn:uuid:another']})),undefined);
  assert.equal(await inspectGroup([secure],async()=>{throw Error('TLS')}),undefined);
});
test('choose a supported format and resolution only',()=>{
  const attrs={'document-format-supported':['image/pwg-raster'],'pwg-raster-document-resolution-supported':[300,203,600]};
  assert.deepEqual(formatFor(attrs),{format:'image/pwg-raster',dpi:203});
  assert.equal(formatFor({...attrs,'pwg-raster-document-type-supported':['srgb_8']}),null);
  assert.equal(formatFor({...attrs,'printer-is-accepting-jobs':[false]}),null);
  assert.deepEqual(formatFor({'document-format-supported':['image/urf'],'urf-supported':['rs300-600','w8']}),{format:'image/urf',dpi:300});
  assert.equal(formatFor({'document-format-supported':['image/jpeg']}),null);
});
test('only advertised thermal printer command sets on port 9100',()=>{
  assert.equal(rawLanguage({cmd:'ZPLII'}),'zpl');
  assert.equal(rawLanguage({usb_cmd:'CPCL'}),'cpcl');
  assert.equal(assemble(records(ip,'_pdl-datastream',9100,['cmd=TSPL']),ip).results[0].language,'tspl');
  assert.equal(assemble(records(ip,'_pdl-datastream',9100,['cmd=unknown']),ip).results.length,0);
  assert.equal(assemble(records(ip,'_pdl-datastream',631,['cmd=ZPL']),ip).results.length,0);
});
test('binary IPP job and matching successful reply',()=>{
  const [device]=assemble(records(),ip).results;
  const packet=encodeRequest(device,8,{format:'application/pdf',content:Buffer.from('%PDF')});
  assert.equal(packet.readUInt16BE(2),2);
  assert.ok(packet.includes('ipp://test.local:631/ipp/print'));
  assert.equal(packet.subarray(-4).toString(),'%PDF');
  const reply=Buffer.from('0101000000000008022100066a6f622d696400040000000a03','hex');
  assert.equal(decodeResponse(reply,8)['job-id'][0],10);
  assert.throws(()=>decodeResponse(reply,7));
  assert.throws(()=>decodeResponse(reply.subarray(0,-4),8));
  reply[2]=4;
  assert.throws(()=>decodeResponse(reply,8));
});
test('PWG and Apple raster preserve page count, dimensions and pixel runs',()=>{
  const page={width:2,height:1,data:Buffer.from([0,0,0,255,255,255,255,255])};
  for(const apple of [true,false]){
    const job=printRaster([page,page],25.4,12.7,200,apple);
    assert.equal(job.readUInt32BE(apple?8:456),2);
    assert.equal(job.readUInt32BE(apple?24:376),200);
    assert.equal(job.readUInt32BE(apple?28:380),100);
    const pos=apple?44:1800;
    assert.deepEqual([...job.subarray(pos,pos+5)],[99,99,0,99,255]);
  }
  assert.throws(()=>printRaster([page],10,10,2000));
});
test('retry only a complete, matching IPP busy rejection, never an ambiguous outcome',async()=>{
  const {submitJob}=await import('../src/networkPrint.js');
  const busy=Buffer.from('01010507000000080103','hex');
  let calls=0;
  const result=await submitJob({}, {},async()=>{
    if(++calls===1)return decodeResponse(busy,8);
    return {'job-id':[33]};
  },async()=>{});
  assert.equal(calls,2);
  assert.equal(result['job-id'][0],33);
  for(const fail of [()=>decodeResponse(busy,7),()=>decodeResponse(busy.subarray(0,-1),8),
    ()=>decodeResponse(Buffer.from('0101050700000008022100066a6f622d696400040000000a03','hex'),8),()=>{throw Error('Timeout')}]){
    calls=0;
    await assert.rejects(submitJob({}, {},async()=>{calls++;return fail()},async()=>{}));
    assert.equal(calls,1);
  }
});
