import { WarehouseHeader } from '@/components/warehouse/WarehouseHeader';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, CheckCircle2, ClipboardCheck, RotateCcw, ScanLine, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  parseItemQrPayload,
  isGroundPositionInsideZone,
  useWarehouseStore,
  type Box,
  type FloorZone,
  type Pallet,
  type Shelf,
  type WarehouseItem,
} from '@/store/warehouseStore';
import { useAuthStore } from '@/store/authStore';
import { useWarehouseSync } from '@/hooks/useWarehouseSync';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { parseLocationQr, readLocationQrUrl } from '@/lib/warehouseLocationQr';

type InventoryObjectType = 'item' | 'box' | 'pallet' | 'shelf';
type InventoryCode = { id: string; type?: InventoryObjectType | 'zone'; exact?: boolean };
type InventoryTarget =
  | { type: 'zone'; id: string; label: string; zone: FloorZone }
  | { type: 'shelf'; id: string; label: string; shelf: Shelf };

interface InventoryEntry {
  key: string;
  type: InventoryObjectType;
  id: string;
  label: string;
  quantity: number;
  meta: string;
}

interface FoundObject {
  key: string;
  label: string;
  type: InventoryObjectType;
  quantity?: number;
}

const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');
const matchesScope = (row: {roomId?: string; floorIndex?: number}, area: FloorZone) =>
  (row.roomId || 'room_main') === (area.roomId || 'room_main') && (row.floorIndex ?? 0) === (area.floorIndex ?? 0);

function findByCode<T extends { id: string; name?: string }>(rows: T[], code: InventoryCode) {
  const exact = rows.find(row => row.id === code.id);
  if (exact || code.exact) return exact;
  const normalized = normalize(code.id);
  const legacyId = rows.find(row => normalize(row.id) === normalized);
  if (legacyId) return legacyId;
  const names = rows.filter(row => normalize(row.name || '') === normalized);
  return names.length === 1 ? names[0] : undefined;
}

const objectTypeLabel: Record<InventoryObjectType, string> = {
  item: 'Товар',
  box: 'Коробка',
  pallet: 'Палета',
  shelf: 'Стеллаж',
};

function itemKey(item: WarehouseItem) {
  return `item:${item.id}`;
}

function addEntry(entries: Map<string, InventoryEntry>, entry: InventoryEntry) {
  const current = entries.get(entry.key);
  if (!current) {
    entries.set(entry.key, entry);
    return;
  }
  entries.set(entry.key, { ...current, quantity: current.quantity + entry.quantity });
}

function addItemEntry(entries: Map<string, InventoryEntry>, item: WarehouseItem, meta: string) {
  addEntry(entries, {
    key: itemKey(item),
    type: 'item',
    id: item.id,
    label: item.name || item.id,
    quantity: Math.max(1, Math.floor(Number(item.quantity || 1))),
    meta,
  });
}

function addUniqueEntry(entries: Map<string, InventoryEntry>, type: Exclude<InventoryObjectType, 'item'>, id: string, label: string, meta: string) {
  addEntry(entries, {
    key: `${type}:${id}`,
    type,
    id,
    label,
    quantity: 1,
    meta,
  });
}

function buildShelfExpected(target: Shelf, pallets: Pallet[], boxes: Box[], items: WarehouseItem[]) {
  const entries = new Map<string, InventoryEntry>();
  const shelfPalletIds = new Set(pallets.filter((pallet) => pallet.shelfId === target.id).map((pallet) => pallet.id));
  const shelfBoxIds = new Set(
    boxes
      .filter((box) => box.shelfId === target.id || (box.parentPalletId && shelfPalletIds.has(box.parentPalletId)))
      .map((box) => box.id),
  );

  pallets
    .filter((pallet) => shelfPalletIds.has(pallet.id))
    .forEach((pallet) =>
      addUniqueEntry(entries, 'pallet', pallet.id, pallet.name || pallet.id, `Ярус ${pallet.shelfLevel + 1}, слот ${pallet.position + 1}`),
    );

  boxes
    .filter((box) => shelfBoxIds.has(box.id))
    .forEach((box) => addUniqueEntry(entries, 'box', box.id, box.name || box.id, box.parentPalletId ? 'В палете' : 'На стеллаже'));

  items
    .filter((item) => item.shelfId === target.id || (item.palletId && shelfPalletIds.has(item.palletId)) || (item.boxId && shelfBoxIds.has(item.boxId)))
    .forEach((item) => addItemEntry(entries, item, item.boxId ? 'В коробке' : item.palletId ? 'На палете' : 'На стеллаже'));

  return Array.from(entries.values());
}

