import { equipmentCode, useConfirmedLabels } from '@/store/warehouseLabels';
import { activeTiers } from '@/store/shelfLevels';
import { Printer } from 'lucide-react';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';
import { useBoxPrintOneCCodes } from '@/hooks/useBoxPrintOneCCodes';
import './BoxDetailsCard.css';
import { WarehouseBoxPalletButton, WarehouseCopyButton } from './WarehouseCopyButton';
import { useWarehouseSaveStatus } from '@/store/warehouseSaveStatus';
import { BrandIcon } from '@/components/product/BrandIcon';
import { buildLocationQr, getFloorZoneArea } from '@/lib/warehouseLocationQr';
import { Button } from '@/components/ui/button';
import { AddPrintTemplateLink } from '@/components/product/AddPrintTemplateLink';
import { QrPrintOptions } from '@/components/product/QrPrintOptions';
import { trackProduct } from '@/lib/product';
import { copyText } from '@/lib/clipboard';
import { toast } from 'sonner';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import './InfoPanel.css';
import { ShelfFrontView, shelfViewButton } from './ShelfFrontView';
import { parseShelfLevelQrId, parseShelfSlotQrId } from './shelfAddress';
import { placePalletBox } from './placePalletBox';
import palletReferenceImage from '@/assets/pallet-reference.png';
import palletHeaderReferenceImage from '@/assets/pallet-header-reference.png';
import boxReferenceImage from '@/assets/box-reference.png';
import {
  useWarehouseStore,
  getFloorZoneLabel,
  MAX_ITEMS_PER_LAYER,
  MAX_LAYERS_PER_PALLET,
  getShelfSlotCount,
  getShelfLevelSlotCount,
  getShelfLevelSlotColumnCount,
  getShelfLevelSlotRowCount,
  getShelfLevelPalletSlotWidth,
  getShelfLevelPalletSlotDepth,
  getShelfLevelPalletSlotX,
  getShelfLevelPalletSlotZ,
  getShelfLevelY,
  getShelfTotalHeight,
  getPalletRenderSize,
  getShelfLevelLoadLimitKg,
  MIN_PALLET_SIZE_M,
  MAX_PALLET_WIDTH_M,
  MAX_PALLET_DEPTH_M,
  PALLET_DEPTH_M,
  MIN_PALLET_HEIGHT_M,
  MAX_PALLET_HEIGHT_M,
  DEFAULT_PALLET_DECK_COUNT,
  MIN_PALLET_DECK_COUNT,
  MAX_PALLET_DECK_COUNT,
  normalizePalletName,
  buildItemQrPayload,
  MIN_SCENE_OBJECT_SIZE_M,
  getDefaultSceneObjectSize,
  normalizeSceneObjectSize,
  type Box as WarehouseBox,
  type FloorZone,
  type WarehouseItem,
} from '@/store/warehouseStore';
import {
  ArrowRightLeft,
  Box,
  CheckCircle2,
  ChevronRight,
  Copy,
  Download,
  Grid3X3,
  History,
  MapPin,
  Package,
  PackageCheck,
  Pencil,
  Save,
  Trash2,
  X,
  QrCode,
  PlusCircle,
  Ruler,
  Weight,
  Zap,
} from 'lucide-react';
import QRCode from 'react-qr-code';
import { useAuthStore, useCanEditWarehouse } from '@/store/authStore';
import { downloadQrSvg, printQrLabelsBatch, printQrSvgDirect } from '@/lib/qrExport';
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ShelfSettings } from './ShelfSettings';
import { PalletHistoryDialog } from './PalletHistoryDialog';
import {
  getSelectedPrintTemplateId,
  loadPrintTemplates,
  setSelectedPrintTemplateId,
  type PrintObjectData,
  getBoxPrintContents,
  formatWarehousePrintLocation,
} from '@/lib/printTemplates';

function buildShelfLevelQrId(shelfId: string, level: number) {
  return `shelf-level:${shelfId}:${Math.max(0, Math.floor(level))}`;
}

function buildShelfSlotQrId(shelfId: string, level: number, slot: number) {
  return `shelf-slot:${shelfId}:${Math.max(0, Math.floor(level))}:${Math.max(0, Math.floor(slot))}`;
}

function formatSquareMeters(value: number) {
  return value.toLocaleString('ru-RU', {
    minimumFractionDigits: value < 10 ? 2 : 1,
    maximumFractionDigits: 2,
  });
}

function EditableTitle({
  value,
  onSave,
  canEdit,
  className = '',
}: {
  value: string;
  onSave: (val: string) => void;
  canEdit: boolean;
  className?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);

  const commit = useCallback(() => {
    const trimmed = draft.trim();
    if (trimmed && trimmed !== value) onSave(trimmed);
    setDraft(trimmed || value);
    setEditing(false);
  }, [draft, value, onSave]);

  if (editing && canEdit) {
    return (
      <input
        ref={inputRef}
        type="text"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') { setDraft(value); setEditing(false); } }}
        className={`h-8 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm font-black uppercase tracking-wide text-slate-950 outline-none ring-2 ring-slate-400/40 ${className}`}
        autoFocus
      />
    );
  }

  return (
    <h2
      className={`text-sm font-black uppercase tracking-wide text-slate-950 ${canEdit ? 'cursor-pointer hover:text-slate-600' : ''} ${className}`}
      onClick={() => { if (canEdit) { setDraft(value); setEditing(true); setTimeout(() => inputRef.current?.focus(), 0); } }}
      title={canEdit ? 'Нажмите чтобы переименовать' : undefined}
    >
      {value}
    </h2>
  );
}

function PalletSizeInput({
  label,
  value,
  min,
  max,
  step,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max?: number;
  step: number;
  onCommit: (value: number) => void;
}) {
  const valueMm = Math.round(value * 1000);
  const minMm = Math.round(min * 1000);
  const maxMm = typeof max === 'number' ? Math.round(max * 1000) : null;
  const [draft, setDraft] = useState(String(valueMm));

  useEffect(() => {
    setDraft(String(valueMm));
  }, [valueMm]);

  const commit = (raw: string) => {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) return;
    const normalized = Math.max(minMm, parsed);
    onCommit((maxMm === null ? normalized : Math.min(maxMm, normalized)) / 1000);
  };

  return (
    <label className="flex flex-col gap-1 text-[10px] text-slate-500">
      {label}
      <input
        type="number"
        min={minMm}
        max={maxMm ?? undefined}
        step={step}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          commit(e.target.value);
        }}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-2 text-xs text-slate-900"
      />
    </label>
  );
}

function BoxDimensionInput({ label, value, onCommit }: { label: string; value: number; onCommit: (metres: number) => void }) {
  const millimetres = Math.round(value * 1000);
  const [draft, setDraft] = useState(String(millimetres));
  useEffect(() => setDraft(String(millimetres)), [millimetres]);
  const commit = () => {
    if (draft === String(millimetres)) return;
    const parsed = Number.parseInt(draft, 10);
    if (!Number.isFinite(parsed)) { setDraft(String(millimetres)); return; }
    const next = Math.min(2500, Math.max(50, parsed));
    setDraft(String(next));
    onCommit(next / 1000);
  };
  return <label className="flex flex-col gap-1 text-[10px] text-slate-500">{label}
    <input type="number" min={50} max={2500} step={1} value={draft}
      onChange={event => setDraft(event.target.value)} onBlur={commit}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
      className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-2 text-xs text-slate-900" />
  </label>;
}

function ZoneSizeInput({
  label,
  value,
  min = 0.35,
  step = 0.1,
  onCommit,
}: {
  label: string;
  value: number;
  min?: number;
  step?: number;
  onCommit: (value: number) => void;
}) {
  const rounded = Math.round(value * 100) / 100;
  const [draft, setDraft] = useState(String(rounded));

  useEffect(() => {
    setDraft(String(rounded));
  }, [rounded]);

  const commit = (raw: string) => {
    const parsed = Number.parseFloat(raw.replace(',', '.'));
    if (!Number.isFinite(parsed)) return;
    onCommit(Math.max(min, Math.round(parsed * 100) / 100));
  };

  return (
    <label className="flex flex-col gap-1 text-[10px] text-slate-500">
      {label}
      <input
        type="number"
        min={min}
        step={step}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          commit(e.target.value);
        }}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-900"
      />
    </label>
  );
}

function PalletWeightInput({
  value,
  onCommit,
}: {
  value: number;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(Math.round(value * 10) / 10));

  useEffect(() => {
    setDraft(String(Math.round(value * 10) / 10));
  }, [value]);

  const commit = (raw: string) => {
    const parsed = Number.parseFloat(raw.replace(',', '.'));
    if (!Number.isFinite(parsed)) return;
    onCommit(Math.max(0, Math.round(parsed * 10) / 10));
  };

  return (
    <label className="flex flex-col gap-1 text-[10px] text-slate-500">
      Масса, кг
      <input
        type="number"
        min={0}
        step={0.1}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          commit(e.target.value);
        }}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-900"
      />
    </label>
  );
}

function PalletDeckCountInput({
  value,
  onCommit,
}: {
  value: number;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(Math.round(value)));

  useEffect(() => {
    setDraft(String(Math.round(value)));
  }, [value]);

  const commit = (raw: string) => {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) return;
    onCommit(Math.min(MAX_PALLET_DECK_COUNT, Math.max(MIN_PALLET_DECK_COUNT, parsed)));
  };

  return (
    <label className="flex flex-col gap-1 text-[0px] text-transparent">
      <span className="text-[10px] text-slate-500">Полок</span>
      РџРѕР»РѕРє
      <input
        type="number"
        min={MIN_PALLET_DECK_COUNT}
        max={MAX_PALLET_DECK_COUNT}
        step={1}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          commit(e.target.value);
        }}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-900"
      />
    </label>
  );
}

function PalletReferenceArt({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`relative overflow-hidden rounded-xl bg-[#f0f3f5] ${compact ? 'h-11 w-11 shrink-0' : 'min-h-32'}`}>
      <img
        src={compact ? palletHeaderReferenceImage : palletReferenceImage}
        alt="Палета с коробками на деревянном поддоне"
        className={`absolute inset-0 h-full w-full object-center ${compact ? 'object-cover' : 'object-contain'}`}
      />
    </div>
  );
}

type InfoPanelProps = {
  inline?: boolean;
  readOnly?: boolean;
  companyId?: number;
  companyName?: string;
};

function EquipmentQrDetails({ id, qrValue, onSave }: { id?: string; qrValue: string; onSave?: (value: string) => void }) {
  return (
    <div className="mt-3 flex flex-wrap items-end gap-2">
      {(id !== undefined || onSave) && <label className="min-w-0 flex-1 text-xs text-slate-600">
        Связь с 1С · ID
        <input key={id} defaultValue={id || ''} placeholder="ID из 1С" readOnly={!onSave}
          onBlur={(event) => {
            const value = event.currentTarget.value.trim();
            if (value !== (id || '')) onSave?.(value);
          }}
          className="mt-1 w-full rounded-md border border-slate-200 px-2 py-1.5 text-sm" />
      </label>}
      <button type="button" disabled={!qrValue}
        onClick={() => void copyText(qrValue).then((ok) => ok ? toast.success('Ссылка QR скопирована') : toast.error('Не удалось скопировать'))}
        className="rounded-md border border-slate-200 px-2 py-1.5 text-xs text-slate-700 disabled:opacity-50">
        Копировать ссылку QR
      </button>
    </div>
  );
}

