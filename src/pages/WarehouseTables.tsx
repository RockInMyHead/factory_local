import { activeTiers } from '@/store/shelfLevels';
import { WarehouseHeader } from '@/components/warehouse/WarehouseHeader';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Boxes, ChevronDown, ChevronUp, Download, Layers3, Map, Package, Search, Table2 } from 'lucide-react';
import { useAuthStore } from '@/store/authStore';
import {
  RACK_SPECS,
  RACK_TYPE_ORDER,
  useWarehouseStore,
  type Box,
  type FloorZone,
  type Pallet,
  type RackType,
  type Shelf,
  type WarehouseItem,
} from '@/store/warehouseStore';
import { useWarehouseSync } from '@/hooks/useWarehouseSync';
import { Button } from '@/components/ui/button';
import { buildDemoWarehouse, demoWarehouseNeedsSeed } from '@/lib/demoWarehouse';

type TableKind = 'items' | 'shelves' | 'pallets' | 'boxes' | 'zones';

const TABLES: Array<{ id: TableKind; label: string; icon: typeof Package }> = [
  { id: 'items', label: 'Товары', icon: Package },
  { id: 'shelves', label: 'Стеллажи', icon: Layers3 },
  { id: 'pallets', label: 'Палеты', icon: Boxes },
  { id: 'boxes', label: 'Коробки', icon: Boxes },
  { id: 'zones', label: 'Зоны', icon: Map },
];

