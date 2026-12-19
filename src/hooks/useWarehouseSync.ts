import { confirmLabels } from '@/store/warehouseLabels';
import { useWarehouseSaveStatus } from '@/store/warehouseSaveStatus';
import { useEffect, useRef, useState } from 'react';
import {
  useWarehouseStore,
  buildWarehouseSnapshotFromState,
  type WarehouseSnapshot,
} from '@/store/warehouseStore';
import { useAuthStore } from '@/store/authStore';
import { toast } from 'sonner';

const DEBOUNCE_MS = 750;

type SaveQueueEntry = {
  promise: Promise<Response>;
  sequence: number;
};

const warehouseSaveQueues = new Map<string, SaveQueueEntry>();
const warehouseProductionVersions=new Map<string,number>();
let warehouseSaveSequence = 0;
const revisions = new Map<string, number>();

function hasWarehouseObjects(snapshot: WarehouseSnapshot) {
  return (
    (snapshot.shelves?.length ?? 0) > 0 ||
    (snapshot.pallets?.length ?? 0) > 0 ||
    (snapshot.boxes?.length ?? 0) > 0 ||
    (snapshot.items?.length ?? 0) > 0 ||
    (snapshot.sceneObjects?.length ?? 0) > 0 ||
    (snapshot.floorZones?.length ?? 0) > 0 ||
    Object.values(snapshot.warehouse2DPlans ?? {}).some((plan) => (plan.elements?.length ?? 0) > 0)
  );
}