function buildZoneExpected(target: FloorZone, shelves: Shelf[], pallets: Pallet[], boxes: Box[], items: WarehouseItem[]) {
  const entries = new Map<string, InventoryEntry>();
  const inZone = (pos?: [number, number] | null) => isGroundPositionInsideZone(pos, target);
  shelves = shelves.filter(row => matchesScope(row, target));
  pallets = pallets.filter(row => matchesScope(row, target));
  boxes = boxes.filter(row => matchesScope(row, target));
  items = items.filter(row => matchesScope(row, target));

  const zoneShelves = shelves.filter((shelf) => inZone([shelf.position[0], shelf.position[2]]));
  const zoneShelfIds = new Set(zoneShelves.map((shelf) => shelf.id));
  const zoneGroundPalletIds = new Set(pallets.filter((pallet) => pallet.floorZoneId === target.id || inZone(pallet.groundPosition)).map((pallet) => pallet.id));
  const zoneShelfPalletIds = new Set(pallets.filter((pallet) => pallet.shelfId && zoneShelfIds.has(pallet.shelfId)).map((pallet) => pallet.id));
  const zonePalletIds = new Set([...zoneGroundPalletIds, ...zoneShelfPalletIds]);
  const zoneBoxIds = new Set(
    boxes
      .filter(
        (box) =>
          inZone(box.groundPosition) ||
          (box.shelfId && zoneShelfIds.has(box.shelfId)) ||
          (box.parentPalletId && zonePalletIds.has(box.parentPalletId)),
      )
      .map((box) => box.id),
  );

  zoneShelves.forEach((shelf) =>
    addUniqueEntry(entries, 'shelf', shelf.id, shelf.name || shelf.id, `${pallets.filter((pallet) => pallet.shelfId === shelf.id).length} палет`),
  );

  pallets
    .filter((pallet) => zonePalletIds.has(pallet.id))
    .forEach((pallet) => addUniqueEntry(entries, 'pallet', pallet.id, pallet.name || pallet.id, pallet.shelfId ? 'На стеллаже' : 'На полу зоны'));

  boxes
    .filter((box) => zoneBoxIds.has(box.id))
    .forEach((box) =>
      addUniqueEntry(entries, 'box', box.id, box.name || box.id, box.parentPalletId ? 'В палете' : box.shelfId ? 'На стеллаже' : 'На полу зоны'),
    );

  items
    .filter(
      (item) =>
        item.floorZoneId === target.id ||
        inZone(item.groundPosition) ||
        (item.shelfId && zoneShelfIds.has(item.shelfId)) ||
        (item.palletId && zonePalletIds.has(item.palletId)) ||
        (item.boxId && zoneBoxIds.has(item.boxId)),
    )
    .forEach((item) => addItemEntry(entries, item, item.boxId ? 'В коробке' : item.palletId ? 'На палете' : item.shelfId ? 'На стеллаже' : 'На полу зоны'));

  return Array.from(entries.values());
}

