import { parseShelfLevelQrId, parseShelfSlotQrId } from './shelfAddress';
import { resolveLabel, useConfirmedLabels } from '@/store/warehouseLabels';
import { tierActive } from '@/store/shelfLevels';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { useNavigate } from 'react-router-dom';
import { readLocationQrUrl } from '@/lib/warehouseLocationQr';
import {
  useWarehouseStore,
  isShelfSlotInBounds,
  parseItemQrPayload,
  type WarehouseItem,
  type Shelf,
  type Pallet,
  type Box,
  type FloorZone,
  type QrEmbeddedItem,
  normalizePalletName,
} from '@/store/warehouseStore';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Package, ScanLine, MapPin, LogOut, ImagePlus } from 'lucide-react';
import { toast } from 'sonner';
import { useAuthStore } from '@/store/authStore';
import { putWarehouseState } from '@/hooks/useWarehouseSync';

/** Отдельный контейнер для `scanFile` - нельзя вызывать, пока на том же id идет камера */
const FILE_SCAN_HOST_ID = 'scan-qr-file-host';

type Phase = 'scan' | 'result';

function formatPalletPlace(
  shelfName: string,
  shelfLevel: number,
  position: number,
  palletName: string,
) {
  return `${shelfName} · ярус ${shelfLevel + 1} · ячейка ${position + 1} · ${palletName}`;
}

function palletLabel(pallet: Pallet, pallets: Pallet[]) {
  return normalizePalletName(pallet.name, pallets.findIndex((row) => row.id === pallet.id));
}

function itemLocationLabel(item: WarehouseItem, shelves: Shelf[], pallets: Pallet[]) {
  if (!item.palletId && !item.boxId && item.groundPosition) return 'Зона хранения · на полу';
  const pallet = pallets.find((p) => p.id === item.palletId);
  if (!pallet) return 'Не на складе';
  const shelf = shelves.find((s) => s.id === pallet.shelfId);
  const sn = shelf?.name ?? 'Стеллаж';
  return formatPalletPlace(sn, pallet.shelfLevel, pallet.position, palletLabel(pallet, pallets));
}

function boxLocationLabel(box: Box, shelves: Shelf[]) {
  if (!box.shelfId) return 'Зона хранения · на полу';
  const shelf = shelves.find((s) => s.id === box.shelfId);
  return `${shelf?.name ?? 'Стеллаж'} · ярус ${box.shelfLevel + 1} · ячейка ${box.position + 1}`;
}

function zoneLabel(zone: FloorZone) {
  return zone.name?.trim() || `Зона ${zone.id}`;
}

function normalizeScanName(value: string) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function getFloorZonePoints(zone: FloorZone): [number, number][] {
  if (Array.isArray(zone.points) && zone.points.length >= 3) {
    const points = zone.points
      .map((point) => [Number(point[0]), Number(point[1])] as [number, number])
      .filter(([x, z]) => Number.isFinite(x) && Number.isFinite(z));
    if (points.length >= 3) return points;
  }
  return [
    [zone.minX, zone.minZ],
    [zone.maxX, zone.minZ],
    [zone.maxX, zone.maxZ],
    [zone.minX, zone.maxZ],
  ];
}

function isPointInsideFloorZone(zone: FloorZone, x: number, z: number): boolean {
  if (x < zone.minX || x > zone.maxX || z < zone.minZ || z > zone.maxZ) return false;
  const points = getFloorZonePoints(zone);
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, zi] = points[i];
    const [xj, zj] = points[j];
    const onSegment =
      Math.abs((z - zi) * (xj - xi) - (x - xi) * (zj - zi)) < 1e-9 &&
      x >= Math.min(xi, xj) - 1e-9 &&
      x <= Math.max(xi, xj) + 1e-9 &&
      z >= Math.min(zi, zj) - 1e-9 &&
      z <= Math.max(zi, zj) + 1e-9;
    if (onSegment) return true;
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function isItemPhysicallyInsideZone(item: WarehouseItem, zone: FloorZone, shelves: Shelf[]) {
  if (item.shelfId) {
    const shelf = shelves.find((s) => s.id === item.shelfId);
    if (!shelf) return false;
    return isPointInsideFloorZone(zone, shelf.position[0], shelf.position[2]);
  }

  if (!item.palletId && !item.boxId && item.groundPosition) {
    return isPointInsideFloorZone(zone, item.groundPosition[0], item.groundPosition[1]);
  }

  return false;
}

function pickScannedItem(items: WarehouseItem[], scanId: string, activeZone: FloorZone | null, shelves: Shelf[]) {
  const exact = items.find((i) => i.id === scanId);
  if (exact) return exact;

  const scanName = normalizeScanName(scanId);
  const candidates = items.filter((i) => normalizeScanName(i.name) === scanName);
  if (candidates.length <= 1) return candidates[0] ?? null;

  if (activeZone) {
    const outsideTargetZone = candidates.find((i) => !isItemPhysicallyInsideZone(i, activeZone, shelves));
    if (outsideTargetZone) return outsideTargetZone;
  }

  return candidates.find((i) => !i.shelfId && !i.palletId && !i.boxId) ?? candidates[candidates.length - 1] ?? null;
}

type ScanTargetType = 'zone' | 'shelf' | 'shelfLevel' | 'shelfSlot' | 'pallet' | 'box';

interface ScanTarget {
  type: ScanTargetType;
  id: string;
  label: string;
  shelfLevel?: number;
  shelfSlot?: number;
}

function sameScanId(value: string | undefined, scanId: string) {
  return normalizeScanName(value || '') === normalizeScanName(scanId);
}