function buildBoxLabelData(
  box: WarehouseBox,
  contents: WarehouseItem[],
  location: string,
  companyId: number | null | undefined,
  companyName: string | null | undefined,
  oneCCodes?: Readonly<Record<string, string>>,
): PrintObjectData {
  return {
    objectType: 'Коробка',
    name: box.name?.trim() || 'Коробка',
    qrValue: companyId ? window.location.origin + '/public/item/' + encodeURIComponent(`warehouse-object:${companyId}:box:${box.id}`) : '',
    company: companyName || (companyId ? `Компания ${companyId}` : ''),
    location,
    dimensions: [box.sizeW, box.sizeD, box.sizeH].map(size => Math.round(size * 1000)).join('×') + ' мм',
    quantity: `${contents.reduce((sum, item) => sum + (item.quantity ?? 1), 0)} шт.`,
    weight: '',
    ...getBoxPrintContents(contents, oneCCodes),
    printedAt: new Date().toLocaleString('ru-RU'),
  };
}

function BoxDetailsCard({ box, contents, location, printTemplateControls, template, canEdit, canCopy, companyId, companyName }: {
  box: WarehouseBox;
  contents: WarehouseItem[];
  location: string;
  printTemplateControls: ReactNode;
  template: ReturnType<typeof loadPrintTemplates>[number] | undefined;
  canEdit: boolean;
  canCopy: boolean;
  companyId?: number | null;
  companyName?: string | null;
}) {
  const rooms = useWarehouseStore(state => state.rooms);
  const activeRoomId = useWarehouseStore(state => state.activeRoomId);
  const parentRoomId = useWarehouseStore(state => {
    const pallet = state.pallets.find(row => row.id === box.parentPalletId);
    const shelf = state.shelves.find(row => row.id === (pallet?.shelfId ?? box.shelfId));
    return shelf?.roomId ?? pallet?.roomId;
  });
  const token = useAuthStore(state => state.token);
  const selectItem = useWarehouseStore(state => state.selectItem);
  const updateBox = useWarehouseStore(state => state.updateBoxFields);
  const setCondition = useWarehouseStore(state => state.setBoxCondition);
  const closeDrawer = useWarehouseStore(state => state.setMobileInfoPanelOpen);
  const addItem = useWarehouseStore(state => state.openAddItemDialog);
  const removeBox = useWarehouseStore(state => state.removeBox);
  const boxes = useWarehouseStore(state => state.boxes);
  const items = useWarehouseStore(state => state.items);
  const [unpackTarget, setUnpackTarget] = useState('');
  const [existingItem, setExistingItem] = useState('');
  const dirty = useWarehouseSaveStatus(state => state.dirty);
  const saveFailed = useWarehouseSaveStatus(state => state.state === 'error');
  const retry = useWarehouseSaveStatus(state => state.retry);
  const qrRef = useRef<HTMLDivElement>(null);
  const title = box.name?.trim() || 'Коробка';
  const damaged = box.condition === 'damaged';
  const count = contents.reduce((sum, item) => sum + (item.quantity ?? 1), 0);
  const dimensions = [
    { label: 'Ширина, мм', key: 'sizeW' },
    { label: 'Глубина, мм', key: 'sizeD' },
    { label: 'Высота, мм', key: 'sizeH' },
  ] as const;
  const oneCCodes = useBoxPrintOneCCodes(contents, token);
  const printData = buildBoxLabelData(box, contents,
    formatWarehousePrintLocation(location, rooms, parentRoomId ?? box.roomId ?? activeRoomId),
    dirty ? undefined : companyId, companyName, oneCCodes);
  const qrValue = printData.qrValue;

  return (
    <section aria-label="Карточка коробки" className="box-details-card">
      <header className="box-details-header">
        <img src={boxReferenceImage} alt="" className="box-details-photo" />
        <div className="min-w-0 flex-1">
          <EditableTitle value={title} onSave={name => updateBox(box.id, { name })} canEdit={canEdit}
            className="break-words text-lg font-semibold text-[#142d53]" />
          <p className="box-details-address"><MapPin size={15} aria-hidden="true" />{location}</p>
        </div>
        <button type="button" aria-label="Закрыть карточку коробки" onClick={() => { closeDrawer(false); selectItem(null); }}
          className="box-details-close"><X size={17} aria-hidden="true" /></button>
      </header>

      <div className="box-details-section">
        <div className="box-details-section-head">
          <h3>Габариты</h3>
          {canEdit ? <button type="button" onClick={() => setCondition(box.id, damaged ? 'normal' : 'damaged')}
            className={`box-details-condition ${damaged ? 'is-damaged' : ''}`}>{damaged ? 'Повреждена' : 'Целая'}</button>
            : <span className={`box-details-condition ${damaged ? 'is-damaged' : ''}`}>{damaged ? 'Повреждена' : 'Целая'}</span>}
        </div>
        <div className="box-details-dimensions">
          {dimensions.map(({ label, key }) => canEdit
            ? <BoxDimensionInput key={key} label={label} value={box[key]} onCommit={value => updateBox(box.id, { [key]: value })} />
            : <div key={key}><small>{label}</small><strong>{Math.round(box[key] * 1000)}</strong></div>)}
        </div>
      </div>

      <div className="box-details-section">
        <div className="box-details-section-head"><h3>QR-код коробки</h3></div>
        {qrValue ? <>
          <div className="box-details-qr">
            <div ref={qrRef} className="box-details-code">
              <QRCode value={qrValue} size={96} aria-label={`QR-код коробки ${title}`} />
            </div>
            <div className="box-details-qr-controls">
              {printTemplateControls}
              <div className="box-details-print-actions">
                <button type="button" className="box-details-primary"
                  onClick={() => void printQrSvgDirect(qrRef.current, title, qrValue, token, printData, template)}>
                  <BrandIcon name="printer" size={17} className="box-details-print-icon" /> Печать
                </button>
                <button type="button" className="box-details-secondary" aria-label="Скачать SVG коробки"
                  onClick={() => downloadQrSvg(qrRef.current, title)}><Download size={17} aria-hidden="true" /></button>
              </div>
            </div>
          </div>
          <details className="box-details-print-options">
            <summary>Скачивание и настройки печати</summary>
            <QrPrintOptions container={qrRef} title={title} value={qrValue} printData={printData} template={template} />
            <EquipmentQrDetails qrValue={qrValue} />
          </details>
        </> : <div className="box-details-empty" role="status">
          {saveFailed ? 'Склад не сохранён. QR-код будет доступен после успешного сохранения.'
            : dirty ? 'QR-код появится после сохранения склада.' : 'QR-код доступен в складе компании.'}
          {saveFailed && retry && <button type="button" className="box-details-secondary mt-2" onClick={retry}>Повторить сохранение</button>}
        </div>}
      </div>

      <div className="box-details-section">
        <div className="box-details-section-head">
          <h3>Содержимое</h3><span className="box-details-count">{count} шт.</span>
        </div>
        <div className="box-details-items">
          {contents.map(item => (
            <button key={item.id} type="button" className="box-details-item" onClick={() => {
              const { selectedTool, setTool } = useWarehouseStore.getState();
              if (selectedTool === 'move' || selectedTool === 'rotate') setTool('select');
              closeDrawer(false);
              selectItem(item.id, 'item', true);
            }}>
              <BrandIcon name="package" size={24} />
              <span className="min-w-0"><strong>{item.name || 'Без названия'}</strong>
                <small>{item.batchNumber ? `Партия ${item.batchNumber}` : 'Товар'}</small></span>
              <span className="box-details-count">× {item.quantity ?? 1}</span>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          ))}
          {!contents.length && <p className="box-details-empty">Коробка пока пуста</p>}
        </div>
        {canEdit && <button type="button" className="box-details-primary mt-2.5 w-full"
          onClick={() => { closeDrawer(false); addItem(box.id); }}>
          <PlusCircle size={17} aria-hidden="true" /> Добавить товар в коробку
        </button>}
        {canCopy && <div className="mt-2 flex flex-wrap gap-2">
          <WarehouseCopyButton type="box" id={box.id} name={title} />
          <WarehouseBoxPalletButton boxId={box.id} parentPalletId={box.parentPalletId} />
        </div>}
      </div>

      <div className="box-details-section">
        <label className="block text-xs font-medium text-[#58709a]">Связь с 1С · ID коробки
          <input value={box.oneCId || ''} readOnly={!canEdit} onChange={event => updateBox(box.id, { oneCId: event.target.value })}
            className="mt-1 w-full rounded-lg border border-[#d7e2ef] bg-white px-3 py-2 text-sm text-[#07134a]" />
        </label>
        {canEdit && <div className="mt-3 space-y-2">
          <label className="block text-xs font-medium text-[#58709a]">Переложить существующий товар
            <select className="mt-1 block w-full rounded-lg border p-2" value={existingItem} onChange={e => setExistingItem(e.target.value)}>
              <option value="">Выберите товар без коробки</option>
              {items.filter(item => !item.boxId).map(item =>
                <option key={item.id} value={item.id}>{item.name || item.id} · {item.quantity ?? 1} шт. · {item.id}</option>)}
            </select>
          </label>
          <button type="button" disabled={!existingItem} className="box-details-secondary disabled:opacity-50" onClick={() => {
            if (useWarehouseStore.getState().moveItemToBox(existingItem, box.id)) setExistingItem('');
            else toast.error('Не удалось переложить товар. Проверьте свободное место в коробке.');
          }}>Переложить в коробку</button>
        </div>}
        {canEdit && <AlertDialog>
          <AlertDialogTrigger asChild>
            <button type="button" className="box-details-secondary mt-2">Расформировать коробку</button>
          </AlertDialogTrigger>
          <AlertDialogContent className="bg-white text-slate-950">
            <AlertDialogHeader>
              <AlertDialogTitle>Расформировать «{title}»?</AlertDialogTitle>
              <AlertDialogDescription>Коробка будет удалена. Выберите, куда переместить товары.</AlertDialogDescription>
              <label className="text-sm">Куда переместить товары
                <select className="mt-1 block w-full rounded-lg border p-2" value={unpackTarget} onChange={e => setUnpackTarget(e.target.value)}>
                  <option value="">Оставить без места хранения</option>
                  {boxes.filter(row => row.id !== box.id).map(row =>
                    <option key={row.id} value={row.id}>{row.name} · {row.id}</option>)}
                </select>
              </label>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="bg-white text-slate-900">Отмена</AlertDialogCancel>
              <AlertDialogAction className="bg-blue-600 text-white" onClick={() => {
                if (useWarehouseStore.getState().unpackBox(box.id, unpackTarget || undefined)) toast.success('Коробка расформирована');
                else toast.error('Не удалось расформировать коробку. Проверьте место в выбранной коробке.');
              }}>Да, расформировать</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>}
        {canEdit && <button type="button" className="box-details-delete" onClick={() => removeBox(box.id)}>
          <Trash2 size={16} aria-hidden="true" /> Удалить коробку
        </button>}
      </div>
    </section>
  );
}

