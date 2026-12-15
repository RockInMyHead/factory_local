import { BrandIcon } from '@/components/product/BrandIcon';
import { showUpsell } from '@/lib/product';
import { useMemo, useState, useRef, useEffect } from 'react';
import {
  useWarehouseStore,
  FLOOR_ZONE_LABELS,
  FLOOR_ZONE_COLORS,
  SCENE_OBJECT_KINDS,
  SCENE_OBJECT_LABELS,
  type FloorZoneKind,
  type WarehouseFloorPlan,
} from '@/store/warehouseStore';
import { companyHasFeature, useAuthStore, useCanEditWarehouse, type CompanyFeature } from '@/store/authStore';
import {
  Layers2,
  LayoutGrid,
  MousePointer2,
  PackagePlus,
  Trash2,
  Warehouse,
  LocateFixed,
  Box as BoxIcon,
  ChevronDown,
  X,
  Shapes,
  Move,
  Plus,
  RotateCcw,
  RotateCw,
  ScanLine,
  Check,
  Magnet,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { EW } from '@/lib/editorialWarehouse';
import { toast } from 'sonner';
import { ZoneCursor } from './ZoneCursor';
import { usePlacementAssist } from './placementAssist';

/*
 * GPS binding is disabled intentionally.
 * The old GpsButton component is kept below for possible restoration, but it is
 * not rendered anywhere and must not request browser location now.
 */
function GpsButton() {
  const gpsCurrent = useWarehouseStore((s) => s.gpsCurrent);
  const gpsHome = useWarehouseStore((s) => s.gpsHome);
  const setGpsHome = useWarehouseStore((s) => s.setGpsHome);

  const handleSync = () => {
    if (!gpsCurrent) {
      alert('GPS данные еще не получены. Убедитесь, что доступ к геопозиции разрешен.');
      return;
    }
    if (confirm('Привязать текущую GPS-позицию к центру этого склада?')) {
      setGpsHome(gpsCurrent.lat, gpsCurrent.lng);
    }
  };

  const handleClear = () => {
    if (confirm('Сбросить привязку к GPS?')) {
      setGpsHome(null, null);
    }
  };

  return (
    <div className="flex min-h-[40px] items-center justify-center gap-1 rounded-2xl bg-slate-100 px-2 sm:ml-1 sm:border-l sm:border-slate-200 sm:bg-transparent sm:pl-2">
      <button
        type="button"
        onClick={gpsHome ? handleClear : handleSync}
        className={cn(
          'flex h-8 w-8 items-center justify-center rounded-2xl transition-colors',
          gpsHome ? 'bg-slate-950 text-white' : 'bg-white text-slate-600 hover:bg-slate-100'
        )}
        title={gpsHome ? "Сбросить привязку GPS" : "Привязать GPS к центру"}
      >
        <LocateFixed className="h-4 w-4" />
      </button>
      {gpsCurrent && (
        <div className="hidden flex-col text-[8px] leading-tight text-slate-500 lg:flex">
          <span>{gpsCurrent.lat.toFixed(5)}, {gpsCurrent.lng.toFixed(5)}</span>
          <span>±{Math.round(gpsCurrent.accuracy)}м</span>
        </div>
      )}
    </div>
  );
}

const allTools = [
  { id: 'select' as const, icon: MousePointer2, label: 'Выбрать', shortcut: 'V', adminOnly: false },
  { id: 'move' as const, icon: Move, label: 'Переместить', shortcut: 'G', adminOnly: false },
  { id: 'zone' as const, icon: LayoutGrid, label: 'Зона', shortcut: 'Z', adminOnly: false },
  { id: 'zoneResize' as const, icon: ScanLine, label: 'Размер зоны', shortcut: 'E', adminOnly: false },
  { id: 'shelf' as const, icon: Warehouse, label: 'Стеллаж', shortcut: 'S', adminOnly: false },
  { id: 'pallet' as const, icon: Layers2, label: 'Палета', shortcut: 'P', adminOnly: false },
  { id: 'box' as const, icon: BoxIcon, label: 'Коробка', shortcut: 'B', adminOnly: false },
  { id: 'item' as const, icon: PackagePlus, label: 'Товар', shortcut: 'I', adminOnly: false },
  { id: 'sceneObject' as const, icon: Shapes, label: 'Объекты помещения', shortcut: 'M', adminOnly: false },
  { id: 'delete' as const, icon: Trash2, label: 'Удалить', shortcut: 'D', adminOnly: false },
];

const brandToolIcons = { shelf: 'rack', item: 'package', pallet: 'pallet' } as const;

const TOOL_FEATURES: Partial<Record<(typeof allTools)[number]['id'], CompanyFeature>> = {
  shelf: 'shelves',
  zone: 'zones',
  pallet: 'pallets',
  box: 'boxes',
  item: 'items',
};

const ZONE_KINDS: FloorZoneKind[] = ['free', 'storage', 'packing', 'receiving', 'loading', 'freeStorage', 'universal'];
const ZONE_DESCRIPTIONS: Record<FloorZoneKind, string> = {
  freeStorage: 'Свободное размещение товаров',
  universal: 'Все виды складских объектов и товаров',
  free: 'проходы',
  storage: 'палеты',
  packing: 'сборка',
  receiving: 'приёмка',
  loading: 'доки',
};

function ZoneKindStrip() {
  const selectedZoneKind = useWarehouseStore((s) => s.selectedZoneKind);
  const setSelectedZoneKind = useWarehouseStore((s) => s.setSelectedZoneKind);
  const zoneDrawFirstCorner = useWarehouseStore((s) => s.zoneDrawFirstCorner);
  const setZoneDrawFirstCorner = useWarehouseStore((s) => s.setZoneDrawFirstCorner);

  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white/95 p-3 font-['Inter'] shadow-[0_6px_20px_rgba(15,23,42,0.04)]">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <LayoutGrid className="h-4 w-4 text-slate-400" />
          <span className="text-xs font-semibold tracking-tight text-slate-700">Тип зоны</span>
        </div>
        {zoneDrawFirstCorner && (
          <button
            type="button"
            onClick={() => setZoneDrawFirstCorner(null)}
            className="flex h-6 items-center gap-1 rounded-[5px] bg-[#eef3fb] px-2 font-['Inter'] text-[10px] font-semibold text-[#657487] hover:bg-[#eaf2ff] hover:text-[#2563b9]"
          >
            <X className="h-3 w-3" />
            Отмена
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Тип зоны">
        {ZONE_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setSelectedZoneKind(k)}
            aria-pressed={selectedZoneKind === k}
            title={ZONE_DESCRIPTIONS[k]}
            className={cn(
              'flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-xs font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-2',
              selectedZoneKind === k
                ? 'border-slate-300 bg-slate-50 text-slate-950 shadow-sm'
                : 'border-transparent bg-slate-50/60 text-slate-500 hover:border-slate-200 hover:bg-white hover:text-slate-800',
            )}
          >
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full ring-2 ring-white"
              style={{ backgroundColor: FLOOR_ZONE_COLORS[k] }}
            />
            <span>{FLOOR_ZONE_LABELS[k]}</span>
            {selectedZoneKind === k && <Check className="h-3 w-3 text-slate-600" />}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2 border-t border-slate-100 pt-2.5 text-[11px] leading-relaxed text-slate-400">
        <MousePointer2 className="h-3.5 w-3.5 shrink-0" />
        Зажмите и протяните по полу
      </div>
    </div>
  );
}

function SceneObjectStrip() {
  const selectedSceneObjectKind = useWarehouseStore((s) => s.selectedSceneObjectKind);
  const setSelectedSceneObjectKind = useWarehouseStore((s) => s.setSelectedSceneObjectKind);
  return (
    <div className="flex min-w-0 flex-col gap-1.5 px-1">
      <div className="px-1 font-['Inter'] text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
        {SCENE_OBJECT_KINDS.length} объектов 3D-карты
      </div>
      <div className="grid max-h-48 grid-cols-2 gap-1.5 overflow-y-auto sm:grid-cols-4">
        {SCENE_OBJECT_KINDS.filter((kind) => kind !== 'floor').map((kind) => (
          <button
            key={kind}
            type="button"
            onClick={() => setSelectedSceneObjectKind(kind)}
            className={cn(
              'rounded-[6px] border px-2.5 py-2 text-left font-["Inter"] text-xs font-semibold transition-colors',
              selectedSceneObjectKind === kind
                ? 'border-[#dce6f4] bg-[#eaf2ff] text-[#2563b9]'
                : 'border-[#dce2e8] bg-white text-[#66768a] hover:bg-[#f2f5f8] hover:text-[#35475b]',
            )}
          >
            {SCENE_OBJECT_LABELS[kind]}
          </button>
        ))}
      </div>
    </div>
  );
}

const ISLAND_DIRECTIONS = [
  { id: 'top' as const, label: 'Сверху' },
  { id: 'topRight' as const, label: 'Справа сверху' },
  { id: 'right' as const, label: 'Справа' },
  { id: 'bottomRight' as const, label: 'Справа снизу' },
  { id: 'bottom' as const, label: 'Снизу' },
  { id: 'bottomLeft' as const, label: 'Слева снизу' },
  { id: 'left' as const, label: 'Слева' },
  { id: 'topLeft' as const, label: 'Слева сверху' },
];

function floorPlanLabel(plan?: WarehouseFloorPlan) {
  if (!plan) return '40 × 40 м';
  return `${Math.round(plan.width)} × ${Math.round(plan.depth)} м`;
}

function parseMeters(value: string) {
  return Number(value.trim().replace(',', '.'));
}

export function WarehouseIslandButton({ placement = 'toolbar' }: { placement?: 'toolbar' | 'header' }) {
  const rooms = useWarehouseStore((s) => s.rooms);
  const activeRoomId = useWarehouseStore((s) => s.activeRoomId);
  const floorPlan = useWarehouseStore((s) => s.floorPlan);
  const addWarehouseIsland = useWarehouseStore((s) => s.addWarehouseIsland);
  const removeWarehouseRoom = useWarehouseStore((s) => s.removeWarehouseRoom);
  const setActiveWarehouseRoom = useWarehouseStore((s) => s.setActiveWarehouseRoom);
  const canEditWarehouse = useCanEditWarehouse();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [direction, setDirection] = useState<(typeof ISLAND_DIRECTIONS)[number]['id']>('right');
  const [width, setWidth] = useState('20');
  const [depth, setDepth] = useState('10');
  const panelRef = useRef<HTMLDivElement>(null);
  const activeIndex = Math.max(0, rooms.findIndex((room) => room.id === activeRoomId));
  const activeRoom = rooms[activeIndex] ?? rooms[0];

  useEffect(() => {
    if (!open) return;
    const handleClick = (event: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [open]);

  const handleCreate = () => {
    const safeWidth = parseMeters(width);
    const safeDepth = parseMeters(depth);
    if (!Number.isFinite(safeWidth) || safeWidth <= 0 || !Number.isFinite(safeDepth) || safeDepth <= 0) {
      toast.error('Укажите площадь склада в метрах');
      return;
    }
    const createdId = addWarehouseIsland(direction, { width: safeWidth, depth: safeDepth });
    if (createdId) {
      setCreating(false);
      toast.success('Новый склад-островок создан');
    }
  };

  const handleRemove = () => {
    if (!activeRoom || rooms.length <= 1) {
      toast.info('Последний склад удалить нельзя');
      return;
    }
    const ok = window.confirm(`Удалить Склад ${activeIndex + 1}? Вместе с ним удалятся объекты, зоны и товары этой части склада.`);
    if (!ok) return;
    if (removeWarehouseRoom(activeRoom.id)) toast.success('Склад удалён');
  };

  return (
    <div className="relative" ref={panelRef}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className={cn(
          'flex h-9 items-center justify-center gap-2 rounded-[7px] border px-2.5 text-xs font-semibold shadow-none transition-colors',
          open
            ? 'border-[#dce6f4] bg-[#eaf2ff] text-[#2563b9]'
            : 'border-[#dce2e8] bg-white text-[#556778] hover:bg-[#f3f6f9] hover:text-[#35475b]',
        )}
        aria-expanded={open}
        title="Выбрать часть склада"
      >
        <span className={cn('grid h-6 w-6 place-items-center rounded-[5px]', open ? 'bg-[#2563b9] text-white' : 'bg-[#eef3fb] text-[#3265ab]')}>
          <Warehouse className="h-3.5 w-3.5" />
        </span>
        <span className="whitespace-nowrap">Склад {activeIndex + 1}</span>
        <ChevronDown className={cn('h-3.5 w-3.5 text-[#8b99aa] transition-transform', open && 'rotate-180 text-[#2563b9]')} />
      </button>

      {open && (
        <div
          className={cn(
            'absolute left-0 z-50 grid w-[min(92vw,36rem)] gap-3 rounded-[10px] border border-[#dce2e8] bg-white p-3 shadow-[0_4px_22px_rgba(38,51,68,0.10)] sm:grid-cols-[minmax(0,1fr)_13rem]',
            placement === 'header'
              ? 'top-full mt-2'
              : 'bottom-full mb-2 sm:bottom-auto sm:mt-2',
          )}
        >
          <div className="min-w-0 rounded-[8px] border border-[#eef1f4] bg-white p-2">
            <div className="mb-2 flex items-center justify-between gap-3 px-1">
              <div className="font-['Inter'] text-[10px] font-black uppercase tracking-[0.18em] text-slate-400">
                Части всего склада
              </div>
              <span className="rounded-[5px] bg-[#eef3fb] px-2 py-1 font-['Inter'] text-[10px] font-semibold text-[#657487]">
                {rooms.length} шт.
              </span>
            </div>
            <div className="grid max-h-56 gap-1 overflow-y-auto pr-1">
              {rooms.map((room, index) => {
                const selected = room.id === activeRoomId;
                const label = `Склад ${index + 1}`;
                const dimensions = floorPlanLabel(room.floorPlan ?? (room.id === activeRoomId ? floorPlan : undefined));
                return (
                  <button
                    key={room.id}
                    type="button"
                    onClick={() => setActiveWarehouseRoom(room.id)}
                    className={cn(
                      'grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-3 rounded-[7px] border px-2.5 py-2 text-left transition-colors',
                      selected
                        ? 'border-[#dce6f4] bg-[#eaf2ff] text-[#2563b9]'
                        : 'border-[#e0e5eb] bg-white text-[#556778] hover:bg-[#f3f6f9] hover:text-[#35475b]',
                    )}
                    aria-current={selected ? 'true' : undefined}
                  >
                    <span className={cn('grid h-8 w-8 place-items-center rounded-[6px] text-[11px] font-bold', selected ? 'bg-[#2563b9] text-white' : 'bg-[#eef3fb] text-[#657487]')}>
                      {index + 1}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-[#34465a]">{room.name || label}</span>
                      <span className={cn('block text-[10px] font-bold', selected ? 'text-[#3265ab]/75' : 'text-slate-400')}>
                        {dimensions}
                      </span>
                    </span>
                    <span className={cn('rounded-[5px] px-2 py-1 text-[10px] font-semibold', selected ? 'bg-white text-[#2563b9]' : 'bg-[#f7f9fb] text-[#8b99aa]')}>
                      {selected ? 'Активен' : 'Выбрать'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex min-w-0 flex-col gap-2 rounded-[8px] border border-[#dce2e8] bg-[#f7f9fb] p-2">
            <div className="px-1 font-['Inter'] text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">
              Управление
            </div>
            <button
              type="button"
              disabled={!canEditWarehouse}
              onClick={() => setCreating((value) => !value)}
              className={cn(
                'flex min-h-9 items-center justify-center gap-2 rounded-[7px] border px-3 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45',
                creating ? 'border-[#dce6f4] bg-[#eaf2ff] text-[#2563b9]' : 'border-[#245a91] bg-[#2d6ba8] text-white hover:bg-[#245a91]',
              )}
            >
              <Plus className="h-4 w-4" />
              {creating ? 'Свернуть' : 'Создать'}
            </button>
            <button
              type="button"
              disabled={!canEditWarehouse || rooms.length <= 1}
              onClick={handleRemove}
              className="flex min-h-9 items-center justify-center gap-2 rounded-[7px] border border-rose-200 bg-white px-3 text-xs font-semibold text-rose-600 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Trash2 className="h-4 w-4" />
              Удалить
            </button>
            <p className="px-1 text-[10px] leading-relaxed text-[#8492a1]">
              Создавайте отдельные части склада и переключайтесь между ними здесь.
            </p>

            {creating && (
              <div className="mt-1 grid gap-2 rounded-[8px] border border-[#dce2e8] bg-white p-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-['Inter'] text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">
                    Новый склад
                  </div>
                  <span className="rounded-[5px] bg-[#eef3fb] px-2 py-1 text-[10px] font-semibold text-[#657487]">
                    м
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {ISLAND_DIRECTIONS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setDirection(item.id)}
                      className={cn(
                        'rounded-[6px] border px-2 py-1.5 text-left text-[10px] font-bold leading-tight',
                        direction === item.id ? 'border-[#dce6f4] bg-[#eaf2ff] text-[#2563b9]' : 'border-[#dce2e8] bg-white text-[#66768a] hover:bg-[#f3f6f9]',
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-1.5">
                  <label className="grid gap-1 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-400">
                    Ширина
                    <input value={width} onChange={(e) => setWidth(e.target.value)} inputMode="decimal" className="h-8 rounded-[5px] border border-[#e0e5eb] bg-[#f7f9fb] px-2 text-sm font-semibold text-[#34465a] outline-none" />
                  </label>
                  <span className="pb-2 text-sm font-black text-slate-400">×</span>
                  <label className="grid gap-1 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-400">
                    Глубина
                    <input value={depth} onChange={(e) => setDepth(e.target.value)} inputMode="decimal" className="h-8 rounded-[5px] border border-[#e0e5eb] bg-[#f7f9fb] px-2 text-sm font-semibold text-[#34465a] outline-none" />
                  </label>
                </div>
                <button type="button" onClick={handleCreate} className="min-h-9 rounded-[7px] border border-[#245a91] bg-[#2d6ba8] px-3 text-xs font-semibold text-white hover:bg-[#245a91]">
                  Создать склад
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
function RotationStepControls() {
  const selectedTool = useWarehouseStore((s) => s.selectedTool);
  const selectedShelfId = useWarehouseStore((s) => s.selectedShelfId);
  const selectedItemId = useWarehouseStore((s) => s.selectedItemId);
  const selectedObjectType = useWarehouseStore((s) => s.selectedObjectType);
  const shelves = useWarehouseStore((s) => s.shelves);
  const pallets = useWarehouseStore((s) => s.pallets);
  const boxes = useWarehouseStore((s) => s.boxes);
  const items = useWarehouseStore((s) => s.items);
  const sceneObjects = useWarehouseStore((s) => s.sceneObjects);
  const setObjectRotation = useWarehouseStore((s) => s.setObjectRotation);
  const [angleDraft, setAngleDraft] = useState('0');
  const cancelAngleRef = useRef(false);

  const selected = useMemo(() => {
    if (selectedTool !== 'move') return null;
    if (selectedObjectType && selectedItemId && selectedObjectType !== 'zone' && selectedObjectType !== 'shelfLevel' && selectedObjectType !== 'shelfSlot') {
      const rotation =
        selectedObjectType === 'pallet'
          ? pallets.find((pallet) => pallet.id === selectedItemId)?.rotation ?? 0
          : selectedObjectType === 'box'
            ? boxes.find((box) => box.id === selectedItemId)?.rotation ?? 0
            : selectedObjectType === 'item'
              ? items.find((item) => item.id === selectedItemId)?.rotation ?? 0
              : sceneObjects.find((object) => object.id === selectedItemId)?.rotation ?? 0;
      return { id: selectedItemId, type: selectedObjectType, rotation };
    }
    if (selectedShelfId) {
      const shelf = shelves.find((row) => row.id === selectedShelfId);
      return shelf ? { id: shelf.id, type: 'shelf' as const, rotation: shelf.rotation } : null;
    }
    return null;
  }, [boxes, items, pallets, sceneObjects, selectedItemId, selectedObjectType, selectedShelfId, selectedTool, shelves]);

  const currentDegrees = selected
    ? Math.round(((((selected.rotation * 180 / Math.PI) % 360) + 360) % 360) * 10) / 10
    : 0;
  useEffect(() => {
    setAngleDraft(String(currentDegrees));
  }, [currentDegrees, selected?.id]);

  if (!selected || selected.type === 'shelf') return null;

  const rotateByDegrees = (degrees: number) => {
    setObjectRotation(selected.id, selected.type, selected.rotation + (degrees * Math.PI) / 180, true);
  };

  const applyAngle = () => {
    if (cancelAngleRef.current) {
      cancelAngleRef.current = false;
      setAngleDraft(String(currentDegrees));
      return;
    }
    const parsed = Number(angleDraft.trim().replace(',', '.'));
    if (!Number.isFinite(parsed)) {
      setAngleDraft(String(currentDegrees));
      return;
    }
    const normalized = ((parsed % 360) + 360) % 360;
    if (Math.abs(normalized - currentDegrees) > 0.001) {
      setObjectRotation(selected.id, selected.type, normalized * Math.PI / 180, true);
    } else {
      setAngleDraft(String(currentDegrees));
    }
  };

  const buttonClass =
    'inline-flex min-h-8 items-center justify-center gap-1 rounded-[6px] border border-[#dce2e8] bg-white px-2.5 py-1.5 font-["Inter"] text-[11px] font-semibold text-[#556778] transition-colors hover:border-[#9cbcea] hover:bg-[#f3f7ff] hover:text-[#2563b9]';

  return (
    <div className="grid gap-1.5 rounded-[9px] border border-[#dce2e8] bg-white p-2 shadow-[0_2px_8px_rgba(38,51,68,0.04)]" aria-label="Поворот выбранного объекта">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[#556778]"><RotateCw className="h-3.5 w-3.5 text-[#2563b9]" /> Поворот</span>
        <label className="flex items-center rounded-[6px] border border-[#dce6f4] bg-[#f7faff] px-2 text-[#2563b9]">
          <span className="sr-only">Угол поворота в градусах</span>
          <input
            type="text"
            inputMode="decimal"
            value={angleDraft}
            onChange={(event) => { cancelAngleRef.current = false; setAngleDraft(event.target.value); }}
            onBlur={applyAngle}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
              if (event.key === 'Escape') { cancelAngleRef.current = true; event.currentTarget.blur(); }
            }}
            className="h-7 w-10 bg-transparent text-right text-xs font-bold tabular-nums outline-none"
          />
          <span className="ml-0.5 text-xs font-bold">°</span>
        </label>
      </div>
      <div className="grid grid-cols-4 gap-1" role="group" aria-label="Шаг поворота">
        <button type="button" onClick={() => rotateByDegrees(90)} className={buttonClass} title="Повернуть на 90° против часовой"><RotateCcw className="h-3.5 w-3.5" />90°</button>
        <button type="button" onClick={() => rotateByDegrees(15)} className={buttonClass} title="Повернуть на 15° против часовой"><RotateCcw className="h-3.5 w-3.5" />15°</button>
        <button type="button" onClick={() => rotateByDegrees(-15)} className={buttonClass} title="Повернуть на 15° по часовой"><RotateCw className="h-3.5 w-3.5" />15°</button>
        <button type="button" onClick={() => rotateByDegrees(-90)} className={buttonClass} title="Повернуть на 90° по часовой (R)"><RotateCw className="h-3.5 w-3.5" />90°</button>
      </div>
    </div>
  );
}

function PlacementAssistSwitch() {
  const enabled = usePlacementAssist((state) => state.enabled);
  const setEnabled = usePlacementAssist((state) => state.setEnabled);

  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label="Помощь при расстановке объектов"
      title={enabled ? 'Выключить привязку, линии и расстояния' : 'Включить привязку, линии и расстояния'}
      onClick={() => setEnabled(!enabled)}
      className={cn(
        'flex h-9 items-center gap-2 rounded-[7px] border px-2.5 text-xs font-semibold transition-colors',
        enabled ? 'border-[#dce6f4] bg-[#f3f7fd] text-[#2563b9]' : 'border-[#dce2e8] bg-white text-[#66768a] hover:bg-[#f3f6f9]',
      )}
    >
      <Magnet className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>Помощь</span>
      <span className={cn('relative h-[18px] w-8 rounded-full transition-colors', enabled ? 'bg-[#2563b9]' : 'bg-[#b8c3cf]')} aria-hidden="true">
        <span className={cn('absolute top-[3px] h-3 w-3 rounded-full bg-white shadow-sm transition-transform', enabled ? 'left-[17px]' : 'left-[3px]')} />
      </span>
    </button>
  );
}

export const Toolbar = ({ vertical = true }: { vertical?: boolean }) => {
  const canEditWarehouse = useCanEditWarehouse();
  const user = useAuthStore((s) => s.user);
  const selectedTool = useWarehouseStore((s) => s.selectedTool);
  const setTool = useWarehouseStore((s) => s.setTool);
  const [mobileCollapsed, setMobileCollapsed] = useState(false);

  const tools = useMemo(
    () =>
      allTools.filter((t) => {
        if (!canEditWarehouse && !user?.product?.readonly && t.id !== 'select') return false;
        const feature = TOOL_FEATURES[t.id];
        return !feature || companyHasFeature(user, feature);
      }),
    [canEditWarehouse, user],
  );

  useEffect(() => {
    if (!tools.some((t) => t.id === selectedTool)) {
      setTool('select');
    }
  }, [selectedTool, setTool, tools]);

  const showZoneKinds = selectedTool === 'zone';
  const showSceneObjects = selectedTool === 'sceneObject';

  const handleSelectTool = (id: typeof selectedTool) => {
    if(user?.product?.readonly && id !== "select"){showUpsell("readonly");return;}
    setTool(id);
  };

  const MobileToolGrid = () => (
    <div className="grid grid-cols-2 gap-1.5">
      {tools.map(({ id, icon: Icon, label, shortcut }) => (
        <button
          key={id}
          type="button"
          data-warehouse-tool={id}
          onClick={() => handleSelectTool(id)}
          title={`${label} · ${shortcut}`}
          className={cn(
            'flex min-h-[38px] flex-col items-center justify-center gap-0.5 rounded-[6px] px-1.5 py-1.5 text-[9px] font-semibold transition-colors',
            selectedTool === id
              ? 'bg-[#eaf2ff] text-[#2563b9]'
              : 'bg-white text-[#728092] hover:bg-[#f2f5f8] hover:text-[#35475b]',
          )}
        >
          {id === 'shelf' || id === 'item' || id === 'pallet' ? <BrandIcon name={brandToolIcons[id]} /> : <Icon className="h-4 w-4 shrink-0" />}
          <span className="max-w-full text-center leading-snug">{label}</span>
        </button>
      ))}
    </div>
  );

  return (
    <>
      {/* Mobile */}
      <ZoneCursor />
      {!vertical && <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 sm:hidden pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]">
        <div className="pointer-events-auto mx-2">
          {mobileCollapsed ? (
            <button
              type="button"
              onClick={() => setMobileCollapsed(false)}
              className="ml-auto flex h-9 items-center gap-2 rounded-[7px] border border-[#dce2e8] bg-white px-3 text-[10px] font-medium text-[#556778] shadow-[0_4px_16px_rgba(38,51,68,0.04)]"
            >
              <ChevronDown className="h-4 w-4 rotate-180" />
              Показать панель
            </button>
          ) : (
            <div className={cn('flex max-h-[42dvh] flex-col gap-2 overflow-y-auto p-2', EW.toolbarWrap)}>
              <div className="grid grid-cols-[1fr_auto] gap-1.5">
                <MobileToolGrid />
                <button
                  type="button"
                  onClick={() => setMobileCollapsed(true)}
                  className={cn(
                    'flex min-h-[38px] flex-col items-center justify-center gap-0.5 rounded-[6px] px-2 py-1.5 text-[9px] font-semibold transition-colors',
                    selectedTool === 'select' ? 'bg-[#eaf2ff] text-[#2563b9]' : 'bg-white text-[#728092] hover:bg-[#f2f5f8] hover:text-[#35475b]',
                  )}
                  title="Свернуть панель"
                >
                  <ChevronDown className="h-4 w-4" />
                  <span className="text-center leading-none">Скрыть</span>
                </button>
              </div>
              {selectedTool === 'move' && <PlacementAssistSwitch />}

              {selectedTool === 'move' && <RotationStepControls />}

              {showZoneKinds && (
                <div className="rounded-[8px] border border-[#dce2e8] bg-white p-1.5 shadow-[0_2px_8px_rgba(38,51,68,0.04)]">
                  <ZoneKindStrip />
                </div>
              )}
              {showSceneObjects && (
                <div className="rounded-[8px] border border-[#dce2e8] bg-white p-1.5 shadow-[0_2px_8px_rgba(38,51,68,0.04)]">
                  <SceneObjectStrip />
                </div>
              )}
            </div>
          )}
        </div>
      </div>}

      <div
        className={cn(
          'absolute z-20 max-w-[calc(100vw-2rem)] rounded-[10px] border border-[#dce2e8] bg-white p-1.5 shadow-[0_4px_16px_rgba(38,51,68,0.04)]',
          'warehouse-tools-offset',
          vertical ? 'left-3 sm:left-4' : 'left-4 hidden flex-wrap items-center gap-1.5 sm:flex',
        )}
        role="group"
        aria-label="Инструменты склада"
      >
        <div className={cn('flex gap-1', vertical ? 'warehouse-tools-list flex-col overflow-y-auto' : 'flex-wrap')}>
          {tools.map(({ id, icon: Icon, label, shortcut }) => (
            <button
              type="button"
              key={id}
              title={`${label} · ${shortcut}`}
              aria-label={label}
              data-warehouse-tool={id}
              aria-pressed={selectedTool === id}
              onClick={() => handleSelectTool(id)}
              className={cn(
                'flex h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors',
                selectedTool === id ? 'bg-blue-100 text-blue-800' : 'text-slate-600 hover:bg-slate-100',
              )}
            >
              {id === 'shelf' || id === 'item' || id === 'pallet' ? <BrandIcon name={brandToolIcons[id]} /> : <Icon className="h-4 w-4 shrink-0" />}
              <span className="whitespace-nowrap">{label}</span>
            </button>
          ))}
        </div>
        <div className={vertical ? 'absolute top-0 left-full ml-2 flex w-[min(28rem,calc(100vw-6.5rem))] flex-col items-start gap-1.5' : 'contents'}>
          {selectedTool === 'move' && <PlacementAssistSwitch />}
          <RotationStepControls />
          {showZoneKinds && (
            <div className={vertical ? 'w-full' : 'min-w-[28rem] rounded-[8px] border border-[#dce2e8] bg-white p-1.5'}>
              <ZoneKindStrip />
            </div>
          )}
          {showSceneObjects && (
            <div className="max-w-[44rem] rounded-[8px] border border-[#dce2e8] bg-white p-1.5 shadow-[0_2px_8px_rgba(38,51,68,0.04)]">
              <SceneObjectStrip />
            </div>
          )}
        </div>
      </div>
    </>
  );
};
