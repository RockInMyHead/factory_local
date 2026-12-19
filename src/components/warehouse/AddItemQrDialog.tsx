import { localWarehouse } from '@/lib/localWarehouse';
import { useWarehouseSaveStatus } from '@/store/warehouseSaveStatus';
import { activeTiers } from '@/store/shelfLevels';
import { BrandIcon } from '@/components/product/BrandIcon';
import { AddPrintTemplateLink } from '@/components/product/AddPrintTemplateLink';
import './AddItemQrDialog.css';
import { QrPrintOptions } from '@/components/product/QrPrintOptions';
import { showUpsell } from '@/lib/product';
import { companyHasFeature, useAuthStore } from '@/store/authStore';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  useWarehouseStore,
  buildItemQrPayload,
  MAX_ITEMS_PER_LAYER,
  MAX_LAYERS_PER_PALLET,
  parseShelfItemTargetId,
  buildShelfItemTargetId,
  getShelfLevelSlotCount,
} from '@/store/warehouseStore';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Package, Copy, Check, Download } from 'lucide-react';
import QRCode from 'react-qr-code';
import { copyText } from '@/lib/clipboard';
import { downloadQrSvg, printQrSvgDirect } from '@/lib/qrExport';
import { fetchOneCCatalog, fetchOneCLookup, matchOneCProduct, type OneCProduct } from '@/lib/oneC';
import {
  getSelectedPrintTemplateId,
  loadPrintTemplates,
  setSelectedPrintTemplateId,
  type PrintObjectData,
  type PrintTemplate,
} from '@/lib/printTemplates';

const getOneCAvailableQuantity = (product: OneCProduct | null) => {
  if (product?.stale) return null;
  const raw =
    product?.availableQuantity ??
    product?.quantity ??
    product?.stock ??
    product?.count ??
    product?.amount ??
    product?.balance ??
    product?.qty;
  const value = Number(raw);
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : null;
};

