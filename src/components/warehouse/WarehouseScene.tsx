import { PendingWarehouseItems } from './PendingWarehouseItems';
import { Canvas } from '@react-three/fiber';
import { AdaptiveSceneResolution } from './AdaptiveSceneResolution';
import { CursorPaste } from './CursorPaste';
import { WarehouseCopyControls, WarehouseCopyGhosts } from './WarehouseCopyPreview';
import * as THREE from 'three';
import { WarehouseFloor } from './WarehouseFloor';
import { FloorZones } from './FloorZones';
import { ShelfMesh } from './ShelfMesh';
import { GroundBoxMesh } from './GroundBoxMesh';
import { GroundItemMesh } from './GroundItemMesh';
import { GroundPalletMesh } from './GroundPalletMesh';
import { NavigationRoute } from './NavigationRoute';
import { VirtualWorkers } from './VirtualWorkers';
import { WarehouseCameraRig } from './WarehouseCameraRig';
import { SceneObjectMesh } from './SceneObjectMesh';
import { ShelfDoubleClickHint } from './ShelfDoubleClickHint';
import { resetShelfContentClick } from './shelfContentClick';
import { ShelfCornerRotationHandle } from './ShelfCornerRotationHandle';
import { ObjectRotationProjection } from './ObjectRotationProjection';
import { isTextInput, shortcutKey } from './keyboardShortcut';
import { extendFloorToPoints } from './autoFloorBounds';
import { useWarehouseStore, normalizeSceneObjectSize, PALLET_SLOT_X, PALLET_DEPTH_M, type Tool, type WarehouseSceneObject } from '@/store/warehouseStore';
import { companyHasFeature, useAuthStore, type CompanyFeature } from '@/store/authStore';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { EW_SCENE } from '@/lib/editorialWarehouse';
import { toast } from 'sonner';
import { Maximize2, Minus, Plus } from 'lucide-react';

type WarehouseSceneProps = {
  shadowsEnabled?: boolean;
};

const TOOL_SHORTCUTS: Record<string, { tool: Tool; label: string; feature?: CompanyFeature; editOnly?: boolean }> = {
  g: { tool: 'move', label: 'Переместить', editOnly: true },
  e: { tool: 'zoneResize', label: 'Размер зоны', editOnly: true },
  v: { tool: 'select', label: 'Выбрать' },
  s: { tool: 'shelf', label: 'Стеллаж', feature: 'shelves', editOnly: true },
  z: { tool: 'zone', label: 'Зона', feature: 'zones', editOnly: true },
  p: { tool: 'pallet', label: 'Палета', feature: 'pallets', editOnly: true },
  b: { tool: 'box', label: 'Коробка', feature: 'boxes', editOnly: true },
  i: { tool: 'item', label: 'Товар', feature: 'items', editOnly: true },
  o: { tool: 'coil', label: 'Бублик', feature: 'coils', editOnly: true },
  m: { tool: 'sceneObject', label: 'Объект', editOnly: true },
  d: { tool: 'delete', label: 'Удалить', editOnly: true },
};

function buildGridLinePositions(floorPlan: { width: number; depth: number; centerX: number; centerZ: number }) {
  const minX = floorPlan.centerX - floorPlan.width / 2;
  const maxX = floorPlan.centerX + floorPlan.width / 2;
  const minZ = floorPlan.centerZ - floorPlan.depth / 2;
  const maxZ = floorPlan.centerZ + floorPlan.depth / 2;
  const points: number[] = [];

  for (let x = Math.ceil(minX); x <= Math.floor(maxX); x += 1) {
    points.push(x, 0, minZ, x, 0, maxZ);
  }

  for (let z = Math.ceil(minZ); z <= Math.floor(maxZ); z += 1) {
    points.push(minX, 0, z, maxX, 0, z);
  }

  points.push(minX, 0, minZ, maxX, 0, minZ);
  points.push(minX, 0, maxZ, maxX, 0, maxZ);
  points.push(minX, 0, minZ, minX, 0, maxZ);
  points.push(maxX, 0, minZ, maxX, 0, maxZ);

  return new Float32Array(points);
}

