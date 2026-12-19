import { expect, it } from 'vitest';
import { equipmentCode, locationCode, resolveLabel } from './warehouseLabels';
import { buildItemQrPayload, parseItemQrPayload } from './warehouseStore';

const labels = {
  shelves: [{id:'rack:main', labelId:'a'.repeat(32), locationLabelId:'b'.repeat(32)}],
  pallets: [{id:'p1',labelId:'c'.repeat(32)}],
};

it('resolves printed shelf, cell and pallet labels only in their own warehouse', () => {
  for (const id of ['shelf-level:rack:main:2','shelf-slot:rack:main:2:0']) {
    const code = locationCode(labels,1,id);
    const url = buildItemQrPayload({id:code},1);
    expect(parseItemQrPayload(url)).toMatchObject({kind:'item',id:code});
    expect(resolveLabel(labels,1,code)).toBe(id);
    expect(resolveLabel(labels,2,code)).toBeNull();
    expect(resolveLabel({shelves:[],pallets:[]},1,code)).toBeNull();
  }
  expect(resolveLabel(labels,1,equipmentCode(labels,1,'shelf','rack:main'))).toBe('rack:main');
  expect(resolveLabel(labels,1,equipmentCode(labels,1,'pallet','p1'))).toBe('p1');
});
