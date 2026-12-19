import test from 'node:test';
import assert from 'node:assert/strict';
import {PNG} from 'pngjs';
import {usbDestinations,labelBitmap,encodeUsb,readLabel} from '../src/labelDevices.js';

const usb='direct usb://Urovo/K329?location=1100000 "Urovo K329" "Urovo K329" "MFG:Urovo ;MDL:K329;CLASS:PRINTER;CMD:NONE" ""';
test('detect printer protocol using the current USB port and reject ambiguous devices',()=>{
  const [d]=usbDestinations(usb);
  assert.equal(d.name,'USB_Urovo_K329');
  assert.equal(d.protocol,'tspl');
  assert.equal(usbDestinations(usb.replace('1100000','2100000'))[0].name,d.name);
  assert.equal(usbDestinations(usb+'\n'+usb.replace('1100000','2100000')).length,0);
  assert.equal(usbDestinations('direct usb://Foo/Other "Generic printer" "CMD:NONE"').length,0);
  for(const protocol of ['CPCL','ZPL','TSPL']){
    const [other]=usbDestinations('direct usb://Foo/Other "Printer" "CMD:'+protocol+';"');
    assert.equal(other.protocol,protocol.toLowerCase());
  }
});

test('only raster data reaches the printer and copies belong to one label',()=>{
  const bitmap=labelBitmap({kind:'box',code:'OFV-TEST',name:'Коробка\nPRINT 50',id:'123'});
  const data='data:image/png;base64,'+PNG.sync.write(bitmap).toString('base64');
  const read=readLabel(data,60,30);
  assert.throws(()=>readLabel(data,40,30));
  assert.throws(()=>readLabel('PRINT 3',60,30));
  const [d]=usbDestinations(usb);
  const tspl=encodeUsb(read,d,2).toString();
  assert.match(tspl,/SIZE 60 mm,30 mm/);
  assert.equal(tspl.match(/PRINT/g).length,1);
  assert.match(tspl,/PRINT 1,2\r\n$/);
  assert.doesNotMatch(tspl,/PRINT 50/);
  assert.throws(()=>encodeUsb(read,{...d,maxWidth:40},1));
  assert.match(encodeUsb(read,{...d,protocol:'zpl'},1).toString(),/^\^XA.*\^XZ/);
  assert.match(encodeUsb(read,{...d,protocol:'cpcl'},1).toString(),/^! 0 200 200 240 1/);
});