function WarehouseMeterGrid({ floorPlan }: { floorPlan: { width: number; depth: number; centerX: number; centerZ: number } }) {
  const { width, depth, centerX, centerZ } = floorPlan;
  const gridKey = `${width}:${depth}:${centerX}:${centerZ}`;
  const cellPositions = useMemo(
    () => buildGridLinePositions({ width, depth, centerX, centerZ }),
    [width, depth, centerX, centerZ],
  );

  return (
    <group position={[0, 0.012, 0]}>
      <lineSegments key={gridKey} frustumCulled={false}>
        <bufferGeometry key={`geometry:${gridKey}`}>
          <bufferAttribute attach="attributes-position" array={cellPositions} count={cellPositions.length / 3} itemSize={3} />
        </bufferGeometry>
        <lineBasicMaterial color={EW_SCENE.gridCell} transparent opacity={0.46} depthWrite={false} depthTest />
      </lineSegments>
    </group>
  );
}

function getSceneObjectFloorCorners(object: WarehouseSceneObject): [number, number][] {
  const [x, , z] = object.position;
  const size = normalizeSceneObjectSize(object.kind, object);
  const width = size.sizeW;
  const depth = size.sizeD;
  const rotation = Number(object.rotation) || 0;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return [
    [-width / 2, -depth / 2],
    [width / 2, -depth / 2],
    [width / 2, depth / 2],
    [-width / 2, depth / 2],
  ].map(([localX, localZ]) => [
    x + localX * cos + localZ * sin,
    z - localX * sin + localZ * cos,
  ] as [number, number]);
}

function buildUnifiedFloorBounds({
  objects,
  floorPlan,
  extraPoints = [],
}: {
  objects: WarehouseSceneObject[];
  floorPlan: { width: number; depth: number; centerX: number; centerZ: number };
  extraPoints?: [number, number][];
}) {
  const planObjects = objects.filter((object) => object.kind !== 'floor');
  const points = [...planObjects.flatMap(getSceneObjectFloorCorners), ...extraPoints].filter((p) => p.every(Number.isFinite));
  if (!points.length) return floorPlan;
  return extendFloorToPoints(floorPlan, points);
}

