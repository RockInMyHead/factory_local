import { trackProduct } from '@/lib/product';
import { useEffect, useState, useRef } from 'react';
import { useAuthStore } from '@/store/authStore';
import { getShelfLevelY, useWarehouseStore } from '@/store/warehouseStore';
import { Input } from '@/components/ui/input';
import { Search, MapPin } from 'lucide-react';
import { toast } from 'sonner';
import { normalizeOneCCode } from '@/lib/oneC';

export interface ItemSearchHit {
  objectType?: 'item' | 'box';
  objectId?: string;
  objectName?: string;
  itemId: string;
  itemName: string;
  itemDescription: string;
  layer: number;
  positionInLayer: number;
  palletId: string | null;
  palletName: string | null;
  shelfLevel: number;
  palletSlot: number;
  shelfId: string | null;
  shelfName: string;
  boxId?: string | null;
  boxName?: string | null;
  groundPosition?: [number, number] | null;
}

function getHitContainerLabel(hit: ItemSearchHit): string {
  if (hit.palletName) return hit.palletName;
  if (hit.boxName && hit.objectType !== 'item') return hit.boxName;
  if (hit.boxName) return `Коробка: ${hit.boxName}`;
  if (hit.shelfId) return 'Прямо на стеллаже';
  return 'На полу';
}

function normalizeSearchValue(value?: string | null): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function getVisibleDuplicateKey(hit: ItemSearchHit): string {
  const type = hit.objectType ?? 'item';
  const name = normalizeSearchValue(hit.objectName ?? hit.itemName);
  const itemId = normalizeSearchValue(hit.itemId);
  const description = normalizeSearchValue(hit.itemDescription);

  return `${type}:${name || itemId}:${itemId || description}`;
}

