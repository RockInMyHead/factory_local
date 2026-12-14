import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Camera, CheckCircle2, Package, QrCode, RefreshCw, ShieldCheck, TriangleAlert } from 'lucide-react';
import { buildDemoWarehouse, demoWarehouseNeedsSeed } from '@/lib/demoWarehouse';
import {
  parseItemQrPayload,
  useWarehouseStore,
  type Box,
  type Pallet,
  type Shelf,
  type WarehouseItem,
} from '@/store/warehouseStore';

type BarcodePoint = { x: number; y: number };
type BarcodeBox = { x: number; y: number; width: number; height: number };
type DetectedBarcode = {
  rawValue: string;
  boundingBox?: BarcodeBox;
  cornerPoints?: BarcodePoint[];
};
type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => {
  detect: (source: CanvasImageSource) => Promise<DetectedBarcode[]>;
};

declare global {
  interface Window {
    BarcodeDetector?: BarcodeDetectorCtor;
  }
}

type ResolvedScan = {
  raw: string;
  id: string;
  label: string;
  type: 'item' | 'box' | 'pallet' | 'shelf' | 'unknown';
  items: WarehouseItem[];
  box?: Box;
  pallet?: Pallet;
  shelf?: Shelf;
  lastSeenAt: number;
  confidenceLabel: string;
};

const MAX_QR_PER_FRAME = 10;
const DETECTION_INTERVAL_MS = 700;
const RECENT_WINDOW_MS = 5000;

function normalize(value: unknown) {
  return String(value || '').trim().toLowerCase();
}

function displayRaw(raw: string) {
  if (raw.length <= 64) return raw;
  return `${raw.slice(0, 34)}…${raw.slice(-18)}`;
}

function parsedScanId(parsed: ReturnType<typeof parseItemQrPayload>, fallback: string) {
  return parsed && 'id' in parsed ? parsed.id : fallback;
}

function parsedScanName(parsed: ReturnType<typeof parseItemQrPayload>, fallback: string) {
  return parsed && 'embedded' in parsed ? parsed.embedded.name : fallback;
}

function itemPlace(item: WarehouseItem, boxes: Box[], pallets: Pallet[], shelves: Shelf[]) {
  const box = item.boxId ? boxes.find((row) => row.id === item.boxId) : null;
  const pallet = item.palletId
    ? pallets.find((row) => row.id === item.palletId)
    : box?.parentPalletId
      ? pallets.find((row) => row.id === box.parentPalletId)
      : null;
  const shelf = item.shelfId
    ? shelves.find((row) => row.id === item.shelfId)
    : pallet?.shelfId
      ? shelves.find((row) => row.id === pallet.shelfId)
      : box?.shelfId
        ? shelves.find((row) => row.id === box.shelfId)
        : null;
  const parts = [shelf?.name, pallet?.name, box?.name].filter(Boolean);
  if (parts.length) return parts.join(' · ');
  if (item.groundPosition) return 'На полу / зона хранения';
  return 'Место не указано';
}

function resolveScan(raw: string, items: WarehouseItem[], boxes: Box[], pallets: Pallet[], shelves: Shelf[], lastSeenAt: number): ResolvedScan {
  const parsed = parseItemQrPayload(raw);
  const scanId = parsedScanId(parsed, raw);
  const key = normalize(scanId);
  const rawKey = normalize(raw);

  const same = (value?: string | null) => {
    const normalized = normalize(value);
    return normalized === key || normalized === rawKey;
  };

  const matchedItem = items.find((item) => same(item.id) || same(item.name) || same(item.oneCId));
  if (matchedItem) {
    return {
      raw,
      id: matchedItem.id,
      label: matchedItem.name || matchedItem.id,
      type: 'item',
      items: [matchedItem],
      lastSeenAt,
      confidenceLabel: 'Товар найден напрямую',
    };
  }

  const matchedBox = boxes.find((box) => same(box.id) || same(box.name));
  if (matchedBox) {
    return {
      raw,
      id: matchedBox.id,
      label: matchedBox.name || matchedBox.id,
      type: 'box',
      items: items.filter((item) => item.boxId === matchedBox.id),
      box: matchedBox,
      lastSeenAt,
      confidenceLabel: 'QR коробки',
    };
  }

  const matchedPallet = pallets.find((pallet) => same(pallet.id) || same(pallet.name));
  if (matchedPallet) {
    const palletBoxIds = new Set(boxes.filter((box) => box.parentPalletId === matchedPallet.id).map((box) => box.id));
    return {
      raw,
      id: matchedPallet.id,
      label: matchedPallet.name || matchedPallet.id,
      type: 'pallet',
      items: items.filter((item) => item.palletId === matchedPallet.id || (item.boxId ? palletBoxIds.has(item.boxId) : false)),
      pallet: matchedPallet,
      lastSeenAt,
      confidenceLabel: 'QR палеты',
    };
  }

  const matchedShelf = shelves.find((shelf) => same(shelf.id) || same(shelf.name));
  if (matchedShelf) {
    const shelfPalletIds = new Set(pallets.filter((pallet) => pallet.shelfId === matchedShelf.id).map((pallet) => pallet.id));
    const shelfBoxIds = new Set(boxes.filter((box) => box.shelfId === matchedShelf.id || (box.parentPalletId ? shelfPalletIds.has(box.parentPalletId) : false)).map((box) => box.id));
    return {
      raw,
      id: matchedShelf.id,
      label: matchedShelf.name || matchedShelf.id,
      type: 'shelf',
      items: items.filter((item) => item.shelfId === matchedShelf.id || (item.palletId ? shelfPalletIds.has(item.palletId) : false) || (item.boxId ? shelfBoxIds.has(item.boxId) : false)),
      shelf: matchedShelf,
      lastSeenAt,
      confidenceLabel: 'QR стеллажа',
    };
  }

  const sameNameItems = items.filter((item) => same(item.name));
  return {
    raw,
    id: scanId,
    label: parsedScanName(parsed, scanId),
    type: 'unknown',
    items: sameNameItems,
    lastSeenAt,
    confidenceLabel: sameNameItems.length ? 'Совпадение по названию' : 'Нет совпадения в демо-складе',
  };
}

