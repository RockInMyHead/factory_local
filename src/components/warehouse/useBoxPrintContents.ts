import { useEffect, useState } from 'react';
import { fetchOneCLookup, findOneCProduct } from '@/lib/oneC';
import type { WarehouseItem } from '@/store/warehouseStore';

const guid = /^\{?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\}?$/i;
const unique = (values:string[]) => [...new Set(values.filter(Boolean))];

export function useBoxPrintContents(items:WarehouseItem[], token:string|null) {
  const ids = items.map(item => item.oneCId?.trim() || '');
  const key = unique(ids.filter(id => guid.test(id))).sort().join(',');
  const [codes,setCodes] = useState<Record<string,string>>({});
  useEffect(() => {
    setCodes({});
    if (!key || !token) return;
    let active = true;
    const ids = key.split(',');
    const batches = Array.from({length:Math.ceil(ids.length/80)}, (_,i) => ids.slice(i*80,(i+1)*80));
    void Promise.all(batches.map(async batch => {
      const result = await fetchOneCLookup(batch,token).catch(() => null);
      if (!result) return [];
      return batch.flatMap(id => {
        const code = findOneCProduct(result.products,id)?.code?.trim();
        return code && !guid.test(code) ? [[id,code]] : [];
      });
    })).then(rows => { if (active) setCodes(Object.fromEntries(rows.flat())); });
    return () => { active = false; };
  },[key,token]);
  return {
    contentsCount: unique(items.map(i => i.name.trim())).join('\n') || (items.length ? 'Без названия' : 'Пусто'),
    objectId: unique(ids.map(id => guid.test(id) ? codes[id] : id)).join('\n'),
    batchNumber: unique(items.map(i => i.batchNumber?.trim() || '')).join(', '),
  };
}
