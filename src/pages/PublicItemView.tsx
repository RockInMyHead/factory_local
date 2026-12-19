import { useCallback, useEffect, useMemo, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Grid, Line, OrbitControls } from '@react-three/drei';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { ArrowRightLeft, Loader2, LocateFixed, MapPin, Package, Plus, Route, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAuthStore } from '@/store/authStore';
import { fetchOneCProducts, getOneCDisplayName, type OneCProduct } from '@/lib/oneC';

type MobileFloorZone = {
  id: string;
  kind: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
};

type MobileShelf = {
  id: string;
  name: string;
  position: [number, number, number];
  rotation: number;
  beamTiers: number;
  removedLevels?: number[];
  levelHeight: number;
  levelHeights?: number[];
  width: number;
  depth: number;
};

type MobilePallet = {
  id: string;
  name: string;
  shelfId?: string | null;
  shelfLevel?: number;
  position?: number;
  groundPosition?: [number, number] | null;
  sizeW?: number;
  sizeD?: number;
  sizeH?: number;
};

type MobileBox = {
  id: string;
  name: string;
  shelfId?: string | null;
  shelfLevel?: number;
  position?: number;
  parentPalletId?: string | null;
  groundPosition?: [number, number] | null;
  sizeW?: number;
  sizeD?: number;
  sizeH?: number;
  color?: string;
};

type MobileMapItem = {
  id: string;
  name: string;
  shelfId?: string | null;
  shelfLevel?: number;
  shelfSlot?: number;
  position?: number;
  palletId?: string | null;
  boxId?: string | null;
  groundPosition?: [number, number] | null;
  sizeW?: number;
  sizeD?: number;
  sizeH?: number;
  color?: string;
};

type MobileMapSnapshot = {
  shelves: MobileShelf[];
  pallets: MobilePallet[];
  boxes: MobileBox[];
  items: MobileMapItem[];
  floorZones: MobileFloorZone[];
  floorPlan?: { width: number; depth: number; centerX: number; centerZ: number } | null;
};

type MobileItem = {
  id: string;
  name: string;
  description: string;
  quantity: number;
  sizeW: number;
  sizeD: number;
  sizeH: number;
  weightKg: number;
  location: string;
  groundPosition: [number, number] | null;
  createdAt: string;
  condition?: 'normal' | 'damaged';
  contents?: Array<{
    objectType: 'item' | 'box' | 'pallet' | 'shelf' | 'zone';
    id: string;
    name: string;
    description?: string;
    quantity?: number;
  }>;
};

const zoneLabels: Record<string, string> = {
  storage: 'Хранение',
  packing: 'Сборка',
  loading: 'Отгрузка',
  receiving: 'Приёмка',
  free: 'Проход',
};

const zoneColors: Record<string, string> = {
  storage: '#bfdbfe',
  packing: '#fde68a',
  loading: '#fed7aa',
  receiving: '#ffedd5',
  free: '#bbf7d0',
};

const objectTypeLabels: Record<'item' | 'box' | 'pallet' | 'shelf' | 'zone', string> = {
  item: 'QR карточка товара',
  box: 'QR карточка коробки',
  pallet: 'QR карточка палеты',
  shelf: 'QR карточка стеллажа',
  zone: 'QR карточка зоны',
};

function mm(meters: number) {
  return Math.round((Number(meters) || 0) * 1000);
}

function shelfSlotX(shelf: MobileShelf | undefined, slot = 0, fallbackSize = 0.8) {
  const width = Number(shelf?.width || 0);
  const usable = Math.max(0.8, width - 0.4);
  const perSlot = Math.max(fallbackSize, usable / Math.max(1, Math.floor(usable / fallbackSize)));
  const count = Math.max(1, Math.floor(usable / perSlot));
  const index = Math.min(Math.max(0, Number(slot) || 0), count - 1);
  return -usable / 2 + perSlot / 2 + index * perSlot;
}