export default function DemoScanAnalysis() {
  const seeded = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoFrameRef = useRef<HTMLDivElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const detectorRef = useRef<InstanceType<BarcodeDetectorCtor> | null>(null);
  const timerRef = useRef<number | null>(null);
  const detectionBusyRef = useRef(false);

  const items = useWarehouseStore((state) => state.items);
  const boxes = useWarehouseStore((state) => state.boxes);
  const pallets = useWarehouseStore((state) => state.pallets);
  const shelves = useWarehouseStore((state) => state.shelves);

  const [cameraState, setCameraState] = useState<'idle' | 'starting' | 'live' | 'error'>('idle');
  const [error, setError] = useState('');
  const [detections, setDetections] = useState<DetectedBarcode[]>([]);
  const [seen, setSeen] = useState<Record<string, number>>({});
  const [selectedRaw, setSelectedRaw] = useState('');
  const [videoMetrics, setVideoMetrics] = useState({ width: 0, height: 0, left: 0, top: 0, scale: 1 });

  useEffect(() => {
    if (seeded.current) return;
    seeded.current = true;
    const state = useWarehouseStore.getState();
    if (demoWarehouseNeedsSeed(state.items, state.shelves, state.boxes)) state.applyServerSnapshot(buildDemoWarehouse());
  }, []);

  const stopCamera = useCallback(() => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = null;
    detectionBusyRef.current = false;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraState('idle');
  }, []);

  useEffect(() => () => stopCamera(), [stopCamera]);

  const runDetection = useCallback(async () => {
    const video = videoRef.current;
    const detector = detectorRef.current;
    if (!video || !detector || detectionBusyRef.current || video.readyState < 2) return;
    detectionBusyRef.current = true;
    try {
      const result = (await detector.detect(video)).filter((row) => row.rawValue).slice(0, MAX_QR_PER_FRAME);
      const now = Date.now();
      const frame = videoFrameRef.current;
      const frameWidth = frame?.clientWidth || video.clientWidth || 1;
      const frameHeight = frame?.clientHeight || video.clientHeight || 1;
      const videoWidth = video.videoWidth || frameWidth;
      const videoHeight = video.videoHeight || frameHeight;
      const scale = Math.min(frameWidth / videoWidth, frameHeight / videoHeight);
      const renderedWidth = videoWidth * scale;
      const renderedHeight = videoHeight * scale;
      setDetections(result);
      setVideoMetrics({
        width: videoWidth,
        height: videoHeight,
        left: (frameWidth - renderedWidth) / 2,
        top: (frameHeight - renderedHeight) / 2,
        scale,
      });
      if (result.length) {
        setSeen((current) => {
          const next = { ...current };
          result.forEach((row) => {
            next[row.rawValue] = now;
          });
          return next;
        });
        setSelectedRaw((current) => current || result[0].rawValue);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось распознать QR в кадре');
    } finally {
      detectionBusyRef.current = false;
    }
  }, []);

  const startCamera = useCallback(async () => {
    setError('');
    if (!window.BarcodeDetector) {
      setCameraState('error');
      setError('Этот браузер не поддерживает BarcodeDetector для realtime-детекции нескольких QR. Откройте демо в Chrome/Edge на телефоне или компьютере.');
      return;
    }
    try {
      setCameraState('starting');
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
      streamRef.current = stream;
      detectorRef.current = new window.BarcodeDetector({ formats: ['qr_code'] });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraState('live');
      await runDetection();
      timerRef.current = window.setInterval(() => void runDetection(), DETECTION_INTERVAL_MS);
    } catch (err) {
      setCameraState('error');
      setError(err instanceof Error ? err.message : 'Камера недоступна. Проверьте разрешение браузера.');
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }, [runDetection]);

  const resolved = useMemo(() => {
    const now = Date.now();
    return Object.entries(seen)
      .filter(([, lastSeenAt]) => now - lastSeenAt < RECENT_WINDOW_MS)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_QR_PER_FRAME)
      .map(([raw, lastSeenAt]) => resolveScan(raw, items, boxes, pallets, shelves, lastSeenAt));
  }, [boxes, items, pallets, seen, shelves]);

  const selected = resolved.find((row) => row.raw === selectedRaw) ?? resolved[0] ?? null;

  const overlayBoxes = useMemo(() => {
    return detections.map((detected, index) => {
      const box = detected.boundingBox;
      if (!box) return null;
      return {
        raw: detected.rawValue,
        index,
        left: `${videoMetrics.left + box.x * videoMetrics.scale}px`,
        top: `${videoMetrics.top + box.y * videoMetrics.scale}px`,
        width: `${box.width * videoMetrics.scale}px`,
        height: `${box.height * videoMetrics.scale}px`,
      };
    }).filter(Boolean) as Array<{ raw: string; index: number; left: string; top: string; width: string; height: string }>;
  }, [detections, videoMetrics.left, videoMetrics.scale, videoMetrics.top]);

  return (
    <div className="min-h-screen bg-[#eef4ff] px-4 py-5 text-slate-950 sm:px-6">
      <div className="mx-auto flex max-w-[1500px] flex-col gap-5">
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-[2rem] border border-white/80 bg-white/85 px-5 py-4 shadow-[0_18px_60px_rgba(15,23,42,0.08)]">
          <div className="min-w-0">
            <Link to="/demo" className="inline-flex items-center gap-2 text-xs font-black uppercase tracking-[0.16em] text-blue-700">
              <ArrowLeft className="h-4 w-4" />
              Демо-склад
            </Link>
            <h1 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">Авто-анализ сканирования</h1>
            <p className="mt-1 max-w-3xl text-sm font-semibold leading-6 text-slate-600">
              Камера телефона или браузера сканирует QR в realtime, подсвечивает до 10 кодов в кадре и показывает товары справа.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-emerald-50 px-4 py-2 text-xs font-black uppercase tracking-[0.12em] text-emerald-700">
              цель &lt; 1 сек
            </span>
            <span className="rounded-full bg-blue-50 px-4 py-2 text-xs font-black uppercase tracking-[0.12em] text-blue-700">
              максимум {MAX_QR_PER_FRAME} QR
            </span>
          </div>
        </header>

        <main className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
          <section className="overflow-hidden rounded-[2rem] border border-white/80 bg-white shadow-[0_18px_60px_rgba(15,23,42,0.08)]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.22em] text-slate-400">камера и детекция</p>
                <h2 className="text-lg font-black">Realtime QR overlay</h2>
              </div>
              <div className="flex flex-wrap gap-2">
                {cameraState === 'live' ? (
                  <button type="button" onClick={stopCamera} className="rounded-full bg-slate-950 px-5 py-3 text-xs font-black uppercase tracking-[0.12em] text-white">
                    Остановить
                  </button>
                ) : (
                  <button type="button" onClick={() => void startCamera()} disabled={cameraState === 'starting'} className="inline-flex items-center gap-2 rounded-full bg-blue-700 px-5 py-3 text-xs font-black uppercase tracking-[0.12em] text-white disabled:opacity-60">
                    {cameraState === 'starting' ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
                    {cameraState === 'starting' ? 'Запускаем…' : 'Подключить камеру'}
                  </button>
                )}
              </div>
            </div>

            <div ref={videoFrameRef} className="relative aspect-video bg-slate-950">
              <video ref={videoRef} className="h-full w-full object-contain" muted playsInline />
              {cameraState !== 'live' && (
                <div className="absolute inset-0 flex items-center justify-center bg-slate-950/80 px-5 text-center text-white">
                  <div className="max-w-md">
                    <QrCode className="mx-auto h-12 w-12 text-blue-300" />
                    <p className="mt-4 text-xl font-black">Нажмите “Подключить камеру”</p>
                    <p className="mt-2 text-sm leading-6 text-slate-300">
                      На телефоне откройте эту страницу демо и разрешите доступ к задней камере.
                    </p>
                  </div>
                </div>
              )}
              {overlayBoxes.map((box) => (
                <button
                  key={`${box.raw}-${box.index}`}
                  type="button"
                  onClick={() => setSelectedRaw(box.raw)}
                  className={`absolute rounded-xl border-4 shadow-[0_0_24px_rgba(34,197,94,0.55)] transition ${selectedRaw === box.raw ? 'border-emerald-300 bg-emerald-400/20' : 'border-blue-300 bg-blue-400/15'}`}
                  style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
                  title={box.raw}
                >
                  <span className="absolute -top-8 left-0 rounded-full bg-slate-950/90 px-3 py-1 text-[10px] font-black text-white">
                    QR #{box.index + 1}
                  </span>
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-600">
                {cameraState === 'live' ? <CheckCircle2 className="h-5 w-5 text-emerald-600" /> : <TriangleAlert className="h-5 w-5 text-amber-500" />}
                {cameraState === 'live' ? `Камера активна · найдено сейчас: ${detections.length}` : 'Камера не активна'}
              </div>
              <p className="text-xs font-bold text-slate-400">Интервал анализа: {DETECTION_INTERVAL_MS} мс</p>
            </div>
            {error && <p className="mx-5 mb-5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</p>}
          </section>

          <aside className="rounded-[2rem] border border-white/80 bg-white p-5 shadow-[0_18px_60px_rgba(15,23,42,0.08)]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.22em] text-slate-400">правое окно</p>
                <h2 className="text-lg font-black">Товары по QR</h2>
              </div>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-black text-slate-600">{resolved.length}/{MAX_QR_PER_FRAME}</span>
            </div>

            <div className="mt-4 grid gap-2">
              {resolved.length === 0 && (
                <div className="rounded-3xl border border-dashed border-slate-200 bg-slate-50 px-4 py-8 text-center">
                  <QrCode className="mx-auto h-10 w-10 text-slate-300" />
                  <p className="mt-3 font-black">QR пока не найден</p>
                  <p className="mt-1 text-sm text-slate-500">Наведите камеру на этикетки товара, коробки, палеты или стеллажа.</p>
                </div>
              )}
              {resolved.map((scan) => (
                <button
                  key={scan.raw}
                  type="button"
                  onClick={() => setSelectedRaw(scan.raw)}
                  className={`rounded-2xl border px-4 py-3 text-left transition ${selected?.raw === scan.raw ? 'border-blue-300 bg-blue-50' : 'border-slate-100 bg-white hover:border-blue-200 hover:bg-slate-50'}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-black">{scan.label}</p>
                      <p className="mt-1 truncate text-xs font-bold text-slate-500">{displayRaw(scan.raw)}</p>
                    </div>
                    <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[10px] font-black uppercase text-blue-700 ring-1 ring-blue-100">{scan.type}</span>
                  </div>
                  <p className="mt-2 text-xs font-semibold text-slate-500">{scan.confidenceLabel} · товаров: {scan.items.length}</p>
                </button>
              ))}
            </div>

            {selected && (
              <div className="mt-5 rounded-3xl border border-blue-100 bg-blue-50/60 p-4">
                <div className="flex items-start gap-3">
                  <div className="rounded-2xl bg-blue-700 p-3 text-white"><ShieldCheck className="h-5 w-5" /></div>
                  <div className="min-w-0">
                    <p className="text-xs font-black uppercase tracking-[0.16em] text-blue-700">Выбранный QR</p>
                    <h3 className="truncate text-lg font-black">{selected.label}</h3>
                    <p className="mt-1 text-xs font-semibold text-slate-600">{selected.confidenceLabel}</p>
                  </div>
                </div>

                <div className="mt-4 grid gap-3">
                  {selected.items.length === 0 ? (
                    <p className="rounded-2xl bg-white px-4 py-3 text-sm font-semibold text-slate-500">По этому QR товары в демо-складе не найдены.</p>
                  ) : selected.items.map((item) => (
                    <div key={item.id} className="rounded-2xl bg-white p-4 shadow-sm">
                      <div className="flex items-start gap-3">
                        <span className="mt-1 h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: item.color || '#2563eb' }} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-black">{item.name}</p>
                          <p className="mt-1 text-xs font-semibold text-slate-500">{item.description || item.id}</p>
                          <p className="mt-2 text-xs font-bold text-slate-600">{itemPlace(item, boxes, pallets, shelves)}</p>
                        </div>
                        <div className="text-right text-xs font-black text-slate-500">
                          <Package className="ml-auto h-4 w-4" />
                          x{Math.max(1, Math.floor(Number(item.quantity) || 1))}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </aside>
        </main>
      </div>
    </div>
  );
}
