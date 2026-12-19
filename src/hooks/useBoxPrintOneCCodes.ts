import { useEffect, useState } from 'react';
import { fetchOneCLookup, findOneCProduct } from '@/lib/oneC';
import { isOneCGuid } from '@/lib/printTemplates';

export function useBoxPrintOneCCodes(items: ReadonlyArray<{ oneCId?: string }>, token?: string | null) {
  const key = [...new Set(items.map(item => item.oneCId?.trim() || '').filter(isOneCGuid))].sort().join(',');
  const [result, setResult] = useState<{ key: string; token: string; codes: Record<string, string> }>();

  useEffect(() => {
    if (!key || !token) return;
    let cancelled = false;
    const ids = key.split(',');
    const batches = Array.from({ length: Math.ceil(ids.length / 80) }, (_, index) => ids.slice(index * 80, (index + 1) * 80));
    void Promise.all(batches.map(async batch => {
      const result = await fetchOneCLookup(batch, token).catch(() => null);
      return batch.flatMap(id => {
        if (!result || result.ambiguousIds?.includes(id)) return [];
        const code = findOneCProduct(result.products, id)?.code?.trim();
        return code && !isOneCGuid(code) ? [[id, code] as const] : [];
      });
    })).then(entries => {
      if (!cancelled) setResult({ key, token, codes: Object.fromEntries(entries.flat()) });
    });
    return () => { cancelled = true; };
  }, [key, token]);

  return result?.key === key && result.token === token ? result.codes : undefined;
}