function ZoneQrSection({ zone, zoneArea, zoneWidth, zoneDepth, companyId, companyName, printTemplateControls, selectedPrintTemplate }: {
  zone: FloorZone;
  zoneArea: number;
  zoneWidth: number;
  zoneDepth: number;
  companyId?: number | null;
  companyName?: string | null;
  printTemplateControls: ReactNode;
  selectedPrintTemplate?: ReturnType<typeof loadPrintTemplates>[number];
}) {
  const rooms = useWarehouseStore(state => state.rooms);
  const zoneQrRef = useRef<HTMLDivElement>(null);
  const warehouseDirty = useWarehouseSaveStatus(state => state.dirty);
  const zoneQrValue = !warehouseDirty
    ? buildLocationQr({ kind: 'zone', id: zone.id }, companyId) : '';
  const zoneKind = getFloorZoneLabel(zone.kind);
  const zoneTitle = zone.name || zoneKind;
  const zoneRoom = rooms.find(room => room.id === (zone.roomId ?? rooms[0]?.id));
  const zonePrintData: PrintObjectData = {
    objectType: 'Зона', objectId: zone.oneCId || zone.id, name: zoneTitle, qrValue: zoneQrValue,
    company: companyName || (companyId ? `Компания ${companyId}` : ''),
    location: zoneRoom ? `${zoneRoom.name} · Этаж ${(zone.floorIndex ?? 0) + 1}` : zoneKind,
    dimensions: `${formatSquareMeters(zoneWidth)} × ${formatSquareMeters(zoneDepth)} м · ${formatSquareMeters(zoneArea)} м²`,
    quantity: '', weight: '', contentsCount: '', printedAt: new Date().toLocaleString('ru-RU'),
  };

  return (
    <section aria-label="QR-код зоны" className="mt-3 space-y-3 rounded-xl border border-slate-200 bg-white p-3">
      <h3 className="text-sm font-semibold text-slate-900">QR-код зоны</h3>
      {zoneQrValue ? <>
        <div ref={zoneQrRef} className="mx-auto w-fit rounded-lg bg-white p-2 ring-1 ring-slate-200">
          <QRCode value={zoneQrValue} size={112} aria-label={`QR-код зоны ${zoneTitle}`} />
        </div>
        {printTemplateControls}
        <Button type="button" variant="outline" className="h-10 w-full rounded-lg border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-sky-50"
          onClick={async () => {
            if (await copyText(zoneQrValue)) toast.success('Ссылка QR-кода скопирована');
            else toast.error('Не удалось скопировать');
          }}>Копировать ссылку</Button>
        <QrPrintOptions container={zoneQrRef} title={zoneTitle} value={zoneQrValue} printData={zonePrintData} template={selectedPrintTemplate} />
      </> : <p role="status" className="text-xs text-slate-500">
        {companyId ? 'QR-код появится после сохранения склада.' : 'QR-код доступен в складе компании.'}
      </p>}
    </section>
  );
}