function mobileShelfLevelHeights(shelf: MobileShelf): number[] {
  const tiers = Math.max(1, Math.min(14, Math.floor(Number(shelf.beamTiers) || 1)));
  const fallback = Math.min(3.5, Math.max(0.55, Number(shelf.levelHeight) || 1.2));
  return Array.from({ length: tiers }, (_, index) => {
    const value = Array.isArray(shelf.levelHeights) ? Number(shelf.levelHeights[index]) : NaN;
    return Math.min(3.5, Math.max(0.55, Number.isFinite(value) && value > 0 ? value : fallback));
  });
}

function mobileShelfLevelY(shelf: MobileShelf, level = 0): number {
  const heights = mobileShelfLevelHeights(shelf);
  const safeLevel = Math.max(0, Math.min(Math.floor(Number(level) || 0), heights.length - 1));
  return heights.slice(0, safeLevel).reduce((sum, h) => sum + h, 0);
}

function mobileShelfTotalHeight(shelf: MobileShelf): number {
  return mobileShelfLevelHeights(shelf).reduce((sum, h) => sum + h, 0);
}

function getShelfWorldPoint(shelf: MobileShelf | undefined, slot = 0, level = 0): [number, number, number] {
  if (!shelf) return [0, 0.3, 0];
  const localX = shelfSlotX(shelf, slot);
  const rot = Number(shelf.rotation) || 0;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  return [
    shelf.position[0] + localX * cos,
    Math.max(0.2, mobileShelfLevelY(shelf, level) + 0.25),
    shelf.position[2] - localX * sin,
  ];
}