interface ScanQrModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const ScanQrModal = ({ open, onOpenChange }: ScanQrModalProps) => {
  const navigate = useNavigate();
  const token = useAuthStore((s) => s.token);
  const items = useWarehouseStore((s) => s.items);
  const boxes = useWarehouseStore((s) => s.boxes);
  const shelves = useWarehouseStore((s) => s.shelves);
  const pallets = useWarehouseStore((s) => s.pallets);
  const floorZones = useWarehouseStore((s) => s.floorZones);
  const moveItemToPallet = useWarehouseStore((s) => s.moveItemToPallet);
  const moveItemToBox = useWarehouseStore((s) => s.moveItemToBox);
  const moveItemToShelf = useWarehouseStore((s) => s.moveItemToShelf);
  const moveBoxToShelf = useWarehouseStore((s) => s.moveBoxToShelf);
  const movePalletToShelf = useWarehouseStore((s) => s.movePalletToShelf);
  const moveItemToFloorZone = useWarehouseStore((s) => s.moveItemToFloorZone);
  const movePalletToFloorZone = useWarehouseStore((s) => s.movePalletToFloorZone);
  const removeItem = useWarehouseStore((s) => s.removeItem);
  const selectItem = useWarehouseStore((s) => s.selectItem);
  const setNavigationTargetFromItem = useWarehouseStore((s) => s.setNavigationTargetFromItem);

  const [phase, setPhase] = useState<Phase>('scan');
  const [resolvedItemId, setResolvedItemId] = useState<string | null>(null);
  const [resolvedBoxId, setResolvedBoxId] = useState<string | null>(null);
  /** Данные из JSON QR, если товара еще нет в локальном списке - все равно показываем карточку */
  const [embeddedOnly, setEmbeddedOnly] = useState<QrEmbeddedItem | null>(null);
  const [manualRaw, setManualRaw] = useState('');
  const [cameraNote, setCameraNote] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [targetPalletId, setTargetPalletId] = useState<string>('');
  const [removeConfirmOpen, setRemoveConfirmOpen] = useState(false);
  const [activeTarget, setActiveTarget] = useState<ScanTarget | null>(null);
  const [queuedItemScans, setQueuedItemScans] = useState<string[]>([]);
  const [scanStatus, setScanStatus] = useState<string | null>(null);

  const scanHandledRef = useRef(false);
  const activeTargetRef = useRef<ScanTarget | null>(null);
  const queuedItemScansRef = useRef<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const readerIdRef = useRef(`scan-qr-reader-host-${Math.random().toString(36).slice(2, 10)}`);
  const readerId = readerIdRef.current;

  const updateActiveTarget = useCallback((target: ScanTarget | null) => {
    activeTargetRef.current = target;
    setActiveTarget(target);
  }, []);

  const updateQueuedItemScans = useCallback((next: string[] | ((current: string[]) => string[])) => {
    const value = typeof next === 'function' ? next(queuedItemScansRef.current) : next;
    queuedItemScansRef.current = value;
    setQueuedItemScans(value);
  }, []);

  const persistScanMovement = useCallback(async () => {
    if (!token) throw new Error('Сессия завершена. Войдите заново и повторите сканирование.');
    await putWarehouseState(token);
  }, [token]);

  const reset = useCallback(() => {
    scanHandledRef.current = false;
    setPhase('scan');
    setResolvedItemId(null);
    setResolvedBoxId(null);
    setEmbeddedOnly(null);
    setManualRaw('');
    setCameraNote(null);
    setCameraReady(false);
    setTargetPalletId('');
    setRemoveConfirmOpen(false);
    updateActiveTarget(null);
    updateQueuedItemScans([]);
    setScanStatus(null);
  }, [updateActiveTarget, updateQueuedItemScans]);

  const handleDialogOpenChange = (next: boolean) => {
    onOpenChange(next);
    if (!next) reset();
  };

  useEffect(() => {
    if (open) reset();
  }, [open, reset]);

  const resolvedItem = useMemo(
    () => (resolvedItemId ? items.find((i) => i.id === resolvedItemId) ?? null : null),
    [items, resolvedItemId],
  );
  const resolvedBox = useMemo(
    () => (resolvedBoxId ? boxes.find((b) => b.id === resolvedBoxId) ?? null : null),
    [boxes, resolvedBoxId],
  );
  const releaseScanner = useCallback(() => {
    window.setTimeout(() => {
      scanHandledRef.current = false;
    }, 450);
  }, []);

  const moveItemsToZone = useCallback(
    (itemIds: string[], zone: FloorZone) => {
      const uniqueIds = Array.from(new Set(itemIds));
      let moved = 0;
      for (const itemId of uniqueIds) {
        if (moveItemToFloorZone(itemId, zone.id)) moved += 1;
      }
      if (moved > 0) {
        setNavigationTargetFromItem(zone.id, 'zone');
      }
      return moved;
    },
    [moveItemToFloorZone, selectItem, setNavigationTargetFromItem],
  );

