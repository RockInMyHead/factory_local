import { WarehouseHeader } from '@/components/warehouse/WarehouseHeader';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Check,
  Package,
  PackageCheck,
  ScanLine,
  Trash2,
  Warehouse,
  X,
  ImagePlus,
  Loader2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Html5Qrcode } from 'html5-qrcode';
import { useWarehouseStore, parseItemQrPayload } from '@/store/warehouseStore';
import { useAuthStore } from '@/store/authStore';
import { useWarehouseSync } from '@/hooks/useWarehouseSync';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

const FILE_SCAN_HOST_ID = 'receiving-file-scan-host';

interface ScannedItem {
  id: string;
  name: string;
  qrRaw: string;
  timestamp: number;
}

export default function Receiving() {
  const navigate = useNavigate();
  const token = useAuthStore((s) => s.token);
  const items = useWarehouseStore((s) => s.items);
  const floorZones = useWarehouseStore((s) => s.floorZones);
  const addGroundItem = useWarehouseStore((s) => s.addGroundItem);
  const updateItemFields = useWarehouseStore((s) => s.updateItemFields);

  useWarehouseSync(token);

  const [scannedItems, setScannedItems] = useState<ScannedItem[]>([]);
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const [phase, setPhase] = useState<'scan' | 'confirm'>('scan');
  const [manualRaw, setManualRaw] = useState('');
  const [cameraNote, setCameraNote] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [committing, setCommitting] = useState(false);

  const scanHandledRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const readerIdRef = useRef(`receiving-reader-${Math.random().toString(36).slice(2, 10)}`);
  const readerId = readerIdRef.current;

  const storageZones = useMemo(
    () => floorZones.filter((z) => z.kind === 'storage').sort((a, b) => (a.name || '').localeCompare(b.name || '')),
    [floorZones],
  );

  const handleDecoded = useCallback((text: string) => {
    if (scanHandledRef.current) return;
    scanHandledRef.current = true;

    const parsed = parseItemQrPayload(text);
    if (!parsed || parsed.kind === 'draft') {
      toast.error('Не удалось распознать QR-код товара');
      setTimeout(() => { scanHandledRef.current = false; }, 400);
      return;
    }

    const existing = items.find((i) => i.id === parsed.id);
    const itemName = existing?.name || parsed.embedded.name || parsed.id;
    const itemId = parsed.id;

    setScannedItems((prev) => {
      if (prev.some((s) => s.id === itemId)) {
        toast.info(`Товар "${itemName}" уже отсканирован`);
        return prev;
      }
      toast.success(`Товар "${itemName}" добавлен в список`);
      return [...prev, { id: itemId, name: itemName, qrRaw: text, timestamp: Date.now() }];
    });

    setTimeout(() => { scanHandledRef.current = false; }, 500);
  }, [items]);

  const applyDecodedFromImage = useCallback(async (file: File) => {
    const h = new Html5Qrcode(FILE_SCAN_HOST_ID, {
      verbose: false,
      useBarCodeDetectorIfSupported: false,
    });
    try {
      const text = await h.scanFile(file, false);
      handleDecoded(text);
    } catch {
      toast.error('Не удалось прочитать QR с фото');
    } finally {
      try { h.clear(); } catch { /* ignore */ }
    }
  }, [handleDecoded]);

  const handleQrImagePick = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Выберите файл изображения');
      return;
    }
    void applyDecodedFromImage(file);
  }, [applyDecodedFromImage]);

  const handleManualApply = useCallback(() => {
    const text = manualRaw.trim();
    if (!text) {
      toast.error('Вставьте данные из QR или отсканируйте');
      return;
    }
    handleDecoded(text);
    setManualRaw('');
  }, [manualRaw, handleDecoded]);

  useEffect(() => {
    if (phase !== 'scan') return;
    scanHandledRef.current = false;
    setCameraNote(null);
    setCameraReady(false);
    let cancelled = false;
    let startTimer: ReturnType<typeof setTimeout> | null = null;
    let cam: Html5Qrcode | null = null;
    let startAttempts = 0;

    const scanConfig = { fps: 10, disableFlip: false };
    const onDecoded = (decodedText: string) => {
      if (cancelled || scanHandledRef.current) return;
      scanHandledRef.current = true;
      handleDecoded(decodedText);
    };

    const startScanner = async () => {
      if (cancelled) return;
      const host = document.getElementById(readerId);
      if (!host) {
        if (startAttempts < 60) {
          startAttempts += 1;
          startTimer = setTimeout(() => void startScanner(), 50);
        } else if (!cancelled) {
          setCameraNote('Не удалось инициализировать сканер. Обновите страницу.');
        }
        return;
      }
      void host.offsetWidth;
      await new Promise((r) => setTimeout(r, 120));

      cam = new Html5Qrcode(readerId, { verbose: false, useBarCodeDetectorIfSupported: false });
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
          try { cam.clear(); } catch { /* ignore */ }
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
        try { cam.clear(); } catch { /* ignore */ }
      }
      if (!cancelled) {
        const hint = typeof window !== 'undefined' && !window.isSecureContext
          ? ' Откройте сайт по HTTPS — иначе браузер блокирует камеру.' : '';
        const detail = lastErr instanceof Error ? lastErr.message : lastErr ? String(lastErr) : '';
        setCameraNote(`Камера не запустилась.${hint} Вставьте данные QR вручную, используйте USB-сканер или загрузите фото.`);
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
          // Scanner may already be stopped while React is cleaning up.
        }
        try {
          await cam?.clear();
        } catch {
          // Clearing is best-effort during unmount.
        }
      })();
    };
  }, [phase, handleDecoded, readerId]);

  const removeScanned = useCallback((id: string) => {
    setScannedItems((prev) => prev.filter((s) => s.id !== id));
  }, []);

  const clearAll = useCallback(() => {
    setScannedItems([]);
    setSelectedZoneId(null);
    setPhase('scan');
  }, []);

  const selectedZone = useMemo(
    () => storageZones.find((z) => z.id === selectedZoneId) || null,
    [storageZones, selectedZoneId],
  );

  const commitReceiving = useCallback(async () => {
    if (!selectedZoneId) {
      toast.error('Выберите зону хранения');
      return;
    }
    if (scannedItems.length === 0) {
      toast.error('Нет товаров для приёмки');
      return;
    }
    setCommitting(true);
    try {
      const zone = storageZones.find((z) => z.id === selectedZoneId);
      if (!zone) throw new Error('Зона не найдена');

      const centerX = (zone.minX + zone.maxX) / 2;
      const centerZ = (zone.minZ + zone.maxZ) / 2;
      const zoneW = zone.maxX - zone.minX;
      const zoneD = zone.maxZ - zone.minZ;

      const cols = Math.max(1, Math.ceil(Math.sqrt(scannedItems.length * (zoneW / Math.max(zoneD, 0.1)))));
      const rows = Math.ceil(scannedItems.length / cols);
      const cellW = Math.max(0.5, zoneW / cols);
      const cellD = Math.max(0.5, zoneD / rows);

      for (let i = 0; i < scannedItems.length; i++) {
        const scanned = scannedItems[i];
        const col = i % cols;
        const row = Math.floor(i / cols);
        const posX = zone.minX + cellW * (col + 0.5);
        const posZ = zone.minZ + cellD * (row + 0.5);

        const createdId = addGroundItem([posX, posZ], 'product');
        if (createdId) {
          const parsed = parseItemQrPayload(scanned.qrRaw);
          const dims = parsed && parsed.kind === 'item' ? parsed.embedded : null;
          updateItemFields(createdId, {
            name: scanned.name,
            description: dims ? `${dims.widthMm}×${dims.depthMm}×${dims.heightMm} мм` : '',
            weightKg: dims?.weightKg || 0,
            sizeW: dims ? dims.widthMm / 1000 : 0.3,
            sizeD: dims ? dims.depthMm / 1000 : 0.3,
            sizeH: dims ? dims.heightMm / 1000 : 0.25,
          });
        }
      }

      toast.success(`Принято ${scannedItems.length} товаров в зону «${zone.name || 'Хранение'}»`);
      setScannedItems([]);
      setSelectedZoneId(null);
      setPhase('scan');
    } catch {
      toast.error('Не удалось разместить товары');
    } finally {
      setCommitting(false);
    }
  }, [selectedZoneId, storageZones, scannedItems, addGroundItem, updateItemFields]);

  const totalCount = scannedItems.length;
  const uniqueNames = new Set(scannedItems.map((s) => s.name)).size;

  return (
    <div className="flex min-h-screen flex-col bg-gradient-to-br from-slate-50 to-slate-100">
      <div id={FILE_SCAN_HOST_ID} className="fixed left-0 top-0 h-px w-px overflow-hidden opacity-0 pointer-events-none" aria-hidden />

      <WarehouseHeader />
      <section aria-label="Действия страницы" className="sticky top-0 z-40 border-b border-slate-200 bg-white/80 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-4xl items-center gap-3 px-4">
          <button
            type="button"
            onClick={() => navigate('/actions')}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-600 transition-colors hover:bg-slate-200"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="text-sm font-black uppercase tracking-wide text-slate-950">Приёмка</h1>
            <p className="text-[11px] text-slate-500">
              {totalCount > 0 ? `${totalCount} товаров, ${uniqueNames} наименований` : 'Сканируйте товары'}
            </p>
          </div>
          {totalCount > 0 && (
            <button
              type="button"
              onClick={clearAll}
              className="inline-flex h-9 items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-bold text-rose-700 transition-colors hover:bg-rose-100"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Сброс
            </button>
          )}
        </div>
      </section>

      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-4">
        {phase === 'scan' && (
          <div className="space-y-4">
            <div
              id={readerId}
              className="w-full min-h-[40vh] rounded-2xl border border-border bg-black/40 overflow-hidden"
            />

            <div className="flex gap-2">
              <Button type="button" variant="outline" className="h-11 flex-1 font-mono text-xs" onClick={() => fileInputRef.current?.click()}>
                <ImagePlus className="mr-2 h-4 w-4" />
                Фото QR
              </Button>
              <Button type="button" variant="secondary" className="h-11 flex-1 font-mono text-xs" onClick={handleManualApply}>
                <ScanLine className="mr-2 h-4 w-4" />
                Распознать
              </Button>
            </div>

            {cameraReady && !cameraNote && (
              <p className="rounded-2xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700 font-mono leading-snug">
                Камера запущена. Наведите QR товара в центр экрана.
              </p>
            )}
            {cameraNote && (
              <p className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700 font-mono leading-snug">
                {cameraNote}
              </p>
            )}

            <div className="space-y-2 rounded-2xl border border-border bg-background/80 p-3">
              <Label htmlFor="receiving-manual" className="text-xs font-mono">
                Вручную / USB-сканер
              </Label>
              <Textarea
                id="receiving-manual"
                value={manualRaw}
                onChange={(e) => setManualRaw(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleManualApply();
                  }
                }}
                className="min-h-[80px] font-mono text-sm"
                placeholder="Вставьте JSON из QR или наведите USB-сканер…"
              />
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleQrImagePick}
            />
          </div>
        )}

        <div className="mt-4 space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">
              Отсканировано: {totalCount}
            </h2>
            {totalCount > 0 && (
              <button
                type="button"
                onClick={() => setPhase('confirm')}
                className="inline-flex h-8 items-center gap-1 rounded-xl bg-slate-950 px-3 text-xs font-bold text-white transition-opacity hover:opacity-90"
              >
                <PackageCheck className="h-3.5 w-3.5" />
                Разместить
              </button>
            )}
          </div>

          {totalCount === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-slate-50/50 px-4 py-10 text-center">
              <Package className="mb-3 h-8 w-8 text-slate-300" />
              <p className="text-xs text-slate-500">Отсканируйте QR-код товара</p>
              <p className="mt-1 text-[11px] text-slate-400">Камерой, фото, USB-сканером или вставьте текст</p>
            </div>
          ) : (
            <div className="space-y-1.5">
              {scannedItems.map((scanned) => (
                <div
                  key={scanned.id}
                  className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/60 px-3 py-2.5"
                >
                  <Check className="h-4 w-4 shrink-0 text-emerald-600" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-slate-900">{scanned.name}</p>
                    <p className="truncate font-mono text-[10px] text-slate-500">id: {scanned.id}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeScanned(scanned.id)}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {phase === 'confirm' && (
          <div className="mt-4 space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_2px_12px_rgba(15,23,42,0.06)]">
            <div className="flex items-center gap-2">
              <Warehouse className="h-5 w-5 text-slate-700" />
              <h2 className="text-sm font-black uppercase tracking-wide text-slate-950">Выберите зону хранения</h2>
            </div>

            {storageZones.length === 0 ? (
              <p className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                На складе нет зон хранения. Создайте зону через панель инструментов (режим «Зона»).
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                {storageZones.map((zone) => (
                  <button
                    key={zone.id}
                    type="button"
                    onClick={() => setSelectedZoneId(zone.id)}
                    className={`flex items-center gap-3 rounded-2xl border px-4 py-3 text-left text-xs transition-all ${
                      selectedZoneId === zone.id
                        ? 'border-slate-950 bg-slate-950 text-white shadow-md'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    <Warehouse className={`h-4 w-4 shrink-0 ${selectedZoneId === zone.id ? 'text-white' : 'text-slate-400'}`} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-bold">{zone.name || 'Зона хранения'}</p>
                      <p className={`truncate text-[10px] ${selectedZoneId === zone.id ? 'text-white/70' : 'text-slate-500'}`}>
                        id: {zone.id}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}

            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-11 flex-1 font-bold"
                onClick={() => setPhase('scan')}
              >
                <ScanLine className="mr-2 h-4 w-4" />
                Сканировать ещё
              </Button>
              <Button
                type="button"
                className="h-11 flex-1 bg-slate-950 font-bold text-white hover:bg-slate-800"
                disabled={!selectedZoneId || committing || scannedItems.length === 0}
                onClick={commitReceiving}
              >
                {committing ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <PackageCheck className="mr-2 h-4 w-4" />
                )}
                Разместить {totalCount} товаров
              </Button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