export const WarehouseScene = ({ shadowsEnabled = false }: WarehouseSceneProps) => {
  const [rotationProjectionId, setRotationProjectionId] = useState<string | null>(null);
  const [zoomPercent, setZoomPercent] = useState(100);
  const shelves = useWarehouseStore((s) => s.shelves);
  const pallets = useWarehouseStore((s) => s.pallets);
  const boxes = useWarehouseStore((s) => s.boxes);
  const items = useWarehouseStore((s) => s.items);
  const floorPlan = useWarehouseStore((s) => s.floorPlan);
  const sceneObjects = useWarehouseStore((s) => s.sceneObjects);
  const zones = useWarehouseStore((s) => s.floorZones);
  const activeRoomId = useWarehouseStore((s) => s.activeRoomId);
  const activeFloorIndex = useWarehouseStore((s) => s.activeFloorIndex);
  const undoLastChange = useWarehouseStore((s) => s.undoLastChange);
  const redoLastChange = useWarehouseStore((s) => s.redoLastChange);
  const setTool = useWarehouseStore((s) => s.setTool);
  const selectItem = useWarehouseStore((s) => s.selectItem);
  const user = useAuthStore((s) => s.user);
  const canEditWarehouse = useAuthStore((s) => {
    const currentUser = s.user;
    if (!currentUser) return false;
    if (currentUser.role === 'admin' || currentUser.role === 'director') return true;
    return currentUser.permissions.includes('edit_warehouse');
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (useWarehouseStore.getState().copyPreview) return;
      if (event.defaultPrevented || isTextInput(event.target)) return;
      const key = shortcutKey(event);
      if ((key === 'delete' || key === 'backspace') && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        if (event.repeat) return;
        if (!canEditWarehouse) { toast.error('Нет прав на редактирование склада'); return; }
        const state = useWarehouseStore.getState();
        if (state.objectRotationDragging) return;
        if (state.deleteSelectedObject()) toast.success('Объект удалён. Ctrl+Z — отменить');
        else toast.info('Выберите объект для удаления');
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && (key === 'c' || key === 'v')) {
        if (event.repeat) return;
        const state = useWarehouseStore.getState();
        if (key === 'c') {
          if (state.copySelectedObject()) {
            event.preventDefault();
            toast.success('Объект скопирован');
          }
        } else {
          if (!canEditWarehouse) { toast.error('Нет прав на редактирование склада'); return; }
          event.preventDefault();
          window.dispatchEvent(new CustomEvent('warehouse-paste-at-cursor'));
        }
        return;
      }
      const isUndoShortcut = (event.ctrlKey || event.metaKey) && !event.shiftKey && key === 'z';
      const isRedoShortcut = (event.ctrlKey || event.metaKey) && ((event.shiftKey && key === 'z') || key === 'y');

      if (isUndoShortcut) {
        event.preventDefault();
        if (undoLastChange()) {
          toast.success('Последнее действие отменено');
        } else {
          toast.info('Нечего отменять');
        }
        return;
      }

      if (isRedoShortcut) {
        event.preventDefault();
        if (redoLastChange()) {
          toast.success('Действие повторено');
        } else {
          toast.info('Нечего повторять');
        }
        return;
      }

      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;

      // Physical shortcuts must work with both Latin and Cyrillic keyboard layouts.
      if (key === 'r') {
        event.preventDefault();
        if (!canEditWarehouse) {
          toast.error('Нет прав на редактирование склада');
          return;
        }
        setTool('move');
        const state = useWarehouseStore.getState();
        const selectedId = state.selectedItemId ?? state.selectedShelfId;
        const type = state.selectedItemId ? state.selectedObjectType : state.selectedShelfId ? 'shelf' : null;
        const object = type === 'shelf' ? state.shelves.find(row => row.id === selectedId)
          : type === 'pallet' ? state.pallets.find(row => row.id === selectedId)
            : type === 'box' ? state.boxes.find(row => row.id === selectedId)
              : type === 'item' ? state.items.find(row => row.id === selectedId)
                : type === 'sceneObject' ? state.sceneObjects.find(row => row.id === selectedId) : null;
        if (!selectedId || !object || (type !== 'shelf' && type !== 'pallet' && type !== 'box' && type !== 'item' && type !== 'sceneObject')) {
          toast.info('Выберите объект для поворота');
          return;
        }
        state.setObjectRotation(selectedId, type, (object.rotation ?? 0) - Math.PI / 2, true);
        return;
      }
      const shortcut = TOOL_SHORTCUTS[key];
      if (!shortcut) return;
      event.preventDefault();
      if (shortcut.editOnly && !canEditWarehouse) {
        toast.error('Нет прав на редактирование склада');
        return;
      }
      if (shortcut.feature && !companyHasFeature(user, shortcut.feature)) {
        toast.error(`Функция «${shortcut.label}» выключена для этой компании`);
        return;
      }
      setTool(shortcut.tool);
      toast.info(`Режим: ${shortcut.label}`);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canEditWarehouse, redoLastChange, setTool, undoLastChange, user]);

  const inActiveScope = (object: { roomId?: string; floorIndex?: number }) =>
    (object.roomId ?? activeRoomId) === activeRoomId && (object.floorIndex ?? 0) === activeFloorIndex;
  const visibleShelves = shelves.filter(inActiveScope);
  const visibleShelfIds = new Set(visibleShelves.map((shelf) => shelf.id));
  const visiblePallets = pallets.filter((pallet) =>
    pallet.shelfId ? visibleShelfIds.has(pallet.shelfId) && inActiveScope(pallet) : Boolean(pallet.groundPosition) && inActiveScope(pallet),
  );
  const visiblePalletIds = new Set(visiblePallets.map((pallet) => pallet.id));
  const visibleBoxes = boxes.filter((box) => {
    if (box.shelfId) return visibleShelfIds.has(box.shelfId);
    if (box.parentPalletId) return visiblePalletIds.has(box.parentPalletId);
    return Boolean(box.groundPosition) && inActiveScope(box);
  });
  const visibleBoxIds = new Set(visibleBoxes.map((box) => box.id));
  const visibleItems = items.filter((item) => {
    if (item.palletId) return visiblePalletIds.has(item.palletId);
    if (item.boxId) return visibleBoxIds.has(item.boxId);
    if (item.shelfId) return visibleShelfIds.has(item.shelfId) && inActiveScope(item);
    return Boolean(item.groundPosition) && inActiveScope(item);
  });
  const groundBoxes = visibleBoxes.filter((box) => !box.parentPalletId && !box.shelfId && box.groundPosition);
  const groundPallets = visiblePallets.filter((pallet) => !pallet.shelfId && pallet.groundPosition);
  const groundItems = visibleItems.filter((item) => !item.palletId && !item.boxId && !item.shelfId && item.groundPosition);
  const activeSceneObjects = sceneObjects.filter((object) => object.roomId === activeRoomId && object.floorIndex === activeFloorIndex);
  const corners = (x: number, z: number, width: number, depth: number, rotation = 0): [number, number][] => {
    const cos = Math.cos(rotation), sin = Math.sin(rotation);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sz]) => [x + sx * width / 2 * cos + sz * depth / 2 * sin, z - sx * width / 2 * sin + sz * depth / 2 * cos]);
  };
  const extraPoints: [number, number][] = [
    ...visibleShelves.flatMap((s) => corners(s.position[0], s.position[2], s.width, s.depth, s.rotation)),
    ...groundPallets.flatMap((p) => corners(p.groundPosition![0], p.groundPosition![1], p.sizeW ?? PALLET_SLOT_X, p.sizeD ?? PALLET_DEPTH_M, p.rotation)),
    ...groundBoxes.flatMap((b) => corners(b.groundPosition![0], b.groundPosition![1], b.sizeW, b.sizeD, b.rotation)),
    ...groundItems.flatMap((i) => corners(i.groundPosition![0], i.groundPosition![1], i.sizeW, i.sizeD, i.rotation)),
    ...zones.filter(inActiveScope).flatMap((z) => [[z.minX, z.minZ], [z.maxX, z.maxZ]] as [number, number][]),
  ];
  const unifiedFloorBounds = buildUnifiedFloorBounds({ objects: activeSceneObjects, floorPlan, extraPoints });
  useEffect(() => {
    if (!canEditWarehouse) return;
    const current = useWarehouseStore.getState();
    if (current.floorPlan.width === unifiedFloorBounds.width && current.floorPlan.depth === unifiedFloorBounds.depth && current.floorPlan.centerX === unifiedFloorBounds.centerX && current.floorPlan.centerZ === unifiedFloorBounds.centerZ) return;
    useWarehouseStore.setState({ floorPlan: unifiedFloorBounds, rooms: current.rooms.map((room) => room.id === activeRoomId ? { ...room, floorPlan: unifiedFloorBounds } : room) });
  }, [canEditWarehouse, activeRoomId, unifiedFloorBounds.width, unifiedFloorBounds.depth, unifiedFloorBounds.centerX, unifiedFloorBounds.centerZ]);
  const visibleSceneObjects = activeSceneObjects.filter((object) => !(object.id.startsWith('plan2d:') && object.kind === 'floor'));

  return (
    <div className="relative h-full w-full">
      <Canvas
        onPointerMissed={(event) => {
          if (useWarehouseStore.getState().copyPreview) return;
          if (event.button !== 0) return;
          const tool = useWarehouseStore.getState().selectedTool;
          if (tool === 'select' || tool === 'move' || tool === 'rotate') {
            resetShelfContentClick();
            selectItem(null);
          }
        }}
        shadows={shadowsEnabled ? 'percentage' : false}
        camera={{ position: [0, 22, 19], fov: 50, near: 0.1, far: 120 }}
        style={{ width: '100%', height: '100%', background: EW_SCENE.canvasBg }}
        gl={{
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.05,
        }}
      >
        <Suspense fallback={null}>
        <AdaptiveSceneResolution />
        <color attach="background" args={[EW_SCENE.canvasBg]} />

        <ambientLight intensity={0.48} color={EW_SCENE.lightKey} />
        <hemisphereLight
          color={EW_SCENE.hemisphereSky}
          groundColor={EW_SCENE.hemisphereGround}
          intensity={0.72}
        />
        <directionalLight
          position={[15, 22, 12]}
          intensity={1.55}
          color={EW_SCENE.lightKey}
          castShadow={shadowsEnabled}
          shadow-mapSize-width={2048}
          shadow-mapSize-height={2048}
          shadow-bias={-0.00015}
          shadow-normalBias={0.06}
          shadow-camera-left={-32}
          shadow-camera-right={32}
          shadow-camera-top={32}
          shadow-camera-bottom={-32}
          shadow-camera-near={0.5}
          shadow-camera-far={64}
        />
        <directionalLight
          position={[-14, 16, -10]}
          intensity={0.42}
          color={EW_SCENE.lightFill}
        />
        <pointLight
          position={[-8, 12, -8]}
          intensity={0.22}
          color={EW_SCENE.lightRim}
          distance={48}
          decay={2}
        />

        <WarehouseFloor receiveShadows={shadowsEnabled} surfaceBounds={unifiedFloorBounds} />

        <FloorZones />

        <NavigationRoute />

        <WarehouseMeterGrid floorPlan={unifiedFloorBounds} />

        {visibleShelves.map((shelf) => {
          const shelfPallets = visiblePallets.filter((p) => p.shelfId === shelf.id);
          const shelfBoxes = visibleBoxes.filter((b) => b.shelfId === shelf.id);
          const palletIds = new Set(shelfPallets.map((p) => p.id));
          const boxIds = new Set(shelfBoxes.map((b) => b.id));
          const shelfItems = visibleItems.filter((i) =>
            (i.palletId && palletIds.has(i.palletId)) ||
            (i.boxId && boxIds.has(i.boxId)) ||
            (!i.palletId && !i.boxId && i.shelfId === shelf.id)
          );
          return (
            <ShelfMesh key={shelf.id} shelf={shelf} pallets={shelfPallets} boxes={shelfBoxes} items={shelfItems} />
          );
        })}

        {groundBoxes.map((box) => (
          <GroundBoxMesh key={box.id} box={box} />
        ))}

        {groundPallets.map((pallet) => (
          <GroundPalletMesh key={pallet.id} pallet={pallet} boxes={visibleBoxes} shadowsEnabled={shadowsEnabled} />
        ))}

        {groundItems.map((item) => (
          <GroundItemMesh key={item.id} item={item} />
        ))}


        {visibleSceneObjects.map((object) => (
          <SceneObjectMesh key={object.id} object={object} />
        ))}

        <ShelfCornerRotationHandle angleHiddenForId={rotationProjectionId} />
        <CursorPaste />
        <WarehouseCopyGhosts />
        <ObjectRotationProjection onActiveChange={setRotationProjectionId} />

        <VirtualWorkers />

        <WarehouseCameraRig />
        </Suspense>
      </Canvas>
      <ShelfDoubleClickHint />
      <WarehouseCopyControls />
      <PendingWarehouseItems />
      <div className="plan-zoom absolute bottom-4 right-4 z-10" aria-label="Масштаб 3D-сцены">
        <button type="button" className="plan-icon-button" title="Уменьшить масштаб" aria-label="Уменьшить масштаб" onClick={() => { setZoomPercent(v => Math.max(50, v - 10)); window.dispatchEvent(new CustomEvent('warehouse-camera-zoom', { detail: { factor: 1 / 1.1 } })); }}><Minus size={17} /></button>
        <button type="button" className="plan-zoom-value" title="Показать весь план" onClick={() => { setZoomPercent(100); window.dispatchEvent(new Event('warehouse-camera-fit')); }}>{zoomPercent}%</button>
        <button type="button" className="plan-icon-button" title="Увеличить масштаб" aria-label="Увеличить масштаб" onClick={() => { setZoomPercent(v => v + 10); window.dispatchEvent(new CustomEvent('warehouse-camera-zoom', { detail: { factor: 1.1 } })); }}><Plus size={17} /></button>
        <span className="plan-divider" />
        <button type="button" className="plan-icon-button" title="Показать весь план" aria-label="Показать весь план" onClick={() => { setZoomPercent(100); window.dispatchEvent(new Event('warehouse-camera-fit')); }}><Maximize2 size={16} /></button>
      </div>
    </div>
  );
};