  const findScanTarget = useCallback(
    (scanId: string): ScanTarget | null => {
      const zone = floorZones.find((z) => z.id === scanId || sameScanId(z.name, scanId));
      if (zone) return { type: 'zone', id: zone.id, label: zoneLabel(zone) };

      const shelfLevelTarget = parseShelfLevelQrId(scanId);
      if (shelfLevelTarget) {
        const shelf = shelves.find((s) => s.id === shelfLevelTarget.shelfId);
        if (shelf && tierActive(shelf, shelfLevelTarget.level)) {
          return {
            type: 'shelfLevel',
            id: shelf.id,
            shelfLevel: Math.min(shelf.beamTiers - 1, shelfLevelTarget.level),
            label: `${shelf.name || shelf.id} · полка ${shelfLevelTarget.level + 1}`,
          };
        }
      }

      const shelfSlotTarget = parseShelfSlotQrId(scanId);
      if (shelfSlotTarget) {
        const shelf = shelves.find((s) => s.id === shelfSlotTarget.shelfId);
        if (shelf && isShelfSlotInBounds(shelf, shelfSlotTarget.level, shelfSlotTarget.slot)) {
          return {
            type: 'shelfSlot',
            id: shelf.id,
            shelfLevel: Math.min(shelf.beamTiers - 1, shelfSlotTarget.level),
            shelfSlot: Math.max(0, shelfSlotTarget.slot),
            label: `${shelf.name || shelf.id} · полка ${shelfSlotTarget.level + 1} · ячейка ${shelfSlotTarget.slot + 1}`,
          };
        }
      }

      const shelf = shelves.find((s) => s.id === scanId || sameScanId(s.name, scanId));
      if (shelf) return { type: 'shelf', id: shelf.id, label: shelf.name || shelf.id };

      const pallet = pallets.find((p) => p.id === scanId || sameScanId(p.name, scanId) || sameScanId(palletLabel(p, pallets), scanId));
      if (pallet) return { type: 'pallet', id: pallet.id, label: palletLabel(pallet, pallets) || pallet.id };

      const box = boxes.find((b) => b.id === scanId || sameScanId(b.name, scanId));
      if (box) return { type: 'box', id: box.id, label: box.name || box.id };

      return null;
    },
    [boxes, floorZones, pallets, shelves],
  );

  const moveItemsToTarget = useCallback(
    (itemIds: string[], target: ScanTarget) => {
      const uniqueIds = Array.from(new Set(itemIds));
      let moved = 0;
      for (const itemId of uniqueIds) {
        let ok = false;
        if (target.type === 'zone') ok = moveItemToFloorZone(itemId, target.id);
        else if (target.type === 'shelf') ok = moveItemToShelf(itemId, target.id);
        else if (target.type === 'shelfLevel') ok = moveItemToShelf(itemId, target.id, target.shelfLevel);
        else if (target.type === 'shelfSlot') ok = moveItemToShelf(itemId, target.id, target.shelfLevel, target.shelfSlot);
        else if (target.type === 'pallet') ok = moveItemToPallet(itemId, target.id);
        else if (target.type === 'box') ok = moveItemToBox(itemId, target.id);
        if (ok) moved += 1;
      }
      if (moved > 0) {
        setNavigationTargetFromItem(target.id, target.type === 'shelfLevel' || target.type === 'shelfSlot' ? 'shelf' : target.type);
      }
      return moved;
    },
    [moveItemToBox, moveItemToFloorZone, moveItemToPallet, moveItemToShelf, selectItem, setNavigationTargetFromItem],
  );

  const moveTargetObjectToTarget = useCallback(
    (source: ScanTarget, target: ScanTarget) => {
      if (source.id === target.id) return false;
      if (source.type === 'pallet' && target.type === 'zone') {
        const moved = movePalletToFloorZone(source.id, target.id);
        if (moved) setNavigationTargetFromItem(source.id, 'pallet');
        return moved;
      }
      if (source.type === 'pallet' && (target.type === 'shelf' || target.type === 'shelfLevel' || target.type === 'shelfSlot')) {
        const moved = movePalletToShelf(source.id, target.id, target.type === 'shelf' ? undefined : target.shelfLevel, target.type === 'shelfSlot' ? target.shelfSlot : undefined);
        if (moved) setNavigationTargetFromItem(source.id, 'pallet');
        return moved;
      }
      if ((source.type === 'shelf' || source.type === 'shelfLevel' || source.type === 'shelfSlot') && target.type === 'pallet') {
        const moved = movePalletToShelf(target.id, source.id, source.type === 'shelf' ? undefined : source.shelfLevel, source.type === 'shelfSlot' ? source.shelfSlot : undefined);
        if (moved) setNavigationTargetFromItem(target.id, 'pallet');
        return moved;
      }
      if (source.type === 'box' && (target.type === 'shelf' || target.type === 'shelfLevel' || target.type === 'shelfSlot')) {
        const moved = moveBoxToShelf(source.id, target.id, target.type === 'shelf' ? undefined : target.shelfLevel, target.type === 'shelfSlot' ? target.shelfSlot : undefined);
        if (moved) setNavigationTargetFromItem(source.id, 'box');
        return moved;
      }
      if ((source.type === 'shelf' || source.type === 'shelfLevel' || source.type === 'shelfSlot') && target.type === 'box') {
        const moved = moveBoxToShelf(target.id, source.id, source.type === 'shelf' ? undefined : source.shelfLevel, source.type === 'shelfSlot' ? source.shelfSlot : undefined);
        if (moved) setNavigationTargetFromItem(target.id, 'box');
        return moved;
      }
      return false;
    },
    [moveBoxToShelf, movePalletToFloorZone, movePalletToShelf, setNavigationTargetFromItem],
  );

