import { BrandIcon } from '@/components/product/BrandIcon';
import { AddPrintTemplateLink } from '@/components/product/AddPrintTemplateLink';
import { CellPlacement } from '@/components/product/CellPlacement';
import { QrPrintOptions } from '@/components/product/QrPrintOptions';
import { trackProduct } from '@/lib/product';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FLOOR_ZONE_LABELS,
  useWarehouseStore,
  buildItemQrPayload,
  buildWarehouseSnapshotFromState,
  normalizePalletName,
  normalizeSceneObjectSize,
  type WarehouseSceneObjectKind,
} from '@/store/warehouseStore';
import { useAuthStore, useCanEditWarehouse } from '@/store/authStore';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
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
import { QrCode, Copy, Check, Download, Save, X, PackageOpen, CalendarDays, History, MapPin, Package } from 'lucide-react';
import { toast } from 'sonner';
import QRCode from 'react-qr-code';
import { copyText } from '@/lib/clipboard';
import { downloadQrSvg, printQrSvgDirect } from '@/lib/qrExport';
import { fetchOneCCatalog, fetchOneCLookup, findOneCProduct, getOneCDisplayName, type OneCProduct } from '@/lib/oneC';
import {
  getObjectTypeLabel,
  getSelectedPrintTemplateId,
  loadPrintTemplates,
  setSelectedPrintTemplateId,
  type PrintObjectData,
  type PrintTemplate,
} from '@/lib/printTemplates';
import { ObjectHistoryDialog } from './ObjectHistoryDialog';

const ONE_C_ID_PLACEHOLDER_RE = /^ID\s+из\s+1[СC]$/iu;

function getObjectOneCId(object: unknown) {
  if (!object || typeof object !== 'object' || !('oneCId' in object)) return '';
  const value = (object as { oneCId?: unknown }).oneCId;
  return typeof value === 'string' ? value : '';
}

function getOneCQuantity(product: OneCProduct | null) {
  if (!product) return null;
  const values = [
    product.availableQuantity,
    product.quantity,
    product.stock,
    product.count,
    product.amount,
    product.balance,
    product.qty,
  ];
  for (const value of values) {
    const numberValue = Number(value);
    if (Number.isFinite(numberValue)) return numberValue;
  }
  return null;
}

function getObjectLocation(
  objectType: string,
  object: { id: string; shelfId?: string | null; palletId?: string | null; boxId?: string | null; parentPalletId?: string | null; shelfLevel?: number; shelfSlot?: number; groundPosition?: [number, number] | null; position?: unknown },
  shelves: Array<{ id: string; name: string }>,
  pallets: Array<{ id: string; name: string; shelfId: string; shelfLevel: number; position: number }>,
  boxes: Array<{ id: string; name: string; shelfId: string | null; parentPalletId: string | null; shelfLevel: number; position: number; groundPosition?: [number, number] | null }>,
) {
  if (objectType === 'shelf') return 'Стеллаж';
  if (objectType === 'zone') return 'Зона на полу';
  if (object.groundPosition) return `Пол: ${object.groundPosition[0].toFixed(1)}, ${object.groundPosition[1].toFixed(1)}`;
  if (objectType === 'pallet') {
    const shelf = shelves.find((shelfItem) => shelfItem.id === object.shelfId);
    return `${shelf?.name || 'Стеллаж'}, ярус ${(object.shelfLevel ?? 0) + 1}, слот ${getSlotNumber(object.position)}`;
  }
  if (objectType === 'box') {
    const parentPallet = object.parentPalletId ? pallets.find((pallet) => pallet.id === object.parentPalletId) : null;
    const shelf = shelves.find((shelfItem) => shelfItem.id === (object.shelfId || parentPallet?.shelfId));
    if (parentPallet) return `${shelf?.name || 'Стеллаж'}, палета ${parentPallet.name}`;
    if (object.shelfId) return `${shelf?.name || 'Стеллаж'}, ярус ${(object.shelfLevel ?? 0) + 1}, слот ${getSlotNumber(object.position)}`;
    return 'Размещение не задано';
  }
  if (object.palletId) {
    const pallet = pallets.find((row) => row.id === object.palletId);
    const shelf = pallet ? shelves.find((shelfItem) => shelfItem.id === pallet.shelfId) : null;
    return pallet ? `${shelf?.name || 'Стеллаж'}, палета ${pallet.name}` : 'Палета';
  }
  if (object.boxId) {
    const box = boxes.find((row) => row.id === object.boxId);
    return box ? `Коробка ${box.name}` : 'Коробка';
  }
  if (object.shelfId) {
    const shelf = shelves.find((shelfItem) => shelfItem.id === object.shelfId);
    return `${shelf?.name || 'Стеллаж'} · ярус ${(object.shelfLevel ?? 0) + 1} · слот ${(object.shelfSlot ?? 0) + 1}`;
  }
  return 'Размещение не задано';
}

function getSlotNumber(value: unknown) {
  return (typeof value === 'number' && Number.isFinite(value) ? value : 0) + 1;
}

function parseShelfLevelQrId(id: string | null) {
  const match = String(id || '').match(/^shelf-level:(.+):(\d+)$/);
  if (!match) return null;
  return {
    shelfId: match[1],
    level: Math.max(0, Math.floor(Number(match[2]) || 0)),
  };
}

function parseShelfSlotQrId(id: string | null) {
  const match = String(id || '').match(/^shelf-slot:(.+):(\d+):(\d+)$/);
  if (!match) return null;
  return {
    shelfId: match[1],
    level: Math.max(0, Math.floor(Number(match[2]) || 0)),
    slot: Math.max(0, Math.floor(Number(match[3]) || 0)),
  };
}