export const ItemSearch = ({ onPicked }: { onPicked?: () => void } = {}) => {
  const token = useAuthStore((s) => s.token);
  const selectItem = useWarehouseStore((s) => s.selectItem);
  const setNavigationTargetFromItem = useWarehouseStore((s) => s.setNavigationTargetFromItem);
  const setTool = useWarehouseStore((s) => s.setTool);
  const items = useWarehouseStore((s) => s.items);
  const boxes = useWarehouseStore((s) => s.boxes);
  const pallets = useWarehouseStore((s) => s.pallets);
  const shelves = useWarehouseStore((s) => s.shelves);

  const [q, setQ] = useState('');
  const [results, setResults] = useState<ItemSearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setResults([]);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  useEffect(() => {
    const query = q.trim();
    if (query.length < 1) {
      setResults([]);
      setLoading(false);
      return;
    }

    const lower = query.toLowerCase();
    const numericCode = /^\d+$/.test(lower) ? normalizeOneCCode(lower) : null;
    const matchesOneC = (value?: string | null) => numericCode === null
      ? normalizeSearchValue(value).includes(lower)
      : normalizeOneCCode(value) === numericCode;
    const localItemHits: ItemSearchHit[] = items
      .filter((item) => {
        const itemName = normalizeSearchValue(item.name);
        const itemId = normalizeSearchValue(item.id);
        const description = normalizeSearchValue(item.description);
        return (
          itemName.includes(lower) ||
          itemId.includes(lower) ||
          description.includes(lower) ||
          matchesOneC(item.oneCId)
        );
      })
      .map((item) => {
        const pallet = item.palletId ? pallets.find((p) => p.id === item.palletId) : undefined;
        const box = item.boxId ? boxes.find((b) => b.id === item.boxId) : undefined;
        const shelfId = pallet?.shelfId ?? box?.shelfId ?? item.shelfId ?? null;
        const shelf = shelfId ? shelves.find((s) => s.id === shelfId) : undefined;
        return {
          objectType: 'item' as const,
          objectId: item.id,
          objectName: item.name,
          itemId: item.id,
          itemName: item.name,
          itemDescription: item.description,
          layer: item.layer,
          positionInLayer: item.position,
          palletId: pallet?.id ?? null,
          palletName: pallet?.name ?? null,
          boxId: box?.id ?? null,
          boxName: box?.name ?? null,
          shelfLevel: pallet?.shelfLevel ?? box?.shelfLevel ?? item.shelfLevel ?? 0,
          palletSlot: pallet?.position ?? box?.position ?? item.shelfSlot ?? 0,
          shelfId,
          shelfName: shelf?.name ?? 'Зона хранения',
          groundPosition: item.groundPosition ?? box?.groundPosition ?? null,
        };
      });
    const localBoxHits: ItemSearchHit[] = boxes
      .filter((box) =>
        normalizeSearchValue(box.name).includes(lower) ||
        normalizeSearchValue(box.id).includes(lower) ||
        matchesOneC(box.oneCId),
      )
      .map((box) => {
        const shelf = box.shelfId ? shelves.find((s) => s.id === box.shelfId) : undefined;
        return {
          objectType: 'box' as const,
          objectId: box.id,
          objectName: box.name,
          itemId: box.id,
          itemName: box.name,
          itemDescription: '',
          layer: 0,
          positionInLayer: box.position,
          palletId: null,
          palletName: null,
          boxId: box.id,
          boxName: box.name,
          shelfLevel: box.shelfLevel,
          palletSlot: box.position,
          shelfId: box.shelfId,
          shelfName: shelf?.name ?? 'Зона хранения',
          groundPosition: box.groundPosition ?? null,
        };
      });
    const localHits = [...localItemHits, ...localBoxHits];

    const mergeResults = (remoteHits: ItemSearchHit[]) => {
      const seenObjects = new Set<string>();
      const seenVisibleItems = new Set<string>();
      const merged: ItemSearchHit[] = [];
      for (const hit of [...localHits, ...remoteHits]) {
        const objectKey = `${hit.objectType ?? 'item'}:${hit.objectId ?? hit.itemId}`;
        if (seenObjects.has(objectKey)) continue;
        seenObjects.add(objectKey);

        const duplicateKey = getVisibleDuplicateKey(hit);
        if (seenVisibleItems.has(duplicateKey)) continue;
        seenVisibleItems.add(duplicateKey);

        merged.push(hit);
      }
      setResults(merged.slice(0, 80));
    };

    if (!token) {
      mergeResults([]);
      setLoading(false);
      return;
    }

    mergeResults([]);
    setLoading(true);
    let cancelled = false;
    const t = setTimeout(() => {
      void (async () => {
        try {
          const res = await fetch(
            `/api/warehouse/items/search?q=${encodeURIComponent(query)}`,
            { headers: { Authorization: `Bearer ${token}` } },
          );
          if (!res.ok) throw new Error('search');
          const data = (await res.json()) as { results?: ItemSearchHit[] };
          if (cancelled) return;
          mergeResults(data.results ?? []);

        } catch {
          if (cancelled) return;
          mergeResults([]);
          toast.error('Поиск недоступен');
        } finally {
          if (!cancelled) setLoading(false);
        }
      })();
    }, 280);

    return () => {cancelled=true;clearTimeout(t);};
  }, [boxes, items, pallets, q, shelves, token]);

  const onPick = (hit: ItemSearchHit) => {
    const objectType = hit.objectType ?? 'item';
    const objectId = hit.objectId ?? hit.itemId;
    const objectName = hit.objectName ?? hit.itemName;
    setTool('select');
    // Keep the map visible while locating the result. Details are an explicit action.
    selectItem(objectId, objectType, false);
    setNavigationTargetFromItem(objectId, objectType);
    const state = useWarehouseStore.getState();
    const position = state.navigationTargetPosition;
    const shelf = state.shelves.find(row => row.id === hit.shelfId);
    if (position) {
      window.dispatchEvent(new CustomEvent('warehouse-camera-focus', {
        detail: {
          target: [position[0], shelf ? getShelfLevelY(shelf, hit.shelfLevel) + 0.4 : 0.5, position[1]],
          distance: 12,
        },
      }));
    }
    setQ('');
    setResults([]);
    onPicked?.();
    if (!hit.shelfId) {
      toast.success(`${objectName || objectId}: на полу`, { action: { label: 'Карточка', onClick: () => selectItem(objectId, objectType, true) } });
    } else {
      toast.success(
        `${objectName || objectId}: ${hit.shelfName}, ярус ${hit.shelfLevel + 1}, слот ${hit.palletSlot + 1}`,
        { action: { label: 'Карточка', onClick: () => selectItem(objectId, objectType, true) } },
      );
    }
  };

  return (
    <div ref={wrapRef} className="relative">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
        <Input
          aria-label="Поиск товаров и коробок"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && results[0]) {
              event.preventDefault();
              onPick(results[0]);
            }
            if (event.key === 'Escape') {
              setQ('');
              setResults([]);
            }
          }}
          placeholder="Поиск товара (название, id, описание)…"
          className="h-9 rounded-2xl border border-white/70 bg-white/90 pl-8 text-xs text-slate-900 shadow-[0_10px_32px_rgba(15,23,42,0.05)] placeholder:text-slate-400 focus-visible:ring-sky-500"
        />
      </div>
      {loading && q.trim().length > 0 && (
        <p className="mt-1 text-[10px] text-slate-500">Поиск…</p>
      )}
      {q.trim().length > 0 && !loading && (
        <div className="absolute left-0 right-0 top-full z-[80] mt-1 max-h-64 overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.18)]">
          {results.length === 0 && (
            <div className="px-3 py-3 text-xs font-medium text-slate-500">
              Ничего не найдено. Проверьте название или ID товара.
            </div>
          )}
          {results.map((hit) => {
            const objectType = hit.objectType ?? 'item';
            const objectId = hit.objectId ?? hit.itemId;
            const objectName = hit.objectName || hit.itemName || objectId;
            const isGround = !hit.shelfId;
            return (
            <button
              key={`${objectType}-${objectId}`}
              type="button"
              onClick={() => onPick(hit)}
              className="w-full border-b border-slate-100 px-2.5 py-2 text-left text-xs text-slate-900 transition-colors last:border-0 hover:bg-slate-50"
            >
              <div className="truncate font-medium">{objectName}</div>
              <div className="mt-0.5 flex items-start gap-1 text-[10px] leading-snug text-slate-500">
                <MapPin className="mt-0.5 h-3 w-3 shrink-0" />
                <span>
                  {isGround ? 'Зона хранения · на полу' : `${hit.shelfName} · ${getHitContainerLabel(hit)}`}
                  <br />
                  {isGround
                    ? 'Напольное хранение'
                    : `Ярус стеллажа ${hit.shelfLevel + 1}, поз. в ряду ${hit.palletSlot + 1}${
                        objectType === 'item' ? ` · слой ${hit.layer + 1}` : ''
                      }`}
                </span>
              </div>
            </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