export default function WarehouseTables({ demoMode = false }: { demoMode?: boolean }) {
  const navigate = useNavigate();
  const authToken = useAuthStore((state) => state.token);
  const token = demoMode ? null : authToken;
  const user = useAuthStore((state) => state.user);
  useWarehouseSync(token);

  const shelves = useWarehouseStore((state) => state.shelves);
  const pallets = useWarehouseStore((state) => state.pallets);
  const boxes = useWarehouseStore((state) => state.boxes);
  const items = useWarehouseStore((state) => state.items);
  const zones = useWarehouseStore((state) => state.floorZones);
  useEffect(() => {
    const state = useWarehouseStore.getState();
    if (demoMode && demoWarehouseNeedsSeed(state.items, state.shelves, state.boxes)) state.applyServerSnapshot(buildDemoWarehouse());
  }, [demoMode]);
  const updateItem = useWarehouseStore((state) => state.updateItemFields);
  const updateShelf = useWarehouseStore((state) => state.updateShelfFields);
  const setShelfBeamTiers = useWarehouseStore((state) => state.setShelfBeamTiers);
  const setShelfWidth = useWarehouseStore((state) => state.setShelfWidth);
  const setShelfDepth = useWarehouseStore((state) => state.setShelfDepth);
  const setShelfRackType = useWarehouseStore((state) => state.setShelfRackType);
  const updatePallet = useWarehouseStore((state) => state.updatePalletFields);
  const setPalletSize = useWarehouseStore((state) => state.setPalletSize);
  const setPalletCondition = useWarehouseStore((state) => state.setPalletCondition);
  const updateBox = useWarehouseStore((state) => state.updateBoxFields);
  const setBoxCondition = useWarehouseStore((state) => state.setBoxCondition);
  const updateZone = useWarehouseStore((state) => state.updateFloorZoneFields);

  const [active, setActive] = useState<TableKind>('items');
  const [query, setQuery] = useState('');
  const needle = query.trim().toLocaleLowerCase('ru');
  const matches = (...values: unknown[]) => !needle || values.some((value) => String(value ?? '').toLocaleLowerCase('ru').includes(needle));

  const counts: Record<TableKind, number> = { items: items.length, shelves: shelves.length, pallets: pallets.length, boxes: boxes.length, zones: zones.length };
  const shelfName = (id?: string | null) => shelves.find((row) => row.id === id)?.name || id || '';
  const palletName = (id?: string | null) => pallets.find((row) => row.id === id)?.name || id || '';
  const boxName = (id?: string | null) => boxes.find((row) => row.id === id)?.name || id || '';
  const zoneName = (id?: string | null) => zones.find((row) => row.id === id)?.name || id || '';

  const visibleItems = useMemo(() => items.filter((row) => matches(row.id, row.name, row.description, row.kind, itemLocation(row, shelfName, palletName, boxName, zoneName))), [items, needle, shelves, pallets, boxes, zones]);
  const visibleShelves = useMemo(() => shelves.filter((row) => matches(row.id, row.name, row.rackType, row.roomId)), [shelves, needle]);
  const visiblePallets = useMemo(() => pallets.filter((row) => matches(row.id, row.name, row.condition, shelfName(row.shelfId), zoneName(row.floorZoneId))), [pallets, needle, shelves, zones]);
  const visibleBoxes = useMemo(() => boxes.filter((row) => matches(row.id, row.name, row.condition, shelfName(row.shelfId), palletName(row.parentPalletId))), [boxes, needle, shelves, pallets]);
  const visibleZones = useMemo(() => zones.filter((row) => matches(row.id, row.name, zoneKindLabel(row.kind), row.roomId)), [zones, needle]);
  const zoneInventoryStats = useMemo(() => {
    const stats: Record<string, { positions: number; quantity: number }> = Object.fromEntries(
      zones.map((zone) => [zone.id, { positions: 0, quantity: 0 }]),
    );
    for (const item of items) {
      const zoneId = resolveItemZoneId(item, { shelves, pallets, boxes, zones });
      if (!zoneId || !stats[zoneId]) continue;
      stats[zoneId].positions += 1;
      stats[zoneId].quantity += Math.max(0, Number(item.quantity ?? 1) || 0);
    }
    return stats;
  }, [boxes, items, pallets, shelves, zones]);

  const exportCsv = () => {
    const rows = csvRows(active, { items: visibleItems, shelves: visibleShelves, pallets: visiblePallets, boxes: visibleBoxes, zones: visibleZones }, { shelfName, palletName, boxName, zoneName }, zoneInventoryStats);
    const csv = rows.map((row) => row.map(csvCell).join(';')).join('\r\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }));
    link.download = `open-factory-${active}-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  return (
    <div className="min-h-screen bg-[#f4f7fb] text-slate-950">
      {!demoMode && <WarehouseHeader />}
      <section aria-label="Действия страницы" className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1800px] flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
          <button type="button" onClick={() => navigate(demoMode ? '/demo' : '/app')} className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50" aria-label="Назад к 3D-складу"><ArrowLeft className="h-4 w-4" /></button>
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-950 text-white"><Table2 className="h-5 w-5" /></span>
          <div className="mr-auto min-w-0"><h1 className="text-base font-black sm:text-xl">Таблицы склада</h1><p className="truncate text-xs text-slate-500">{demoMode ? 'Демо-склад Open Factory · изменения действуют только в этой демо-сессии' : `${user?.companyName || 'Склад'} · изменения сохраняются на сервер автоматически`}</p></div>
          <Button variant="outline" className="rounded-xl border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-950" onClick={exportCsv}><Download className="mr-2 h-4 w-4" />CSV для Excel</Button>
        </div>
      </section>

      <main className="mx-auto max-w-[1800px] p-4 sm:p-6">
        <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-[0_18px_55px_rgba(15,23,42,0.07)]">
          <div className="border-b border-slate-200 p-3 sm:p-4">
            <div className="flex gap-2 overflow-x-auto pb-2">
              {TABLES.map(({ id, label, icon: Icon }) => <button key={id} type="button" onClick={() => setActive(id)} className={`flex shrink-0 items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-black transition ${active === id ? 'bg-slate-950 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}><Icon className="h-4 w-4" />{label}<span className={`rounded-md px-1.5 py-0.5 text-[10px] ${active === id ? 'bg-white/15' : 'bg-white'}`}>{counts[id]}</span></button>)}
            </div>
            <label className="mt-2 flex max-w-xl items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 focus-within:border-sky-400 focus-within:bg-white focus-within:ring-4 focus-within:ring-sky-100"><Search className="h-4 w-4 text-slate-400" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Поиск по таблице…" className="min-w-0 flex-1 bg-transparent text-sm font-semibold outline-none" /></label>
          </div>

          <div className="max-h-[calc(100vh-230px)] min-h-[420px] overflow-auto">
            {active === 'items' && <DataTable headers={['ID', 'Название', 'Описание', 'Тип', 'Количество', 'Вес, кг', 'Ш × Г × В, м', 'Расположение', 'Создан']} empty={!visibleItems.length}>{visibleItems.map((row) => <tr key={row.id} className={rowClass}><IdCell value={row.id} /><CellText value={row.name} onCommit={(name) => updateItem(row.id, { name })} /><CellText value={row.description} onCommit={(description) => updateItem(row.id, { description })} wide /><PlainCell>{row.kind === 'coil' ? 'Бублик' : 'Товар'}</PlainCell><CellNumber value={row.quantity ?? 1} step={1} onCommit={(quantity) => updateItem(row.id, { quantity })} /><CellNumber value={row.weightKg} onCommit={(weightKg) => updateItem(row.id, { weightKg })} /><PlainCell>{dims(row)}</PlainCell><PlainCell>{itemLocation(row, shelfName, palletName, boxName, zoneName)}</PlainCell><PlainCell>{formatDate(row.createdAt)}</PlainCell></tr>)}</DataTable>}

            {active === 'shelves' && <DataTable headers={['ID', 'Название', 'Класс', 'Ярусы', 'Длина, м', 'Глубина, м', 'Комната / этаж', 'Координаты']} empty={!visibleShelves.length}>{visibleShelves.map((row) => <tr key={row.id} className={rowClass}><IdCell value={row.id} /><CellText value={row.name} onCommit={(name) => updateShelf(row.id, { name })} /><CellSelect value={row.rackType} options={RACK_TYPE_ORDER.map((value) => ({ value, label: RACK_SPECS[value].label }))} onCommit={(value) => setShelfRackType(row.id, value as RackType)} /><CellNumber value={activeTiers(row).length} step={1} min={1} onCommit={(value) => setShelfBeamTiers(row.id, value)} /><CellNumber value={row.width} onCommit={(value) => setShelfWidth(row.id, value)} /><CellNumber value={row.depth} onCommit={(value) => setShelfDepth(row.id, value)} /><PlainCell>{roomFloor(row.roomId, row.floorIndex)}</PlainCell><PlainCell>{position(row.position)}</PlainCell></tr>)}</DataTable>}

            {active === 'pallets' && <DataTable headers={['ID', 'Название', 'Состояние', 'Вес, кг', 'Настилы', 'Ш × Г × В, м', 'Расположение']} empty={!visiblePallets.length}>{visiblePallets.map((row) => <tr key={row.id} className={rowClass}><IdCell value={row.id} /><CellText value={row.name} onCommit={(name) => updatePallet(row.id, { name })} /><CellSelect value={row.condition || 'normal'} options={conditionOptions} onCommit={(value) => setPalletCondition(row.id, value as 'normal' | 'damaged')} /><CellNumber value={row.weightKg ?? 0} onCommit={(weightKg) => updatePallet(row.id, { weightKg })} /><CellNumber value={row.deckCount ?? 3} step={1} min={1} onCommit={(deckCount) => updatePallet(row.id, { deckCount })} /><DimensionCells row={row} onCommit={(values) => setPalletSize(row.id, values)} /><PlainCell>{palletLocation(row, shelfName, zoneName)}</PlainCell></tr>)}</DataTable>}

            {active === 'boxes' && <DataTable headers={['ID', 'Название', 'Состояние', 'Ш × Г × В, м', 'Расположение']} empty={!visibleBoxes.length}>{visibleBoxes.map((row) => <tr key={row.id} className={rowClass}><IdCell value={row.id} /><CellText value={row.name} onCommit={(name) => updateBox(row.id, { name })} /><CellSelect value={row.condition || 'normal'} options={conditionOptions} onCommit={(value) => setBoxCondition(row.id, value as 'normal' | 'damaged')} /><DimensionCells row={row} onCommit={(values) => updateBox(row.id, values)} /><PlainCell>{boxLocation(row, shelfName, palletName)}</PlainCell></tr>)}</DataTable>}

            {active === 'zones' && <DataTable headers={['ID', 'Название', 'Тип', 'Товаров в области', 'Комната / этаж', 'Размер, м', 'Границы X / Z']} empty={!visibleZones.length}>{visibleZones.map((row) => { const stat = zoneInventoryStats[row.id] || { positions: 0, quantity: 0 }; return <tr key={row.id} className={rowClass}><IdCell value={row.id} /><CellText value={row.name || ''} onCommit={(name) => updateZone(row.id, { name })} /><CellSelect value={row.kind} options={zoneOptions} onCommit={(kind) => updateZone(row.id, { kind: kind as FloorZone['kind'] })} /><td className={cellClass}><div className="flex items-center gap-2 whitespace-nowrap"><span className="rounded-lg bg-sky-50 px-2.5 py-1.5 text-xs font-black text-sky-700">{stat.quantity.toLocaleString('ru-RU')} шт.</span><span className="text-[10px] font-semibold text-slate-400">{stat.positions} поз.</span></div></td><PlainCell>{roomFloor(row.roomId, row.floorIndex)}</PlainCell><PlainCell>{(row.maxX - row.minX).toFixed(2)} × {(row.maxZ - row.minZ).toFixed(2)}</PlainCell><PlainCell>X {row.minX.toFixed(1)}…{row.maxX.toFixed(1)} · Z {row.minZ.toFixed(1)}…{row.maxZ.toFixed(1)}</PlainCell></tr>; })}</DataTable>}
          </div>
        </section>
      </main>
    </div>
  );
}

const rowClass = 'border-b border-slate-100 transition-colors hover:bg-sky-50/40';
const cellClass = 'border-r border-slate-100 px-3 py-2.5 align-middle text-xs text-slate-600 last:border-r-0';
const editClass = 'min-w-[110px] rounded-lg border border-transparent bg-transparent px-2 py-1.5 text-xs font-semibold text-slate-800 outline-none hover:border-slate-200 hover:bg-white focus:border-sky-400 focus:bg-white focus:ring-2 focus:ring-sky-100';
const conditionOptions = [{ value: 'normal', label: 'Нормальное' }, { value: 'damaged', label: 'Повреждено' }];
const zoneOptions = [{ value: 'storage', label: 'Хранение' }, { value: 'packing', label: 'Упаковка' }, { value: 'receiving', label: 'Приёмка' }, { value: 'loading', label: 'Погрузка' }, { value: 'free', label: 'Свободная' }];

const DataTable = ({ headers, children, empty }: { headers: string[]; children: ReactNode; empty: boolean }) => <table className="w-full min-w-max border-collapse"><thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur"><tr>{headers.map((header) => <th key={header} className="border-b border-r border-slate-200 px-3 py-3 text-left text-[10px] font-black uppercase tracking-[0.12em] text-slate-500 last:border-r-0">{header}</th>)}</tr></thead><tbody>{empty ? <tr><td colSpan={headers.length} className="p-16 text-center text-sm font-semibold text-slate-400">В этой таблице ничего не найдено</td></tr> : children}</tbody></table>;
const IdCell = ({ value }: { value: string }) => <td className={cellClass}><code className="rounded-md bg-slate-100 px-2 py-1 text-[10px] font-black text-slate-600">{value}</code></td>;
const PlainCell = ({ children }: { children: ReactNode }) => <td className={`${cellClass} max-w-[280px] whitespace-nowrap`}>{children || '—'}</td>;
const CellText = ({ value, onCommit, wide = false }: { value?: string; onCommit: (value: string) => void; wide?: boolean }) => <td className={cellClass}><input key={value} defaultValue={value || ''} onBlur={(event) => event.target.value !== (value || '') && onCommit(event.target.value.trim())} className={`${editClass} ${wide ? 'w-72' : 'w-44'}`} /></td>;
const CellNumber = ({ value, onCommit, step = 0.01, min = 0 }: { value: number; onCommit: (value: number) => void; step?: number; min?: number }) => <td className={cellClass}><LeadingNumberInput value={value} onCommit={onCommit} baseStep={step} min={min} className="w-24" /></td>;
const CellSelect = ({ value, options, onCommit }: { value: string; options: Array<{ value: string; label: string }>; onCommit: (value: string) => void }) => <td className={cellClass}><select value={value} onChange={(event) => onCommit(event.target.value)} className={`${editClass} w-40`}>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></td>;
const DimensionCells = ({ row, onCommit }: { row: Pick<Box | Pallet, 'sizeW' | 'sizeD' | 'sizeH'>; onCommit: (values: { sizeW?: number; sizeD?: number; sizeH?: number }) => void }) => <td className={cellClass}><div className="flex items-center gap-1"><MiniNumber value={row.sizeW ?? 0} onCommit={(sizeW) => onCommit({ sizeW })} /><span>×</span><MiniNumber value={row.sizeD ?? 0} onCommit={(sizeD) => onCommit({ sizeD })} /><span>×</span><MiniNumber value={row.sizeH ?? 0} onCommit={(sizeH) => onCommit({ sizeH })} /></div></td>;
const MiniNumber = ({ value, onCommit }: { value: number; onCommit: (value: number) => void }) => <LeadingNumberInput value={value} onCommit={onCommit} baseStep={0.01} min={0} fixed={2} className="w-20" />;

function parseTableNumber(value: string) {
  return Number(value.trim().replace(',', '.'));
}

function formatTableNumber(value: number, fixed?: number) {
  const normalized = Number.isFinite(value) ? value : 0;
  return (fixed === undefined ? String(normalized) : normalized.toFixed(fixed)).replace('.', ',');
}

function leadingDigitStep(value: number, baseStep: number) {
  const absolute = Math.abs(value);
  if (!Number.isFinite(absolute) || absolute === 0) return baseStep;
  return Math.max(baseStep, 10 ** Math.floor(Math.log10(absolute)));
}

function normalizeTableNumber(value: number) {
  return Math.round((value + Number.EPSILON) * 1_000_000_000) / 1_000_000_000;
}

function LeadingNumberInput({ value, onCommit, baseStep, min, fixed, className }: { value: number; onCommit: (value: number) => void; baseStep: number; min: number; fixed?: number; className: string }) {
  const [draft, setDraft] = useState(() => formatTableNumber(value, fixed));
  useEffect(() => setDraft(formatTableNumber(value, fixed)), [fixed, value]);

  const commit = (raw: number) => {
    if (!Number.isFinite(raw)) {
      setDraft(formatTableNumber(value, fixed));
      return;
    }
    const next = normalizeTableNumber(Math.max(min, raw));
    setDraft(formatTableNumber(next, fixed));
    if (next !== value) onCommit(next);
  };

  const bump = (direction: 1 | -1) => {
    const current = parseTableNumber(draft);
    const safeCurrent = Number.isFinite(current) ? current : value;
    commit(safeCurrent + direction * leadingDigitStep(safeCurrent, baseStep));
  };

  return <div className={`flex min-h-9 items-stretch overflow-hidden rounded-lg border border-transparent bg-transparent hover:border-slate-200 hover:bg-white focus-within:border-sky-400 focus-within:bg-white focus-within:ring-2 focus-within:ring-sky-100 ${className}`}>
    <input value={draft} inputMode="decimal" onChange={(event) => setDraft(event.target.value)} onBlur={() => commit(parseTableNumber(draft))} className="min-w-0 flex-1 bg-transparent px-2 py-1.5 text-xs font-semibold tabular-nums text-slate-800 outline-none" />
    <span className="flex w-6 shrink-0 flex-col border-l border-slate-200/80">
      <button type="button" onClick={() => bump(1)} className="grid flex-1 place-items-center text-slate-500 hover:bg-sky-50 hover:text-sky-700" aria-label="Увеличить ведущую цифру"><ChevronUp className="h-3 w-3" /></button>
      <button type="button" onClick={() => bump(-1)} className="grid flex-1 place-items-center border-t border-slate-200/80 text-slate-500 hover:bg-sky-50 hover:text-sky-700" aria-label="Уменьшить ведущую цифру"><ChevronDown className="h-3 w-3" /></button>
    </span>
  </div>;
}

function dims(row: Pick<WarehouseItem, 'sizeW' | 'sizeD' | 'sizeH'>) { return `${row.sizeW.toFixed(2)} × ${row.sizeD.toFixed(2)} × ${row.sizeH.toFixed(2)}`; }
function position(value: [number, number, number]) { return `${value[0].toFixed(1)} / ${value[2].toFixed(1)}`; }
function roomFloor(roomId?: string, floorIndex?: number) { return `${roomId || 'Основное'} / ${(floorIndex ?? 0) + 1} эт.`; }
function formatDate(value?: string) { if (!value) return '—'; const date = new Date(value); return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('ru-RU'); }
function zoneKindLabel(kind: FloorZone['kind']) { return zoneOptions.find((option) => option.value === kind)?.label || kind; }
function itemLocation(row: WarehouseItem, shelfName: (id?: string | null) => string, palletName: (id?: string | null) => string, boxName: (id?: string | null) => string, zoneName: (id?: string | null) => string) { if (row.boxId) return `Коробка: ${boxName(row.boxId)}`; if (row.palletId) return `Палета: ${palletName(row.palletId)}`; if (row.shelfId) return `Стеллаж: ${shelfName(row.shelfId)}, ярус ${(row.shelfLevel ?? 0) + 1}`; if (row.floorZoneId) return `Зона: ${zoneName(row.floorZoneId)}`; return 'На полу'; }
function palletLocation(row: Pallet, shelfName: (id?: string | null) => string, zoneName: (id?: string | null) => string) { if (row.shelfId) return `${shelfName(row.shelfId)}, ярус ${row.shelfLevel + 1}, слот ${row.position + 1}`; if (row.floorZoneId) return `Зона: ${zoneName(row.floorZoneId)}`; return 'На полу'; }
function boxLocation(row: Box, shelfName: (id?: string | null) => string, palletName: (id?: string | null) => string) { if (row.parentPalletId) return `Палета: ${palletName(row.parentPalletId)}`; if (row.shelfId) return `${shelfName(row.shelfId)}, ярус ${row.shelfLevel + 1}`; return 'На полу'; }
function csvCell(value: unknown) { return `"${String(value ?? '').replace(/"/g, '""')}"`; }
function resolveItemZoneId(item: WarehouseItem, data: { shelves: Shelf[]; pallets: Pallet[]; boxes: Box[]; zones: FloorZone[] }) {
  const box = item.boxId ? data.boxes.find((row) => row.id === item.boxId) : undefined;
  const palletId = box?.parentPalletId || item.palletId;
  const pallet = palletId ? data.pallets.find((row) => row.id === palletId) : undefined;
  const carrier = pallet || box || item;
  const explicitZoneId = ('floorZoneId' in carrier ? carrier.floorZoneId : null) || item.floorZoneId;
  if (explicitZoneId) return explicitZoneId;
  const shelfId = carrier.shelfId || item.shelfId;
  const shelf = shelfId ? data.shelves.find((row) => row.id === shelfId) : undefined;
  const roomId = shelf?.roomId || carrier.roomId || item.roomId;
  const floorIndex = shelf?.floorIndex ?? carrier.floorIndex ?? item.floorIndex ?? 0;
  const point = shelf ? [shelf.position[0], shelf.position[2]] : carrier.groundPosition || item.groundPosition;
  if (!point) return null;
  const [x, z] = point;
  return data.zones.find((zone) =>
    (zone.roomId || roomId) === roomId && (zone.floorIndex ?? 0) === floorIndex &&
    x >= zone.minX && x <= zone.maxX && z >= zone.minZ && z <= zone.maxZ,
  )?.id || null;
}

function csvRows(active: TableKind, rows: { items: WarehouseItem[]; shelves: Shelf[]; pallets: Pallet[]; boxes: Box[]; zones: FloorZone[] }, names: { shelfName: (id?: string | null) => string; palletName: (id?: string | null) => string; boxName: (id?: string | null) => string; zoneName: (id?: string | null) => string }, zoneStats: Record<string, { positions: number; quantity: number }>): unknown[][] {
  if (active === 'items') return [['ID', 'Название', 'Описание', 'Тип', 'Количество', 'Вес, кг', 'Ширина, м', 'Глубина, м', 'Высота, м', 'Расположение'], ...rows.items.map((row) => [row.id, row.name, row.description, row.kind || 'product', row.quantity ?? 1, row.weightKg, row.sizeW, row.sizeD, row.sizeH, itemLocation(row, names.shelfName, names.palletName, names.boxName, names.zoneName)])];
  if (active === 'shelves') return [['ID', 'Название', 'Класс', 'Ярусы', 'Длина, м', 'Глубина, м'], ...rows.shelves.map((row) => [row.id, row.name, row.rackType, activeTiers(row).length, row.width, row.depth])];
  if (active === 'pallets') return [['ID', 'Название', 'Состояние', 'Вес, кг', 'Настилы', 'Расположение'], ...rows.pallets.map((row) => [row.id, row.name, row.condition || 'normal', row.weightKg || 0, row.deckCount || 3, palletLocation(row, names.shelfName, names.zoneName)])];
  if (active === 'boxes') return [['ID', 'Название', 'Состояние', 'Ширина, м', 'Глубина, м', 'Высота, м', 'Расположение'], ...rows.boxes.map((row) => [row.id, row.name, row.condition || 'normal', row.sizeW, row.sizeD, row.sizeH, boxLocation(row, names.shelfName, names.palletName)])];
  return [['ID', 'Название', 'Тип', 'Товарных позиций', 'Количество товаров, шт.', 'Ширина, м', 'Глубина, м'], ...rows.zones.map((row) => [row.id, row.name || '', zoneKindLabel(row.kind), zoneStats[row.id]?.positions || 0, zoneStats[row.id]?.quantity || 0, row.maxX - row.minX, row.maxZ - row.minZ])];
}