  const applyDecoded = useCallback(
    async (text: string) => {
      const locationQr = readLocationQrUrl(text);
      if (locationQr) {
        onOpenChange(false);
        navigate('/app?' + new URLSearchParams({ locationQr }));
        return;
      }
      let boxCode = text.trim();
      try {
        const url = new URL(boxCode, window.location.origin);
        if (url.pathname.startsWith('/public/item/')) {
          boxCode = decodeURIComponent(url.pathname.slice('/public/item/'.length));
        }
      } catch {
        // Let the existing scanner handle malformed or legacy codes.
      }
      if (/^warehouse-object:[1-9]\d*:(box|item):.+$/.test(boxCode)) {
        onOpenChange(false);
        navigate('/public/item/' + encodeURIComponent(boxCode));
        return;
      }

      const parsed = parseItemQrPayload(text);
      if (parsed === null) {
        const raw = text.trim();
        const preview = raw.slice(0, 140).replace(/\s+/g, ' ');
        toast.error(
          preview.length > 0
            ? `Код считан, но это не формат склада. Начало: «${preview}${raw.length > 140 ? '...' : ''}»`
            : 'Пустая строка со сканера. Наведите на QR или штрихкод крупнее.',
        );
        releaseScanner();
        return;
      }
      if (parsed.kind === 'draft') {
        toast.error('Это черновик. Сначала закрепите товар на складе.');
        releaseScanner();
        return;
      }

      const companyId = useAuthStore.getState().user?.companyId;
      if (parsed.id.startsWith('warehouse-object:')) {
        const match = /^warehouse-object:([1-9]\d*):(item|box|zone):(.+)$/.exec(parsed.id);
        const rows = match?.[2] === 'item' ? items : match?.[2] === 'box' ? boxes : floorZones;
        if (!match || Number(match[1]) !== companyId || !rows.some(row => row.id === match[3])) {
          toast.error('Объект не найден на этом складе');
          releaseScanner();
          return;
        }
        parsed.id = match[3];
      }
      const resolved = resolveLabel(useConfirmedLabels.getState(), companyId, parsed.id);
      const foundTarget = resolved ? findScanTarget(resolved) : null;
      if (!foundTarget && /^(warehouse-(location|label)|shelf-(level|slot)):/.test(parsed.id)) {
        toast.error('Этот адрес недоступен или относится к другому складу');
        releaseScanner();
        return;
      }
      if (foundTarget) {
        const currentTarget = activeTargetRef.current;
        const queuedScans = queuedItemScansRef.current;
        if (currentTarget?.type === 'zone' && foundTarget.type === 'pallet' && movePalletToFloorZone(foundTarget.id, currentTarget.id)) {
          const status = `Палета «${foundTarget.label}» перенесена в «${currentTarget.label}»`;
          try {
            await persistScanMovement();
          } catch (error) {
            const message = error instanceof Error ? error.message : 'Не удалось сохранить движение на сервере';
            setScanStatus(message);
            toast.error(message);
            releaseScanner();
            return;
          }
          setScanStatus(status);
          toast.success(status);
          setNavigationTargetFromItem(foundTarget.id, 'pallet');
          setPhase('scan');
          releaseScanner();
          return;
        }
        setEmbeddedOnly(null);
        setResolvedItemId(null);
        setResolvedBoxId(null);
        setNavigationTargetFromItem(foundTarget.id, foundTarget.type === 'shelfLevel' || foundTarget.type === 'shelfSlot' ? 'shelf' : foundTarget.type);
        setPhase('scan');
        if (queuedScans.length > 0) {
          const resolvedIds = queuedScans
            .map((scanId) => pickScannedItem(items, scanId, null, shelves)?.id)
            .filter((id): id is string => Boolean(id));
          const moved = moveItemsToTarget(resolvedIds, foundTarget);
          updateQueuedItemScans([]);
          updateActiveTarget(foundTarget);
          if (moved > 0) {
            try {
              await persistScanMovement();
            } catch (error) {
              const message = error instanceof Error ? error.message : 'Не удалось сохранить движение на сервере';
              setScanStatus(message);
              toast.error(message);
              releaseScanner();
              return;
            }
          }
          const status = moved > 0
            ? `Перенесено в «${foundTarget.label}»: ${moved}`
            : `Не удалось переместить в «${foundTarget.label}»: место занято или объект не помещается`;
          setScanStatus(status);
          if (moved > 0) toast.success(status);
          else toast.error(status);
          releaseScanner();
          return;
        }
        if (currentTarget && moveTargetObjectToTarget(currentTarget, foundTarget)) {
          const status = `Перенесено в «${foundTarget.label}»: ${currentTarget.label}`;
          try {
            await persistScanMovement();
          } catch (error) {
            const message = error instanceof Error ? error.message : 'Не удалось сохранить движение на сервере';
            setScanStatus(message);
            toast.error(message);
            releaseScanner();
            return;
          }
          updateActiveTarget(foundTarget);
          setScanStatus(status);
          toast.success(status);
          releaseScanner();
          return;
        }
        updateActiveTarget(foundTarget);
        const status = currentTarget && currentTarget.id !== foundTarget.id
          ? `Нельзя перенести «${currentTarget.label}» в «${foundTarget.label}». «${foundTarget.label}» выбрано новой целью.`
          : `Активная цель: ${foundTarget.label}. Отсканируйте товар, коробку или палету.`;
        setScanStatus(status);
        if (currentTarget && currentTarget.id !== foundTarget.id) toast.info(status);
        else toast.success(status);
        releaseScanner();
        return;
      }

      const foundZone = floorZones.find((z) => z.id === parsed.id || z.name === parsed.id);
      if (foundZone) {
        const zoneTarget: ScanTarget = { type: 'zone', id: foundZone.id, label: zoneLabel(foundZone) };
        updateActiveTarget(zoneTarget);
        setEmbeddedOnly(null);
        setResolvedItemId(null);
        setResolvedBoxId(null);
        setNavigationTargetFromItem(foundZone.id, 'zone');
        setPhase('scan');
        const currentQueue = queuedItemScansRef.current;
        if (currentQueue.length === 0) {
          const status = `Активная зона: ${zoneLabel(foundZone)}. Следующие товары будут переноситься сюда.`;
          setScanStatus(status);
          toast.success(status);
        } else {
          const resolvedIds = currentQueue
            .map((scanId) => pickScannedItem(items, scanId, foundZone, shelves)?.id)
            .filter((id): id is string => Boolean(id));
          const moved = moveItemsToZone(resolvedIds, foundZone);
          if (moved > 0) {
            try {
              await persistScanMovement();
            } catch (error) {
              const message = error instanceof Error ? error.message : 'Не удалось сохранить движение на сервере';
              setScanStatus(message);
              toast.error(message);
              releaseScanner();
              return;
            }
          }
          const status =
            moved > 0
              ? `Перенесено в зону «${zoneLabel(foundZone)}»: ${moved}`
              : `Зона выбрана: ${zoneLabel(foundZone)}`;
          setScanStatus(status);
          if (moved > 0) toast.success(status);
          else toast.error(status);
          updateQueuedItemScans([]);
        }
        releaseScanner();
        return;
      }

      const found = pickScannedItem(items, parsed.id, null, shelves);
      if (found) {
        const currentTarget = activeTargetRef.current;
        if (currentTarget) {
          const moved = moveItemsToTarget([found.id], currentTarget);
          if (moved > 0) {
            try {
              await persistScanMovement();
            } catch (error) {
              const message = error instanceof Error ? error.message : 'Не удалось сохранить движение на сервере';
              setScanStatus(message);
              toast.error(message);
              releaseScanner();
              return;
            }
            const status = `Товар «${found.name || found.id}» перенесен в «${currentTarget.label}»`;
            setScanStatus(status);
            toast.success(status);
            setPhase('scan');
            releaseScanner();
            return;
          }
        }

        updateQueuedItemScans((current) => (current.includes(found.id) ? current : [...current, found.id]));
        const queueStatus = currentTarget
          ? `Не удалось поместить «${found.name || found.id}» в «${currentTarget.label}»: место занято или объект не помещается. Отсканируйте другую цель.`
          : `Товар добавлен в очередь: ${found.name || found.id}. Отсканируйте коробку, палету, полку, ячейку или зону.`;
        setScanStatus(queueStatus);
        setEmbeddedOnly(null);
        setResolvedItemId(null);
        setResolvedBoxId(null);
        setPhase('scan');
        if (currentTarget) toast.error(queueStatus);
        else toast.success('Товар добавлен в очередь');
        releaseScanner();
        return;
      }

      const foundBox = boxes.find((b) => b.id === parsed.id || b.name === parsed.id);
      if (foundBox) {
        setEmbeddedOnly(null);
        setResolvedItemId(null);
        setResolvedBoxId(foundBox.id);
        setNavigationTargetFromItem(foundBox.id, 'box');
        setPhase('result');
        toast.success('Коробка найдена');
        releaseScanner();
        return;
      }

      setResolvedItemId(null);
      setResolvedBoxId(null);
      setEmbeddedOnly(parsed.embedded);
      setNavigationTargetFromItem(null);
      selectItem(null);
      setPhase('result');
      toast.info('Данные из QR считаны, но объект не найден в текущем складе', { duration: 4500 });
      releaseScanner();
    },
    [boxes, findScanTarget, floorZones, items, moveItemsToTarget, moveItemsToZone, movePalletToFloorZone, moveTargetObjectToTarget, navigate, onOpenChange, persistScanMovement, releaseScanner, selectItem, setNavigationTargetFromItem, shelves, updateActiveTarget, updateQueuedItemScans],
  );
  const applyDecodedFromImage = useCallback(
    async (file: File) => {
      const h = new Html5Qrcode(FILE_SCAN_HOST_ID, {
        verbose: false,
        useBarCodeDetectorIfSupported: false,
      });
      try {
        const text = await h.scanFile(file, false);
        applyDecoded(text);
      } catch {
        toast.error('Не удалось прочитать QR с фото. Снимите крупнее, без бликов, или вставьте текст вручную.');
      } finally {
        try {
          h.clear();
        } catch {
          /* ignore */
        }
      }
    },
    [applyDecoded],
  );