function MobileWarehouseMap({
  map,
  target,
  userPoint,
  onPick,
}: {
  map: MobileMapSnapshot | null;
  target: [number, number] | null;
  userPoint: [number, number] | null;
  onPick: (point: [number, number]) => void;
}) {
  const shelves = map?.shelves || [];
  const pallets = map?.pallets || [];
  const boxes = map?.boxes || [];
  const items = map?.items || [];
  const zones = map?.floorZones || [];
  const shelvesById = useMemo(() => new Map(shelves.map((s) => [s.id, s])), [shelves]);
  const bounds = useMemo(() => {
    let minX = map?.floorPlan ? map.floorPlan.centerX - map.floorPlan.width / 2 : -6;
    let maxX = map?.floorPlan ? map.floorPlan.centerX + map.floorPlan.width / 2 : 6;
    let minZ = map?.floorPlan ? map.floorPlan.centerZ - map.floorPlan.depth / 2 : -5;
    let maxZ = map?.floorPlan ? map.floorPlan.centerZ + map.floorPlan.depth / 2 : 5;
    zones.forEach((z) => {
      minX = Math.min(minX, z.minX);
      maxX = Math.max(maxX, z.maxX);
      minZ = Math.min(minZ, z.minZ);
      maxZ = Math.max(maxZ, z.maxZ);
    });
    shelves.forEach((s) => {
      minX = Math.min(minX, s.position[0] - s.width / 2);
      maxX = Math.max(maxX, s.position[0] + s.width / 2);
      minZ = Math.min(minZ, s.position[2] - s.depth / 2);
      maxZ = Math.max(maxZ, s.position[2] + s.depth / 2);
    });
    [...boxes, ...items].forEach((o) => {
      if (o.groundPosition) {
        minX = Math.min(minX, o.groundPosition[0]);
        maxX = Math.max(maxX, o.groundPosition[0]);
        minZ = Math.min(minZ, o.groundPosition[1]);
        maxZ = Math.max(maxZ, o.groundPosition[1]);
      }
    });
    if (target) {
      minX = Math.min(minX, target[0]);
      maxX = Math.max(maxX, target[0]);
      minZ = Math.min(minZ, target[1]);
      maxZ = Math.max(maxZ, target[1]);
    }
    const pad = 2;
    return { minX: minX - pad, maxX: maxX + pad, minZ: minZ - pad, maxZ: maxZ + pad };
  }, [boxes, items, map?.floorPlan, shelves, target, zones]);

  const center: [number, number, number] = [(bounds.minX + bounds.maxX) / 2, 0, (bounds.minZ + bounds.maxZ) / 2];
  const width = Math.max(8, bounds.maxX - bounds.minX);
  const depth = Math.max(8, bounds.maxZ - bounds.minZ);
  const route = userPoint && target ? ([[userPoint[0], 0.08, userPoint[1]], [target[0], 0.08, target[1]]] as [number, number, number][]) : null;

  return (
    <div className="h-72 overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 sm:h-80">
      <Canvas camera={{ position: [center[0], Math.max(9, depth * 0.9), center[2] + Math.max(8, depth * 0.65)], fov: 42 }} shadows dpr={[1, 2]}>
        <color attach="background" args={['#f8fafc']} />
        <ambientLight intensity={0.72} />
        <directionalLight position={[6, 12, 8]} intensity={0.85} castShadow />
        <mesh
          position={center}
          rotation={[-Math.PI / 2, 0, 0]}
          receiveShadow
          onPointerDown={(event) => {
            event.stopPropagation();
            onPick([Number(event.point.x.toFixed(2)), Number(event.point.z.toFixed(2))]);
          }}
        >
          <planeGeometry args={[width, depth]} />
          <meshStandardMaterial color="#e5e7eb" roughness={0.85} />
        </mesh>
        <Grid args={[width, depth]} position={[center[0], 0.02, center[2]]} cellSize={1} cellThickness={0.45} cellColor="#cbd5e1" sectionColor="#94a3b8" fadeDistance={40} fadeStrength={1} />

        {zones.map((zone) => (
          <mesh key={zone.id} position={[(zone.minX + zone.maxX) / 2, 0.045, (zone.minZ + zone.maxZ) / 2]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[Math.max(0.1, zone.maxX - zone.minX), Math.max(0.1, zone.maxZ - zone.minZ)]} />
            <meshBasicMaterial color={zoneColors[zone.kind] || '#e2e8f0'} transparent opacity={0.58} />
          </mesh>
        ))}

        {shelves.map((shelf) => {
          const tiers = Math.max(1, Number(shelf.beamTiers) || 1);
          const height = Math.max(1.2, mobileShelfTotalHeight(shelf));
          return (
            <group key={shelf.id} position={shelf.position} rotation={[0, shelf.rotation || 0, 0]}>
              {[-shelf.width / 2, 0, shelf.width / 2].map((x) => (
                <mesh key={x} castShadow receiveShadow position={[x, height / 2, -shelf.depth / 2]}>
                  <boxGeometry args={[0.08, height, 0.08]} />
                  <meshStandardMaterial color="#991b1b" />
                </mesh>
              ))}
              {[-shelf.width / 2, 0, shelf.width / 2].map((x) => (
                <mesh key={`${x}-b`} castShadow receiveShadow position={[x, height / 2, shelf.depth / 2]}>
                  <boxGeometry args={[0.08, height, 0.08]} />
                  <meshStandardMaterial color="#991b1b" />
                </mesh>
              ))}
              {Array.from({ length: tiers }).map((_, level) => !shelf.removedLevels?.includes(level) && (
                <mesh key={level} castShadow receiveShadow position={[0, Math.max(0.12, mobileShelfLevelY(shelf, level) + 0.1), 0]}>
                  <boxGeometry args={[shelf.width, 0.08, shelf.depth]} />
                  <meshStandardMaterial color="#1e293b" />
                </mesh>
              ))}
            </group>
          );
        })}

        {pallets.map((pallet) => {
          const shelf = shelvesById.get(String(pallet.shelfId || ''));
          const p = pallet.groundPosition
            ? ([pallet.groundPosition[0], 0.08, pallet.groundPosition[1]] as [number, number, number])
            : getShelfWorldPoint(shelf, pallet.position, pallet.shelfLevel);
          return (
            <mesh key={pallet.id} position={p} castShadow receiveShadow>
              <boxGeometry args={[pallet.sizeW || 0.8, pallet.sizeH || 0.14, pallet.sizeD || 1.2]} />
              <meshStandardMaterial color="#d4a373" />
            </mesh>
          );
        })}

        {boxes.map((box) => {
          const shelf = shelvesById.get(String(box.shelfId || ''));
          const p = box.groundPosition
            ? ([box.groundPosition[0], (box.sizeH || 0.4) / 2, box.groundPosition[1]] as [number, number, number])
            : getShelfWorldPoint(shelf, box.position, box.shelfLevel);
          return (
            <mesh key={box.id} position={p} castShadow receiveShadow>
              <boxGeometry args={[box.sizeW || 0.5, box.sizeH || 0.4, box.sizeD || 0.5]} />
              <meshStandardMaterial color={box.color || '#f97316'} roughness={0.75} />
            </mesh>
          );
        })}

        {items.map((entry) => {
          const shelf = shelvesById.get(String(entry.shelfId || ''));
          const p = entry.groundPosition
            ? ([entry.groundPosition[0], (entry.sizeH || 0.25) / 2, entry.groundPosition[1]] as [number, number, number])
            : getShelfWorldPoint(shelf, entry.shelfSlot ?? entry.position, entry.shelfLevel);
          return (
            <mesh key={entry.id} position={p} castShadow receiveShadow>
              <boxGeometry args={[entry.sizeW || 0.36, entry.sizeH || 0.25, entry.sizeD || 0.57]} />
              <meshStandardMaterial color={entry.color || '#0ea5e9'} roughness={0.72} />
            </mesh>
          );
        })}

        {route ? <Line points={route} color="#0284c7" lineWidth={5} /> : null}
        {target ? (
          <mesh position={[target[0], 0.35, target[1]]} castShadow>
            <sphereGeometry args={[0.22, 24, 24]} />
            <meshStandardMaterial color="#dc2626" />
          </mesh>
        ) : null}
        {userPoint ? (
          <mesh position={[userPoint[0], 0.25, userPoint[1]]} castShadow>
            <sphereGeometry args={[0.18, 24, 24]} />
            <meshStandardMaterial color="#020617" />
          </mesh>
        ) : null}
        <OrbitControls enablePan enableZoom enableRotate minDistance={4} maxDistance={36} target={center} />
      </Canvas>
    </div>
  );
}