export const QRActionModal = () => {
  const canEditWarehouse = useCanEditWarehouse();
  const selectedItemId = useWarehouseStore((s) => s.selectedItemId);
  const selectedObjectType = useWarehouseStore((s) => s.selectedObjectType);
  const itemInfoOpen = useWarehouseStore((s) => s.itemInfoOpen);
  const selectItem = useWarehouseStore((s) => s.selectItem);
  const items = useWarehouseStore((s) => s.items);
  const boxes = useWarehouseStore((s) => s.boxes);
  const pallets = useWarehouseStore((s) => s.pallets);
  const shelves = useWarehouseStore((s) => s.shelves);
  const floorZones = useWarehouseStore((s) => s.floorZones);
  const sceneObjects = useWarehouseStore((s) => s.sceneObjects);
  const updateItemFieldsRaw = useWarehouseStore((s) => s.updateItemFields);
  const updateItemFields = useCallback<typeof updateItemFieldsRaw>((...args) => {if(canEditWarehouse) updateItemFieldsRaw(...args);}, [canEditWarehouse,updateItemFieldsRaw]);
  const updateBoxFieldsRaw = useWarehouseStore((s) => s.updateBoxFields);
  const updateBoxFields = useCallback<typeof updateBoxFieldsRaw>((...args) => {if(canEditWarehouse) updateBoxFieldsRaw(...args);}, [canEditWarehouse,updateBoxFieldsRaw]);
  const updatePalletFieldsRaw = useWarehouseStore((s) => s.updatePalletFields);
  const updatePalletFields = useCallback<typeof updatePalletFieldsRaw>((...args) => {if(canEditWarehouse) updatePalletFieldsRaw(...args);}, [canEditWarehouse,updatePalletFieldsRaw]);
  const updateShelfFieldsRaw = useWarehouseStore((s) => s.updateShelfFields);
  const updateShelfFields = useCallback<typeof updateShelfFieldsRaw>((...args) => {if(canEditWarehouse) updateShelfFieldsRaw(...args);}, [canEditWarehouse,updateShelfFieldsRaw]);
  const updateFloorZoneFieldsRaw = useWarehouseStore((s) => s.updateFloorZoneFields);
  const updateFloorZoneFields = useCallback<typeof updateFloorZoneFieldsRaw>((...args) => {if(canEditWarehouse) updateFloorZoneFieldsRaw(...args);}, [canEditWarehouse,updateFloorZoneFieldsRaw]);
  const updateSceneObjectFieldsRaw = useWarehouseStore((s) => s.updateSceneObjectFields);
  const updateSceneObjectFields = useCallback<typeof updateSceneObjectFieldsRaw>((...args) => {if(canEditWarehouse) updateSceneObjectFieldsRaw(...args);}, [canEditWarehouse,updateSceneObjectFieldsRaw]);
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);

  const selectedObject = useMemo(() => {
    if (selectedObjectType === 'box') return boxes.find((b) => b.id === selectedItemId);
    if (selectedObjectType === 'pallet') return pallets.find((p) => p.id === selectedItemId);
    if (selectedObjectType === 'shelf') return shelves.find((s) => s.id === selectedItemId);
    if (selectedObjectType === 'shelfLevel') {
      const parsed = parseShelfLevelQrId(selectedItemId);
      const shelf = parsed ? shelves.find((s) => s.id === parsed.shelfId) : null;
      if (!parsed || !shelf) return undefined;
      return {
        id: `shelf-level:${shelf.id}:${parsed.level}`,
        name: `${shelf.name || shelf.id}, полка ${parsed.level + 1}`,
        shelfId: shelf.id,
        shelfName: shelf.name || shelf.id,
        shelfLevel: parsed.level,
      };
    }
    if (selectedObjectType === 'shelfSlot') {
      const parsed = parseShelfSlotQrId(selectedItemId);
      const shelf = parsed ? shelves.find((s) => s.id === parsed.shelfId) : null;
      if (!parsed || !shelf) return undefined;
      return {
        id: `shelf-slot:${shelf.id}:${parsed.level}:${parsed.slot}`,
        name: `${shelf.name || shelf.id}, полка ${parsed.level + 1}, ячейка ${parsed.slot + 1}`,
        shelfId: shelf.id,
        shelfName: shelf.name || shelf.id,
        shelfLevel: parsed.level,
        shelfSlot: parsed.slot,
      };
    }
    if (selectedObjectType === 'zone') return floorZones.find((z) => z.id === selectedItemId);
    if (selectedObjectType === 'sceneObject') return sceneObjects.find((object) => object.id === selectedItemId);
    return items.find((i) => i.id === selectedItemId);
  }, [boxes, floorZones, items, pallets, sceneObjects, selectedItemId, selectedObjectType, shelves]);
  const isOpen = itemInfoOpen && !!selectedItemId && !!selectedObject;
  const selectedIsCoil = selectedObjectType !== 'box' && selectedObject && 'kind' in selectedObject && selectedObject.kind === 'coil';

  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [oneCProducts, setOneCProducts] = useState<Record<string, OneCProduct>>({});
  const [oneCLookupStatus, setOneCLookupStatus] = useState<'idle' | 'loading' | 'ready' | 'disabled' | 'unavailable'>('idle');
  const [shelfLocationOneCId, setShelfLocationOneCId] = useState('');
  const [printTemplates, setPrintTemplates] = useState<PrintTemplate[]>(() => loadPrintTemplates());
  const [selectedPrintTemplateId, setSelectedPrintTemplateIdState] = useState(() => getSelectedPrintTemplateId());
  const [historyOpen, setHistoryOpen] = useState(false);
  const qrContainerRef = useRef<HTMLDivElement | null>(null);
  useEffect(()=>{if(itemInfoOpen && selectedItemId && ["item","shelf"].includes(selectedObjectType||""))trackProduct("qr_opened",{object_type:selectedObjectType==="shelf"?"rack":"item"});},[itemInfoOpen,selectedItemId,selectedObjectType]);
  const isShelfLocationQr = selectedObjectType === 'shelfLevel' || selectedObjectType === 'shelfSlot';
  const shelfAddress = isShelfLocationQr && selectedObject && 'shelfName' in selectedObject ? selectedObject : null;
  const [showLocationOneC, setShowLocationOneC] = useState(false);
  const ContentsPanel = isShelfLocationQr ? 'details' : 'div';
  const ContentsHeading = isShelfLocationQr ? 'summary' : 'div';

  const qrValue = useMemo(() => {
    if (!selectedObject) return '';
    if (selectedObjectType === 'shelfLevel' || selectedObjectType === 'shelfSlot') {
      if (typeof window === 'undefined') return selectedObject.id;
      const companyQuery = user?.companyId ? `?companyId=${encodeURIComponent(String(user.companyId))}` : '';
      return `${window.location.origin}/public/item/${encodeURIComponent(selectedObject.id)}${companyQuery}`;
    }
    if (selectedObjectType === 'pallet') {
      const palletIndex = pallets.findIndex((pallet) => pallet.id === selectedObject.id);
      return buildItemQrPayload(
        { ...selectedObject, name: normalizePalletName('name' in selectedObject ? selectedObject.name : '', palletIndex) },
        user?.companyId,
      );
    }
    return buildItemQrPayload(selectedObject, user?.companyId);
  }, [pallets, selectedObject, selectedObjectType, user?.companyId]);

  const handleNameChange = (value: string) => {
    if (!selectedObject) return;
    if (isShelfLocationQr) {
      setShelfLocationOneCId(value);
      return;
    } else if (selectedObjectType === 'box') {
      updateBoxFields(selectedObject.id, { oneCId: value });
    } else if (selectedObjectType === 'pallet') {
      updatePalletFields(selectedObject.id, { oneCId: value });
    } else if (selectedObjectType === 'shelf') {
      updateShelfFields(selectedObject.id, { oneCId: value });
    } else if (selectedObjectType === 'zone') {
      updateFloorZoneFields(selectedObject.id, { oneCId: value });
    } else if (selectedObjectType === 'sceneObject') {
      updateSceneObjectFields(selectedObject.id, { oneCId: value });
    } else {
      updateItemFields(selectedObject.id, { oneCId: value });
    }
  };

  const selectedName =
    selectedObjectType === 'zone'
      ? selectedObject && 'kind' in selectedObject
        ? selectedObject.name || `${FLOOR_ZONE_LABELS[selectedObject.kind]} ${selectedObject.id}`
        : ''
      : selectedObjectType === 'pallet' && selectedObject
      ? normalizePalletName('name' in selectedObject ? selectedObject.name : '', pallets.findIndex((pallet) => pallet.id === selectedObject.id))
      : selectedObject && 'name' in selectedObject ? selectedObject.name : '';
  const selectedLocation = selectedObject && selectedObjectType
    ? getObjectLocation(selectedObjectType, selectedObject, shelves, pallets, boxes)
    : '';
  const selectedCreatedAt = selectedObject && 'createdAt' in selectedObject && typeof selectedObject.createdAt === 'string'
    ? selectedObject.createdAt
    : '';
  const selectedOneCId = isShelfLocationQr ? shelfLocationOneCId : getObjectOneCId(selectedObject);
  const inputName = selectedOneCId && ONE_C_ID_PLACEHOLDER_RE.test(selectedOneCId.trim()) ? '' : selectedOneCId;
  const title =
    selectedObjectType === 'box'
      ? 'Коробка и QR'
      : selectedObjectType === 'pallet'
        ? 'Палета и QR'
        : selectedObjectType === 'shelf'
          ? 'Стеллаж и QR'
          : selectedObjectType === 'shelfLevel'
            ? 'Полка стеллажа и QR'
          : selectedObjectType === 'zone'
            ? 'Зона и QR'
            : selectedIsCoil
              ? 'Бублик и QR'
              : 'Товар и QR';

  const itemCountByBoxId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      if (!item.boxId) continue;
      counts.set(item.boxId, (counts.get(item.boxId) || 0) + 1);
    }
    return counts;
  }, [items]);

  const objectContents = useMemo(() => {
    if (!selectedObject || !selectedObjectType) return [];

    if (selectedObjectType === 'box') {
      return items
        .filter((item) => item.boxId === selectedObject.id)
        .map((item) => ({
          objectType: 'item' as const,
          id: item.id,
          name: getOneCDisplayName(oneCProducts, item.oneCId || item.name || item.id, item.name || item.id),
          meta: `${item.kind === 'coil' ? 'Бублик' : 'Товар'} · ${item.quantity ?? 1} шт. · ${Math.round(item.sizeW * 1000)}x${Math.round(item.sizeD * 1000)}x${Math.round(item.sizeH * 1000)} мм`,
        }));
    }

    if (selectedObjectType === 'pallet') {
      const palletBoxes = boxes
        .filter((box) => box.parentPalletId === selectedObject.id)
        .map((box) => ({
          objectType: 'box' as const,
          id: box.id,
          name: box.name || box.id,
          meta: `Коробка · ${itemCountByBoxId.get(box.id) || 0} тов.`,
        }));
      const palletItems = items
        .filter((item) => item.palletId === selectedObject.id && !item.boxId)
        .map((item) => ({
          objectType: 'item' as const,
          id: item.id,
          name: getOneCDisplayName(oneCProducts, item.oneCId || item.name || item.id, item.name || item.id),
          meta: `${item.kind === 'coil' ? 'Бублик' : 'Товар'} · ${item.quantity ?? 1} шт.`,
        }));
      return [...palletBoxes, ...palletItems];
    }

    if (selectedObjectType === 'shelf') {
      const shelfPalletIds = new Set(pallets.filter((pallet) => pallet.shelfId === selectedObject.id).map((pallet) => pallet.id));
      const shelfBoxIds = new Set(boxes.filter((box) => box.shelfId === selectedObject.id).map((box) => box.id));
      return [
        ...pallets
          .filter((pallet) => shelfPalletIds.has(pallet.id))
          .map((pallet) => ({
            objectType: 'pallet' as const,
            id: pallet.id,
            name: pallet.name || pallet.id,
            meta: `Палета · ярус ${pallet.shelfLevel + 1}, слот ${pallet.position + 1}`,
          })),
        ...boxes
          .filter((box) => shelfBoxIds.has(box.id))
          .map((box) => ({
            objectType: 'box' as const,
            id: box.id,
            name: box.name || box.id,
            meta: `Коробка · ${itemCountByBoxId.get(box.id) || 0} тов.`,
          })),
        ...items
          .filter((item) => item.shelfId === selectedObject.id || (item.palletId && shelfPalletIds.has(item.palletId)) || (item.boxId && shelfBoxIds.has(item.boxId)))
          .map((item) => ({
            objectType: 'item' as const,
            id: item.id,
            name: getOneCDisplayName(oneCProducts, item.oneCId || item.name || item.id, item.name || item.id),
            meta: `${item.kind === 'coil' ? 'Бублик' : 'Товар'} · ${item.quantity ?? 1} шт.`,
          })),
      ];
    }

    if (selectedObjectType === 'shelfLevel' && 'shelfId' in selectedObject) {
      const shelfId = selectedObject.shelfId;
      const level = selectedObject.shelfLevel ?? 0;
      const levelPalletIds = new Set(pallets.filter((pallet) => pallet.shelfId === shelfId && pallet.shelfLevel === level).map((pallet) => pallet.id));
      const levelBoxIds = new Set(boxes.filter((box) => box.shelfId === shelfId && box.shelfLevel === level).map((box) => box.id));
      return [
        ...pallets
          .filter((pallet) => levelPalletIds.has(pallet.id))
          .map((pallet) => ({
            objectType: 'pallet' as const,
            id: pallet.id,
            name: pallet.name || pallet.id,
            meta: `Палета · слот ${pallet.position + 1}`,
          })),
        ...boxes
          .filter((box) => levelBoxIds.has(box.id))
          .map((box) => ({
            objectType: 'box' as const,
            id: box.id,
            name: box.name || box.id,
            meta: `Коробка · ${itemCountByBoxId.get(box.id) || 0} тов.`,
          })),
        ...items
          .filter((item) => item.shelfId === shelfId && (item.shelfLevel ?? 0) === level)
          .map((item) => ({
            objectType: 'item' as const,
            id: item.id,
            name: getOneCDisplayName(oneCProducts, item.oneCId || item.name || item.id, item.name || item.id),
            meta: `${item.kind === 'coil' ? 'Бублик' : 'Товар'} · слот ${(item.shelfSlot ?? 0) + 1} · ${item.quantity ?? 1} шт.`,
          })),
      ];
    }

    if (selectedObjectType === 'shelfSlot' && 'shelfId' in selectedObject && 'shelfSlot' in selectedObject) {
      const shelfId = selectedObject.shelfId;
      const level = selectedObject.shelfLevel ?? 0;
      const slot = selectedObject.shelfSlot ?? 0;
      const slotPalletIds = new Set(
        pallets
          .filter((pallet) => pallet.shelfId === shelfId && pallet.shelfLevel === level && pallet.position === slot)
          .map((pallet) => pallet.id),
      );
      const slotBoxIds = new Set(
        boxes
          .filter((box) => box.shelfId === shelfId && box.shelfLevel === level && box.position === slot)
          .map((box) => box.id),
      );
      return [
        ...pallets
          .filter((pallet) => slotPalletIds.has(pallet.id))
          .map((pallet) => ({
            objectType: 'pallet' as const,
            id: pallet.id,
            name: pallet.name || pallet.id,
            meta: 'Палета в этой ячейке',
          })),
        ...boxes
          .filter((box) => slotBoxIds.has(box.id))
          .map((box) => ({
            objectType: 'box' as const,
            id: box.id,
            name: box.name || box.id,
            meta: `Коробка · ${itemCountByBoxId.get(box.id) || 0} тов.`,
          })),
        ...items
          .filter((item) => item.shelfId === shelfId && (item.shelfLevel ?? 0) === level && (item.shelfSlot ?? 0) === slot)
          .map((item) => ({
            objectType: 'item' as const,
            id: item.id,
            name: getOneCDisplayName(oneCProducts, item.oneCId || item.name || item.id, item.name || item.id),
            meta: `${item.kind === 'coil' ? 'Бублик' : 'Товар'} · ${item.quantity ?? 1} шт.`,
          })),
      ];
    }

    if (selectedObjectType === 'zone' && 'minX' in selectedObject) {
      const inZone = (pos?: [number, number] | null) =>
        !!pos &&
        pos[0] >= selectedObject.minX &&
        pos[0] <= selectedObject.maxX &&
        pos[1] >= selectedObject.minZ &&
        pos[1] <= selectedObject.maxZ;
      const zoneShelves = shelves.filter((shelf) => inZone([shelf.position[0], shelf.position[2]]));
      const zoneShelfIds = new Set(zoneShelves.map((shelf) => shelf.id));
      const zonePalletIds = new Set(pallets.filter((pallet) => zoneShelfIds.has(pallet.shelfId)).map((pallet) => pallet.id));
      const zoneShelfBoxIds = new Set(boxes.filter((box) => box.shelfId && zoneShelfIds.has(box.shelfId)).map((box) => box.id));
      const belongsToZone = (item: { floorZoneId?: string | null; palletId?: string | null; boxId?: string | null; groundPosition?: [number, number] | null }) =>
        item.floorZoneId === selectedObject.id ||
        (!item.floorZoneId &&
          ((!!item.palletId && zonePalletIds.has(item.palletId)) ||
            (!!item.boxId && zoneShelfBoxIds.has(item.boxId)) ||
            (!item.palletId && !item.boxId && inZone(item.groundPosition))));
      return [
        ...zoneShelves.map((shelf) => ({
          objectType: 'shelf' as const,
          id: shelf.id,
          name: shelf.name || shelf.id,
          meta: `Стеллаж · ${pallets.filter((pallet) => pallet.shelfId === shelf.id).length} палет · ${boxes.filter((box) => box.shelfId === shelf.id).length} коробок`,
        })),
        ...pallets
          .filter((pallet) => zonePalletIds.has(pallet.id))
          .map((pallet) => ({
            objectType: 'pallet' as const,
            id: pallet.id,
            name: pallet.name || pallet.id,
            meta: `Палета на стеллаже · ${items.filter((item) => item.palletId === pallet.id && !item.boxId).length} тов.`,
          })),
        ...boxes
          .filter((box) => inZone(box.groundPosition) || (box.shelfId && zoneShelfIds.has(box.shelfId)))
          .map((box) => ({
            objectType: 'box' as const,
            id: box.id,
            name: box.name || box.id,
            meta: `${box.shelfId ? 'Коробка на стеллаже' : 'Коробка на полу'} · ${itemCountByBoxId.get(box.id) || 0} тов.`,
          })),
        ...items
          .filter((item) => belongsToZone(item))
          .map((item) => ({
            objectType: 'item' as const,
            id: item.id,
            name: getOneCDisplayName(oneCProducts, item.oneCId || item.name || item.id, item.name || item.id),
            meta: `${item.kind === 'coil' ? 'Бублик' : 'Товар'} ${
              item.boxId ? 'в коробке' : item.palletId ? 'на палете' : item.shelfId ? 'на стеллаже' : 'на полу'
            } · ${item.quantity ?? 1} шт.`,
          })),
      ];
    }

    return [];
  }, [boxes, itemCountByBoxId, items, oneCProducts, pallets, selectedObject, selectedObjectType, shelves]);

  const selectedPrintTemplate = useMemo(
    () => printTemplates.find((template) => template.id === selectedPrintTemplateId) || printTemplates[0],
    [printTemplates, selectedPrintTemplateId],
  );

  const printData = useMemo<PrintObjectData | null>(() => {
    if (!selectedObject || !selectedObjectType) return null;
    const now = new Date();
    const name = selectedName || selectedObject.id;
    const dimensions =
      'sizeW' in selectedObject
        ? `${Math.round(Number(selectedObject.sizeW || 0) * 1000)}x${Math.round(Number(selectedObject.sizeD || 0) * 1000)}x${Math.round(Number(selectedObject.sizeH || 0) * 1000)} мм`
        : selectedObjectType === 'zone' && 'minX' in selectedObject
          ? `${Math.round((selectedObject.maxX - selectedObject.minX) * 1000)}x${Math.round((selectedObject.maxZ - selectedObject.minZ) * 1000)} мм`
          : '';
    const quantity = 'quantity' in selectedObject ? `${selectedObject.quantity ?? 1} шт.` : objectContents.length ? `${objectContents.length} объектов` : '';
    const weight = 'weightKg' in selectedObject && Number(selectedObject.weightKg) > 0 ? `${selectedObject.weightKg} кг` : '';
    return {
      objectType: selectedObjectType === 'shelfLevel' ? 'Полка стеллажа' : selectedObjectType === 'shelfSlot' ? 'Ячейка стеллажа' : getObjectTypeLabel(selectedObjectType),
      objectId: selectedObject.id,
      name,
      qrValue,
      company: user?.companyName || user?.companyId ? String(user?.companyName || `Компания ${user?.companyId}`) : '',
      location: getObjectLocation(selectedObjectType, selectedObject, shelves, pallets, boxes),
      dimensions,
      quantity,
      weight,
      contentsCount: objectContents.length ? `${objectContents.length} объектов` : 'Пусто',
      printedAt: now.toLocaleString('ru-RU'),
    };
  }, [boxes, objectContents.length, pallets, qrValue, selectedName, selectedObject, selectedObjectType, shelves, user?.companyId, user?.companyName]);

  const oneCIds = useMemo(() => {
    if (!selectedObject || !selectedObjectType) return [];
    const ids = new Set<string>();
    const addItemId = (itemIdOrName: string) => {
      const value = String(itemIdOrName || '').trim();
      if (value) ids.add(value);
    };
    addItemId(getObjectOneCId(selectedObject));
    if (selectedObjectType === 'item' && 'name' in selectedObject) addItemId(getObjectOneCId(selectedObject) || selectedObject.name || selectedObject.id);
    if (selectedObjectType === 'box') items.filter((item) => item.boxId === selectedObject.id).forEach((item) => addItemId(item.oneCId || item.name || item.id));
    if (selectedObjectType === 'pallet') {
      const palletBoxIds = new Set(boxes.filter((box) => box.parentPalletId === selectedObject.id).map((box) => box.id));
      items
        .filter((item) => item.palletId === selectedObject.id || (!!item.boxId && palletBoxIds.has(item.boxId)))
        .forEach((item) => addItemId(item.oneCId || item.name || item.id));
    }
    if (selectedObjectType === 'shelf') {
      const shelfPalletIds = new Set(pallets.filter((pallet) => pallet.shelfId === selectedObject.id).map((pallet) => pallet.id));
      const shelfBoxIds = new Set(boxes.filter((box) => box.shelfId === selectedObject.id).map((box) => box.id));
      items
        .filter((item) => item.shelfId === selectedObject.id || (item.palletId && shelfPalletIds.has(item.palletId)) || (item.boxId && shelfBoxIds.has(item.boxId)))
        .forEach((item) => addItemId(item.oneCId || item.name || item.id));
    }
    if (selectedObjectType === 'zone' && 'minX' in selectedObject) {
      const inZone = (pos?: [number, number] | null) =>
        !!pos &&
        pos[0] >= selectedObject.minX &&
        pos[0] <= selectedObject.maxX &&
        pos[1] >= selectedObject.minZ &&
        pos[1] <= selectedObject.maxZ;
      const zoneShelfIds = new Set(shelves.filter((shelf) => inZone([shelf.position[0], shelf.position[2]])).map((shelf) => shelf.id));
      const zonePalletIds = new Set(pallets.filter((pallet) => zoneShelfIds.has(pallet.shelfId)).map((pallet) => pallet.id));
      const zoneShelfBoxIds = new Set(boxes.filter((box) => box.shelfId && zoneShelfIds.has(box.shelfId)).map((box) => box.id));
      items
        .filter((item) => {
          const pos = item.groundPosition;
          return (
            item.floorZoneId === selectedObject.id ||
            (!item.floorZoneId &&
              ((!!item.palletId && zonePalletIds.has(item.palletId)) ||
                (!!item.boxId && zoneShelfBoxIds.has(item.boxId)) ||
                (!item.palletId && !item.boxId && inZone(pos))))
          );
        })
        .forEach((item) => addItemId(item.oneCId || item.name || item.id));
    }
    if (isShelfLocationQr) addItemId(shelfLocationOneCId);
    addItemId(inputName);
    return Array.from(ids);
  }, [boxes, inputName, isShelfLocationQr, items, pallets, selectedObject, selectedObjectType, shelfLocationOneCId, shelves]);

  const inputOneCProduct = useMemo(() => {
    const id = inputName.trim();
    return id ? findOneCProduct(oneCProducts, id) : null;
  }, [inputName, oneCProducts]);

  const inputOneCQuantity = useMemo(() => getOneCQuantity(inputOneCProduct), [inputOneCProduct]);

  useEffect(() => {
    if (
      selectedObjectType === 'item' &&
      selectedObject &&
      'name' in selectedObject &&
      !String(selectedObject.name || '').trim() &&
      inputOneCProduct?.name
    ) {
      updateItemFields(selectedObject.id, { name: inputOneCProduct.name });
    }
  }, [inputOneCProduct, selectedObject, selectedObjectType, updateItemFields]);

  useEffect(() => {
    let cancelled = false;
    if (!isOpen || oneCIds.length === 0) {
      setOneCProducts({});
      setOneCLookupStatus('idle');
      return;
    }
    setOneCLookupStatus('loading');
    const lookup = async () => {
      const currentToken = useAuthStore.getState().token;
      const catalog = await fetchOneCCatalog(currentToken).catch(() => null);
      const products = Object.fromEntries((catalog?.products || []).map(product => [product.id, product]));
      const matches = oneCIds.map(id => [id, findOneCProduct(products, id)] as const);
      if (matches.every(([, product]) => product)) {
        return { enabled: true, products: Object.fromEntries(matches), warning: undefined };
      }
      const direct = await fetchOneCLookup(oneCIds, currentToken);
      return {
        enabled: Boolean(catalog?.enabled || direct.enabled),
        products: { ...products, ...direct.products },
        warning: direct.warning || catalog?.warning,
      };
    };
    lookup()
      .then((result) => {
        if (cancelled) return;
        setOneCProducts(result.products);
        setOneCLookupStatus(!result.enabled ? 'disabled' : result.warning ? 'unavailable' : 'ready');
      })
      .catch(() => {
        if (!cancelled) {
          setOneCProducts({});
          setOneCLookupStatus('unavailable');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, oneCIds]);

  useEffect(() => {
    if (!isOpen) return;
    const templates = loadPrintTemplates();
    setPrintTemplates(templates);
    const stored = getSelectedPrintTemplateId();
    setSelectedPrintTemplateIdState(templates.some((template) => template.id === stored) ? stored : templates[0]?.id || '');
  }, [isOpen]);

  useEffect(() => {
    setShowLocationOneC(false);
    if (isOpen && isShelfLocationQr) setShelfLocationOneCId('');
  }, [isOpen, isShelfLocationQr, selectedItemId]);

  const handleClose = () => {
    selectItem(null);
    setCopied(false);
  };

  const copyPayload = async () => {
    if (!qrValue) return;
    const ok = await copyText(qrValue);
    if (ok) {
      setCopied(true);
      toast.success('ID из 1С скопирован');
      setTimeout(() => setCopied(false), 2000);
    } else {
      toast.error('Не удалось скопировать');
    }
  };

  const printPayload = async () => {
    if (selectedPrintTemplate?.id) setSelectedPrintTemplateId(selectedPrintTemplate.id);
    await printQrSvgDirect(qrContainerRef.current, `${selectedName || 'QR'} · ${printData?.location || ''}`, qrValue, token, printData || undefined, selectedPrintTemplate);
  };

  const saveWarehouseStateNow = async () => {
    if (!canEditWarehouse || !selectedObject) return;
    const currentId = inputName.trim();
    if (isShelfLocationQr && !currentId) {
      toast.error('Введите ID из 1С');
      return;
    }

    setSaving(true);
    try {
      if (token) {
        const s = useWarehouseStore.getState();
        const body = buildWarehouseSnapshotFromState({
          shelves: s.shelves,
          pallets: s.pallets,
          boxes: s.boxes,
          items: s.items,
          layerAddTargetByPallet: s.layerAddTargetByPallet,
          pendingItemDims: s.pendingItemDims,
          floorZones: s.floorZones,
          floorPlan: s.floorPlan,
          rooms: s.rooms,
          activeRoomId: s.activeRoomId,
          activeFloorIndex: s.activeFloorIndex,
          sceneObjects: s.sceneObjects,
          warehouse2DPlans: s.warehouse2DPlans,
          gpsHome: s.gpsHome,
        });
        const res = await fetch('/api/warehouse/state', {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      }
      toast.success(isShelfLocationQr ? 'ID из 1С проверен. QR места остаётся привязан к полке/ячейке' : currentId ? 'ID из 1С сохранён отдельно от названия объекта' : 'ID из 1С очищен');
      handleClose();
    } catch {
      toast.error('Не удалось сохранить товар');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog modal={false} open={isOpen} onOpenChange={(open) => !open && handleClose()}>
      <DialogContent
        onInteractOutside={(event) => event.preventDefault()}
        className={`left-auto right-3 top-[88px] bottom-3 h-fit max-h-[calc(100dvh-100px)] w-[min(24rem,calc(100vw-1.5rem))] max-w-none translate-x-0 translate-y-0 gap-3 overflow-y-auto overflow-x-hidden overscroll-contain rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 data-[state=open]:animate-none data-[state=closed]:animate-none ${shelfAddress ? 'shadow-[0_0_0_100vmax_rgba(15,23,42,0.28),0_18px_40px_rgba(15,23,42,0.24)]' : 'shadow-[0_18px_40px_rgba(15,23,42,0.08)]'}`}>
        <DialogHeader className="space-y-2 pr-8">
          {shelfAddress ? (
            <DialogTitle className="flex min-w-0 items-center gap-3 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-left text-slate-950">
              <span className="flex shrink-0 items-center gap-2 rounded-lg bg-sky-700 px-2.5 py-1.5 text-white">
                <span className="text-[10px] font-bold uppercase tracking-wide">Полка</span>
                <span className="text-3xl font-black leading-none tabular-nums">{(shelfAddress.shelfLevel ?? 0) + 1}</span>
              </span>
              <span className="min-w-0">
                <span className="block break-words text-sm font-semibold">{shelfAddress.shelfName}</span>
                {shelfAddress.shelfSlot !== undefined && <span className="block text-xs font-medium text-slate-600">Ячейка {shelfAddress.shelfSlot + 1}</span>}
              </span>
            </DialogTitle>
          ) : (
            <DialogTitle className="flex items-center gap-3 font-['Inter'] text-base font-extrabold tracking-[-0.01em] text-slate-950">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-950 text-white">
                <QrCode className="h-4 w-4" />
              </span>
              <span className="min-w-0">
                {selectedObjectType !== 'shelfSlot' && <span className="block text-[10px] font-bold uppercase tracking-[0.16em] text-sky-700">{title}</span>}
                <span className="mt-0.5 block truncate text-lg font-black text-slate-950">{selectedName || selectedObject?.id || 'Без названия'}</span>
              </span>
            </DialogTitle>
          )}
          <DialogDescription className="sr-only">{selectedLocation}</DialogDescription>
        </DialogHeader>

        {selectedObject && (
          <div className={isShelfLocationQr ? 'space-y-3' : 'space-y-4 pt-1'}>
            {!isShelfLocationQr && <section className="rounded-2xl border border-[#d8e5f4] bg-[#f5f9ff] p-3.5" aria-label="Сводка по товару">
              <div className="grid gap-2 text-xs text-[#526987]">
                <div className="flex items-start gap-2"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#397fc8]" /><span><strong className="text-[#263e66]">Расположение:</strong> {selectedLocation}</span></div>
                <div className="flex items-start gap-2"><CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-[#397fc8]" /><span><strong className="text-[#263e66]">Добавлен:</strong> {selectedCreatedAt ? new Date(selectedCreatedAt).toLocaleString('ru-RU') : 'дата не записана'}</span></div>
                {selectedObjectType === 'item' && 'quantity' in selectedObject && <div className="flex items-start gap-2"><Package className="mt-0.5 h-4 w-4 shrink-0 text-[#397fc8]" /><span><strong className="text-[#263e66]">Количество:</strong> {Math.max(0, Number(selectedObject.quantity) || 0)} шт.</span></div>}
              </div>
              {selectedObjectType === 'item' && (
                <Button type="button" variant="outline" className="mt-3 h-10 w-full rounded-xl border-[#cbdced] bg-white text-xs font-bold text-[#2f6dac] shadow-none hover:bg-[#e8f2fd]" onClick={() => setHistoryOpen(true)}>
                  <History className="mr-2 h-4 w-4" />История товара
                </Button>
              )}
            </section>}
            {(!isShelfLocationQr || showLocationOneC) && <div className="space-y-2">
              <Label htmlFor="item-one-c-id" className="font-['Inter'] text-xs font-semibold text-slate-700">
                Связь с 1С · ID товара
              </Label>
              <Input
                id="item-one-c-id"
                value={inputName}
                onChange={(e) => handleNameChange(e.target.value)}
                className="h-11 rounded-xl border-slate-200 bg-white font-mono text-sm shadow-sm"
                placeholder="Например: 00-00012345"
                autoFocus={!isShelfLocationQr || showLocationOneC}
              />
              <div className="space-y-2">
                <p className="rounded-xl bg-sky-50 px-3 py-2 font-['Inter'] text-[11px] leading-relaxed text-sky-800 ring-1 ring-sky-100">
                  {isShelfLocationQr
                    ? 'Проверка ID не меняет QR-адрес ячейки или яруса.'
                    : `Название объекта остаётся отдельно: ${selectedName || selectedObject.id}`}
                </p>
                {inputName.trim() && inputOneCProduct && (
                  <p className="rounded-xl bg-emerald-50 px-3 py-2 font-['Inter'] text-[11px] font-semibold leading-relaxed text-emerald-800 ring-1 ring-emerald-100">
                    Найдено в 1С: {getOneCDisplayName(oneCProducts, inputName, inputOneCProduct.name || inputName)}
                    {inputOneCQuantity !== null ? ` · доступно ${inputOneCQuantity} шт.` : ''}
                  </p>
                )}
                {inputOneCProduct && (
                  <section className="rounded-xl border border-slate-200 bg-slate-50 p-4" aria-label="Данные товара из 1С">
                    <h3 className="mb-3 text-sm font-semibold text-slate-800">Данные из 1С</h3>
                    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-xs">
                      {[
                        ['ID', inputOneCProduct.id],
                        ['Название', inputOneCProduct.name],
                        ['Код', inputOneCProduct.code],
                        ['Артикул', inputOneCProduct.article],
                        ['Описание', inputOneCProduct.description],
                        ['Остаток', inputOneCQuantity !== null ? String(inputOneCQuantity) : undefined],
                        ['Единица', inputOneCProduct.unit],
                        ['ID единицы', inputOneCProduct.unitId],
                        ['Склад 1С', inputOneCProduct.warehouseName],
                        ['ID склада', inputOneCProduct.warehouseId],
                        ['Масса, кг', inputOneCProduct.weightKg],
                        ['Поставщик', inputOneCProduct.supplier],
                        ['Штрихкоды', inputOneCProduct.barcodes?.map(barcode => barcode.value).join(', ')],
                        ['Получено', inputOneCProduct.receivedAt ? new Date(inputOneCProduct.receivedAt).toLocaleString('ru-RU') : undefined],
                      ].filter(([, value]) => value !== undefined && value !== null && value !== '').map(([label, value]) => (
                        <div key={String(label)} className="contents">
                          <dt className="text-slate-500">{label}</dt>
                          <dd className="m-0 break-words font-medium text-slate-800">{String(value)}</dd>
                        </div>
                      ))}
                    </dl>
                    {inputOneCProduct.stale && <p className="mt-3 text-xs text-amber-800">Выгрузка устарела. Для свежих данных передайте каталог из 1С.</p>}
                  </section>
                )}
                {inputName.trim().length >= 2 && oneCLookupStatus === 'loading' && (
                  <p className="rounded-xl bg-sky-50 px-3 py-2 font-['Inter'] text-[11px] font-semibold leading-relaxed text-sky-800 ring-1 ring-sky-100">
                    Ищем товар в 1С…
                  </p>
                )}
                {inputName.trim().length >= 2 && oneCLookupStatus === 'disabled' && (
                  <p className="rounded-xl bg-amber-50 px-3 py-2 font-['Inter'] text-[11px] font-semibold leading-relaxed text-amber-800 ring-1 ring-amber-100">
                    Интеграция с 1С выключена для этого склада.
                  </p>
                )}
                {inputName.trim().length >= 2 && oneCLookupStatus === 'unavailable' && (
                  <p className="rounded-xl bg-rose-50 px-3 py-2 font-['Inter'] text-[11px] font-semibold leading-relaxed text-rose-800 ring-1 ring-rose-100">
                    Нет связи с 1С. Попробуйте ещё раз через несколько секунд.
                  </p>
                )}
                {inputName.trim().length >= 2 && oneCLookupStatus === 'ready' && !inputOneCProduct && (
                  <p className="rounded-xl bg-amber-50 px-3 py-2 font-['Inter'] text-[11px] font-semibold leading-relaxed text-amber-800 ring-1 ring-amber-100">
                    Товар с ID «{inputName.trim()}» не найден в 1С.
                  </p>
                )}
              </div>
            </div>}

            {selectedObjectType !== 'box' && 'sizeW' in selectedObject && (
              <div className="space-y-2">
                <div className="grid grid-cols-3 gap-2">
                  {[
                    [selectedObjectType === 'sceneObject' ? 'Длина, мм' : selectedIsCoil ? 'Диам., мм' : 'Шир., мм', 'sizeW'],
                    [selectedObjectType === 'sceneObject' ? 'Ширина, мм' : selectedIsCoil ? 'Длина, мм' : 'Глуб., мм', 'sizeD'],
                    ['Выс., мм', 'sizeH'],
                  ].map(([label, key]) => {
                    const dimKey = key as 'sizeW' | 'sizeD' | 'sizeH';
                    const sceneObjectSize =
                      selectedObjectType === 'sceneObject' && 'kind' in selectedObject
                        ? normalizeSceneObjectSize(selectedObject.kind as WarehouseSceneObjectKind, selectedObject)
                        : null;
                    const currentValue = sceneObjectSize ? sceneObjectSize[dimKey] : Number(selectedObject[dimKey] || 0);
                    return (
                      <div key={key} className="space-y-2">
                        <Label className="font-['Inter'] text-[11px] font-semibold text-slate-600">{label}</Label>
                        <Input
                          type="number"
                          min={1}
                          value={Math.round(currentValue * 1000)}
                          onChange={(e) => {
                            const nextValue = Math.max(1, Number(e.target.value) || 1) / 1000;
                            if (selectedObjectType === 'sceneObject') {
                              updateSceneObjectFields(selectedObject.id, { [dimKey]: nextValue });
                            } else {
                              updateItemFields(selectedObject.id, { [dimKey]: Math.max(50, Number(e.target.value) || 50) / 1000 });
                            }
                          }}
                          className="h-10 rounded-xl border-slate-200 bg-white font-mono text-xs shadow-sm"
                        />
                      </div>
                    );
                  })}
                </div>
                {selectedObjectType === 'item' && 'weightKg' in selectedObject && (
                  <div className="max-w-[12rem] space-y-2">
                    <Label className="font-['Inter'] text-[11px] font-semibold text-slate-600">Масса, кг</Label>
                    <Input
                      type="number"
                      min={0}
                      step={0.1}
                      value={Number(selectedObject.weightKg) || 0}
                      onChange={(e) =>
                        updateItemFields(selectedObject.id, {
                          weightKg: Math.max(0, Number.parseFloat(e.target.value.replace(',', '.')) || 0),
                        })
                      }
                      className="h-10 rounded-xl border-slate-200 bg-white font-mono text-xs shadow-sm"
                    />
                  </div>
                )}
                {selectedIsCoil && (
                  <p className="rounded-xl bg-slate-50 px-3 py-2 font-['Inter'] text-[11px] leading-relaxed text-slate-500">
                    Штабель: на 2 нижних бублика ставится 1 сверху, на 3 нижних - 2 сверху, дальше по той же схеме.
                  </p>
                )}
              </div>
            )}

            <div className={isShelfLocationQr ? 'space-y-2' : 'space-y-3 rounded-2xl border border-white/70 bg-white/85 p-3 shadow-[0_14px_36px_rgba(15,23,42,0.06)] sm:p-4'}>
              {!isShelfLocationQr && <div className="flex items-center gap-2 font-['Inter'] text-xs font-semibold text-slate-600">
                <BrandIcon name="qr-code" className="h-4 w-4 text-sky-700" />
                QR-код
              </div>}
              <CellPlacement />
              {!isShelfLocationQr && <QrPrintOptions container={qrContainerRef} title={`${selectedName || "QR"} · ${printData?.location || ""}`} value={qrValue} printData={printData} template={selectedPrintTemplate} />}
              <div className={isShelfLocationQr ? 'grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2' : 'flex flex-col gap-3 sm:flex-row sm:items-center'}>
                <div className="flex justify-center sm:shrink-0">
                  <div ref={qrContainerRef} className={isShelfLocationQr ? 'inline-block rounded-lg bg-white p-1.5 ring-1 ring-slate-200' : 'inline-block rounded-2xl bg-white p-3 shadow-inner ring-1 ring-slate-200'}>
                    <QRCode value={qrValue || ' '} size={isShelfLocationQr ? 96 : 156} level="M" />
                  </div>
                </div>
                <div className={isShelfLocationQr ? 'grid min-w-0 grid-cols-2 gap-1.5' : 'grid min-w-0 flex-1 grid-cols-1 gap-2 min-[390px]:grid-cols-3 sm:grid-cols-1'}>
                  <div className={isShelfLocationQr ? 'col-span-2' : 'min-[390px]:col-span-3 sm:col-span-1'}>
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
                            {template.name} · {Number(template.paperWidthMm.toFixed(2))}×{Number(template.paperHeightMm.toFixed(2))} мм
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
                    onClick={copyPayload}
                  >
                    {copied ? <Check className="mr-1 h-4 w-4 shrink-0" /> : <Copy className="mr-1 h-4 w-4 shrink-0" />}
                    <span className="truncate">{copied ? 'Готово' : 'Копия'}</span>
                  </Button>
                  {!isShelfLocationQr && <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-10 min-w-0 rounded-xl border-slate-200 bg-white px-2 font-['Inter'] text-[11px] font-semibold text-slate-700 shadow-sm"
                    onClick={() => downloadQrSvg(qrContainerRef.current, qrValue || 'qr-code')}
                  >
                    <Download className="mr-1 h-4 w-4 shrink-0" />
                    <span className="truncate">Скачать SVG</span>
                  </Button>}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-10 min-w-0 rounded-xl border-slate-200 bg-white px-2 font-['Inter'] text-[11px] font-semibold text-slate-700 shadow-sm"
                    onClick={printPayload}
                  >
                    <BrandIcon name="printer" className="mr-1 h-4 w-4 shrink-0" />
                    <span className="truncate">Печать</span>
                  </Button>
                </div>
              </div>
              {isShelfLocationQr ? (
                <details key={selectedItemId} className="rounded-lg border border-slate-200 px-2.5 py-1.5">
                  <summary className="cursor-pointer text-xs font-semibold text-slate-600">Скачивание и настройки печати</summary>
                  <QrPrintOptions container={qrContainerRef} title={selectedName || 'QR'} value={qrValue} printData={printData} template={selectedPrintTemplate} />
                  <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => downloadQrSvg(qrContainerRef.current, qrValue || 'qr-code')}>
                    <Download className="h-4 w-4" /> Скачать SVG
                  </Button>
                </details>
              ) : <p className="max-h-14 overflow-y-auto break-all rounded-xl bg-slate-50 px-3 py-2 font-mono text-[10px] leading-relaxed text-slate-500">
                {qrValue || 'Введите ID из 1С'}
              </p>}
            </div>

            {selectedObjectType !== 'item' && (!isShelfLocationQr || objectContents.length > 0) && (
              <ContentsPanel key={selectedItemId} className={isShelfLocationQr ? 'space-y-2 rounded-lg border border-slate-200 px-2.5 py-1.5' : 'space-y-3 rounded-2xl border border-white/70 bg-white/85 p-3 shadow-[0_14px_36px_rgba(15,23,42,0.06)] sm:p-4'}>
                <ContentsHeading className={isShelfLocationQr ? 'cursor-pointer text-xs font-semibold text-slate-700' : 'flex items-center justify-between gap-2'}>
                  {isShelfLocationQr ? `Что внутри · ${objectContents.length}` : <>
                    <div className="flex items-center gap-2 font-['Inter'] text-xs font-semibold text-slate-700">
                      <PackageOpen className="h-4 w-4 text-sky-700" />
                      Что внутри
                    </div>
                    <span className="rounded-full bg-slate-100 px-2 py-1 font-mono text-[10px] font-semibold text-slate-500">
                      {objectContents.length}
                    </span>
                  </>}
                </ContentsHeading>
                {objectContents.length > 0 ? (
                  <div className="max-h-44 space-y-2 overflow-y-auto pr-1">
                    {objectContents.map((content) => (
                      <div key={`${content.objectType}-${content.id}`} className="flex items-center gap-2 rounded-xl border border-slate-100 bg-slate-50 pr-3">
                        <button
                          type="button"
                          className="min-w-0 flex-1 rounded-xl px-3 py-2 text-left transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600"
                          onClick={() => selectItem(content.id, content.objectType, true)}
                          aria-label={`Открыть карточку: ${content.name}`}
                        >
                          <div className="truncate font-['Inter'] text-xs font-bold text-slate-900">{content.name}</div>
                          <div className="mt-0.5 truncate font-['Inter'] text-[10px] text-slate-500">{content.meta}</div>
                        </button>
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="h-9 w-9 shrink-0 rounded-xl border-slate-200 bg-white text-slate-600 shadow-sm hover:text-slate-950"
                          onClick={() => selectItem(content.id, content.objectType, true)}
                          title="Открыть QR-код"
                        >
                          <QrCode className="h-4 w-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-center font-['Inter'] text-xs text-slate-500">
                    Внутри пока ничего нет
                  </div>
                )}
              </ContentsPanel>
            )}

            {isShelfLocationQr && canEditWarehouse && (
              <Button type="button" variant="ghost" size="sm" aria-expanded={showLocationOneC} className="h-8 px-2 text-xs text-slate-600" onClick={() => setShowLocationOneC((visible) => !visible)}>
                {showLocationOneC ? 'Скрыть проверку 1С' : 'Проверить ID в 1С'}
              </Button>
            )}
            {(!isShelfLocationQr || showLocationOneC) && <div className="grid grid-cols-1 gap-2 min-[390px]:grid-cols-2">
              <Button
                type="button"
                variant="outline"
                onClick={handleClose}
                className="h-11 w-full rounded-xl border-slate-200 bg-white font-['Inter'] text-xs font-semibold text-slate-700 shadow-sm"
              >
                <X className="mr-1.5 h-4 w-4" />
                Закрыть
              </Button>
              <Button
                type="button"
                onClick={saveWarehouseStateNow}
                disabled={saving || !canEditWarehouse}
                className="h-11 w-full rounded-xl bg-slate-950 font-['Inter'] text-xs font-bold text-white shadow-sm hover:bg-slate-800"
              >
                <Save className="mr-1.5 h-4 w-4" />
                {saving ? 'Сохранение...' : 'Сохранить'}
              </Button>
            </div>}
            </div>
        )}
      </DialogContent>
      {selectedObjectType === 'item' && selectedObject && (
        <ObjectHistoryDialog open={historyOpen} onOpenChange={setHistoryOpen} objectType="item" objectId={selectedObject.id} objectName={selectedName || selectedObject.id} />
      )}
    </Dialog>
  );
};