export const AddItemQrDialog = () => {
  const palletId = useWarehouseStore((s) => s.addItemTargetPalletId);
  const closeAddItemDialog = useWarehouseStore((s) => s.closeAddItemDialog);
  const addItem = useWarehouseStore((s) => s.addItem);
  const updateItemFields = useWarehouseStore((s) => s.updateItemFields);
  const pallets = useWarehouseStore((s) => s.pallets);
  const boxes = useWarehouseStore((s) => s.boxes);
  const items = useWarehouseStore((s) => s.items);
  const shelves = useWarehouseStore((s) => s.shelves);
  const token = useAuthStore((s) => s.token);
  const companyId = useAuthStore(s => s.user?.companyId);
  const hasToken = Boolean(token);
  const oneCEnabled = useAuthStore((s) => !!s.user?.oneC?.enabled);
  const featureOneC = useAuthStore((s) => companyHasFeature(s.user, 'oneCIntegration'));
  const [chosenLevel,setChosenLevel] = useState(0);
  const [chosenSlot,setChosenSlot] = useState(0);

  const [draftName, setDraftName] = useState('');
  const [draftOneCId, setDraftOneCId] = useState('');
  const [batchNumber, setBatchNumber] = useState('');
  const [draftWeightKg, setDraftWeightKg] = useState(0);
  const [quickAddCount, setQuickAddCount] = useState(1);
  const [draftDimensionsMm, setDraftDimensionsMm] = useState({ sizeW: '20', sizeD: '20', sizeH: '20' });
  const [draftInputMode, setDraftInputMode] = useState<'oneC' | 'name'>('name');
  const [oneCLoading, setOneCLoading] = useState(false);
  const [oneCData, setOneCData] = useState<OneCProduct | null>(null);
  const [oneCLookupAttempt, setOneCLookupAttempt] = useState(0);
  const [oneCLookupStatus, setOneCLookupStatus] = useState<'idle' | 'loading' | 'ready' | 'not-found' | 'disabled' | 'ambiguous' | 'unavailable'>('idle');
  const [lookupWarning, setLookupWarning] = useState('');
  const [createdItemId, setCreatedItemId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [printTemplates, setPrintTemplates] = useState<PrintTemplate[]>(() => loadPrintTemplates());
  const [selectedPrintTemplateId, setSelectedPrintTemplateIdState] = useState(() => getSelectedPrintTemplateId());
  const qrContainerRef = useRef<HTMLDivElement | null>(null);

  const open = palletId !== null;
  const pallet = palletId ? pallets.find((p) => p.id === palletId) : undefined;
  const box = !pallet && palletId ? boxes.find((b) => b.id === palletId) : undefined;
  const initialShelfTarget = palletId ? parseShelfItemTargetId(palletId) : null;
  const shelfTarget = initialShelfTarget ? {...initialShelfTarget,level:chosenLevel,slot:chosenSlot} : null;
  const effectiveTarget = shelfTarget ? buildShelfItemTargetId(shelfTarget.shelfId,chosenLevel,chosenSlot) : palletId;
  const shelf = shelfTarget ? shelves.find((s) => s.id === shelfTarget.shelfId) : undefined;
  const targetIsBox = !!box;
  const targetIsShelf = !!shelfTarget;
  const savedItem = createdItemId ? items.find((i) => i.id === createdItemId) : undefined;
  const isDraft = !savedItem;

  useEffect(() => {
    if (open) {
      const levels = shelf ? activeTiers(shelf) : [];
      const valid = initialShelfTarget && levels.includes(initialShelfTarget.level);
      setChosenLevel(valid ? initialShelfTarget.level : levels[0] ?? 0);
      setChosenSlot(valid ? initialShelfTarget.slot : 0);
      const targetBox = boxes.find((candidate) => candidate.id === palletId);
      if (targetBox) setDraftDimensionsMm({
        sizeW: String(Math.max(5, Math.min(20, Math.floor(targetBox.sizeW * 500)))),
        sizeD: String(Math.max(5, Math.min(20, Math.floor(targetBox.sizeD * 500)))),
        sizeH: String(Math.max(5, Math.min(20, Math.floor(targetBox.sizeH * 500)))),
      });
      const templates = loadPrintTemplates();
      const stored = getSelectedPrintTemplateId();
      setDraftName('');
      setDraftOneCId('');
      setBatchNumber('');
      setDraftWeightKg(0);
      setQuickAddCount(1);
      setDraftInputMode(oneCEnabled ? 'oneC' : 'name');
      setOneCLoading(false);
      setOneCData(null);
      setOneCLookupStatus('idle');
      setCreatedItemId(null);
      setCopied(false);
      setPrintTemplates(templates);
      setSelectedPrintTemplateIdState(templates.some((template) => template.id === stored) ? stored : templates[0]?.id || '');
    }
  }, [open, palletId]);

  useEffect(() => {
    if (!open || !isDraft || draftInputMode !== 'oneC') return;
    const oneCId = draftOneCId.trim();
    setOneCData(null);
    setLookupWarning('');
    if (!hasToken || (oneCId.length < 2 && !/^\d$/.test(oneCId))) {
      setOneCLoading(false);
      setOneCLookupStatus('idle');
      return;
    }

    let cancelled = false;
    setOneCLoading(true);
    setOneCLookupStatus('loading');
    const timer = window.setTimeout(() => {
      const lookupProduct = async () => {
        const catalog = await fetchOneCCatalog(useAuthStore.getState().token).catch(() => null);
        const { product: catalogProduct, ambiguous } = matchOneCProduct(
          Object.fromEntries((catalog?.products ?? []).map(product => [product.id, product])),
          oneCId,
        );
        if (ambiguous) return { enabled: true, ambiguous, product: null };
        if (catalogProduct || !oneCEnabled || cancelled) {
          return {
            enabled: catalog?.enabled ?? true,
            warning: catalog ? catalog.warning : 'Каталог 1С временно недоступен',
            product: catalogProduct,
          };
        }

        const result = await fetchOneCLookup([oneCId], useAuthStore.getState().token);
        return { ...result, ...matchOneCProduct(result.products, oneCId) };
      };

      lookupProduct()
        .then((result) => {
          if (cancelled) return;
          const { product } = result;
          if ('ambiguous' in result && result.ambiguous) {
            setOneCLookupStatus('ambiguous');
            return;
          }
          setLookupWarning(result.warning || '');
          setOneCData(product);
          setOneCLookupStatus(
            !result.enabled ? 'disabled' : product ? 'ready' : result.warning ? 'unavailable' : 'not-found',
          );
          if (product?.name) setDraftName(product.name);
          if (typeof product?.weightKg === 'number' && Number.isFinite(product.weightKg)) {
            setDraftWeightKg(Math.max(0, product.weightKg));
          }
          const availableQuantity = getOneCAvailableQuantity(product);
          if (availableQuantity !== null) {
            setQuickAddCount(Math.max(1, Math.min(availableQuantity, MAX_ITEMS_PER_LAYER * MAX_LAYERS_PER_PALLET)));
          }
        })
        .catch(() => {
          if (!cancelled) {
            setOneCData(null);
            setOneCLookupStatus('unavailable');
          }
        })
        .finally(() => {
          if (!cancelled) setOneCLoading(false);
        });
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [draftInputMode, draftOneCId, hasToken, isDraft, oneCEnabled, oneCLookupAttempt, open]);

  const dirty = useWarehouseSaveStatus(state => state.dirty);
  const qrValue = savedItem && companyId && !dirty
    ? buildItemQrPayload({id:`warehouse-object:${companyId}:item:${savedItem.id}`}, companyId) : '';

  const palletItems = useMemo(
    () => {
      if (!palletId) return [];
      if (targetIsBox) return items.filter((i) => i.boxId === palletId);
      if (shelfTarget) {
        return items.filter((i) =>
          !i.palletId &&
          !i.boxId &&
          i.shelfId === shelfTarget.shelfId &&
          (i.shelfLevel ?? 0) === shelfTarget.level &&
          (i.shelfSlot ?? 0) === shelfTarget.slot,
        );
      }
      return items.filter((i) => i.palletId === palletId);
    },
    [items, palletId, targetIsBox, shelfTarget],
  );
  const palletItemCount = targetIsBox
    ? palletItems.reduce((sum, item) => sum + Math.max(1, item.quantity ?? 1), 0)
    : palletItems.length;
  const dimensionValues = Object.values(draftDimensionsMm).map(value => Number.parseFloat(value) / 1000);
  const unitVolume = dimensionValues.reduce((total, value) => total * value, 1);
  const occupiedBoxVolume = palletItems.reduce((total, item) => total +
    item.sizeW * item.sizeD * item.sizeH * Math.max(1, item.quantity ?? 1), 0);
  const availableBoxUnits = box && dimensionValues.every((value, index) => Number.isFinite(value) && value >= 0.005 && value <= [box.sizeW, box.sizeD, box.sizeH][index])
    ? Math.max(0, Math.min(100000, Math.floor((box.sizeW * box.sizeD * box.sizeH * 0.9 - occupiedBoxVolume) / unitVolume))) : 0;
  const palletCapacity = targetIsBox ? palletItemCount + availableBoxUnits : MAX_ITEMS_PER_LAYER * MAX_LAYERS_PER_PALLET;
  const remainingSlots = Math.max(0, palletCapacity - palletItemCount);
  const oneCAvailableQuantity = useMemo(() => getOneCAvailableQuantity(oneCData), [oneCData]);
  const selectedPrintTemplate = useMemo(
    () => printTemplates.find((template) => template.id === selectedPrintTemplateId) || printTemplates[0],
    [printTemplates, selectedPrintTemplateId],
  );

  const printLocation = useMemo(() => {
    if (targetIsBox && box) return box.name;
    if (targetIsShelf && shelfTarget && shelf) {
      return `${shelf.name}, ярус ${shelfTarget.level + 1}, слот ${shelfTarget.slot + 1}`;
    }
    if (pallet && shelf) return `${shelf.name}, палета ${pallet.name}`;
    if (pallet) return `Палета ${pallet.name}`;
    return 'Размещение не задано';
  }, [box, pallet, shelf, shelfTarget, targetIsBox, targetIsShelf]);

  const printData = useMemo<PrintObjectData>(() => {
    const now = new Date();
    const itemName = savedItem?.name || draftName || 'ID из 1С';
    const item = savedItem;
    const code = item?.oneCId ? oneCData?.code?.trim() || item.oneCId.trim() : '';
    return {
      objectType: 'Товар',
      objectId: item?.id || itemName,
      name: code && code !== itemName ? `${itemName} / ${code}` : itemName,
      qrValue,
      company: '',
      location: printLocation,
      dimensions: item
        ? `${Math.round(item.sizeW * 1000)}x${Math.round(item.sizeD * 1000)}x${Math.round(item.sizeH * 1000)} мм`
        : '',
      quantity: item ? `${item.quantity ?? 1} шт.` : '',
      weight: item && Number(item.weightKg) > 0 ? `${item.weightKg} кг` : draftWeightKg > 0 ? `${draftWeightKg} кг` : '',
      contentsCount: '',
      batchNumber: (item?.batchNumber ?? batchNumber).trim(),
      printedAt: now.toLocaleString('ru-RU'),
    };
  }, [draftName, draftWeightKg, printLocation, qrValue, savedItem, batchNumber, oneCData]);

  const handleClose = () => {
    closeAddItemDialog();
    setDraftName('');
    setDraftOneCId('');
    setDraftWeightKg(0);
    setDraftInputMode('name');
    setOneCLoading(false);
    setOneCData(null);
    setOneCLookupStatus('idle');
    setCreatedItemId(null);
    setCopied(false);
  };

  const boxItemDimensions = () => {
    if (!box) return undefined;
    const values = Object.values(draftDimensionsMm).map(value => Number.parseFloat(value.replace(',', '.')));
    if (values.some(value => !Number.isFinite(value) || value < 5)) {
      toast.error('Укажите размер одной штуки от 5 мм по каждой стороне');
      return null;
    }
    return { sizeW: values[0] / 1000, sizeD: values[1] / 1000, sizeH: values[2] / 1000 };
  };

  const ensureOneCQuantity = (requestedCount: number) => {
    if (draftInputMode !== 'oneC') return true;
    if (!draftOneCId.trim()) {
      toast.error('Введите ID из 1С');
      return false;
    }
    if (oneCLoading) {
      toast.error('Дождитесь загрузки товара из 1С');
      return false;
    }
    if (oneCLookupStatus !== 'ready' || !oneCData) {
      toast.error('Сначала найдите товар по ID из каталога 1С');
      return false;
    }
    if (oneCAvailableQuantity !== null && requestedCount > oneCAvailableQuantity) {
      toast.error(`В 1С данного товара ${oneCAvailableQuantity} шт.`);
      return false;
    }
    return true;
  };

  const addedToast = (id:string,name:string,count:number) => {
    const item=useWarehouseStore.getState().items.find(i=>i.id===id);
    const location=shelf?`${shelf.name} · ярус ${(item?.shelfLevel??chosenLevel)+1} · слот ${(item?.shelfSlot??chosenSlot)+1}`:pallet?.name||box?.name||'Зона хранения';
    toast.success(`Добавлено: ${name} × ${count} шт. в ячейку ${location}`,{action:{label:'Показать',onClick:()=>{useWarehouseStore.getState().selectItem(id,'item',true);useWarehouseStore.getState().setNavigationTargetFromItem(id,'item');}}});
  };
  const handleQuickAdd = (rawCount: number) => {
    if (!palletId || savedItem) return;
    if (!pallets.some((p) => p.id === palletId) && !boxes.some((b) => b.id === palletId) && !shelf) {
      toast.error(targetIsBox ? 'Коробка удалена' : targetIsShelf ? 'Стеллаж удалён' : 'Палета удалена');
      handleClose();
      return;
    }

    if (remainingSlots <= 0) {
      toast.error(targetIsBox ? 'Для товара нет места в коробке — проверьте размеры' : 'Палета уже заполнена');
      return;
    }

    if (!Number.isSafeInteger(rawCount) || rawCount < 1 || rawCount > remainingSlots) {
      toast.error(`Введите целое количество от 1 до ${remainingSlots}`);
      return;
    }
    const target = rawCount;
    const oneCId = draftInputMode === 'oneC' ? (oneCData?.id || draftOneCId.trim()) : '';
    const trimmed = (draftInputMode === 'oneC' ? (oneCData?.name || draftName || oneCId) : draftName).trim();
    if (!trimmed) {
      toast.error(draftInputMode === 'oneC' ? 'Введите ID из 1С' : 'Введите название товара');
      return;
    }
    if (!ensureOneCQuantity(target)) return;
    const itemName = trimmed;

    if (targetIsBox) {
      const dimensions = boxItemDimensions();
      if (dimensions === null) return;
      const id = addItem(effectiveTarget, itemName, '', '', dimensions, true, draftWeightKg, oneCId, target, batchNumber);
      if (!id) { toast.error('Товар не помещается в коробку. Проверьте размеры и количество.'); return; }
      setCreatedItemId(id);
      addedToast(id,itemName,target);
      return;
    }

    let added = 0;
    let firstCreatedId: string | null = null;
    for (let i = 0; i < target; i += 1) {
      const id = addItem(effectiveTarget, itemName, '', '', undefined, targetIsBox, draftWeightKg, oneCId, 1, batchNumber);
      if (!id) break;
      if (!firstCreatedId) firstCreatedId = id;
      added += 1;
    }

    if (added === 0) {
      toast.error('На палете нет свободного места');
      return;
    }
    if (firstCreatedId) setCreatedItemId(firstCreatedId);
    if(firstCreatedId) addedToast(firstCreatedId,itemName,added);
  };

  const copyPayload = async () => {
    if (!qrValue) return;
    const ok = await copyText(qrValue);
    if (ok) {
      setCopied(true);
      toast.success('Ссылка QR-кода скопирована');
      setTimeout(() => setCopied(false), 2000);
    } else {
      toast.error('Не удалось скопировать');
    }
  };

  const printPayload = async () => {
    if (!qrValue) return;
    const printTitle = savedItem?.name || draftName || 'QR';
    if (selectedPrintTemplate?.id) setSelectedPrintTemplateId(selectedPrintTemplate.id);
    await printQrSvgDirect(qrContainerRef.current, printTitle, qrValue, token, printData, selectedPrintTemplate);
  };

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && handleClose()}>
      <DialogContent viewportScroll className="item-compact-dialog">
        <DialogHeader className="space-y-2 pr-8 text-left">
          <DialogTitle className="flex items-center gap-2 font-['Inter'] text-base font-extrabold tracking-[-0.01em] text-slate-950">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-950 text-white">
              <Package className="h-4 w-4" />
            </span>
            {isDraft ? 'Добавить товар' : 'Товар добавлен'}
          </DialogTitle>
          <DialogDescription className="font-['Inter'] text-xs leading-relaxed text-slate-500">
            {pallet || box
              ? (pallet?.name || box?.name)
              : shelfTarget && shelf
                ? `${shelf.name} · ярус ${shelfTarget.level + 1} · ячейка ${shelfTarget.slot + 1}`
              : 'Введите обычное название товара или выберите добавление по коду из 1С.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            {shelf && isDraft && <fieldset className="item-compact-dialog__location"><legend>Куда положить</legend><label>Ярус<select aria-label="Ярус" value={chosenLevel} onChange={e=>{setChosenLevel(Number(e.target.value));setChosenSlot(0);}}>{activeTiers(shelf).map(l=><option key={l} value={l}>{l+1}</option>)}</select></label><label>Слот<select aria-label="Слот" value={chosenSlot} onChange={e=>setChosenSlot(Number(e.target.value))}>{Array.from({length:getShelfLevelSlotCount(shelf,chosenLevel)},(_,slot)=>{const occupied=items.some(i=>i.shelfId===shelf.id&&(i.shelfLevel??0)===chosenLevel&&(i.shelfSlot??0)===slot)||pallets.some(p=>p.shelfId===shelf.id&&p.shelfLevel===chosenLevel&&p.position===slot)||boxes.some(b=>b.shelfId===shelf.id&&b.shelfLevel===chosenLevel&&b.position===slot);return <option key={slot} value={slot}>{slot+1}{occupied?' · занят':' · свободно'}</option>;})}</select></label></fieldset>}
            {isDraft && (!localWarehouse || oneCEnabled || featureOneC) && <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1">
              <Button
                type="button"
                variant={draftInputMode === 'oneC' ? 'default' : 'ghost'}
                size="sm"
                onClick={() => {
                  if (oneCEnabled || featureOneC) {
                    setDraftInputMode('oneC');
                    return;
                  }
                  showUpsell('oneCIntegration');
                }}
                className="h-9 rounded-lg font-['Inter'] text-[11px] font-bold"
              >
                Из 1С
              </Button>
              <Button
                type="button"
                variant={draftInputMode === 'name' ? 'default' : 'ghost'}
                size="sm"
                onClick={() => {
                  setDraftInputMode('name');
                  setOneCData(null);
                  setOneCLoading(false);
                }}
                className="h-9 rounded-lg font-['Inter'] text-[11px] font-bold"
              >
                Вручную
              </Button>
            </div>}
            <Label htmlFor="add-item-name" className="font-['Inter'] text-xs font-semibold text-slate-700">
              {isDraft && draftInputMode === 'oneC' ? 'ID из 1С' : 'Название товара'}
            </Label>
            <Input
              id="add-item-name"
              value={isDraft ? (draftInputMode === 'oneC' ? draftOneCId : draftName) : savedItem?.name ?? ''}
              onChange={(e) => {
                const v = e.target.value;
                if (isDraft) {
                  if (draftInputMode === 'oneC') setDraftOneCId(v);
                  else setDraftName(v);
                }
                else if (savedItem) updateItemFields(savedItem.id, { name: v });
              }}
              className="h-11 rounded-xl border-slate-200 bg-white font-mono text-sm shadow-sm"
              placeholder={draftInputMode === 'oneC' ? 'Например: 00-00012345' : 'Например: Гайка М8'}
              autoFocus
            />
            {isDraft && draftInputMode === 'oneC' && oneCData && oneCAvailableQuantity !== null ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 font-['Inter'] text-xs font-bold text-emerald-700">
                Доступно в 1С: {oneCAvailableQuantity} шт.
              </div>
            ) : null}
            {isDraft && draftInputMode === 'oneC' && oneCData && <p className="text-xs text-slate-600">
              {oneCData.name}{oneCData.stale && ' · Остаток не подтверждён: выгрузка устарела.'}
            </p>}
            {isDraft && draftInputMode === 'oneC' && oneCLookupStatus === 'ambiguous' &&
              <p role="alert" className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">Этот код принадлежит нескольким товарам. Введите ID нужного товара.</p>}
            {isDraft && draftInputMode === 'oneC' && oneCLookupStatus === 'loading' && (
              <div className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 font-['Inter'] text-xs font-bold text-sky-700">
                Ищем товар в 1С…
              </div>
            )}
            {isDraft && draftInputMode === 'oneC' && oneCLookupStatus === 'not-found' && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 font-['Inter'] text-xs font-bold text-amber-700">
                Товар с ID «{draftOneCId.trim()}» не найден в 1С.
              </div>
            )}
            {isDraft && draftInputMode === 'oneC' && oneCLookupStatus === 'disabled' && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 font-['Inter'] text-xs font-bold text-amber-700">
                Интеграция с 1С выключена для этого склада.
              </div>
            )}
            {isDraft && draftInputMode === 'oneC' && oneCLookupStatus === 'unavailable' && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 font-['Inter'] text-xs font-bold text-rose-700">
                {lookupWarning || '1С не ответила.'}{' '}
                <button type="button" className="underline" onClick={() => setOneCLookupAttempt((attempt) => attempt + 1)}>
                  Повторить поиск
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-slate-700">
              Партия
              <Input maxLength={120} value={isDraft ? batchNumber : savedItem?.batchNumber ?? ''}
                onChange={e => isDraft ? setBatchNumber(e.target.value) : savedItem && updateItemFields(savedItem.id, {batchNumber: e.target.value})}
                className="h-11 rounded-xl border-slate-200 bg-white text-sm" />
            </label>
            <label className="flex flex-col gap-1 font-['Inter'] text-xs font-semibold text-slate-700">
              Масса товара, кг
              <Input
                type="number"
                min={0}
                step={0.1}
                value={isDraft ? draftWeightKg : savedItem?.weightKg ?? 0}
                onChange={(e) => {
                  const weightKg = Math.max(0, Number.parseFloat(e.target.value.replace(',', '.')) || 0);
                  if (isDraft) setDraftWeightKg(weightKg);
                  else if (savedItem) updateItemFields(savedItem.id, { weightKg });
                }}
                className="h-11 rounded-xl border-slate-200 bg-white font-mono text-sm shadow-sm"
                placeholder="Например: 12.5"
              />
            </label>
          </div>

          {isDraft && box && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
              <p className="text-xs font-semibold text-slate-800">Размер одной штуки, мм</p>
              <p className="mb-2 text-[11px] text-slate-500">Вся партия сохранится одной позицией.</p>
              {items.some(item => item.name.trim()) && <label className="mb-3 block text-[11px] text-slate-600">Взять данные из уже созданного товара
                <select defaultValue="" onChange={event => {
                  const known = items.find(item => item.id === event.target.value);
                  if (!known) return;
                  setDraftInputMode('name');
                  setDraftName(known.name);
                  setDraftWeightKg(known.weightKg);
                  setDraftDimensionsMm({ sizeW: String(Math.round(known.sizeW * 1000)), sizeD: String(Math.round(known.sizeD * 1000)), sizeH: String(Math.round(known.sizeH * 1000)) });
                }} className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-800">
                  <option value="">Выбрать товар…</option>
                  {items.filter(item => item.name.trim() && item.kind !== 'coil')
                    .filter((item, index, rows) => rows.findIndex(row => row.name === item.name && row.sizeW === item.sizeW && row.sizeD === item.sizeD && row.sizeH === item.sizeH) === index)
                    .map(item => <option key={item.id} value={item.id}>{item.name} · {Math.round(item.sizeW * 1000)}×{Math.round(item.sizeD * 1000)}×{Math.round(item.sizeH * 1000)} мм</option>)}
                </select>
              </label>}
              <div className="grid grid-cols-3 gap-2">
                {([['sizeW', 'Ширина'], ['sizeD', 'Глубина'], ['sizeH', 'Высота']] as const).map(([key, label]) => (
                  <label key={key} className="text-[11px] text-slate-600">{label}
                    <Input type="number" min={5} step={1} inputMode="numeric" value={draftDimensionsMm[key]}
                      onChange={event => setDraftDimensionsMm(current => ({ ...current, [key]: event.target.value }))}
                      className="mt-1 h-10 bg-white font-mono" />
                  </label>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-slate-500">Габариты коробки · {Math.round(box.sizeW * 1000)}×{Math.round(box.sizeD * 1000)}×{Math.round(box.sizeH * 1000)} мм</p>
            </div>
          )}

          {savedItem && <p className="rounded-xl bg-blue-50 px-3 py-2 text-sm font-medium text-blue-900">
            {savedItem.name} · {savedItem.quantity ?? 1} шт.
          </p>}
          <details key={savedItem?.id ?? "draft"} open={!!savedItem} className="item-compact-dialog__qr"><summary>QR-код и печать</summary><div className="item-compact-dialog__qr-body">
            <div className="flex items-center gap-2 font-['Inter'] text-xs font-semibold text-slate-600">
              <BrandIcon name="qr-code" className="h-4 w-4 text-sky-700" />
              QR-код
            </div>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="flex justify-center sm:shrink-0">
                <div ref={qrContainerRef} className="inline-block rounded-2xl bg-white p-3 shadow-inner ring-1 ring-slate-200">
                  {qrValue ? <QRCode value={qrValue} size={100} level="M" /> :
                    <p role="status" className="max-w-40 text-xs text-slate-500">QR-код появится после сохранения товара на складе.</p>}
                </div>
              </div>
              <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 min-[390px]:grid-cols-3 sm:grid-cols-1">
                <div className="min-[390px]:col-span-3 sm:col-span-1">
                  <Select
                    value={selectedPrintTemplate?.id || ''}
                    onValueChange={(value) => {
                      setSelectedPrintTemplateIdState(value);
                      setSelectedPrintTemplateId(value);
                    }}
                  >
                    <SelectTrigger className="h-10 rounded-xl border-slate-200 bg-white font-['Inter'] text-[11px] font-semibold text-slate-700 shadow-sm">
                      <SelectValue placeholder="Шаблон печати" />
                    </SelectTrigger>
                    <SelectContent>
                      {printTemplates.map((template) => (
                        <SelectItem key={template.id} value={template.id}>
                          {template.name} · {template.paperWidthMm}x{template.paperHeightMm} мм
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <div className="mt-1.5"><AddPrintTemplateLink /></div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-10 min-w-0 rounded-xl border-slate-200 bg-white px-2 font-['Inter'] text-[11px] font-semibold text-slate-700 shadow-sm"
                  disabled={!qrValue}
                  onClick={copyPayload}
                >
                  {copied ? <Check className="mr-1 h-4 w-4 shrink-0" /> : <Copy className="mr-1 h-4 w-4 shrink-0" />}
                  <span className="truncate">{copied ? 'Готово' : 'Копия'}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-10 min-w-0 rounded-xl border-slate-200 bg-white px-2 font-['Inter'] text-[11px] font-semibold text-slate-700 shadow-sm"
                  disabled={!qrValue}
                  onClick={() => downloadQrSvg(qrContainerRef.current, qrValue || 'qr-code')}
                >
                  <Download className="mr-1 h-4 w-4 shrink-0" />
                  <span className="truncate">Скачать SVG</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-10 min-w-0 rounded-xl border-slate-200 bg-white px-2 font-['Inter'] text-[11px] font-semibold text-slate-700 shadow-sm"
                  disabled={!qrValue}
                  onClick={printPayload}
                >
                  <BrandIcon name="printer" className="mr-1 h-4 w-4 shrink-0" />
                  <span className="truncate">Печать</span>
                </Button>
              </div>
            </div>
            {qrValue && <details className="text-xs"><summary>Дополнительные способы печати</summary><QrPrintOptions container={qrContainerRef} title={savedItem?.name || draftName || "QR"} value={qrValue} printData={printData} template={selectedPrintTemplate} /></details>}<p className="break-all rounded-xl bg-slate-50 px-3 py-2 font-mono text-[10px] leading-relaxed text-slate-500">
              {qrValue}
            </p>
          </div></details>
        </div>

        <div className="flex flex-col gap-3 pt-1">
          {isDraft && (
            <div className="item-compact-dialog__quantity">
              <label>Количество<Input type="number" min={1} max={Math.max(1, Math.min(remainingSlots, oneCAvailableQuantity ?? remainingSlots))} value={quickAddCount} onChange={e => setQuickAddCount(Number(e.target.value) || 1)} /></label>
              <Button type="button" onClick={() => handleQuickAdd(quickAddCount)} disabled={remainingSlots <= 0}>Добавить товар</Button>
              <details className="item-compact-dialog__extras"><summary>Быстрое заполнение · свободно {remainingSlots}</summary><div>
                {[1,4,8].map(count => <Button key={count} type="button" variant="outline" onClick={() => setQuickAddCount(count)}>{count} шт.</Button>)}
                <Button type="button" variant="outline" onClick={() => handleQuickAdd(Math.min(remainingSlots, oneCAvailableQuantity ?? remainingSlots))} disabled={remainingSlots <= 0}>Заполнить место</Button>
              </div></details>
            </div>
          )}
          {!isDraft && (
          <div className="pt-1">
            <Button type="button" onClick={handleClose} className="w-full">Готово</Button>
          </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};