export default function PublicItemView() {
  const { id = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const ready = useAuthStore((s) => s.ready);
  const hydrate = useAuthStore((s) => s.hydrate);

  const [item, setItem] = useState<MobileItem | null>(null);
  const [objectType, setObjectType] = useState<'item' | 'box' | 'pallet' | 'shelf' | 'zone'>('item');
  const [floorZones, setFloorZones] = useState<MobileFloorZone[]>([]);
  const [mapSnapshot, setMapSnapshot] = useState<MobileMapSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [oneCProducts, setOneCProducts] = useState<Record<string, OneCProduct>>({});
  const [selectedZoneId, setSelectedZoneId] = useState('');
  const [manualX, setManualX] = useState('');
  const [manualZ, setManualZ] = useState('');
  const [moveNote, setMoveNote] = useState('');
  const [userMapPoint, setUserMapPoint] = useState<[number, number] | null>(null);

  const decodedCode = useMemo(() => {
    try {
      return decodeURIComponent(id);
    } catch {
      return id;
    }
  }, [id]);
  const qrCompanyId = useMemo(() => new URLSearchParams(location.search).get('companyId') || '', [location.search]);

  useEffect(() => {
    if (!ready) void hydrate();
  }, [hydrate, ready]);

  useEffect(() => {
    if (!ready) return;
    if (!token || !user) {
      navigate(`/login?next=${encodeURIComponent(`/public/item/${encodeURIComponent(decodedCode)}${location.search}`)}`, { replace: true });
    }
  }, [decodedCode, location.search, navigate, ready, token, user]);

  const fetchItem = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const apiQuery = qrCompanyId ? `?companyId=${encodeURIComponent(qrCompanyId)}` : '';
      const res = await fetch(`/api/mobile/item/${encodeURIComponent(decodedCode)}${apiQuery}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        objectType?: 'item' | 'box' | 'pallet' | 'shelf' | 'zone';
        item?: MobileItem;
        floorZones?: MobileFloorZone[];
        map?: MobileMapSnapshot;
      };
      if (!res.ok || !data.item) throw new Error(data.error || 'Товар не найден');
      setItem(data.item);
      setObjectType(data.objectType || 'item');
      const zones = data.floorZones || [];
      setFloorZones(zones);
      setMapSnapshot(data.map || null);
      if (!selectedZoneId && zones.length) setSelectedZoneId(zones.find((z) => z.kind === 'storage')?.id || zones[0].id);
      if (data.item.groundPosition) {
        setManualX(String(data.item.groundPosition[0]));
        setManualZ(String(data.item.groundPosition[1]));
      }
    } catch (e) {
      setItem(null);
      toast.error(e instanceof Error ? e.message : 'Ошибка загрузки товара');
    } finally {
      setLoading(false);
    }
  }, [decodedCode, qrCompanyId, selectedZoneId, token]);

  useEffect(() => {
    if (ready && token && user) void fetchItem();
  }, [fetchItem, ready, token, user]);

  const oneCIds = useMemo(() => {
    const ids = new Set<string>();
    if (item?.name) ids.add(item.name);
    if (item?.id) ids.add(item.id);
    item?.contents?.forEach((entry) => {
      if (entry.name) ids.add(entry.name);
      if (entry.id) ids.add(entry.id);
    });
    return Array.from(ids);
  }, [item]);

  useEffect(() => {
    let cancelled = false;
    fetchOneCProducts(oneCIds, token)
      .then((products) => {
        if (!cancelled) setOneCProducts(products);
      })
      .catch(() => {
        if (!cancelled) setOneCProducts({});
      });
    return () => {
      cancelled = true;
    };
  }, [oneCIds, token]);

  const runAction = async (actionType: 'add_one' | 'remove_one' | 'move', payload: Record<string, unknown> = {}) => {
    if (!token || !item) return;
    setActionLoading(true);
    try {
      const apiQuery = qrCompanyId ? `?companyId=${encodeURIComponent(qrCompanyId)}` : '';
      const res = await fetch(`/api/mobile/item/${encodeURIComponent(decodedCode)}/action${apiQuery}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ actionType, ...payload }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        objectType?: 'item' | 'box' | 'pallet' | 'shelf' | 'zone';
        item?: MobileItem;
        floorZones?: MobileFloorZone[];
        map?: MobileMapSnapshot;
      };
      if (!res.ok) throw new Error(data.error || 'Не удалось выполнить действие');
      if (data.item) {
        setItem(data.item);
        setObjectType(data.objectType || 'item');
        setFloorZones(data.floorZones || floorZones);
        if (data.map) setMapSnapshot(data.map);
      } else {
        setItem(null);
      }
      if (actionType === 'move') setMoveOpen(false);
      toast.success('Готово');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Ошибка действия');
    } finally {
      setActionLoading(false);
    }
  };

  const submitMove = () => {
    const zone = floorZones.find((z) => z.id === selectedZoneId);
    const groundX = zone ? (zone.minX + zone.maxX) / 2 : Number(manualX);
    const groundZ = zone ? (zone.minZ + zone.maxZ) / 2 : Number(manualZ);
    if (!Number.isFinite(groundX) || !Number.isFinite(groundZ)) {
      toast.error('Укажите зону или координаты X/Z');
      return;
    }
    void runAction('move', { groundX, groundZ, note: moveNote });
  };

  if (!ready || loading) {
    return (
      <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-950">
        <div className="mx-auto flex min-h-[60vh] max-w-md items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-slate-900" />
        </div>
      </main>
    );
  }

  if (!item) {
    return (
      <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-950">
        <Card className="mx-auto max-w-md border-slate-200 bg-white text-slate-950 shadow-sm">
          <CardHeader>
            <CardTitle className="text-slate-950">Объект не найден</CardTitle>
            <CardDescription className="text-slate-700">Проверьте ID из QR-кода или склад, в который вы вошли.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button onClick={() => navigate('/app')} className="w-full bg-slate-950 text-white">
              Открыть склад
            </Button>
          </CardContent>
        </Card>
      </main>
    );
  }

  return (
    <main className="min-h-[100dvh] bg-slate-50 px-3 py-4 text-slate-950 sm:px-4 sm:py-6">
      <section className="mx-auto max-w-md space-y-3 sm:space-y-4">
        <Card className="overflow-hidden border-slate-200 bg-white text-slate-950 shadow-sm">
          <CardHeader className="space-y-3 p-4 sm:space-y-4 sm:p-6">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-slate-950 text-white sm:h-12 sm:w-12">
                <Package className="h-5 w-5 sm:h-6 sm:w-6" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-500 sm:text-xs sm:tracking-[0.18em]">
                  {objectTypeLabels[objectType] || 'QR карточка объекта'}
                </p>
                <CardTitle className="break-words text-xl leading-tight sm:text-2xl">
                  {getOneCDisplayName(oneCProducts, item.name || item.id, item.name)}
                </CardTitle>
                <CardDescription className="mt-1 break-words text-slate-700">ID: {item.id}</CardDescription>
              </div>
            </div>
            {item.description ? <p className="text-sm leading-relaxed text-slate-600">{item.description}</p> : null}
          </CardHeader>
          <CardContent className="space-y-4 p-4 pt-0 sm:space-y-5 sm:p-6 sm:pt-0">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs font-bold uppercase text-slate-500">{objectType === 'item' ? 'Количество' : 'Внутри'}</p>
                <p className="mt-1 text-xl font-black sm:text-2xl">{item.quantity} {objectType === 'item' ? 'шт.' : 'об.'}</p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs font-bold uppercase text-slate-500">Вес</p>
                <p className="mt-1 text-xl font-black sm:text-2xl">{item.weightKg || 0} кг</p>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 p-4">
              <p className="mb-3 text-xs font-bold uppercase text-slate-500">Характеристики</p>
              <div className="grid grid-cols-1 gap-2 text-left min-[360px]:grid-cols-3 min-[360px]:text-center">
                <div>
                  <p className="text-xs text-slate-500">Ширина</p>
                  <p className="font-black">{mm(item.sizeW)} мм</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Глубина</p>
                  <p className="font-black">{mm(item.sizeD)} мм</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Высота</p>
                  <p className="font-black">{mm(item.sizeH)} мм</p>
                </div>
              </div>
            </div>

            <div className="flex gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-slate-500" />
              <div>
                <p className="text-xs font-bold uppercase text-slate-500">Размещение</p>
                <p className="break-words font-semibold">{item.location}</p>
              </div>
            </div>

            {item.contents && item.contents.length > 0 ? (
              <div className="rounded-2xl border border-slate-200 p-4">
                <p className="mb-3 text-xs font-bold uppercase text-slate-500">Что внутри</p>
                <div className="space-y-2">
                  {item.contents.map((entry) => (
                    <div key={`${entry.objectType}-${entry.id}`} className="rounded-xl bg-slate-50 px-3 py-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="break-words text-sm font-bold text-slate-950">
                            {getOneCDisplayName(oneCProducts, entry.name || entry.id, entry.name || entry.id)}
                          </p>
                          <p className="text-xs uppercase text-slate-500">{entry.objectType}</p>
                        </div>
                        {entry.quantity !== undefined ? <span className="shrink-0 text-xs font-bold text-slate-600">{entry.quantity} шт.</span> : null}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : objectType !== 'item' ? (
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm font-semibold text-slate-500">
                Внутри пока ничего нет
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-2 min-[390px]:grid-cols-3">
              <Button
                variant="destructive"
                className="h-12 w-full"
                disabled={actionLoading || !['item', 'box'].includes(objectType)}
                onClick={() => void runAction('remove_one')}
              >
                <Trash2 className="mr-1 h-4 w-4" />
                Удалить
              </Button>
              <Button
                className="h-12 w-full bg-slate-950 text-white hover:bg-slate-800"
                disabled={actionLoading || objectType !== 'item'}
                onClick={() => void runAction('add_one')}
                title={objectType === 'box' ? 'Добавление количества доступно только для товара' : undefined}
              >
                <Plus className="mr-1 h-4 w-4" />
                Добавить
              </Button>
              <Button variant="outline" className="h-12 w-full border-slate-300 bg-white text-slate-950" disabled={actionLoading || !['item', 'box'].includes(objectType)} onClick={() => setMoveOpen((v) => !v)}>
                <ArrowRightLeft className="mr-1 h-4 w-4" />
                Перенести
              </Button>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 text-slate-950">
              <div className="mb-3 flex items-start justify-between gap-3">
                <div>
                  <p className="flex items-center gap-2 text-xs font-bold uppercase text-slate-600">
                    <Route className="h-4 w-4 text-sky-700" />
                    Маршрут
                  </p>
                  <p className="mt-1 text-sm font-semibold text-slate-950">
                    Нажмите на карте, где вы стоите
                  </p>
                </div>
                {userMapPoint ? (
                  <span className="shrink-0 rounded-full bg-slate-100 px-2 py-1 text-[11px] font-bold text-slate-700">
                    X {userMapPoint[0]}, Z {userMapPoint[1]}
                  </span>
                ) : null}
              </div>

              {item.groundPosition ? (
                <div className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-50">
                  <MobileWarehouseMap
                    map={mapSnapshot || { shelves: [], pallets: [], boxes: [], items: [], floorZones }}
                    target={item.groundPosition}
                    userPoint={userMapPoint}
                    onPick={setUserMapPoint}
                  />
                  <div className="flex items-center gap-2 border-t border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700">
                    <LocateFixed className="h-4 w-4 text-sky-700" />
                    {userMapPoint ? 'Маршрут построен от выбранной точки до объекта.' : 'Тапните по полу в 3D-карте, чтобы выбрать своё местоположение.'}
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-sm font-semibold text-slate-700">
                  У QR-объекта пока нет координат. Маршрут появится после размещения объекта в зоне, на стеллаже, палете или полу.
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {moveOpen ? (
          <Card className="overflow-hidden border-slate-200 bg-white text-slate-950 shadow-sm">
            <CardHeader className="p-4 sm:p-6">
              <CardTitle className="text-lg text-slate-950">Новое место</CardTitle>
              <CardDescription className="text-slate-700">Выберите зону или задайте координаты пола вручную.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
              {floorZones.length ? (
                <div className="space-y-2">
                  <Label htmlFor="move-zone">Зона</Label>
                  <select
                    id="move-zone"
                    value={selectedZoneId}
                    onChange={(e) => setSelectedZoneId(e.target.value)}
                    className="h-12 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold outline-none focus:border-slate-400"
                  >
                    {floorZones.map((zone) => (
                      <option key={zone.id} value={zone.id}>
                        {zoneLabels[zone.kind] || zone.kind} · {zone.id}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
              <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="move-x">X</Label>
                  <Input id="move-x" type="number" value={manualX} onChange={(e) => setManualX(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="move-z">Z</Label>
                  <Input id="move-z" type="number" value={manualZ} onChange={(e) => setManualZ(e.target.value)} />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="move-note">Комментарий</Label>
                <Input id="move-note" value={moveNote} onChange={(e) => setMoveNote(e.target.value)} placeholder="Например: перенесено в левый ряд" />
              </div>
              <Button className="h-12 w-full bg-slate-950 text-white hover:bg-slate-800" disabled={actionLoading} onClick={submitMove}>
                Сохранить перенос
              </Button>
            </CardContent>
          </Card>
        ) : null}
      </section>
    </main>
  );
}