  const handleQrImagePick = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        toast.error('Выберите файл изображения');
        return;
      }
      void applyDecodedFromImage(file);
    },
    [applyDecodedFromImage],
  );

  useEffect(() => {
    if (!open || phase !== 'scan') return;

    scanHandledRef.current = false;
    setCameraNote(null);
    setCameraReady(false);
    let cancelled = false;
    let startTimer: ReturnType<typeof setTimeout> | null = null;
    let cam: Html5Qrcode | null = null;
    let startAttempts = 0;

    /**
     * Без qrbox - сканирование всего кадра (устойчиво на узких/низких потоках камеры).
     * Рамка с qrbox легко дает min>max и min размер <50px -> библиотека падает или не декодит.
     */
    const scanConfig = {
      fps: 10,
      disableFlip: false,
    };

    const onDecoded = (decodedText: string) => {
      if (cancelled || scanHandledRef.current) return;
      scanHandledRef.current = true;
      applyDecoded(decodedText);
    };

    const startScanner = async () => {
      if (cancelled) return;
      const host = document.getElementById(readerId);
      if (!host) {
        if (startAttempts < 60) {
          startAttempts += 1;
          startTimer = setTimeout(() => void startScanner(), 50);
        } else if (!cancelled) {
          setCameraNote('Не удалось инициализировать сканер. Закройте окно и откройте снова.');
        }
        return;
      }

      void host.offsetWidth;
      await new Promise((r) => setTimeout(r, 120));

      cam = new Html5Qrcode(readerId, {
        verbose: false,
        useBarCodeDetectorIfSupported: false,
      });

      const tryStart = async (cameraIdOrConfig: string | MediaTrackConstraints) => {
        await cam!.start(cameraIdOrConfig, scanConfig, onDecoded, () => {});
      };

      const attempts: Array<string | MediaTrackConstraints> = [
        { facingMode: 'environment' },
        { facingMode: 'user' },
      ];

      let lastErr: unknown = null;
      for (const cfg of attempts) {
        if (cancelled) return;
        try {
          await tryStart(cfg);
          if (!cancelled) setCameraReady(true);
          return;
        } catch (e) {
          lastErr = e;
          try {
            cam.clear();
          } catch {
            /* ignore */
          }
        }
      }

      if (cancelled) return;
      try {
        const devices = await Html5Qrcode.getCameras();
        if (devices.length > 0) {
          await tryStart(devices[0].id);
          if (!cancelled) setCameraReady(true);
          return;
        }
      } catch (e) {
        lastErr = e;
        try {
          cam.clear();
        } catch {
          /* ignore */
        }
      }

      if (!cancelled) {
        const hint =
          typeof window !== 'undefined' && !window.isSecureContext
            ? ' Откройте сайт по HTTPS (или localhost) - иначе браузер блокирует камеру.'
            : '';
        const detail =
          lastErr instanceof Error
            ? lastErr.message
            : lastErr !== undefined && lastErr !== null
              ? String(lastErr)
              : '';
        setCameraNote(
          `Камера не запустилась.${hint}${detail ? ` (${detail.slice(0, 140)})` : ''} Разрешите доступ к камере в настройках браузера, вставьте JSON вручную, USB-сканер в поле ниже или загрузите фото QR.`,
        );
      }
    };

    void startScanner();

    return () => {
      cancelled = true;
      setCameraReady(false);
      if (startTimer) clearTimeout(startTimer);
      if (!cam) return;
      (async () => {
        try {
          await cam?.stop();
        } catch {
          /* ignore */
        }
        try {
          await cam?.clear();
        } catch {
          /* ignore */
        }
      })();
    };
  }, [open, phase, applyDecoded, readerId]);

  const palletOptions = useMemo(() => {
    return pallets
      .map((p) => {
        const shelf = shelves.find((s) => s.id === p.shelfId);
        if (!shelf) return null;
        const value = p.id;
        const label = formatPalletPlace(shelf.name, p.shelfLevel, p.position, palletLabel(p, pallets));
        return { value, label };
      })
      .filter((x): x is { value: string; label: string } => x !== null)
      .sort((a, b) => a.label.localeCompare(b.label, 'ru'));
  }, [pallets, shelves]);

  const handleManualApply = () => {
    const raw = manualRaw.trim();
    if (!raw) {
      void applyDecoded(raw);
      return;
    }
    const parsed = parseItemQrPayload(raw);
    void applyDecoded(raw);
    if (parsed !== null && parsed.kind !== 'draft') {
      setManualRaw('');
    }
  };

  const handlePlace = () => {
    if (!resolvedItemId || !targetPalletId) {
      toast.error('Выберите палету / ячейку');
      return;
    }
    const ok = moveItemToPallet(resolvedItemId, targetPalletId);
    if (!ok) {
      toast.error('Не удалось разместить: целевая палета заполнена или не найдена');
      return;
    }
    toast.success('Товар перемещен');
    onOpenChange(false);
  };

  const handleRemove = () => {
    if (!resolvedItemId) return;
    removeItem(resolvedItemId);
    toast.success('Товар убран со склада');
    setRemoveConfirmOpen(false);
    onOpenChange(false);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={handleDialogOpenChange}>
        <DialogContent className="h-[100dvh] w-screen max-w-none overflow-y-auto overflow-x-hidden rounded-none border-0 bg-card/95 p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] backdrop-blur-lg sm:bottom-auto sm:left-[50%] sm:h-auto sm:w-full sm:max-w-lg sm:-translate-x-1/2 sm:rounded-2xl sm:border sm:border-primary/20 sm:p-6 sm:max-h-[90vh] sm:overflow-y-auto">
          <DialogHeader className="space-y-2">
            <DialogTitle className="flex items-center gap-2 text-xl font-mono">
              <ScanLine className="w-5 h-5 text-primary" />
              Сканировать QR
            </DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground">
              {phase === 'scan'
                ? 'Камера, фото или USB-сканер. Наведите QR целиком в рамку.'
                : 'Карточка товара, его место и быстрые действия.'}
            </DialogDescription>
          </DialogHeader>

          {phase === 'scan' && (
            <div className="flex min-h-[calc(100dvh-8rem)] flex-col gap-4 sm:min-h-0">
              <div
                id={FILE_SCAN_HOST_ID}
                className="fixed left-0 top-0 h-px w-px overflow-hidden opacity-0 pointer-events-none"
                aria-hidden
              />
              {(activeTarget || queuedItemScans.length > 0 || scanStatus) && (
                <div className="space-y-2 rounded-2xl border border-primary/20 bg-primary/5 p-3">
                  <div className="grid gap-2 text-xs font-mono text-muted-foreground sm:grid-cols-2">
                    <div>
                      <span className="block text-[10px] uppercase tracking-wide text-muted-foreground">Активная зона</span>
                      <span className="font-semibold text-foreground">{activeTarget ? activeTarget.label : 'не выбрана'}</span>
                    </div>
                    <div>
                      <span className="block text-[10px] uppercase tracking-wide text-muted-foreground">Очередь товаров</span>
                      <span className="font-semibold text-foreground">{queuedItemScans.length}</span>
                    </div>
                  </div>
                  {scanStatus && <p className="text-xs font-mono text-primary">{scanStatus}</p>}
                  <div className="flex flex-wrap gap-2">
                    {activeTarget && (
                      <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={() => updateActiveTarget(null)}>
                        Сбросить зону
                      </Button>
                    )}
                    {queuedItemScans.length > 0 && (
                      <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={() => updateQueuedItemScans([])}>
                        Очистить очередь
                      </Button>
                    )}
                  </div>
                </div>
              )}
              <div
                id={readerId}
                className="w-full flex-1 min-h-[56svh] rounded-2xl border border-border bg-black/40 overflow-hidden sm:min-h-[min(55vh,320px)] sm:flex-none"
              />
              <div className="grid gap-2 min-[390px]:grid-cols-2">
                <Button type="button" variant="outline" className="h-11 w-full font-mono text-xs sm:h-10" onClick={() => fileInputRef.current?.click()}>
                  <ImagePlus className="mr-2 h-4 w-4" />
                  Фото QR
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="h-11 w-full font-mono text-xs sm:h-10"
                  onClick={handleManualApply}
                >
                  Распознать текст
                </Button>
              </div>
              {cameraReady && !cameraNote && (
                <p className="rounded-2xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700 font-mono leading-snug">
                  Камера запущена. Наведите QR в центр экрана.
                </p>
              )}
              {cameraNote && (
                <p className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700 font-mono leading-snug">
                  {cameraNote}
                </p>
              )}
              <div className="space-y-2 rounded-2xl border border-border bg-background/80 p-3">
                <Label htmlFor="scan-manual" className="text-xs font-mono">
                  Вручную / сканер в это поле
                </Label>
                <Textarea
                  id="scan-manual"
                  value={manualRaw}
                  onChange={(e) => setManualRaw(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleManualApply();
                    }
                  }}
                  className="min-h-[96px] font-mono text-sm"
                  placeholder="Вставьте ссылку или данные QR-кода"
                />
                <div className="flex flex-wrap gap-2 sm:hidden">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleQrImagePick}
                  />
                </div>
              </div>
            </div>
          )}

          {phase === 'result' && resolvedBox && (
            <div className="space-y-4">
              <Card className="overflow-hidden border-primary/25 bg-card shadow-md">
                <CardHeader className="pb-3">
                  <div className="flex items-start gap-3">
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-primary/20 bg-primary/10">
                      <Package className="h-7 w-7 text-primary" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <CardTitle className="font-mono text-lg leading-tight tracking-tight">
                        {resolvedBox.name}
                      </CardTitle>
                      <CardDescription className="break-all font-mono text-[11px]">
                        id: {resolvedBox.id}
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3 pt-0">
                  <p className="flex items-start gap-2 text-xs text-muted-foreground">
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary/80" />
                    <span className="leading-snug">{boxLocationLabel(resolvedBox, shelves)}</span>
                  </p>
                  <div className="grid grid-cols-1 gap-2 rounded-md border border-border/60 bg-background/60 p-2 min-[390px]:grid-cols-3">
                    <div className="text-center">
                      <p className="font-mono text-[10px] text-muted-foreground">Шир., мм</p>
                      <p className="font-mono text-sm font-medium">{Math.round(resolvedBox.sizeW * 1000)}</p>
                    </div>
                    <div className="text-center">
                      <p className="font-mono text-[10px] text-muted-foreground">Глуб., мм</p>
                      <p className="font-mono text-sm font-medium">{Math.round(resolvedBox.sizeD * 1000)}</p>
                    </div>
                    <div className="text-center">
                      <p className="font-mono text-[10px] text-muted-foreground">Выс., мм</p>
                      <p className="font-mono text-sm font-medium">{Math.round(resolvedBox.sizeH * 1000)}</p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Button variant="outline" className="w-full font-mono text-xs" onClick={() => handleDialogOpenChange(false)}>
                Закрыть
              </Button>
            </div>
          )}

          {phase === 'result' && embeddedOnly && !resolvedItem && !resolvedBox && (
            <div className="space-y-4">
              <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-100 font-mono leading-snug">
                Товара с таким id нет в загруженном списке склада - ниже данные из отсканированного QR.
                Обновите страницу или дождитесь синхронизации, чтобы появились действия «на палету».
              </div>
              <Card className="overflow-hidden border-primary/25 bg-card shadow-md">
                <CardHeader className="pb-3">
                  <div className="flex items-start gap-3">
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-primary/20 bg-primary/10">
                      <Package className="h-7 w-7 text-primary" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <CardTitle className="font-mono text-lg leading-tight tracking-tight">
                        {embeddedOnly.name}
                      </CardTitle>
                      <CardDescription className="font-mono text-[11px] break-all">
                        id: {embeddedOnly.id}
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3 pt-0">
                  <p className="text-xs text-muted-foreground flex items-start gap-2">
                    <MapPin className="w-4 h-4 shrink-0 mt-0.5 text-muted-foreground/80" />
                    <span className="leading-snug">Место на складе: нет в текущих данных</span>
                  </p>
                  {embeddedOnly.description?.trim() ? (
                    <div className="rounded-md border border-border/80 bg-muted/30 px-3 py-2">
                      <p className="text-[10px] font-mono uppercase tracking-wide text-muted-foreground mb-1">
                        Описание
                      </p>
                      <p className="text-sm text-foreground whitespace-pre-wrap leading-relaxed">
                        {embeddedOnly.description}
                      </p>
                    </div>
                  ) : null}
                  <div className="grid grid-cols-1 gap-2 rounded-md border border-border/60 bg-background/60 p-2 min-[390px]:grid-cols-3">
                    <div className="text-center">
                      <p className="text-[10px] font-mono text-muted-foreground">Шир., мм</p>
                      <p className="font-mono text-sm font-medium">{embeddedOnly.widthMm}</p>
                    </div>
                    <div className="text-center">
                      <p className="text-[10px] font-mono text-muted-foreground">Глуб., мм</p>
                      <p className="font-mono text-sm font-medium">{embeddedOnly.depthMm}</p>
                    </div>
                    <div className="text-center">
                      <p className="text-[10px] font-mono text-muted-foreground">Выс., мм</p>
                      <p className="font-mono text-sm font-medium">{embeddedOnly.heightMm}</p>
                    </div>
                  </div>
                  {embeddedOnly.weightKg > 0 && (
                    <p className="text-xs font-mono text-muted-foreground">
                      Вес: <span className="text-foreground">{embeddedOnly.weightKg}</span> кг
                    </p>
                  )}
                </CardContent>
              </Card>
              <Button type="button" variant="ghost" size="sm" className="w-full h-11 font-mono" onClick={reset}>
                Новое сканирование
              </Button>
            </div>
          )}

          {phase === 'result' && resolvedItem && (
            <div className="space-y-4">
              <Card className="overflow-hidden border-primary/25 bg-card shadow-md">
                <CardHeader className="pb-3">
                  <div className="flex items-start gap-3">
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-primary/20 bg-primary/10">
                      <Package className="h-7 w-7 text-primary" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <CardTitle className="font-mono text-lg leading-tight tracking-tight">
                        {resolvedItem.name}
                      </CardTitle>
                      <CardDescription className="font-mono text-[11px] break-all">
                        id: {resolvedItem.id}
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3 pt-0">
                  <p className="text-xs text-muted-foreground flex items-start gap-2">
                    <MapPin className="w-4 h-4 shrink-0 mt-0.5 text-primary/80" />
                    <span className="leading-snug">{itemLocationLabel(resolvedItem, shelves, pallets)}</span>
                  </p>
                  {resolvedItem.description?.trim() ? (
                    <div className="rounded-md border border-border/80 bg-muted/30 px-3 py-2">
                      <p className="text-[10px] font-mono uppercase tracking-wide text-muted-foreground mb-1">
                        Описание
                      </p>
                      <p className="text-sm text-foreground whitespace-pre-wrap leading-relaxed">
                        {resolvedItem.description}
                      </p>
                    </div>
                  ) : null}
                  <div className="grid grid-cols-1 gap-2 rounded-md border border-border/60 bg-background/60 p-2 min-[390px]:grid-cols-3">
                    <div className="text-center">
                      <p className="text-[10px] font-mono text-muted-foreground">Шир., мм</p>
                      <p className="font-mono text-sm font-medium">{Math.round(resolvedItem.sizeW * 1000)}</p>
                    </div>
                    <div className="text-center">
                      <p className="text-[10px] font-mono text-muted-foreground">Глуб., мм</p>
                      <p className="font-mono text-sm font-medium">{Math.round(resolvedItem.sizeD * 1000)}</p>
                    </div>
                    <div className="text-center">
                      <p className="text-[10px] font-mono text-muted-foreground">Выс., мм</p>
                      <p className="font-mono text-sm font-medium">{Math.round(resolvedItem.sizeH * 1000)}</p>
                    </div>
                  </div>
                  {(resolvedItem.weightKg ?? 0) > 0 && (
                    <p className="text-xs font-mono text-muted-foreground">
                      Вес: <span className="text-foreground">{resolvedItem.weightKg}</span> кг
                    </p>
                  )}
                </CardContent>
              </Card>

              <div className="space-y-2">
                <Label className="text-xs font-mono">Поставить на место (выберите палету)</Label>
                <Select value={targetPalletId} onValueChange={setTargetPalletId}>
                  <SelectTrigger className="font-mono text-xs">
                    <SelectValue placeholder="Куда поставить..." />
                  </SelectTrigger>
                  <SelectContent>
                    {palletOptions.map((o) => (
                      <SelectItem key={o.value} value={o.value} className="font-mono text-xs">
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button type="button" size="sm" className="w-full h-11 font-mono gap-2" onClick={handlePlace}>
                  <Package className="w-4 h-4" />
                  Поставить на выбранное место
                </Button>
              </div>

              <Button
                type="button"
                variant="outline"
                className="w-full h-11 font-mono gap-2 border-destructive/40 text-destructive hover:bg-destructive/10"
                onClick={() => setRemoveConfirmOpen(true)}
              >
                <LogOut className="w-4 h-4" />
                Забрать со склада
              </Button>

              <Button type="button" variant="ghost" size="sm" className="w-full h-11 font-mono" onClick={reset}>
                Новое сканирование
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={removeConfirmOpen} onOpenChange={setRemoveConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="font-mono">Забрать товар?</AlertDialogTitle>
            <AlertDialogDescription>
              «{resolvedItem?.name ?? 'Товар'}» будет удален со склада. Действие синхронизируется с сервером.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="font-mono">Отмена</AlertDialogCancel>
            <AlertDialogAction className="font-mono bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={handleRemove}>
              Убрать
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};
