import { BEAM_LENGTH_M, DEFAULT_COIL_LENGTH_M, DEFAULT_COIL_OUTER_DIAMETER_M, PALLET_DEPTH_M, PALLET_SLOT_X, getDefaultSceneObjectSize, normalizeSceneObjectSize, useWarehouseStore } from '@/store/warehouseStore';
import { useCanEditWarehouse } from '@/store/authStore';
import { ThreeEvent, useFrame } from '@react-three/fiber';
import { toast } from 'sonner';
import { EW_SCENE } from '@/lib/editorialWarehouse';
import { Html, Line } from '@react-three/drei';
import * as THREE from 'three';
import { resetShelfContentClick } from './shelfContentClick';
import { footprintsOverlap } from './wallCollision';
import { useEffect, useMemo, useRef, useState } from 'react';
import { findRooms, inside, type PlanRoom } from './plannerGeometry';
import { FLOOR_ZONE_COLORS } from '@/store/warehouseStore';
import { polygonCoveredByZones } from './zoneOverlap';

const HANDLE_INSET_M = 1.2;
const SHRINK_HANDLE_INSET_M = 2.2;
const floorInteractionPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const floorInteractionPoint = new THREE.Vector3();

function FloorDimensionLabel({ position, value, label, axis }: {
  position: [number, number, number]; value: number; label: string; axis: 'width' | 'depth';
}) {
  const labelRef = useRef<HTMLDivElement>(null);
  const vectors = useMemo(() => [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], []);
  useFrame(({ camera, size }) => {
    const node = labelRef.current;
    if (!node) return;
    const [projected, tangent, outside] = vectors;
    projected.set(...position).project(camera);
    tangent.set(position[0] + (axis === 'width' ? 1 : 0), position[1], position[2] + (axis === 'depth' ? 1 : 0)).project(camera);
    outside.set(position[0] - (axis === 'depth' ? 1 : 0), position[1], position[2] - (axis === 'width' ? 1 : 0)).project(camera);
    const dx = (tangent.x - projected.x) * size.width;
    const dy = -(tangent.y - projected.y) * size.height;
    let angle = Math.atan2(dy, dx);
    if (angle > Math.PI / 2) angle -= Math.PI;
    if (angle < -Math.PI / 2) angle += Math.PI;
    const nx = -Math.sin(angle), ny = Math.cos(angle);
    const side = nx * (outside.x - projected.x) * size.width - ny * (outside.y - projected.y) * size.height >= 0 ? 1 : -1;
    node.style.transform = `translate(${nx * side * 15}px, ${ny * side * 15}px) rotate(${angle}rad)`;
    const opacity = projected.z < -1 || projected.z > 1 ? 0 : 1;
    node.style.opacity = String(opacity);
    node.style.visibility = opacity === 0 ? 'hidden' : 'visible';
    node.setAttribute('aria-hidden', String(opacity === 0));
  });
  return <Html position={position} center zIndexRange={[9, 0]} style={{ pointerEvents: 'none' }}>
    <div ref={labelRef} aria-label={`${label}: ${value} м`} style={{ opacity: 0, font: '500 11px/1 Inter, sans-serif', color: '#526882', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', textShadow: '0 0 3px #f0f4f8, 0 0 3px #f0f4f8' }}>
      {new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(value)} м
    </div>
  </Html>;
}

// Gently capture grid intersections without preventing precise placement.
function zoneCorner(x: number, z: number, free: boolean): [number, number] {
  const snap = (value: number) => Math.abs(value - Math.round(value)) <= 0.12 ? Math.round(value) : value;
  return free ? [x, z] : [snap(x), snap(z)];
}

function FloorSizeButton({
  position,
  label,
  onClick,
  tone = 'dark',
}: {
  position: [number, number, number];
  label: string;
  onClick: (e: ThreeEvent<MouseEvent>) => void;
  tone?: 'dark' | 'light';
}) {
  return (
    <group position={position}>
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        onClick={onClick}
        onPointerOver={(e) => {
          e.stopPropagation();
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          document.body.style.cursor = '';
        }}
      >
        <circleGeometry args={[0.34, 40]} />
        <meshBasicMaterial color={tone === 'dark' ? '#020617' : '#ffffff'} transparent opacity={tone === 'dark' ? 0.92 : 0.96} depthWrite={false} />
      </mesh>
      <Html center distanceFactor={18} style={{ pointerEvents: 'none' }}>
        <div
          className={`flex h-9 w-9 items-center justify-center rounded-full border text-xl font-black leading-none shadow-[0_10px_30px_rgba(15,23,42,0.22)] ${
            tone === 'dark'
              ? 'border-white/70 bg-slate-950 text-white'
              : 'border-slate-300 bg-white/95 text-slate-950'
          }`}
        >
          {label}
        </div>
      </Html>
    </group>
  );
}

type WarehouseFloorProps = {
  receiveShadows?: boolean;
  surfaceBounds?: { width: number; depth: number; centerX: number; centerZ: number };
};

export const WarehouseFloor = ({ receiveShadows = false, surfaceBounds }: WarehouseFloorProps) => {
  const addShelf = useWarehouseStore((s) => s.addShelf);
  const addGroundPallet = useWarehouseStore((s) => s.addGroundPallet);
  const addGroundBox = useWarehouseStore((s) => s.addGroundBox);
  const addGroundItem = useWarehouseStore((s) => s.addGroundItem);
  const addSceneObject = useWarehouseStore((s) => s.addSceneObject);
  const selectedSceneObjectKind = useWarehouseStore((s) => s.selectedSceneObjectKind);
  const selectItem = useWarehouseStore((s) => s.selectItem);
  const storedFloorPlan = useWarehouseStore((s) => s.floorPlan);
  const floorPlan = surfaceBounds ?? storedFloorPlan;
  const expandFloor = useWarehouseStore((s) => s.expandFloor);
  const shrinkFloor = useWarehouseStore((s) => s.shrinkFloor);
  const selectedTool = useWarehouseStore((s) => s.selectedTool);
  const userLocationPickMode = useWarehouseStore((s) => s.userLocationPickMode);
  const setNavigationUserPosition = useWarehouseStore((s) => s.setNavigationUserPosition);
  const zoneDrawing = useRef(false);
  const zoneCapture = useRef<{ target: Element; id: number } | null>(null);
  const addFloorZoneFromCorners = useWarehouseStore((s) => s.addFloorZoneFromCorners);
  const setZoneDrawFirstCorner = useWarehouseStore((s) => s.setZoneDrawFirstCorner);
  const setZoneDrawCurrentPoint = useWarehouseStore((s) => s.setZoneDrawCurrentPoint);
  const canEditWarehouse = useCanEditWarehouse();
  const plans = useWarehouseStore((s) => s.warehouse2DPlans);
  const roomId = useWarehouseStore((s) => s.activeRoomId);
  const floorIndex = useWarehouseStore((s) => s.activeFloorIndex);
  const kind = useWarehouseStore((s) => s.selectedZoneKind);
  const zones = useWarehouseStore((s) => s.floorZones);
  const rooms = useMemo(() => findRooms(plans[`${roomId}:${floorIndex}`]?.elements ?? []), [plans, roomId, floorIndex]);
  const unfilledRooms = useMemo(() => rooms.filter((room) => !polygonCoveredByZones(room.points, zones.filter((zone) => (zone.roomId ?? roomId) === roomId && (zone.floorIndex ?? 0) === floorIndex))), [rooms, zones, roomId, floorIndex]);
  const fillableRooms = useMemo(() => rooms.filter((room) => !polygonCoveredByZones(room.points, zones.filter((zone) => zone.kind === kind && (zone.roomId ?? roomId) === roomId && (zone.floorIndex ?? 0) === floorIndex))), [rooms, zones, kind, roomId, floorIndex]);
  const [hoverRoom, setHoverRoom] = useState<PlanRoom | null>(null);
  const hoverShape = useMemo(() => {
    const shape = new THREE.Shape();
    hoverRoom?.points.forEach(([x, z], i) => i ? shape.lineTo(x, -z) : shape.moveTo(x, -z));
    if (hoverRoom?.points.length) shape.closePath();
    return shape;
  }, [hoverRoom]);
  useEffect(() => {
    const cancel = () => {
      zoneDrawing.current = false;
      const capture = zoneCapture.current;
      zoneCapture.current = null;
      if (capture?.target.hasPointerCapture?.(capture.id)) capture.target.releasePointerCapture(capture.id);
      setZoneDrawFirstCorner(null);
    };
    window.addEventListener('blur', cancel);
    return () => { window.removeEventListener('blur', cancel); cancel(); };
  }, [selectedTool, setZoneDrawFirstCorner]);
  const halfW = floorPlan.width / 2;
  const halfD = floorPlan.depth / 2;
  const cx = floorPlan.centerX;
  const cz = floorPlan.centerZ;

  const handleExpand = (direction: 'left' | 'right' | 'top' | 'bottom') => (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (!canEditWarehouse) return;
    expandFloor(direction);
    toast.success('Пол расширен на 10 м');
  };

  const handleShrink = (direction: 'left' | 'right' | 'top' | 'bottom') => (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (!canEditWarehouse) return;
    const changed = shrinkFloor(direction);
    if (changed) toast.success('Пол уменьшен на 10 м');
    else toast.info('Достигнут минимальный размер пола');
  };

  const getFloorPointerPoint = (e: ThreeEvent<PointerEvent | MouseEvent>) => {
    if (!e.ray.intersectPlane(floorInteractionPlane, floorInteractionPoint)) return null;
    return {
      x: floorInteractionPoint.x,
      z: floorInteractionPoint.z,
    };
  };

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    const pointerPoint = getFloorPointerPoint(e);
    if (!pointerPoint) return;
    const { x, z } = pointerPoint;

    if (userLocationPickMode) {
      setNavigationUserPosition([x, z]);
      toast.success('Точка «где я» сохранена');
      return;
    }

    const placementHitsWall = (center: [number, number], width: number, depth: number) => {
      const state = useWarehouseStore.getState();
      return state.sceneObjects.some((object) => {
        if (object.kind !== 'wall' || object.roomId !== state.activeRoomId || object.floorIndex !== state.activeFloorIndex) return false;
        const size = normalizeSceneObjectSize(object.kind, object);
        return footprintsOverlap(
          { center, width, depth, rotation: 0 },
          { center: [object.position[0], object.position[2]], width: size.sizeW, depth: size.sizeD, rotation: object.rotation },
        );
      });
    };

    if (selectedTool === 'zone' && canEditWarehouse) {
      if (e.detail === 2) {
        const room = fillableRooms.find((r) => inside([x, z], r.points));
        if (room) { useWarehouseStore.getState().addFloorZonePolygon(room.points); toast.success('Помещение заполнено зоной'); }
      }
      return;
    }

    if (selectedTool === 'shelf' && canEditWarehouse) {
      if (placementHitsWall([x, z], BEAM_LENGTH_M, PALLET_DEPTH_M)) {
        toast.error('Стеллаж нельзя поставить сквозь стену');
        return;
      }
      if (!addShelf([x, 0, z])) toast.error('Здесь стеллаж пересечётся с другим объектом');
    } else if (selectedTool === 'pallet' && canEditWarehouse) {
      if (placementHitsWall([x, z], PALLET_SLOT_X, PALLET_DEPTH_M)) {
        toast.error('Палету нельзя поставить сквозь стену');
        return;
      }
      const createdId = addGroundPallet([x, z]);
      if (createdId) {
        toast.success('Палета поставлена в зоне хранения');
      } else {
        toast.error('Палету можно поставить только на свободное место в зоне хранения');
      }
    } else if (selectedTool === 'box' && canEditWarehouse) {
      if (placementHitsWall([x, z], 0.5, 0.5)) {
        toast.error('Коробку нельзя поставить сквозь стену');
        return;
      }
      const createdId = addGroundBox([x, z]);
      if (createdId) {
        toast.success('Коробка поставлена в зоне хранения');
      } else {
        toast.error('Коробку можно поставить только на свободное место в зоне хранения');
      }
    } else if ((selectedTool === 'item' || selectedTool === 'coil') && canEditWarehouse) {
      const dims = selectedTool === 'coil'
        ? { sizeW: DEFAULT_COIL_OUTER_DIAMETER_M, sizeD: DEFAULT_COIL_LENGTH_M }
        : useWarehouseStore.getState().pendingItemDims;
      if (placementHitsWall([x, z], dims.sizeW, dims.sizeD)) {
        toast.error('Товар нельзя поставить сквозь стену');
        return;
      }
      const createdId = addGroundItem([x, z], selectedTool === 'coil' ? 'coil' : 'product');
      if (createdId) {
        toast.success(selectedTool === 'coil' ? 'Бублик поставлен в зоне хранения' : 'Товар поставлен в зоне хранения');
      } else {
        toast.error(selectedTool === 'coil' ? 'Бублик можно поставить только в зоне хранения' : 'Товар можно поставить только на свободное место в зоне хранения');
      }
    } else if (selectedTool === 'sceneObject' && canEditWarehouse) {
      if (!['wall', 'door', 'window', 'entrance', 'exit', 'gate'].includes(selectedSceneObjectKind)) {
        const size = getDefaultSceneObjectSize(selectedSceneObjectKind);
        if (placementHitsWall([x, z], size.sizeW, size.sizeD)) {
          toast.error('Объект нельзя поставить сквозь стену');
          return;
        }
      }
      const createdId = addSceneObject([x, z]);
      if (createdId) {
        selectItem(createdId, 'sceneObject');
        toast.success(selectedSceneObjectKind === 'wall' ? 'Стена добавлена — задайте размеры' : 'Объект добавлен на 3D-карту');
      } else {
        toast.error('Место занято другим объектом');
      }
    } else if (selectedTool === 'move' && canEditWarehouse && useWarehouseStore.getState().selectedObjectType === 'box') {
      const state = useWarehouseStore.getState();
      const box = state.boxes.find(row => row.id === state.selectedItemId);
      if (!box || placementHitsWall([x, z], box.sizeW, box.sizeD) ||
          state.moveSelectedObjectToPosition([x, z], true) !== 'ok') {
        toast.error('Не удалось поставить коробку в это место');
        return;
      }
      toast.success('Коробка перемещена');
    } else if (selectedTool === 'select' || selectedTool === 'move' || selectedTool === 'rotate') {
      resetShelfContentClick();
      selectItem(null);
    }
  };

  return (
    <group>
      {selectedTool === 'zone' && hoverRoom && unfilledRooms.some((r) => r.id === hoverRoom.id) && !zoneDrawing.current && <group>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.04, 0]} raycast={() => {}}>
          <shapeGeometry args={[hoverShape]} /><meshBasicMaterial color={FLOOR_ZONE_COLORS[kind]} transparent opacity={0.2} depthWrite={false} />
        </mesh>
        <Html position={[hoverRoom.center[0], 0.1, hoverRoom.center[1]]} center style={{ pointerEvents: 'none' }}>
          <div className="animate-in fade-in zoom-in-95 rounded-xl border border-white bg-white/95 px-3 py-2 text-xs text-slate-700 shadow-lg">
            <span className="mr-2 inline-block h-3 w-3 animate-pulse rounded-full" style={{ background: FLOOR_ZONE_COLORS[kind] }} />
            Двойной клик — заполнить помещение
          </div>
        </Html>
      </group>}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[cx, 0.015, cz]}
        onClick={handleClick}
        onPointerDown={(e) => {
          if (selectedTool !== 'zone' || !canEditWarehouse || e.button !== 0 || userLocationPickMode) return;
          const point = getFloorPointerPoint(e);
          if (!point) return;
          e.stopPropagation();
          zoneDrawing.current = true;
          zoneCapture.current = { target: e.target as Element, id: e.pointerId };
          (e.target as Element).setPointerCapture?.(e.pointerId);
          setZoneDrawFirstCorner(zoneCorner(point.x, point.z, e.altKey));
        }}
        onPointerUp={(e) => {
          if (!zoneDrawing.current) return;
          e.stopPropagation();
          zoneDrawing.current = false;
          zoneCapture.current = null;
          (e.target as Element).releasePointerCapture?.(e.pointerId);
          const a = useWarehouseStore.getState().zoneDrawFirstCorner;
          const point = getFloorPointerPoint(e);
          if (a && point && selectedTool === 'zone' && canEditWarehouse) {
            const b = zoneCorner(point.x, point.z, e.altKey);
            if (Math.abs(a[0] - b[0]) >= 0.35 && Math.abs(a[1] - b[1]) >= 0.35) {
              addFloorZoneFromCorners(a, b);
              toast.success(`Зона создана: ${useWarehouseStore.getState().selectedZoneKind === 'storage' ? 'Хранение' : useWarehouseStore.getState().selectedZoneKind}, ${Math.round(Math.abs(a[0]-b[0])*1000)}×${Math.round(Math.abs(a[1]-b[1])*1000)} мм`);
            }
          }
          setZoneDrawFirstCorner(null);
        }}
        onPointerCancel={() => { zoneDrawing.current = false; zoneCapture.current = null; setZoneDrawFirstCorner(null); }}
        onPointerMove={(e) => {
          if (selectedTool === 'zone' && !zoneDrawing.current) {
            const point = getFloorPointerPoint(e);
            const room = point ? unfilledRooms.find((r) => inside([point.x, point.z], r.points)) ?? null : null;
            setHoverRoom((previous) => previous?.id === room?.id ? previous : room);
          }
          if (selectedTool === 'zone' && canEditWarehouse && zoneDrawing.current && (e.buttons & 1)) {
            const pointerPoint = getFloorPointerPoint(e);
            if (pointerPoint) setZoneDrawCurrentPoint(zoneCorner(pointerPoint.x, pointerPoint.z, e.altKey));
          }
        }}
      >
        <planeGeometry args={[floorPlan.width, floorPlan.depth]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[cx, 0, cz]}
        receiveShadow={receiveShadows}
      >
        <planeGeometry args={[floorPlan.width, floorPlan.depth]} />
        <meshStandardMaterial color={EW_SCENE.floor} roughness={0.92} metalness={0.04} />
      </mesh>

      {/* Dimensions follow the actual floor bounds, including an offset center. */}
      <group>
        <Line
          points={[[cx - halfW, 0.06, cz - halfD - 0.7], [cx + halfW, 0.06, cz - halfD - 0.7]]}
          color="#64748b" lineWidth={1} raycast={() => {}}
        />
        <Line
          points={[[cx - halfW - 0.7, 0.06, cz - halfD], [cx - halfW - 0.7, 0.06, cz + halfD]]}
          color="#64748b" lineWidth={1} raycast={() => {}}
        />
        {[-1, 1].map((side) => <group key={side}>
          <Line points={[[cx + side * halfW, 0.06, cz - halfD - 0.95], [cx + side * halfW, 0.06, cz - halfD - 0.45]]} color="#64748b" lineWidth={1} raycast={() => {}} />
          <Line points={[[cx - halfW - 0.95, 0.06, cz + side * halfD], [cx - halfW - 0.45, 0.06, cz + side * halfD]]} color="#64748b" lineWidth={1} raycast={() => {}} />
        </group>)}
        {([
          { position: [cx, 0.08, cz - halfD - 0.7], value: floorPlan.width, label: 'Ширина пола', axis: 'width' },
          { position: [cx - halfW - 0.7, 0.08, cz], value: floorPlan.depth, label: 'Длина пола', axis: 'depth' },
        ] as const).map(({ position, value, label, axis }) => (
          <FloorDimensionLabel key={label} position={[...position]} value={value} label={label} axis={axis} />
        ))}
      </group>

      {canEditWarehouse && (
        <group>
          <FloorSizeButton
            position={[cx - halfW + HANDLE_INSET_M, 0.08, cz]}
            label="+"
            onClick={handleExpand('left')}
          />
          <FloorSizeButton
            position={[cx - halfW + SHRINK_HANDLE_INSET_M, 0.08, cz]}
            label="−"
            tone="light"
            onClick={handleShrink('left')}
          />
          <FloorSizeButton
            position={[cx + halfW - HANDLE_INSET_M, 0.08, cz]}
            label="+"
            onClick={handleExpand('right')}
          />
          <FloorSizeButton
            position={[cx + halfW - SHRINK_HANDLE_INSET_M, 0.08, cz]}
            label="−"
            tone="light"
            onClick={handleShrink('right')}
          />
          <FloorSizeButton
            position={[cx, 0.08, cz + halfD - HANDLE_INSET_M]}
            label="+"
            onClick={handleExpand('top')}
          />
          <FloorSizeButton
            position={[cx, 0.08, cz + halfD - SHRINK_HANDLE_INSET_M]}
            label="−"
            tone="light"
            onClick={handleShrink('top')}
          />
          <FloorSizeButton
            position={[cx, 0.08, cz - halfD + HANDLE_INSET_M]}
            label="+"
            onClick={handleExpand('bottom')}
          />
          <FloorSizeButton
            position={[cx, 0.08, cz - halfD + SHRINK_HANDLE_INSET_M]}
            label="−"
            tone="light"
            onClick={handleShrink('bottom')}
          />
        </group>
      )}
    </group>
  );
};