export const InfoPanel = ({ inline = true, readOnly = false, companyId, companyName }: InfoPanelProps) => {
  const hasEditPermission = useCanEditWarehouse();
  const canEditWarehouse = hasEditPermission && !readOnly;
  const user = useAuthStore((state) => state.user);
  const labelCompanyId = companyId ?? user?.companyId;
  const labelCompanyName = companyName ?? user?.companyName;
  const token = useAuthStore((state) => state.token);
  const shelves = useWarehouseStore((s) => s.shelves);
  const pallets = useWarehouseStore((s) => s.pallets);
  const boxes = useWarehouseStore((s) => s.boxes);
  const items = useWarehouseStore((s) => s.items);
  const sceneObjects = useWarehouseStore((s) => s.sceneObjects);
  const floorZones = useWarehouseStore((s) => s.floorZones);
  const selectedShelfId = useWarehouseStore((s) => s.selectedShelfId);
  const selectedItemId = useWarehouseStore((s) => s.selectedItemId);
  const selectedObjectType = useWarehouseStore((s) => s.selectedObjectType);
  const itemInfoOpen = useWarehouseStore((s) => s.itemInfoOpen);
  const activeRoomId = useWarehouseStore((s) => s.activeRoomId);
  const rooms = useWarehouseStore((s) => s.rooms);
  const activeFloorIndex = useWarehouseStore((s) => s.activeFloorIndex);
  const mobileInfoPanelOpen = useWarehouseStore((s) => s.mobileInfoPanelOpen);
  const setMobileInfoPanelOpen = useWarehouseStore((s) => s.setMobileInfoPanelOpen);
  const selectShelf = useWarehouseStore((s) => s.selectShelf);
  const selectItem = useWarehouseStore((s) => s.selectItem);
  const highlightItem = useWarehouseStore((s) => s.highlightItem);
  const removeShelf = useWarehouseStore((s) => s.removeShelf);
  const removePallet = useWarehouseStore((s) => s.removePallet);
  const openAddItemDialog = useWarehouseStore((s) => s.openAddItemDialog);
  const removeItem = useWarehouseStore((s) => s.removeItem);
  const quickFillPallet = useWarehouseStore((s) => s.quickFillPallet);
  const setShelfLevelSlotGrid = useWarehouseStore((s) => s.setShelfLevelSlotGrid);
  const setPalletSize = useWarehouseStore((s) => s.setPalletSize);
  const setPalletCondition = useWarehouseStore((s) => s.setPalletCondition);
  const setBoxCondition = useWarehouseStore((s) => s.setBoxCondition);
  const updateShelfFields = useWarehouseStore((s) => s.updateShelfFields);
  const updatePalletFields = useWarehouseStore((s) => s.updatePalletFields);
  const updateSceneObjectFields = useWarehouseStore((s) => s.updateSceneObjectFields);
  const resizeFloorZone = useWarehouseStore((s) => s.resizeFloorZone);
  const removeFloorZone = useWarehouseStore((s) => s.removeFloorZone);
  const pendingItemDims = useWarehouseStore((s) => s.pendingItemDims);
  const setPendingItemDims = useWarehouseStore((s) => s.setPendingItemDims);
  const resetPendingItemDims = useWarehouseStore((s) => s.resetPendingItemDims);

  const [fillTarget, setFillTarget] = useState<string | null>(null);
  const [fillCount, setFillCount] = useState(4);
  const [openShelfLevels, setOpenShelfLevels] = useState<Record<number, boolean>>({});
  const [frontHidden, setFrontHidden] = useState(false);
  const [focusedRow, setFocusedRow] = useState<{ shelfId: string; level: number } | null>(null);
  const [narrowInspector, setNarrowInspector] = useState(() => window.matchMedia('(max-width: 919px)').matches);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 919px)');
    const resize = () => setNarrowInspector(query.matches);
    query.addEventListener('change', resize);
    return () => query.removeEventListener('change', resize);
  }, []);
  const [palletHistoryOpen, setPalletHistoryOpen] = useState(false);
  const [printTemplates, setPrintTemplates] = useState(() => loadPrintTemplates());
  const [selectedPrintTemplateId, setSelectedPrintTemplateIdState] = useState(() => getSelectedPrintTemplateId());
  const palletQrRef = useRef<HTMLDivElement | null>(null);
  const shelfQrRef = useRef<HTMLDivElement | null>(null);
  const shelfId = selectedShelfId ?? (selectedObjectType === 'shelf' ? selectedItemId : null);
  const selectedShelf = shelves.find((s) => s.id === shelfId);
  const slotOccupied = (shelfId:string,level:number,slot:number) => items.some(i=>i.shelfId===shelfId&&(i.shelfLevel??0)===level&&(i.shelfSlot??0)===slot)||pallets.some(p=>p.shelfId===shelfId&&p.shelfLevel===level&&p.position===slot)||boxes.some(b=>b.shelfId===shelfId&&b.shelfLevel===level&&b.position===slot);
  const labels = useConfirmedLabels();
  const rackCode = selectedShelf && equipmentCode(labels, labelCompanyId, 'shelf', selectedShelf.id);
  const warehouseDirty = useWarehouseSaveStatus(state => state.dirty);
  const selectedShelfQrValue = selectedShelf && (!labelCompanyId || (rackCode && !warehouseDirty))
    ? buildItemQrPayload(rackCode ? { id: rackCode } : selectedShelf, labelCompanyId) : '';
  const selectedPallet = selectedObjectType === 'pallet' ? pallets.find((p) => p.id === selectedItemId) : null;
  const selectedPalletShelf = selectedPallet ? shelves.find((s) => s.id === selectedPallet.shelfId) : null;
  const selectedPalletName = selectedPallet ? normalizePalletName(selectedPallet.name, pallets.findIndex((p) => p.id === selectedPallet.id)) : '';
  const selectedPalletBoxes = selectedPallet ? boxes.filter((box) => box.parentPalletId === selectedPallet.id) : [];
  const selectedPalletBoxIds = new Set(selectedPalletBoxes.map((box) => box.id));
  const selectedPalletItems = selectedPallet
    ? items.filter((item) => item.palletId === selectedPallet.id || (item.boxId && selectedPalletBoxIds.has(item.boxId)))
    : [];
  const selectedPalletQuantity = selectedPalletItems.reduce((sum, item) => sum + Math.max(0, Number(item.quantity) || 0), 0);
  const selectedPalletWeight = selectedPallet
    ? Math.max(0, Number(selectedPallet.weightKg) || 0) + selectedPalletItems.reduce((sum, item) => sum + Math.max(0, Number(item.weightKg) || 0) * Math.max(1, Number(item.quantity) || 1), 0)
    : 0;
  const selectedPalletQrValue = selectedPallet
    ? buildItemQrPayload({ ...selectedPallet, name: equipmentCode(labels,labelCompanyId,'pallet',selectedPallet.id) || selectedPalletName }, labelCompanyId)
    : '';
  const selectedPrintTemplate = useMemo(
    () => printTemplates.find((template) => template.id === selectedPrintTemplateId) || printTemplates[0],
    [printTemplates, selectedPrintTemplateId],
  );
  const printTemplateControls = (
    <>
      <Select
        value={selectedPrintTemplate?.id || ''}
        onValueChange={(value) => {
          setSelectedPrintTemplateIdState(value);
          setSelectedPrintTemplateId(value);
        }}
      >
        <SelectTrigger aria-label="Шаблон этикетки" className="h-10 w-full rounded-lg border-[#d7e2ef] bg-white px-3 text-xs font-medium text-[#07134a] shadow-none">
          <SelectValue placeholder="Выберите шаблон" />
        </SelectTrigger>
        <SelectContent>
          {printTemplates.map((template) => (
            <SelectItem key={template.id} value={template.id}>
              {template.name} · {template.paperWidthMm}×{template.paperHeightMm} мм
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <AddPrintTemplateLink />
    </>
  );
  const palletBatchRef = useRef<HTMLDivElement>(null);
  const batchInProgress = useRef(false);
  const [printingBoxes, setPrintingBoxes] = useState(false);
  const boxedItems = items.filter(item => item.boxId && selectedPalletBoxIds.has(item.boxId));
  const boxBatchOneCCodes = useBoxPrintOneCCodes(boxedItems, token);
  const boxLabels = selectedPallet && !warehouseDirty && labelCompanyId ? selectedPalletBoxes.map(box =>
    buildBoxLabelData(box, boxedItems.filter(item => item.boxId === box.id),
      formatWarehousePrintLocation([selectedPalletShelf?.name, selectedPalletName].filter(Boolean).join(' · '),
        rooms, selectedPalletShelf?.roomId ?? selectedPallet.roomId ?? box.roomId ?? activeRoomId),
      labelCompanyId, labelCompanyName, boxBatchOneCCodes)) : [];
  const printPalletBoxes = async () => {
    if (batchInProgress.current || !boxLabels.length) return;
    const containers = palletBatchRef.current?.querySelectorAll<HTMLDivElement>('[data-box-label]');
    if (!containers || containers.length !== boxLabels.length) return;
    batchInProgress.current = true;
    setPrintingBoxes(true);
    try {
      await printQrLabelsBatch(boxLabels.map((data, index) => ({ data, container: containers[index] })), token, selectedPrintTemplate);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось напечатать коробки');
    } finally {
      batchInProgress.current = false;
      setPrintingBoxes(false);
    }
  };

  const selectedPalletPrintData = useMemo<PrintObjectData | null>(() => {
    if (!selectedPallet) return null;
    const location = selectedPalletShelf
      ? `${selectedPalletShelf.name}, Полка ${selectedPallet.shelfLevel + 1}, слот ${selectedPallet.position + 1}`
      : 'На полу';
    const size = getPalletRenderSize(
      selectedPallet,
      selectedPalletShelf,
      selectedPalletShelf ? getShelfLevelPalletSlotWidth(selectedPalletShelf, selectedPallet.shelfLevel) : undefined,
      selectedPalletShelf ? getShelfLevelPalletSlotDepth(selectedPalletShelf, selectedPallet.shelfLevel) : undefined,
    );
    return {
      objectType: 'Палета',
      objectId: selectedPallet.oneCId || selectedPallet.id,
      name: selectedPalletName,
      qrValue: selectedPalletQrValue || selectedPallet.id,
            company: labelCompanyName || (labelCompanyId ? `Компания ${labelCompanyId}` : ''),
      location: formatWarehousePrintLocation(location, rooms, selectedPalletShelf?.roomId ?? selectedPallet.roomId ?? activeRoomId),
      dimensions: `${Math.round(size.sizeW * 1000)}x${Math.round(size.sizeD * 1000)}x${Math.round(size.sizeH * 1000)} мм`,
      quantity: `${selectedPalletQuantity} шт.`,
      weight: selectedPalletWeight > 0 ? `${Math.round(selectedPalletWeight * 100) / 100} кг` : '',
      contentsCount: `${selectedPalletBoxes.length} коробок`,
      printedAt: new Date().toLocaleString('ru-RU'),
    };
  }, [selectedPallet, selectedPalletBoxes.length, selectedPalletName, selectedPalletQrValue, selectedPalletQuantity, selectedPalletShelf, selectedPalletWeight, labelCompanyId, labelCompanyName, rooms, activeRoomId]);

  const selectedBox = selectedObjectType === 'box' ? boxes.find((b) => b.id === selectedItemId) : null;
  const boxParent = selectedBox?.parentPalletId ? pallets.find(pallet => pallet.id === selectedBox.parentPalletId) : undefined;
  const boxShelf = shelves.find(shelf => shelf.id === (boxParent ? boxParent.shelfId : selectedBox?.shelfId));
  const selectedBoxLocation = [
    boxShelf ? `${boxShelf.name} · Полка ${(boxParent?.shelfLevel ?? selectedBox?.shelfLevel ?? 0) + 1} · Ячейка ${(boxParent?.position ?? selectedBox?.position ?? 0) + 1}`
      : (boxParent ? boxParent.groundPosition : selectedBox?.groundPosition) ? 'На полу' : null,
    boxParent ? normalizePalletName(boxParent.name, pallets.indexOf(boxParent)) : null,
  ].filter(Boolean).join(' · ') || 'Размещение не задано';
  const selectedBoxId = selectedBox?.id;
  const equipment = selectedShelf ?? selectedPallet ?? selectedBox;
  const equipmentId = equipment?.id;
  const zoneEditorId = canEditWarehouse && selectedObjectType === 'zone' && !itemInfoOpen ? selectedItemId : null;
  const openedShelfId = itemInfoOpen && selectedShelfQrValue ? selectedShelf?.id : undefined;
  useEffect(() => {
    if (openedShelfId && !readOnly) trackProduct('qr_opened', { object_type: 'rack' });
  }, [openedShelfId, readOnly]);
  useEffect(() => {
    const { selectedTool } = useWarehouseStore.getState();
    if (!inline) return;
    if ((equipmentId || zoneEditorId) && selectedTool !== 'move' && selectedTool !== 'rotate' && window.matchMedia('(max-width: 639px)').matches) {
      setMobileInfoPanelOpen(true);
    } else if (itemInfoOpen && !equipmentId) {
      setMobileInfoPanelOpen(false);
    }
  }, [equipmentId, zoneEditorId, inline, itemInfoOpen, setMobileInfoPanelOpen]);

  useEffect(() => {
    if (!selectedPallet && !selectedShelf && !selectedBoxId) return;
    const templates = loadPrintTemplates();
    const storedId = getSelectedPrintTemplateId();
    setPrintTemplates(templates);
    setSelectedPrintTemplateIdState(templates.some((template) => template.id === storedId) ? storedId : templates[0]?.id || '');
  }, [selectedPallet?.id, selectedShelf?.id, selectedBoxId]);
  const selectedItem = selectedObjectType === 'item' ? items.find((item) => item.id === selectedItemId) : null;
  const selectedSceneObject = selectedObjectType === 'sceneObject' ? sceneObjects.find((object) => object.id === selectedItemId) : null;
  const selectedZone = selectedObjectType === 'zone' ? floorZones.find((zone) => zone.id === selectedItemId) : null;
  const selectedZoneWidth = selectedZone ? Math.max(0, selectedZone.maxX - selectedZone.minX) : 0;
  const selectedZoneDepth = selectedZone ? Math.max(0, selectedZone.maxZ - selectedZone.minZ) : 0;
  const selectedZoneArea = selectedZone ? getFloorZoneArea(selectedZone) : 0;
  const selectedPallets = selectedShelf
    ? pallets.filter((p) => p.shelfId === selectedShelf.id).sort((a, b) => a.shelfLevel - b.shelfLevel || a.position - b.position)
    : [];
  const selectedBoxes = selectedShelf
    ? boxes.filter((b) => b.shelfId === selectedShelf.id).sort((a, b) => a.shelfLevel - b.shelfLevel || a.position - b.position)
    : [];
  const selectedShelfPalletIds = new Set(selectedPallets.map((p) => p.id));
  const selectedShelfBoxIds = new Set(selectedBoxes.map((b) => b.id));
  const selectedShelfItems = selectedShelf
    ? items
        .filter(
          (item) =>
            item.shelfId === selectedShelf.id ||
            (item.palletId && selectedShelfPalletIds.has(item.palletId)) ||
            (item.boxId && selectedShelfBoxIds.has(item.boxId)),
        )
        .sort((a, b) => (a.shelfLevel ?? 0) - (b.shelfLevel ?? 0) || (a.shelfSlot ?? 0) - (b.shelfSlot ?? 0) || a.layer - b.layer || a.position - b.position)
    : [];
  const selectedShelfLevelLoadKg = useMemo(() => {
    if (!selectedShelf) return [];
    const loadByLevel = Array.from({ length: selectedShelf.beamTiers }, () => 0);
    const palletById = new Map(pallets.map((pallet) => [pallet.id, pallet]));
    const boxById = new Map(boxes.map((box) => [box.id, box]));

    selectedPallets.forEach((pallet) => {
      const level = Math.max(0, Math.min(selectedShelf.beamTiers - 1, pallet.shelfLevel));
      loadByLevel[level] += Math.max(0, Number(pallet.weightKg) || 0);
    });

    selectedShelfItems.forEach((item) => {
      let level = item.shelfLevel ?? 0;
      if (item.palletId) {
        level = palletById.get(item.palletId)?.shelfLevel ?? level;
      } else if (item.boxId) {
        const box = boxById.get(item.boxId);
        const parentPallet = box?.parentPalletId ? palletById.get(box.parentPalletId) : null;
        level = parentPallet?.shelfLevel ?? box?.shelfLevel ?? level;
      }
      const safeLevel = Math.max(0, Math.min(selectedShelf.beamTiers - 1, level));
      loadByLevel[safeLevel] += Math.max(0, Number(item.weightKg) || 0);
    });

    return loadByLevel;
  }, [boxes, pallets, selectedPallets, selectedShelf, selectedShelfItems]);
  const selectedShelfLevels = useMemo(() => {
    if (!selectedShelf) return [];
    const palletById = new Map(pallets.map((pallet) => [pallet.id, pallet]));
    const boxById = new Map(boxes.map((box) => [box.id, box]));

    return activeTiers(selectedShelf).map(level => {
      const levelPallets = selectedPallets.filter((pallet) => pallet.shelfLevel === level);
      const levelBoxes = selectedBoxes.filter((box) => box.shelfLevel === level && !box.parentPalletId);
      const levelItems = selectedShelfItems.filter((item) => {
        if (item.palletId) return palletById.get(item.palletId)?.shelfLevel === level;
        if (item.boxId) {
          const box = boxById.get(item.boxId);
          const parentPallet = box?.parentPalletId ? palletById.get(box.parentPalletId) : null;
          return (parentPallet?.shelfLevel ?? box?.shelfLevel) === level;
        }
        return item.shelfId === selectedShelf.id && (item.shelfLevel ?? 0) === level;
      });
      const total = levelPallets.length + levelBoxes.length + levelItems.length;
      return { level, pallets: levelPallets, boxes: levelBoxes, items: levelItems, total };
    });
  }, [boxes, pallets, selectedBoxes, selectedPallets, selectedShelf, selectedShelfItems]);

  const shelfAddress = selectedObjectType === 'shelfLevel' ? parseShelfLevelQrId(selectedItemId)
    : selectedObjectType === 'shelfSlot' ? parseShelfSlotQrId(selectedItemId) : null;
  const frontShelf = selectedShelf ?? (shelfAddress && shelves.find(s => s.id === shelfAddress.shelfId));
  const frontInDrawer = !inline || mobileInfoPanelOpen;
  const besideCard = !!shelfAddress || !narrowInspector;
  const preview = frontShelf && !frontHidden && (
    <ShelfFrontView key={frontShelf.id} shelf={frontShelf}
      level={shelfAddress?.level ?? (focusedRow?.shelfId === frontShelf.id ? focusedRow.level : undefined)}
      slot={shelfAddress && 'slot' in shelfAddress ? Number(shelfAddress.slot) : undefined}
      onHide={() => setFrontHidden(true)}
      onAddress={(level, slot) => {
        const { selectedTool, setTool } = useWarehouseStore.getState();
        if (selectedTool === 'move' || selectedTool === 'rotate') setTool('select');
        setMobileInfoPanelOpen(false);
        if (slot === undefined) selectItem(buildShelfLevelQrId(frontShelf.id, level), 'shelfLevel', true);
        else selectItem(buildShelfSlotQrId(frontShelf.id, level, slot), 'shelfSlot', true);
      }}
      onPallet={id => selectItem(id, 'pallet', !inline)}
    />
  );
  const totalItems = selectedShelfItems.length;
  const shelfPrintData: PrintObjectData | undefined = selectedShelf ? {
    objectType: 'Стеллаж',
    objectId: selectedShelf.oneCId || selectedShelf.id,
    name: selectedShelf.name,
    qrValue: selectedShelfQrValue,
    company: labelCompanyName || '',
    location: `${rooms.find((room) => room.id === (selectedShelf.roomId ?? activeRoomId))?.name || 'Склад'} · Этаж ${(selectedShelf.floorIndex ?? activeFloorIndex) + 1}`,
    dimensions: `${[selectedShelf.width, selectedShelf.depth, getShelfTotalHeight(selectedShelf)].map((meters) => Math.round(meters * 1000)).join('x')} мм`,
    quantity: '',
    weight: '',
    contentsCount: `${totalItems} товаров`,
    printedAt: new Date().toLocaleString('ru-RU'),
  } : undefined;

  const maxFill = MAX_ITEMS_PER_LAYER * MAX_LAYERS_PER_PALLET;

  const handleFill = (palletId: string) => {
    quickFillPallet(palletId, fillCount);
    setFillTarget(null);
    setFillCount(4);
  };

  const handleRemoveShelf = (shelfId: string) => {
    const shelf = shelves.find((row) => row.id === shelfId);
    const shelfPallets = pallets.filter((pallet) => pallet.shelfId === shelfId);
    const shelfBoxes = boxes.filter((box) => box.shelfId === shelfId);
    const shelfPalletIds = new Set(shelfPallets.map((pallet) => pallet.id));
    const shelfBoxIds = new Set(shelfBoxes.map((box) => box.id));
    const shelfItems = items.filter(
      (item) =>
        item.shelfId === shelfId ||
        (item.palletId && shelfPalletIds.has(item.palletId)) ||
        (item.boxId && shelfBoxIds.has(item.boxId)),
    );

    const confirmed = window.confirm(
      `Удалить ${shelf?.name || 'стеллаж'}?\n\nВместе со стеллажом удалятся:\n- палеты: ${shelfPallets.length}\n- коробки: ${shelfBoxes.length}\n- товары: ${shelfItems.length}`,
    );
    if (confirmed) removeShelf(shelfId);
  };

  const handleRemoveZone = (zoneId: string) => {
    const zone = floorZones.find((row) => row.id === zoneId);
    const confirmed = window.confirm(`Удалить ${zone?.name || 'зону помещения'}?\n\nЗона будет удалена с карты склада.`);
    if (confirmed) removeFloorZone(zoneId);
  };

  const printBoxesButton = selectedPalletBoxes.length > 0 && (
    <button type="button" className="pallet-print-boxes" onClick={printPalletBoxes}
      disabled={printingBoxes || !boxLabels.length}
      title={warehouseDirty ? 'Дождитесь сохранения склада' : undefined}>
      <Printer size={16} aria-hidden="true" />
      {printingBoxes ? 'Подготовка этикеток…' : 'Печать QR всех коробок'}
      <span>{selectedPalletBoxes.length}</span>
    </button>
  );
  const content = (
    <div className="min-h-0 space-y-3">
      {canEditWarehouse && selectedZone && !itemInfoOpen && (
        <div className="rounded-2xl border border-white/70 bg-white/90 p-3 shadow-[0_18px_40px_rgba(15,23,42,0.08)] backdrop-blur-md sm:p-4">
          <div className="mb-3 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">Площадь зоны</p>
              <p className="truncate text-xs font-black text-slate-950">{selectedZone.name || getFloorZoneLabel(selectedZone.kind)}</p>
              {selectedZone.name && <p className="text-xs text-slate-500">{getFloorZoneLabel(selectedZone.kind)}</p>}
            </div>
            <button
              type="button"
              onClick={() => selectItem(null)}
              className="rounded-full bg-slate-50 p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {[
              ['Длина, м', 'width'],
              ['Ширина, м', 'depth'],
            ].map(([label, axis]) => {
              const width = selectedZoneWidth;
              const depth = selectedZoneDepth;
              const centerX = (selectedZone.minX + selectedZone.maxX) / 2;
              const centerZ = (selectedZone.minZ + selectedZone.maxZ) / 2;
              const value = axis === 'width' ? width : depth;
              return (
                <ZoneSizeInput
                  key={axis}
                  label={label as string}
                  value={value}
                  onCommit={(nextValue) => {
                    const nextWidth = axis === 'width' ? nextValue : width;
                    const nextDepth = axis === 'depth' ? nextValue : depth;
                    resizeFloorZone(selectedZone.id, {
                      minX: centerX - nextWidth / 2,
                      maxX: centerX + nextWidth / 2,
                      minZ: centerZ - nextDepth / 2,
                      maxZ: centerZ + nextDepth / 2,
                      points: undefined,
                    }, true);
                  }}
                />
              );
            })}
          </div>
          <div className="mt-2 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">Площадь</p>
            <p className="text-lg font-black text-slate-950">
              {formatSquareMeters(selectedZoneArea)} м²
            </p>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
            Размер задаётся в метрах. Зона меняется от центра: например 20 × 10 создаёт прямоугольную область 20 м на 10 м.
          </p>
          <ZoneQrSection zone={selectedZone} zoneArea={selectedZoneArea} zoneWidth={selectedZoneWidth} zoneDepth={selectedZoneDepth}
            companyId={labelCompanyId} companyName={labelCompanyName} printTemplateControls={printTemplateControls} selectedPrintTemplate={selectedPrintTemplate} />
          <button
            type="button"
            onClick={() => handleRemoveZone(selectedZone.id)}
            className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-black text-red-600 transition-colors hover:bg-red-100 hover:text-red-700"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Удалить зону
          </button>
        </div>
      )}
      {canEditWarehouse && selectedSceneObject && (!selectedSceneObject.id.startsWith('plan2d:') || selectedSceneObject.kind === 'wall') && (
        <div className="rounded-2xl border border-white/70 bg-white/90 p-3 shadow-[0_18px_40px_rgba(15,23,42,0.08)] backdrop-blur-md sm:p-4">
          <div className="mb-3 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">Размер объекта</p>
              <p className="truncate text-xs font-black text-slate-950">{selectedSceneObject.name || 'Объект'}</p>
            </div>
            <button
              type="button"
              onClick={() => selectItem(null)}
              className="rounded-full bg-slate-50 p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {[
              ['Длина, мм', 'sizeW', 50],
              ['Ширина, мм', 'sizeD', 50],
              ['Высота, мм', 'sizeH', 50],
            ].map(([label, key, step]) => {
              const dimKey = key as 'sizeW' | 'sizeD' | 'sizeH';
              const size = normalizeSceneObjectSize(selectedSceneObject.kind, selectedSceneObject);
              const defaultSize = getDefaultSceneObjectSize(selectedSceneObject.kind);
              return (
                <PalletSizeInput
                  key={dimKey}
                  label={label as string}
                  value={size[dimKey] ?? defaultSize[dimKey]}
                  min={MIN_SCENE_OBJECT_SIZE_M}
                  step={step as number}
                  onCommit={(nextValue) => updateSceneObjectFields(selectedSceneObject.id, { [dimKey]: nextValue })}
                />
              );
            })}
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
            Длина и ширина задают место объекта на полу, высота — вверх от пола. Верхнего ограничения нет.
          </p>
          <button
            type="button"
            onClick={() => useWarehouseStore.getState().setTool('move')}
            className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-3 py-2.5 text-xs font-bold text-white transition-colors hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
          >
            <ArrowRightLeft className="h-4 w-4" />
            Переместить
          </button>
        </div>
      )}
      {selectedPallet && (() => {
        const slotWidth = selectedPalletShelf ? getShelfLevelPalletSlotWidth(selectedPalletShelf, selectedPallet.shelfLevel) : undefined;
        const slotDepth = selectedPalletShelf ? getShelfLevelPalletSlotDepth(selectedPalletShelf, selectedPallet.shelfLevel) : undefined;
        const palletSize = getPalletRenderSize(selectedPallet, selectedPalletShelf, slotWidth, slotDepth);
        const healthy = selectedPallet.condition !== 'damaged';
        return (
        <div className="pallet-details-card min-w-0 overflow-hidden rounded-2xl border border-[#e2eaf4] bg-white p-3 font-['Inter'] shadow-[0_12px_32px_rgba(38,51,68,0.12)]">
            <div className="pallet-details-heading mb-3 flex flex-wrap items-start justify-between gap-2">
              <div className="flex min-w-0 items-start gap-3">
                <PalletReferenceArt compact />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <EditableTitle
                      value={selectedPalletName}
                      onSave={(val) => updatePalletFields(selectedPallet.id, { name: val })}
                      canEdit={canEditWarehouse}
                      className="break-words text-base font-semibold normal-case tracking-normal text-[#10162f]"
                    />
                    <span className="rounded-full bg-[#eef4ff] px-2.5 py-1 text-[11px] font-semibold text-[#557099]">
                      #{selectedPallet.oneCId || `P-${String(pallets.findIndex((p) => p.id === selectedPallet.id) + 1).padStart(4, '0')}`}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1 text-xs font-medium text-[#58709a]">
                    {selectedPalletShelf ? <>
                      <span>{selectedPalletShelf.name}</span><ChevronRight className="h-4 w-4" />
                      <span>Ярус {selectedPallet.shelfLevel + 1}</span><ChevronRight className="h-4 w-4" />
                      <span>Слот {selectedPallet.position + 1}</span>
                    </> : <span>На полу</span>}
                  </div>
                </div>
              </div>
              <div className="ml-auto flex flex-wrap items-start gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const shelf = selectedPalletShelf;
                    let target: [number, number, number];
                    if (!shelf && selectedPallet.groundPosition) {
                      target = [selectedPallet.groundPosition[0], Math.max(0.5, palletSize.sizeH), selectedPallet.groundPosition[1]];
                    } else if (shelf) {
                      const localX = getShelfLevelPalletSlotX(shelf, selectedPallet.shelfLevel, selectedPallet.position);
                      const localZ = getShelfLevelPalletSlotZ(shelf, selectedPallet.shelfLevel, selectedPallet.position);
                      const cos = Math.cos(shelf.rotation);
                      const sin = Math.sin(shelf.rotation);
                      target = [
                        shelf.position[0] + localX * cos + localZ * sin,
                        getShelfLevelY(shelf, selectedPallet.shelfLevel) + Math.max(0.5, palletSize.sizeH),
                        shelf.position[2] - localX * sin + localZ * cos,
                      ];
                    } else {
                      target = [0, 0.5, 0];
                    }
                    selectItem(null);
                    highlightItem(selectedPallet.id, 'pallet');
                    window.dispatchEvent(new CustomEvent('warehouse-camera-focus', { detail: { target, distance: 8 } }));
                  }}
                  className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[#d7e2ef] bg-white px-3 text-xs font-semibold text-[#07134a] transition hover:bg-[#f4f8fc]"
                  title="Показать палету на карте склада"
                >
                  <MapPin className="h-4 w-4 text-blue-600" />
                  На карте
                </button>
                <div className="flex min-h-10 items-center gap-2 rounded-xl border border-[#d7e2ef] bg-[#f8fbff] px-3 text-left">
                  <PackageCheck className="h-4 w-4 shrink-0 text-blue-600" />
                  <span className="min-w-0 leading-tight">
                    <span className="block max-w-28 truncate text-[10px] font-semibold text-[#07134a]">{selectedPallet.oneCId || selectedPallet.id}</span>
                    <span className="block text-[9px] font-medium text-[#66738a]">{Math.round(palletSize.sizeW * 1000)}×{Math.round(palletSize.sizeD * 1000)} мм</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void navigator.clipboard?.writeText(selectedPallet.oneCId || selectedPallet.id)}
                    className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-[#6b7d9c] hover:bg-white hover:text-blue-600"
                    aria-label="Скопировать идентификатор палеты"
                    title="Скопировать идентификатор"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setPalletCondition(selectedPallet.id, healthy ? 'damaged' : 'normal')}
                  className={`inline-flex min-h-10 items-center gap-2 rounded-xl px-3 py-1.5 text-left ${healthy ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}
                >
                  <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${healthy ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                  <span>
                    <span className="block text-xs font-semibold">{healthy ? 'Палета целая' : 'Палета повреждена'}</span>
                    <span className="block text-[10px] font-medium opacity-80">{healthy ? 'Готова к отгрузке' : 'Нужна проверка'}</span>
                  </span>
                </button>
                <button aria-label="Закрыть карточку палеты" onClick={() => selectItem(null)} className="grid h-9 w-9 place-items-center rounded-full bg-[#f4f7fb] text-[#0f172a] transition hover:bg-slate-100">
                  <X className="h-5 w-5" />
                </button>
                {inline && canEditWarehouse && <WarehouseCopyButton type="pallet" id={selectedPallet.id} name={selectedPalletName} />}
              </div>
            </div>

            <div className="pallet-details-overview mb-3 grid min-w-0 gap-3">
              <PalletReferenceArt />
              <div className="space-y-3">
                <div className="grid min-w-0 grid-cols-3 gap-2">
                  {[
                    [selectedPalletQuantity, 'Товаров', Box],
                    [Math.round(selectedPalletWeight), 'Масса, кг', Weight],
                    [selectedPalletBoxes.length, 'Коробок', Package],
                  ].map(([value, label, Icon]) => {
                    const MetricIcon = Icon as typeof Package;
                    return (
                      <div key={label as string} className="flex min-w-0 items-center gap-2 rounded-xl bg-[#f4f8fc] px-2 py-2 text-left">
                        <MetricIcon className="h-5 w-5 shrink-0 text-[#6b7d9c]" />
                        <div className="min-w-0">
                          <div className="text-lg font-semibold tabular-nums text-[#090d2a]">{value as number}</div>
                          <div className="text-[10px] font-medium leading-tight text-[#58709a]">{label as string}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="rounded-xl border border-[#e1eaf5] bg-white p-3">
                  <h3 className="mb-2 text-xs font-semibold text-[#111827]">Размеры, мм</h3>
                  <div className="grid grid-cols-3 divide-x divide-[#d7e2ef]">
                    {[
                      ['Длина', Math.round(palletSize.sizeW * 1000)],
                      ['Ширина', Math.round(palletSize.sizeD * 1000)],
                      ['Высота', Math.round(palletSize.sizeH * 1000)],
                    ].map(([label, value]) => <div key={label} className="min-w-0 px-2 first:pl-0 last:pr-0"><p className="truncate text-[10px] font-medium text-[#66738a]">{label}</p><p className="mt-1 text-sm font-semibold tabular-nums text-[#0f172a]">{value}</p></div>)}
                  </div>
                </div>
              </div>
            </div>

            {canEditWarehouse && (
              <div className="mb-3 rounded-xl border border-[#d7e2ef] bg-white/75 p-3">
                <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-[#07134a]">
                  <Zap className="h-4 w-4 text-blue-600" />
                  Быстрые действия
                </div>
                <div className="pallet-quick-actions grid grid-cols-2 gap-2 sm:gap-3">
                  {[
                    [ArrowRightLeft, 'Переместить', () => undefined],
                    [PlusCircle, 'Добавить товар', () => openAddItemDialog(selectedPallet.id)],
                    [Box, 'Добавить коробку', () => placePalletBox(selectedPallet.id)],
                    [Pencil, 'Изменить статус', () => setPalletCondition(selectedPallet.id, healthy ? 'damaged' : 'normal')],
                    [History, 'История', () => setPalletHistoryOpen(true)],
                  ].map(([Icon, label, onClick]) => {
                    const ActionIcon = Icon as typeof Package;
                    return (
                      <button key={label as string} type="button" onClick={onClick as () => void} className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-[#cfe0f5] bg-[#f8fbff] px-2 text-[11px] font-medium text-[#07134a] transition hover:bg-blue-50">
                        <ActionIcon className="h-4 w-4 text-blue-600" />
                        {label as string}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="mb-3 rounded-xl border border-[#d7e2ef] bg-white/75 p-3">
              <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-[#07134a]">
                <BrandIcon name="qr-code" className="h-4 w-4 text-blue-600" />
                QR-код палеты
              </div>
              <QrPrintOptions
                container={palletQrRef}
                title={selectedPalletName}
                value={selectedPalletQrValue || selectedPallet.id}
                printData={selectedPalletPrintData}
                template={selectedPrintTemplate}
              />
              <EquipmentQrDetails id={selectedPallet.oneCId} qrValue={selectedPalletQrValue}
                onSave={canEditWarehouse ? (value) => updatePalletFields(selectedPallet.id, { oneCId: value }) : undefined} />
              <div className="pallet-qr-layout grid min-w-0 gap-4">
                <div ref={palletQrRef} className="pallet-qr-code grid h-44 w-44 place-items-center rounded-2xl bg-white p-4 shadow-inner ring-1 ring-[#d7e2ef]">
                  <QRCode value={selectedPalletQrValue || selectedPallet.id} size={144} className="h-full w-full" aria-label={`QR-код палеты ${selectedPalletName}`} />
                </div>
                <div className="space-y-3">
                  {printTemplateControls}
                  <div className="grid grid-cols-[minmax(0,1fr)_5rem] gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        const value = selectedPalletQrValue || selectedPallet.id;
                        if (selectedPrintTemplate?.id) setSelectedPrintTemplateId(selectedPrintTemplate.id);
                        void printQrSvgDirect(
                          palletQrRef.current, selectedPalletName, value, token,
                          selectedPalletPrintData || undefined, selectedPrintTemplate,
                        );
                      }}
                      className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-blue-600 text-xs font-semibold text-white shadow-sm hover:bg-blue-700"
                    >
                      <BrandIcon name="printer" className="h-4 w-4" />
                      Печать
                    </button>
                    <button type="button" onClick={() => downloadQrSvg(palletQrRef.current, selectedPalletName)} className="grid h-10 place-items-center rounded-lg bg-[#eef4fb] text-blue-700 hover:bg-blue-50" aria-label="Скачать QR-код палеты" title="Скачать QR-код">
                      <Download className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div className="mb-3 rounded-xl border border-[#d7e2ef] bg-white/75 p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#07134a]">
                  <Box className="h-4 w-4 text-blue-600" />
                  Содержимое
                </div>
                <span className="text-xs font-medium text-[#58709a]">{selectedPalletQuantity} товаров · {selectedPalletBoxes.length} коробок</span>
                <ChevronRight className="h-5 w-5 rotate-90 text-[#58709a]" />
              </div>
              {printBoxesButton}
              <div className="pallet-contents-layout grid gap-3">
                {selectedPalletBoxes.map((box) => (
                  <button key={box.id} type="button" onClick={() => selectItem(box.id, 'box', true)} className="flex min-w-0 items-center gap-3 rounded-2xl border border-[#d7e2ef] bg-[#f8fbff] p-3 text-left hover:bg-blue-50">
                    <span className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-xl bg-[#eef4fb]"><img src={boxReferenceImage} alt="Коробка" className="h-full w-full object-cover" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-[#07134a]">{box.name}</span>
                      <span className="block truncate text-xs font-medium text-[#58709a]">{box.oneCId || box.id}</span>
                    </span>
                    <span className="rounded-full bg-[#eef4ff] px-3 py-1 text-xs font-semibold text-[#07134a]">Коробка</span>
                  </button>
                ))}
                {selectedPalletItems.map((item) => (
                  <div key={item.id} className="flex min-w-0 items-center gap-3 rounded-2xl border border-[#d7e2ef] bg-[#f8fbff] p-3">
                  <button type="button" aria-label={`Открыть товар ${item.name}`} onClick={() => {
                    const store = useWarehouseStore.getState();
                    if (store.selectedTool === 'move' || store.selectedTool === 'rotate') store.setTool('select');
                    selectItem(item.id, 'item', true);
                  }} className="flex min-w-0 flex-1 items-center gap-3 text-left hover:text-blue-700">
                    <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[#e6f0ff]"><BrandIcon name="package" size={28} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-black text-[#07134a]">{item.name}</span>
                      <span className="block truncate text-xs font-semibold text-[#58709a]">Товар{item.oneCId ? ` · ${item.oneCId}` : ''}</span>
                    </span>
                    <span className="rounded-full bg-[#eef4ff] px-3 py-1 text-sm font-black text-[#07134a]">× {item.quantity ?? 1}</span>
                  </button>
                  {canEditWarehouse && <button type="button" aria-label={`Удалить товар ${item.name}`} title="Удалить товар" className="rounded-lg p-2 text-rose-700 hover:bg-rose-50" onClick={() => {
                    if (window.confirm(`Удалить товар «${item.name}» со склада?`)) removeItem(item.id);
                  }}><Trash2 className="h-4 w-4" /></button>}
                  </div>
                ))}
                {!selectedPalletBoxes.length && !selectedPalletItems.length && (
                  <div className="rounded-xl border border-dashed border-[#cfdbea] bg-[#f8fbff] px-4 py-5 text-center text-xs font-medium text-[#66738a]">
                    Палета пустая. Добавьте коробку или товар.
                  </div>
                )}
              </div>
            </div>

            {canEditWarehouse && (
              <div className="grid gap-4 sm:grid-cols-2">
                <button onClick={() => removePallet(selectedPallet.id)} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-600 hover:bg-rose-100">
                  <Trash2 className="h-4 w-4" />
                  Удалить палету
                </button>
                <button onClick={() => selectItem(null)} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white shadow-sm hover:bg-blue-700">
                  <Save className="h-4 w-4" />
                  Сохранить
                </button>
              </div>
            )}
          </div>
        );
      })()}

      {selectedBox && (
        <BoxDetailsCard
          key={selectedBox.id}
          box={selectedBox}
          contents={items.filter(item => item.boxId === selectedBox.id)}
          location={selectedBoxLocation}
          printTemplateControls={printTemplateControls}
          template={selectedPrintTemplate}
          canEdit={canEditWarehouse}
          canCopy={inline && canEditWarehouse}
          companyId={labelCompanyId}
          companyName={labelCompanyName}
        />
      )}

      {selectedShelf ? (
        <div className="shelf-details-card min-h-0 min-w-0 rounded-2xl border border-[#dce6f2] bg-white p-3 font-['Inter'] shadow-[0_16px_48px_rgba(38,51,68,0.14)] sm:p-4">
          {frontHidden && <button type="button" className={shelfViewButton + ' mb-2'} onClick={() => setFrontHidden(false)}>
            Открыть вид спереди
          </button>}
          <div className="shelf-details-heading mb-3 flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[#eef4fb] text-[#263344]">
                    <Grid3X3 className="h-6 w-6" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <EditableTitle
                        value={selectedShelf.name}
                        onSave={(val) => updateShelfFields(selectedShelf.id, { name: val })}
                        canEdit={canEditWarehouse}
                        className="min-w-0 break-words text-lg font-semibold normal-case tracking-normal text-[#111827]"
                      />
                      <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5 fill-emerald-500 text-emerald-500" />
                        Активен
                      </span>
                    </div>
                    <div className="mt-1 text-xs font-medium text-[#53627a]">
                      {rooms.find((room) => room.id === (selectedShelf.roomId ?? activeRoomId))?.name || 'Склад'} · Этаж {(selectedShelf.floorIndex ?? activeFloorIndex) + 1}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {inline && canEditWarehouse && <WarehouseCopyButton type="shelf" id={selectedShelf.id} name={selectedShelf.name} />}
                  <button aria-label="Закрыть карточку стеллажа" onClick={() => { selectShelf(null); setMobileInfoPanelOpen(false); }} className="grid h-9 w-9 place-items-center rounded-full bg-slate-50 text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-950">
                    <X className="h-5 w-5" />
                  </button>
                </div>
              </div>
          <div className="mb-3 min-w-0 space-y-3">
              <div className="grid grid-cols-3 gap-2">
                {[
                  [selectedPallets.length, 'Палет', PackageCheck],
                  [totalItems, 'Товаров', Box],
                  [getShelfSlotCount(selectedShelf), 'Ячеек / ярус', Grid3X3],
                ].map(([value, label, Icon]) => {
                  const MetricIcon = Icon as typeof Package;
                  return (
                    <div key={label as string} className="min-w-0 rounded-xl bg-[#f4f8fc] px-2 py-2 text-center">
                      <MetricIcon className="mx-auto mb-1 h-5 w-5 text-[#7d8ba1]" />
                      <div className="text-lg font-semibold tabular-nums text-[#0f172a]">{value as number}</div>
                      <div className="text-[10px] font-medium leading-tight text-[#66738a]">{label as string}</div>
                    </div>
                  );
                })}
              </div>
          </div>

          <div className="mb-3 rounded-xl border border-[#d7e2ef] bg-white/75 p-3">
            {selectedShelfQrValue ? <>
              <div className="shelf-qr-details">
                <EquipmentQrDetails id={selectedShelf.oneCId} qrValue={selectedShelfQrValue}
                  onSave={canEditWarehouse ? (value) => updateShelfFields(selectedShelf.id, { oneCId: value }) : undefined} />
              </div>
              <div className="shelf-qr-print">
                <div ref={shelfQrRef} className="shelf-qr-image">
                  <QRCode value={selectedShelfQrValue} size={144} className="h-full w-full" aria-label={`QR-код стеллажа ${selectedShelf.name}`} />
                </div>
                <div className="shelf-qr-controls">
                  {printTemplateControls}
                  <div className="shelf-qr-actions">
                    <button
                      type="button"
                      onClick={() => {
                        void printQrSvgDirect(shelfQrRef.current, selectedShelf.name, selectedShelfQrValue, token, shelfPrintData, selectedPrintTemplate);
                      }}
                      className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-blue-600 text-xs font-semibold text-white shadow-sm hover:bg-blue-700"
                    >
                      <BrandIcon name="printer" className="h-4 w-4 shrink-0 text-white" />
                      Печать
                    </button>
                    <button type="button" onClick={() => downloadQrSvg(shelfQrRef.current, selectedShelf.name)} className="grid h-10 place-items-center rounded-lg bg-[#eef4fb] text-blue-700 hover:bg-blue-50" aria-label="Скачать QR-код стеллажа" title="Скачать QR-код">
                      <Download className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
              <details key={selectedShelf.id} className="mt-2 rounded-lg border border-slate-200 px-2.5 py-1.5">
                <summary className="cursor-pointer text-xs font-semibold text-slate-600">Скачивание и настройки печати</summary>
                <QrPrintOptions container={shelfQrRef} title={selectedShelf.name} value={selectedShelfQrValue} printData={shelfPrintData} template={selectedPrintTemplate} />
              </details>
            </> : <div className="space-y-2">
              {printTemplateControls}
              <p role="status" className="text-xs text-slate-500">Этикетка появится после сохранения склада.</p>
            </div>}
          </div>

          {canEditWarehouse ? <ShelfSettings key={selectedShelf.id} shelf={selectedShelf} loads={selectedShelfLevelLoadKg} onRemove={() => handleRemoveShelf(selectedShelf.id)} contents={<>
          <div className="mb-3 space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[10px] uppercase tracking-wide text-slate-500">
                <Ruler className="h-3 w-3" /> Новый товар
              </div>
              <button type="button" onClick={() => resetPendingItemDims()} className="rounded-full border border-slate-200 bg-white px-3 py-1 text-[10px] text-slate-600">
                Сброс
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[
                ['Ш', 'sizeW'],
                ['Г', 'sizeD'],
                ['В', 'sizeH'],
              ].map(([label, key]) => {
                const dimKey = key as keyof typeof pendingItemDims;
                return (
                <label key={key} className="flex flex-col gap-1 text-[10px] text-slate-500">
                  {label}
                  <input
                    type="number"
                    min={50}
                    step={10}
                    value={Math.round(pendingItemDims[dimKey] * 1000)}
                    onChange={(e) => setPendingItemDims({ [dimKey]: (parseInt(e.target.value, 10) || 50) / 1000 })}
                    className="h-10 w-full rounded-2xl border border-slate-200 bg-white px-3 text-sm text-slate-900"
                  />
                </label>
                );
              })}
            </div>
          </div>

          <div className="space-y-2 rounded-2xl border border-[#d7e2ef] bg-[#f8fbff]/80 p-3">
            <div className="mb-2 flex items-center justify-between gap-3">
              <h3 className="text-sm font-black text-[#263344]">Содержимое по полкам</h3>
              <button
                type="button"
                onClick={() =>
                  setOpenShelfLevels((current) =>
                    selectedShelfLevels.reduce<Record<number, boolean>>((next, row) => ({ ...next, [row.level]: true }), { ...current }),
                  )
                }
                className="text-xs font-black text-blue-600 hover:text-blue-700"
              >
                Развернуть все
              </button>
            </div>
            {selectedShelfLevels.map(({ level, pallets: levelPallets, boxes: levelBoxes, items: levelItems, total }) => {
              const isOpen = openShelfLevels[level] ?? total > 0;
              return (
                <div key={level} className="overflow-hidden rounded-2xl border border-[#d7e2ef] border-l-8 border-l-[#8fa0b8] bg-white shadow-[0_8px_22px_rgba(38,51,68,0.05)]">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => {
                      const sameRow = focusedRow?.shelfId === selectedShelf.id && focusedRow.level === level;
                      setFocusedRow({ shelfId: selectedShelf.id, level });
                      setOpenShelfLevels(current => ({ ...current, [level]: sameRow ? !isOpen : true }));
                    }}
                    className="flex min-h-16 w-full items-center justify-between gap-3 bg-white px-4 py-3 text-left"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <span className="grid h-11 w-16 shrink-0 place-items-center rounded-lg bg-[#eef4fb] text-[#8fa0b8]">
                        <Package className="h-6 w-6" />
                      </span>
                      <span className="min-w-0">
                      <span className="block text-sm font-black text-[#111827]">Полка {level + 1}</span>
                      <span className="block text-xs font-semibold text-[#53627a]">
                        {levelPallets.length} палет · {levelBoxes.length} коробок · {levelItems.length} товаров
                      </span>
                      </span>
                    </span>
                    <span className="shrink-0 rounded-full border border-[#d7e2ef] bg-white px-5 py-2 text-xs font-black text-[#334155]">
                      Открыть
                    </span>
                  </button>

                  {isOpen && (
                    <div className="space-y-2 border-t border-[#edf2f8] bg-white p-3">
                      {canEditWarehouse && (
                        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-2.5">
                          <div className="mb-2 flex items-center justify-between gap-2">
                            <div>
                              <p className="text-[10px] font-black uppercase tracking-[0.14em] text-amber-700">Ячейки этой полки</p>
                              <p className="mt-0.5 text-[9px] leading-snug text-amber-700/70">
                                Количество ячеек на этой полке. Авто берет общую настройку стеллажа.
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setShelfLevelSlotGrid(selectedShelf.id, level, null, null)}
                              className="shrink-0 rounded-full border border-amber-200 bg-white px-2.5 py-1 text-[9px] font-black uppercase tracking-[0.12em] text-amber-700 hover:bg-amber-100"
                            >
                              Авто
                            </button>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <label className="flex flex-col gap-1 text-[10px] text-slate-500">
                              По длине
                              <input
                                type="number"
                                min={1}
                                max={24}
                                step={1}
                                value={getShelfLevelSlotColumnCount(selectedShelf, level)}
                                onChange={(e) =>
                                  setShelfLevelSlotGrid(
                                    selectedShelf.id,
                                    level,
                                    parseInt(e.target.value, 10) || 1,
                                    selectedShelf.slotRowsByLevel?.[level] ?? null,
                                  )
                                }
                                className="h-9 rounded-2xl border border-amber-200 bg-white px-3 text-sm text-slate-900"
                              />
                            </label>
                            <label className="flex flex-col gap-1 text-[10px] text-slate-500">
                              По ширине
                              <input
                                type="number"
                                min={1}
                                max={24}
                                step={1}
                                value={getShelfLevelSlotRowCount(selectedShelf, level)}
                                onChange={(e) =>
                                  setShelfLevelSlotGrid(
                                    selectedShelf.id,
                                    level,
                                    selectedShelf.slotColumnsByLevel?.[level] ?? null,
                                    parseInt(e.target.value, 10) || 1,
                                  )
                                }
                                className="h-9 rounded-2xl border border-amber-200 bg-white px-3 text-sm text-slate-900"
                              />
                            </label>
                          </div>
                        </div>
                      )}

                      <div className="rounded-2xl border border-dashed border-orange-200 bg-orange-50/50 p-2">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <span className="text-[10px] font-black uppercase tracking-[0.14em] text-orange-700">QR ячеек · Свободно / Занято</span>
                          <span className="text-[10px] font-semibold text-orange-700">{getShelfLevelSlotCount(selectedShelf, level)} шт.</span>
                        </div>
                        <div className="grid grid-cols-3 gap-1.5 min-[380px]:grid-cols-4">
                          {Array.from({ length: getShelfLevelSlotCount(selectedShelf, level) }, (_, slot) => (
                            <button
                              key={slot}
                              type="button"
                              onClick={() => selectItem(buildShelfSlotQrId(selectedShelf.id, level, slot), 'shelfSlot', true)}
                              className={`inline-flex min-h-8 items-center justify-center gap-1 rounded-full border px-2 text-[10px] font-bold ${slotOccupied(selectedShelf.id,level,slot)?"border-orange-300 bg-orange-100 text-orange-800":"border-emerald-200 bg-emerald-50 text-emerald-800"}`}
                              title={`QR ячейки ${slot + 1} на полке ${level + 1} · ${items.some(i=>i.shelfId===selectedShelf.id && (i.shelfLevel??0)===level && (i.shelfSlot??0)===slot) || pallets.some(p=>p.shelfId===selectedShelf.id && p.shelfLevel===level && p.position===slot) || boxes.some(b=>b.shelfId===selectedShelf.id && b.shelfLevel===level && b.position===slot) ? "Занято" : "Свободно"}`}
                            >
                              <QrCode className="h-3 w-3" />
                              {slot + 1}
                            </button>
                          ))}
                        </div>
                      </div>

                      {total === 0 && (
                        <div className="rounded-xl border border-dashed border-slate-200 bg-white px-3 py-3 text-center text-[11px] text-slate-400">
                          Полка пустая
                        </div>
                      )}

                      {levelPallets.map((pallet) => {
                        const palletItems = items.filter((i) => i.palletId === pallet.id).sort((a, b) => a.layer - b.layer || a.position - b.position);
                        const layerCount = palletItems.length > 0 ? Math.max(...palletItems.map((i) => i.layer)) + 1 : 0;
                        const slotWidth = getShelfLevelPalletSlotWidth(selectedShelf, level);
                        const slotDepth = getShelfLevelPalletSlotDepth(selectedShelf, level);
                        const palletSize = getPalletRenderSize(pallet, selectedShelf, slotWidth, slotDepth);
                        return (
                          <div key={pallet.id} className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white p-3">
                            <div className="mb-1.5 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <Package className="h-3.5 w-3.5 text-sky-700" />
                                <span className="min-w-0 truncate text-xs font-semibold text-slate-950">{normalizePalletName(pallet.name, pallets.findIndex((p) => p.id === pallet.id))}</span>
                              </div>
                              <div className="flex shrink-0 flex-wrap justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => setPalletCondition(pallet.id, pallet.condition === 'damaged' ? 'normal' : 'damaged')}
                                  className={`min-h-8 rounded-full px-2.5 text-[10px] font-bold ${
                                    pallet.condition === 'damaged' ? 'bg-rose-100 text-rose-700' : 'bg-emerald-50 text-emerald-700'
                                  }`}
                                >
                                  {pallet.condition === 'damaged' ? 'Повреждена' : 'Целая'}
                                </button>
                                <button onClick={() => selectItem(pallet.id, 'pallet', true)} className="inline-flex min-h-8 items-center gap-1 rounded-full bg-slate-50 px-2.5 text-[10px] font-bold text-slate-600 hover:bg-slate-100 hover:text-slate-900" title="Открыть QR палеты">
                                  <QrCode className="h-3 w-3" />
                                  QR
                                </button>
                                <button onClick={() => removePallet(pallet.id)} className="min-h-8 rounded-full bg-slate-50 px-2.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900" title="Удалить палету">
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            </div>

                            <div className="mb-2 flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
                              <span>Слот {pallet.position + 1}</span>
                              <span>{layerCount} сл.</span>
                              <span>{palletItems.length} шт.</span>
                              <span>{Math.round(palletSize.sizeW * 1000)}×{Math.round(palletSize.sizeD * 1000)}×{Math.round(palletSize.sizeH * 1000)} мм</span>
                            </div>

                            {canEditWarehouse && (
                              <div className="mb-2 grid grid-cols-3 gap-2 rounded-2xl border border-slate-100 bg-slate-50 p-2">
                                {[
                                  ['Ш', 'sizeW', MIN_PALLET_SIZE_M, MAX_PALLET_WIDTH_M, 10],
                                  ['Г', 'sizeD', MIN_PALLET_SIZE_M, Math.min(MAX_PALLET_DEPTH_M, slotDepth * 0.94), 10],
                                  ['В', 'sizeH', MIN_PALLET_HEIGHT_M, MAX_PALLET_HEIGHT_M, 5],
                                ].map(([label, key, min, max, step]) => {
                                  const dimKey = key as 'sizeW' | 'sizeD' | 'sizeH';
                                  return (
                                    <PalletSizeInput
                                      key={dimKey}
                                      label={label as string}
                                      value={palletSize[dimKey]}
                                      min={min as number}
                                      max={max as number}
                                      step={step as number}
                                      onCommit={(nextValue) => setPalletSize(pallet.id, { [dimKey]: nextValue })}
                                    />
                                  );
                                })}
                              </div>
                            )}

                            {fillTarget === pallet.id ? (
                              <div className="mb-2 grid grid-cols-[minmax(4rem,5rem)_1fr_auto] items-center gap-2">
                                <input
                                  type="number"
                                  min={1}
                                  max={maxFill - palletItems.length}
                                  value={fillCount}
                                  onChange={(e) => setFillCount(Math.max(1, parseInt(e.target.value) || 1))}
                                  className="h-11 rounded-2xl border border-slate-200 bg-white px-3 text-center text-sm text-slate-900"
                                  autoFocus
                                />
                                <button onClick={() => handleFill(pallet.id)} className="h-11 rounded-full bg-slate-950 px-4 text-xs font-bold text-white">OK</button>
                                <button onClick={() => setFillTarget(null)} className="rounded-full bg-slate-50 p-3 text-slate-500"><X className="h-3 w-3" /></button>
                              </div>
                            ) : (
                              <div className="mb-2 grid grid-cols-2 gap-2">
                                <button onClick={() => { setFillTarget(pallet.id); setFillCount(1); }} className="flex h-10 w-full items-center justify-center gap-1 rounded-full bg-sky-50 px-2 py-1 text-[10px] text-sky-700">
                                  <PlusCircle className="h-3 w-3" /> 1
                                </button>
                                <button onClick={() => { setFillTarget(pallet.id); setFillCount(4); }} className="flex h-10 w-full items-center justify-center gap-1 rounded-full bg-sky-50 px-2 py-1 text-[10px] text-sky-700">
                                  <PlusCircle className="h-3 w-3" /> 4
                                </button>
                              </div>
                            )}

                            {palletItems.length > 0 && (
                              <div className="space-y-1">
                                {palletItems.map((item) => (
                                  <div key={item.id} className="flex items-center justify-between rounded-xl bg-slate-50 px-2 py-1">
                                    <div className="flex min-w-0 items-center gap-2">
                                      <div className="h-2 w-2 shrink-0 rounded-sm" style={{ backgroundColor: item.color }} />
                                      <span className="max-w-[8rem] truncate text-[10px] text-slate-900">{item.name}</span>
                                    </div>
                                    <div className="flex items-center gap-0.5">
                                      <button onClick={() => selectItem(item.id)} className="rounded-full bg-white p-2 text-slate-500 hover:text-slate-900"><QrCode className="h-3 w-3" /></button>
                                      <button onClick={() => removeItem(item.id)} className="rounded-full bg-white p-2 text-slate-500 hover:text-slate-900"><Trash2 className="h-2.5 w-2.5" /></button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}

                      {levelBoxes.map((box) => (
                        <div key={box.id} className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-3">
                          <button type="button" onClick={() => selectItem(box.id, 'box', true)}
                            aria-label={`Открыть карточку коробки: ${box.name || 'Коробка'}`}
                            className="flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left hover:bg-blue-50 focus-visible:ring-2 focus-visible:ring-blue-600">
                            <span className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-[#eef4fb]">
                              <img src={boxReferenceImage} alt="Коробка" className="h-full w-full object-cover" />
                            </span>
                            <span className="min-w-0">
                              <span className="block truncate text-xs font-semibold text-slate-950">{box.name}</span>
                              <span className="text-[10px] text-slate-500">Слот {box.position + 1}</span>
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setBoxCondition(box.id, box.condition === 'damaged' ? 'normal' : 'damaged')}
                            className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${
                              box.condition === 'damaged' ? 'bg-rose-100 text-rose-700' : 'bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            {box.condition === 'damaged' ? 'Сломана' : 'Целая'}
                          </button>
                        </div>
                      ))}

                      {levelItems.filter((item) => !item.palletId && !item.boxId).map((item) => (
                        <div key={item.id} className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-3">
                          <div className="min-w-0">
                            <div className="flex min-w-0 items-center gap-2">
                              <div className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: item.color }} />
                              <span className="truncate text-xs font-semibold text-slate-950">{item.name}</span>
                            </div>
                            <p className="mt-1 text-[10px] text-slate-500">Слот {(item.shelfSlot ?? 0) + 1} · {item.quantity ?? 1} шт.</p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <button onClick={() => selectItem(item.id)} className="rounded-full bg-slate-50 p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900" title="QR товара">
                              <QrCode className="h-3 w-3" />
                            </button>
                            <button onClick={() => removeItem(item.id)} className="rounded-full bg-slate-50 p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900" title="Удалить товар">
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          </>} /> : <div className="space-y-2 rounded-xl border border-[#d7e2ef] bg-[#f8fbff] p-3"><p className="text-xs font-semibold text-[#263344]">Содержимое по полкам</p>{selectedShelfLevels.map(({ level, pallets: levelPallets, boxes: levelBoxes, items: levelItems }) => <div key={level} className="rounded-lg border border-[#d7e2ef] bg-white px-3 py-2 text-xs text-[#53627a]">Ярус {level + 1}: {levelPallets.length} палет · {levelBoxes.length} коробок · {levelItems.length} товаров</div>)}</div>}
        </div>
      ) : null}
    </div>
  );

  return (
    <>
      {boxLabels.length > 0 && <div ref={palletBatchRef} hidden aria-hidden="true">
        {boxLabels.map(label => <div key={label.qrValue} data-box-label><QRCode value={label.qrValue} size={96}/></div>)}
      </div>}
      {!frontInDrawer && besideCard && preview && (
        <div className="shelf-preview-desktop warehouse-tools-offset pointer-events-none absolute z-10"
          data-qr-card={shelfAddress ? 'location' : undefined}>{preview}</div>
      )}
      {inline && !shelfAddress && <div className={`warehouse-info-desktop warehouse-tools-offset pointer-events-none absolute bottom-3 z-10 hidden min-h-0 flex-col gap-3 overflow-y-auto overscroll-contain sm:flex ${equipment ? 'warehouse-info-desktop--wide' : ''}`}>
        {!frontInDrawer && !besideCard && preview && <div className="shelf-preview-inline">{preview}</div>}
        {content}
      </div>}
      <Drawer open={inline ? mobileInfoPanelOpen && !shelfAddress : !!selectedShelf || (itemInfoOpen && !!equipment)}
        onOpenChange={(open) => inline ? setMobileInfoPanelOpen(open) : !open && selectItem(null)}>
        <DrawerContent className="max-h-[88dvh] bg-white text-slate-900">
          <DrawerHeader className={selectedBox ? "sr-only" : "pb-2"}>
            <DrawerTitle className="text-slate-950">{selectedBox ? "Карточка коробки" : "Панель склада"}</DrawerTitle>
          </DrawerHeader>
          <div className="overflow-y-auto p-3 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] sm:p-4">
            {frontInDrawer && preview && <div className="mb-3">{preview}</div>}
            {content}
          </div>
        </DrawerContent>
      </Drawer>
      {selectedPallet && (
        <PalletHistoryDialog
          open={palletHistoryOpen}
          onOpenChange={setPalletHistoryOpen}
          palletId={selectedPallet.id}
          palletName={selectedPalletName}
        />
      )}
    </>
  );
};