function buildCurrentWarehouseSnapshot() {
  const s = useWarehouseStore.getState();
  return buildWarehouseSnapshotFromState({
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
}

function buildCurrentWarehousePersistenceSignature() {
  return JSON.stringify(buildCurrentWarehouseSnapshot());
}

// Pointer previews are transient: never serialize the entire warehouse for them.
function persistenceChanged(state: ReturnType<typeof useWarehouseStore.getState>, previous: ReturnType<typeof useWarehouseStore.getState>) {
  return (['shelves', 'pallets', 'boxes', 'items', 'layerAddTargetByPallet', 'pendingItemDims',
    'floorZones', 'floorPlan', 'rooms', 'activeRoomId', 'activeFloorIndex', 'sceneObjects',
    'warehouse2DPlans', 'gpsHome'] as const).some((key) => state[key] !== previous[key]);
}

async function sendWarehouseState(token: string, body: WarehouseSnapshot) {
  const response = await fetch('/api/warehouse/state', {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: string } | null;
    const message=payload?.error || `Не удалось сохранить склад: HTTP ${response.status}`;
    if(response.status===409)toast.error(message);
    throw new Error(message);
  }
  return response;
}

/**
 * Сохраняет склад строго последовательно.
 *
 * /api/warehouse/state принимает полный snapshot и на сервере пересобирает склад
 * целиком. Поэтому параллельные PUT-запросы опасны: старый снимок может завершиться
 * позже нового и стереть только что добавленные стеллажи, палеты, коробки или товары.
 */
export async function putWarehouseState(token: string) {
  useWarehouseSaveStatus.setState({state:'saving',dirty:true});
  const savedSignature = buildCurrentWarehousePersistenceSignature();
  const auth = useAuthStore.getState();
  const key = auth.token === token && auth.user?.companyId
    ? `${auth.user.companyId}:${auth.user.id}` : token;
  const body: WarehouseSnapshot = {
    ...buildCurrentWarehouseSnapshot(),
    clientSavedAt: Date.now(),
    productionStockVersion:warehouseProductionVersions.get(key),
  };
  const sequence = ++warehouseSaveSequence;
  const previous = warehouseSaveQueues.get(key)?.promise ?? Promise.resolve(new Response(null, { status: 204 }));
  const promise = previous
    .catch(() => new Response(null, { status: 204 }))
    .then(async () => {
      const response = await sendWarehouseState(token, { ...body, revision: revisions.get(key) });
      const result = await response.clone().json().catch(() => null);
      if (useAuthStore.getState().token === token) {
        if (result?.labels) confirmLabels(result.labels);
        if (Number.isInteger(result?.revision)) revisions.set(key, result.revision);
      }
      return response;
    });

  warehouseSaveQueues.set(key, { promise, sequence });
  try {
    const response = await promise;
    if (auth.user?.companyId && useAuthStore.getState().user?.companyId === auth.user.companyId) {
      useWarehouseSaveStatus.setState({savedLayout: {companyId: auth.user.companyId, shelves: body.shelves ?? []}});
    }
    if (warehouseSaveQueues.get(key)?.sequence === sequence && buildCurrentWarehousePersistenceSignature() === savedSignature) useWarehouseSaveStatus.setState({state:"saved",dirty:false,savedAt:Date.now()});
    window.dispatchEvent(new Event("warehouse-saved"));
    return response;
  } catch (error) {
    useWarehouseSaveStatus.setState({state:"error",dirty:true});
    throw error;
  } finally {
    const current = warehouseSaveQueues.get(key);
    if (current?.sequence === sequence) warehouseSaveQueues.delete(key);
  }
}

/**
 * Загрузка склада с сервера при наличии token и автосохранение (debounce).
 * Если пользователь успел изменить уже наполненный склад до ответа GET (например удалить стеллаж),
 * снимок с сервера не применяется — иначе ответ перезаписал бы локальные правки.
 * Пустой локальный старт не сохраняется поверх сервера: иначе новый подпользователь может затереть объекты.
 */
export function useWarehouseSync(token: string | null) {
  const user = useAuthStore((s) => s.user);
  const currentToken = useRef(token);
  currentToken.current = token;
  // Refreshing credentials does not change the warehouse being edited.
  const scopeKey = token && user?.companyId ? `${user.companyId}:${user.id}` : null;
  const [load, setLoad] = useState<{ key: string | null; status: 'ready' | 'error' }>();
  const hydrated = useRef(false);
  const userEditedWhileLoading = useRef(false);
  const isApplyingSnapshot = useRef(false);

  useEffect(() => {
    hydrated.current = false;
    userEditedWhileLoading.current = false;
    isApplyingSnapshot.current = false;
    confirmLabels({ shelves: [], pallets: [] });
    if (!token || !user?.companyId) return;
    if (scopeKey) revisions.delete(scopeKey);
    if(scopeKey)warehouseProductionVersions.delete(scopeKey);

    let cancelled = false;
    const loadingSignature = buildCurrentWarehousePersistenceSignature();
    (async () => {
      try {
        const res = await fetch('/api/warehouse/state', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as WarehouseSnapshot;
        if (cancelled) return;
        confirmLabels(data);
        if (scopeKey && data.revision != null) revisions.set(scopeKey, data.revision);
        useWarehouseSaveStatus.setState({savedLayout: {companyId: user.companyId, shelves: data.shelves ?? []}});
        setLoad({ key: scopeKey, status: 'ready' });
        const stockSignature=(items:WarehouseSnapshot['items'])=>JSON.stringify(items.map(i=>[i.id,i.quantity??1]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
        const edited=userEditedWhileLoading.current||buildCurrentWarehousePersistenceSignature()!==loadingSignature;
        if(scopeKey&&(!edited||stockSignature(buildCurrentWarehouseSnapshot().items)===stockSignature(data.items??[])))warehouseProductionVersions.set(scopeKey,data.productionStockVersion??0);

        if ((userEditedWhileLoading.current || buildCurrentWarehousePersistenceSignature() !== loadingSignature) && hasWarehouseObjects(buildCurrentWarehouseSnapshot())) {
          hydrated.current = true;
          void putWarehouseState(currentToken.current ?? token).catch((err) =>
            console.error('Склад: не удалось сохранить после локальных правок до загрузки', err),
          );
          return;
        }

        isApplyingSnapshot.current = true;
        try {
          useWarehouseStore.getState().applyServerSnapshot({
            shelves: data.shelves ?? [],
            pallets: data.pallets ?? [],
            boxes: data.boxes ?? [],
            items: data.items ?? [],
            layerAddTargetByPallet: data.layerAddTargetByPallet ?? {},
            nextId: data.nextId ?? 1,
            pendingItemDims: data.pendingItemDims ?? null,
            floorZones: data.floorZones,
            floorPlan: data.floorPlan,
            rooms: data.rooms,
            activeRoomId: data.activeRoomId,
            activeFloorIndex: data.activeFloorIndex,
            sceneObjects: data.sceneObjects,
            warehouse2DPlans: data.warehouse2DPlans,
            gpsHome: data.gpsHome,
          });
        } finally {
          isApplyingSnapshot.current = false;
        }
      } catch (e) {
        if (!cancelled) setLoad({ key: scopeKey, status: 'error' });
        console.error('Склад: не удалось загрузить', e);
      } finally {
        if (!cancelled) hydrated.current = true;
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [scopeKey]);

  /** Любое изменение стора до гидрации — не затирать ответом GET. */
  useEffect(() => {
    if (!token || !user?.companyId) return;
    let lastSignature = buildCurrentWarehousePersistenceSignature();
    const unsub = useWarehouseStore.subscribe((state, previous) => {
      if (!persistenceChanged(state, previous)) return;
      if (hydrated.current || isApplyingSnapshot.current) return;
      const nextSignature = buildCurrentWarehousePersistenceSignature();
      if (nextSignature === lastSignature) return;
      lastSignature = nextSignature;
      userEditedWhileLoading.current = true;
    });
    return unsub;
  }, [scopeKey]);

  useEffect(() => {
    if (!token || !user?.companyId) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    let pendingSave = false;
    let lastSignature = buildCurrentWarehousePersistenceSignature();

    const save = () => {
      if (!hydrated.current || useWarehouseStore.getState().objectRotationDragging) return;
      pendingSave = false;
      void putWarehouseState(currentToken.current ?? token).catch((err) => console.error('Склад: не удалось сохранить', err));
    };

    useWarehouseSaveStatus.setState({retry:save});
    const beforeUnload = (event: BeforeUnloadEvent) => { if (useWarehouseSaveStatus.getState().dirty) {event.preventDefault();event.returnValue='';} };
    const online = () => { if (useWarehouseSaveStatus.getState().dirty) save(); };
    window.addEventListener('beforeunload',beforeUnload);
    window.addEventListener('online',online);
    const unsub = useWarehouseStore.subscribe((state, previous) => {
      const gestureEnded = previous.objectRotationDragging && !state.objectRotationDragging;
      if (state.objectRotationDragging) {
        if (timer) { clearTimeout(timer); timer = null; }
        return;
      }
      if (!persistenceChanged(state, previous) && !gestureEnded) return;
      const nextSignature = buildCurrentWarehousePersistenceSignature();
      if (nextSignature === lastSignature && !pendingSave) return;
      lastSignature = nextSignature;
      if (!hydrated.current) return;
      pendingSave = true;
      useWarehouseSaveStatus.setState({dirty:true,state:"saving"});
      if (timer) clearTimeout(timer);
      timer = setTimeout(save, DEBOUNCE_MS);
    });

    return () => {
      unsub();
      if(pendingSave && hydrated.current && useAuthStore.getState().user?.companyId === user.companyId) void putWarehouseState(currentToken.current ?? token).catch(console.error);
      window.removeEventListener("beforeunload",beforeUnload);
      window.removeEventListener("online",online);
      if (timer) clearTimeout(timer);
    };
  }, [scopeKey]);
  return load?.key === scopeKey ? load.status : 'loading';
}
