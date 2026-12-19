import test from 'node:test';
import assert from 'node:assert/strict';
import { issueLabels } from '../src/virtualLabels.js';
import { labelDetails } from '../../shared/virtualLabel.mjs';
import { renderLabel } from '../src/terminalPrint.js';
import { labelBitmap } from '../src/labelDevices.js';

const base = {id:'B-002', name:'Гайка М8'};
const specs = {unitsPerBox:24,weightKg:8.5,widthMm:400,depthMm:300,heightMm:200};

test('label issuance validates every measurement before any write', () => {
  for(const patch of [{unitsPerBox:0},{unitsPerBox:2.2},{weightKg:true},{weightKg:-2},{weightKg:1e-7},
    {weightKg:'NaN'},{depthMm:null},{widthMm:0},{heightMm:[]},{widthMm:'1abc'}]) {
    assert.throws(()=>issueLabels(null,{}, {kind:'box', rows:[{id:'A',name:'A'},{...base,...specs,...patch}]}),
      {status:400,message:/Строка 2/});
  }
  assert.throws(()=>issueLabels(null,{}, {kind:'item',rows:[{...base,...specs}]}),{status:400});
});

test('one box label has one opaque code and printable measurements', async () => {
  let rows;
  const db={prepare:()=>({run:(...args)=>{rows=JSON.parse(args.at(-1));}})};
  issueLabels(db,{companyId:1,login:'test'},{kind:'box',rows:[{...base,...specs,weightKg:'8,5'}]});
  assert.equal(rows.length,1);
  const row = {...rows[0],id:rows[0].label_id,kind:'box'};
  assert.match(row.code,/^OFV-[0-9A-F]{32}$/);
  assert.deepEqual(labelDetails(row),['24 шт. · 8,5 кг','400 × 300 × 200 мм']);
  const bitmap=labelBitmap(row);
  assert.equal(bitmap.width,480);
  assert.equal(bitmap.height,240);
  const pdf=await renderLabel(row);
  assert.equal(pdf.toString('ascii',0,4),'%PDF');
  assert.equal(pdf.toString('latin1').match(/\/Type \/Page\b/g).length,1);
});