export default function Inventory() {
  const navigate = useNavigate();
  const token = useAuthStore((s) => s.token);
  const companyId = useAuthStore((s) => s.user?.companyId);
  const shelves = useWarehouseStore((s) => s.shelves);
  const pallets = useWarehouseStore((s) => s.pallets);
  const boxes = useWarehouseStore((s) => s.boxes);
  const items = useWarehouseStore((s) => s.items);
  const floorZones = useWarehouseStore((s) => s.floorZones);

  const warehouseLoad = useWarehouseSync(token);

  const [target, setTarget] = useState<InventoryTarget | null>(null);
  const currentTarget = useRef<InventoryTarget | null>(null);
  const [manualRaw, setManualRaw] = useState('');
  const [scannedCounts, setScannedCounts] = useState<Record<string, number>>({});
  const [foundObjects, setFoundObjects] = useState<Record<string, FoundObject>>({});
  const [finished, setFinished] = useState(false);
  const isFinished = useRef(false);
  const pendingScans = useRef<string[]>([]);

  const expected = useMemo(() => {
    if (!target) return [];
    if (target.type === 'zone') return buildZoneExpected(target.zone, shelves, pallets, boxes, items);
    return buildShelfExpected(target.shelf, pallets, boxes, items);
  }, [boxes, items, pallets, shelves, target]);

  const expectedByKey = useMemo(() => new Map(expected.map((entry) => [entry.key, entry])), [expected]);

  const expectedTotal = expected.reduce((sum, entry) => sum + entry.quantity, 0);
  const scannedTotal = Object.values(scannedCounts).reduce((sum, count) => sum + count, 0);
  const matchedTotal = expected.reduce((sum, entry) => sum + Math.min(entry.quantity, scannedCounts[entry.key] || 0), 0);
  const missing = expected.filter((entry) => (scannedCounts[entry.key] || 0) < entry.quantity);
  const extras = Object.entries(scannedCounts)
    .filter(([key, count]) => count > (expectedByKey.get(key)?.quantity || 0))
    .map(([key, count]) => ({
      key,
      count,
      expected: expectedByKey.get(key)?.quantity || 0,
      found: foundObjects[key],
    }));

  const resolveScan = useCallback(
    (raw: string): InventoryCode | null => {
      const location = parseLocationQr(readLocationQrUrl(raw));
      if (location) return location.companyId === companyId && location.target.kind === 'zone'
        ? { id: location.target.id, type: 'zone', exact: true } : null;
      const rawId = raw.trim().split('/public/item/').pop()?.split(/[?#]/)[0] || '';
      let decoded = rawId;
      try { decoded = decodeURIComponent(rawId); } catch { /* legacy code */ }
      const stable = /^warehouse-object:([1-9]\d*):(item|box|zone):(.+)$/.exec(decoded);
      if (stable) return Number(stable[1]) === companyId
        ? { id: stable[3], type: stable[2] as InventoryCode['type'], exact: true } : null;
      const label = /^warehouse-label:([1-9]\d*):(shelf|pallet):(.+)$/.exec(decoded);
      if (label) {
        const row = (label[2] === 'shelf' ? shelves : pallets).find(object => object.labelId === label[3]);
        return Number(label[1]) === companyId && row
          ? { id: row.id, type: label[2] as 'shelf' | 'pallet', exact: true } : null;
      }
      if (/^warehouse-(?:object|label|location):/.test(decoded)) return null;
      const parsed = parseItemQrPayload(raw);
      if (!parsed || parsed.kind === 'draft') return null;
      return { id: parsed.id };
    },
    [companyId, pallets, shelves],
  );

  const startCount = useCallback((next: InventoryTarget | null) => {
    currentTarget.current = next;
    isFinished.current = false;
    setTarget(next);
    setManualRaw('');
    setScannedCounts({});
    setFoundObjects({});
    setFinished(false);
  }, []);
  useEffect(() => {
    pendingScans.current = [];
    startCount(null);
  }, [companyId, startCount]);

  const findTarget = useCallback((code: InventoryCode): InventoryTarget | null => {
    const zone = !code.type || code.type === 'zone' ? findByCode(floorZones, code) : undefined;
    if (zone) return { type: 'zone', id: zone.id, label: zone.name || zone.id, zone };
    const shelf = !code.type || code.type === 'shelf' ? findByCode(shelves, code) : undefined;
    return shelf ? { type: 'shelf', id: shelf.id, label: shelf.name || shelf.id, shelf } : null;
  }, [floorZones, shelves]);

  const resolveObject = useCallback(
    (code: InventoryCode): FoundObject | null => {
      const item = !code.type || code.type === 'item' ? findByCode(items, code) : undefined;
      if (item) return { key: itemKey(item), label: item.name || item.id, type: 'item',
        quantity: item.boxId ? Math.max(1, Math.floor(Number(item.quantity || 1))) : undefined };

      const box = !code.type || code.type === 'box' ? findByCode(boxes, code) : undefined;
      if (box) return { key: `box:${box.id}`, label: box.name || box.id, type: 'box' };

      const pallet = !code.type || code.type === 'pallet' ? findByCode(pallets, code) : undefined;
      if (pallet) return { key: `pallet:${pallet.id}`, label: pallet.name || pallet.id, type: 'pallet' };

      const shelf = !code.type || code.type === 'shelf' ? findByCode(shelves, code) : undefined;
      if (shelf) return { key: `shelf:${shelf.id}`, label: shelf.name || shelf.id, type: 'shelf' };

      return null;
    },
    [boxes, items, pallets, shelves],
  );

  const inferTarget = useCallback((found: FoundObject) => {
    const [type, ...idParts] = found.key.split(':');
    const id = idParts.join(':');
    const item = type === 'item' ? items.find(row => row.id === id) : undefined;
    const box = boxes.find(row => row.id === (type === 'box' ? id : item?.boxId));
    const pallet = pallets.find(row => row.id === (type === 'pallet' ? id : box?.parentPalletId ?? item?.palletId));
    const shelfId = pallet?.shelfId ?? box?.shelfId ?? item?.shelfId;
    if (shelfId) return findTarget({ id: shelfId, type: 'shelf', exact: true });
    const object = pallet ?? box ?? item;
    if (!object) return null;
    const zones = floorZones.filter(zone => matchesScope(object, zone) &&
      isGroundPositionInsideZone(object.groundPosition, zone));
    return zones.length === 1 ? findTarget({ id: zones[0].id, type: 'zone', exact: true }) : null;
  }, [boxes, findTarget, floorZones, items, pallets]);

  const handleScanText = useCallback(
    (text: string) => {
      if (warehouseLoad === 'loading') {
        if (pendingScans.current.length < 32) pendingScans.current.push(text);
        return;
      }
      if (warehouseLoad === 'error') {
        toast.error('Не удалось загрузить склад. Откройте инвентаризацию снова.');
        return;
      }
      if (isFinished.current) {
        toast.info('Нажмите «Повторить инвентаризацию», чтобы начать новый подсчёт.');
        return;
      }
      const code = resolveScan(text);
      if (!code) {
        toast.error('Не удалось распознать QR');
        return;
      }

      if (!currentTarget.current) {
        const area = findTarget(code);
        if (area) { startCount(area); return; }
      }
      const found = resolveObject(code);
      if (!found) {
        toast.error('Объект не найден в текущем складе');
        return;
      }
      if (!currentTarget.current) {
        const area = inferTarget(found);
        if (!area) { toast.error('Отсканируйте QR зоны или стеллажа для этой позиции'); return; }
        startCount(area);
      }

      setScannedCounts(prev => ({
        ...prev,
        [found.key]: found.type === 'box' || found.quantity !== undefined
          ? Math.max(prev[found.key] || 0, found.quantity ?? 1)
          : (prev[found.key] || 0) + 1,
      }));
      setFoundObjects((prev) => ({ ...prev, [found.key]: found }));
      toast.success(`${objectTypeLabel[found.type]} «${found.label}» учтён`);
    },
    [findTarget, inferTarget, resolveObject, resolveScan, startCount, warehouseLoad],
  );

  const scanHandler = useRef(handleScanText);
  useEffect(() => {
    scanHandler.current = handleScanText;
    if (warehouseLoad === 'ready') {
      for (const code of pendingScans.current.splice(0)) handleScanText(code);
    }
  }, [handleScanText, warehouseLoad]);
  useEffect(() => {
    let scan = '';
    let lastKeyAt = 0;
    const clearScan = () => { scan = ''; };
    const onScannerKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey ||
        (target instanceof Element && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="menu"], [role="listbox"]'))) {
        clearScan();
        return;
      }

      const now = performance.now();
      if (now - lastKeyAt > 300) clearScan();
      if (event.key === 'Enter' && !event.shiftKey && !event.repeat && scan.trim().length >= 3) {
        const code = scan.trim();
        clearScan();
        event.preventDefault();
        event.stopPropagation();
        scanHandler.current(code);
        return;
      }
      if (event.key.length === 1 && !event.repeat) {
        if (event.key === ' ' && scan) event.preventDefault();
        if (scan.length >= 4096) clearScan();
        scan += event.key;
        lastKeyAt = now;
      } else if (event.key !== 'Shift') {
        clearScan();
      }
    };
    window.addEventListener('keydown', onScannerKey, true);
    window.addEventListener('blur', clearScan);
    document.addEventListener('focusin', clearScan);
    document.addEventListener('pointerdown', clearScan, true);
    return () => {
      window.removeEventListener('keydown', onScannerKey, true);
      window.removeEventListener('blur', clearScan);
      document.removeEventListener('focusin', clearScan);
      document.removeEventListener('pointerdown', clearScan, true);
    };
  }, []);

  const applyManual = useCallback(() => {
    const text = manualRaw.trim();
    if (!text) {
      toast.error('Вставьте данные QR или наведите USB-сканер');
      return;
    }
    handleScanText(text);
    setManualRaw('');
  }, [handleScanText, manualRaw]);

  const confirmBoxContents = (boxId: string) => {
    if (isFinished.current) return;
    const contents = items.filter(item => item.boxId === boxId);
    setScannedCounts(prev => {
      const counts = { ...prev };
      for (const item of contents) {
        const key = itemKey(item);
        counts[key] = Math.max(counts[key] || 0, expectedByKey.get(key)?.quantity ?? 0);
      }
      return counts;
    });
    toast.success('Содержимое коробки учтено');
  };

  const finishInventory = useCallback(() => {
    if (!target) {
      toast.error('Сначала выберите зону или стеллаж');
      return;
    }
    isFinished.current = true;
    setFinished(true);
    if (missing.length === 0 && extras.length === 0) {
      toast.success(`Инвентаризация «${target.label}»: всё сошлось`);
      return;
    }
    toast.error(`Инвентаризация «${target.label}»: есть расхождения`);
  }, [extras.length, missing.length, target]);

  const repeatInventory = () => {
    if (!target) return;
    const next = findTarget({ id: target.id, type: target.type, exact: true });
    if (!next) { toast.error('Область больше не найдена на складе'); return; }
    startCount(next);
  };

  return (
    <div className="flex min-h-screen flex-col bg-gradient-to-br from-slate-50 to-slate-100">
      <WarehouseHeader />
      <section aria-label="Действия страницы" className="sticky top-0 z-40 border-b border-slate-200 bg-white/80 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4">
          <button
            type="button"
            onClick={() => navigate('/actions')}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-600 transition-colors hover:bg-slate-200"
            aria-label="Назад"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="text-sm font-black uppercase tracking-wide text-slate-950">Быстрая инвентаризация</h1>
            <p className="text-[11px] text-slate-500">{target ? target.label : 'Готово к сканированию'}</p>
          </div>
          {(target || scannedTotal > 0) && (
            <button
              type="button"
              onClick={() => startCount(null)}
              className="inline-flex h-9 items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-bold text-rose-700 transition-colors hover:bg-rose-100"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Сброс
            </button>
          )}
        </div>
      </section>

      <main className="mx-auto grid w-full max-w-5xl flex-1 gap-4 px-4 py-5 lg:grid-cols-[1fr_1.15fr]">
        <section className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
            <div className="mb-4 flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-950 text-white">
                <ClipboardCheck className="h-5 w-5" />
              </span>
              <div>
                <h2 className="text-sm font-black text-slate-950">{target ? target.label : 'Цель не выбрана'}</h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  {target ? 'Сканируйте объекты внутри выбранной области.' : 'Отсканируйте QR товара, коробки, зоны или стеллажа.'}
                </p>
              </div>
            </div>

            <p className="mb-3 text-xs font-medium text-slate-700" role="status">
              {warehouseLoad === 'loading' ? 'Загружаем склад. Сканы будут учтены после загрузки.'
                : warehouseLoad === 'error' ? 'Склад не загрузился.' : 'USB-сканер готов. Сканируйте QR прямо на этой странице.'}
            </p>
            <Textarea
              aria-label="Ручной ввод QR"
              value={manualRaw}
              onChange={(event) => setManualRaw(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  applyManual();
                }
              }}
              className="min-h-[118px] resize-none font-mono text-xs"
              placeholder="Или вставьте QR вручную"
            />

            <Button type="button" className="mt-3 h-11 w-full font-bold" onClick={applyManual}>
              <ScanLine className="mr-2 h-4 w-4" />
              Учесть скан
            </Button>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400">Ожидается</p>
              <p className="mt-2 text-2xl font-black text-slate-950">{expectedTotal}</p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400">Найдено</p>
              <p className="mt-2 text-2xl font-black text-emerald-600">{matchedTotal}</p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400">Сканов</p>
              <p className="mt-2 text-2xl font-black text-slate-950">{scannedTotal}</p>
            </div>
          </div>

          {finished
            ? <Button type="button" className="h-12 w-full font-black" onClick={repeatInventory}>
                <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" /> Повторить инвентаризацию
              </Button>
            : <Button type="button" className="h-12 w-full font-black" disabled={!target} onClick={finishInventory}>
                Завершить инвентаризацию
              </Button>}

          {finished && (
            <div
              className={`rounded-2xl border p-4 ${
                missing.length === 0 && extras.length === 0 ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-800'
              }`}
            >
              <div className="flex items-start gap-3">
                {missing.length === 0 && extras.length === 0 ? <CheckCircle2 className="mt-0.5 h-5 w-5" /> : <AlertTriangle className="mt-0.5 h-5 w-5" />}
                <div>
                  <p className="text-sm font-black">
                    {missing.length === 0 && extras.length === 0 ? 'Всё сошлось' : 'Есть расхождения'}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed">
                    {missing.length === 0 && extras.length === 0
                      ? 'Можно отправлять сообщение складу: инвентаризация завершена без недостачи.'
                      : 'Можно отправлять сообщение складу: обнаружена недостача или лишние сканы.'}
                  </p>
                </div>
              </div>
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
          <h2 className="text-sm font-black text-slate-950">Сверка</h2>
          <p className="mt-1 text-xs text-slate-500">После сканирования коробки сверьте её содержимое и подтвердите подсчёт.</p>

          <div className="mt-4 max-h-[64vh] space-y-2 overflow-auto pr-1">
            {expected.length === 0 && (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-5 text-center text-sm text-slate-500">
                {target ? 'В выбранной области пока нет ожидаемых объектов.' : 'Выберите цель инвентаризации.'}
              </div>
            )}

            {expected.map((entry) => {
              const scanned = scannedCounts[entry.key] || 0;
              const ok = scanned >= entry.quantity;
              const uncheckedContents = !finished && entry.type === 'box' && scanned > 0
                ? items.filter(item => item.boxId === entry.id &&
                    (scannedCounts[itemKey(item)] || 0) < (expectedByKey.get(itemKey(item))?.quantity || 0))
                : [];
              return (
                <div key={entry.key} className={`rounded-2xl border p-3 ${ok ? 'border-emerald-100 bg-emerald-50/70' : 'border-slate-200 bg-white'}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-black text-slate-950">{entry.label}</p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {objectTypeLabel[entry.type]} · {entry.meta}
                      </p>
                    </div>
                    <span className={`rounded-full px-2 py-1 text-xs font-black ${ok ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
                      {Math.min(scanned, entry.quantity)}/{entry.quantity}
                    </span>
                  </div>
                  {uncheckedContents.length > 0 && (
                    <div className="mt-2 space-y-2 border-t border-slate-200 pt-2">
                      <ul className="text-xs text-slate-600">
                        {uncheckedContents.map(item => (
                          <li key={item.id}>{item.name || item.id} · {expectedByKey.get(itemKey(item))?.quantity} шт.</li>
                        ))}
                      </ul>
                      <Button type="button" size="sm" onClick={() => confirmBoxContents(entry.id)}>
                        Подтвердить содержимое
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}

            {extras.length > 0 && (
              <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4">
                <p className="text-xs font-black uppercase tracking-[0.18em] text-amber-700">Лишние сканы</p>
                <div className="mt-3 space-y-2">
                  {extras.map((extra) => (
                    <div key={extra.key} className="rounded-xl bg-white/80 p-3 text-sm">
                      <p className="font-black text-slate-950">{extra.found?.label || extra.key}</p>
                      <p className="text-xs text-amber-700">Отсканировано {extra.count}, ожидалось {extra.expected}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
