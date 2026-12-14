import { Html, Line } from '@react-three/drei';
import { useEffect, useState } from 'react';
import { DoubleSide } from 'three';
import { normalizeSceneObjectSize, useWarehouseStore, getBoxWorldXZ, getItemWorldXZ, getShelfLevelPalletSlotX, getShelfLevelPalletSlotZ } from '@/store/warehouseStore';
import { DragProjectionGuide } from './DragProjectionGuide';
import { projectWarehouseFootprint, type DragAlignmentGuide } from './dragSnap';
import { MAJOR_ANGLE_STEP } from './rotationSnap';

type State = ReturnType<typeof useWarehouseStore.getState>;
type Footprint = { id: string; type: 'shelf' | 'sceneObject' | 'pallet' | 'box' | 'item'; rotationOffset?: number; center: [number, number]; floorY: number; width: number; depth: number; rotation: number; roomId?: string; floorIndex?: number };
type Projection = Footprint & { startRotation: number; guides: DragAlignmentGuide[] };
const noRaycast = () => null;

export function selectedFootprint(state: State): Footprint | null {
  if (state.selectedTool !== 'move') return null;
  const { selectedItemId: id, selectedObjectType: type } = state;
  if (id && type && !['zone', 'shelfLevel', 'shelfSlot'].includes(type)) {
    if (type === 'pallet' || type === 'box' || type === 'item') {
      const object = (type === 'pallet' ? state.pallets : type === 'box' ? state.boxes : state.items).find(row => row.id === id);
      if (!object) return null;
      const item = type === 'item' ? state.items.find(row => row.id === id) : undefined;
      const box = type === 'box' ? state.boxes.find(row => row.id === id) : item?.boxId ? state.boxes.find(row => row.id === item.boxId) : undefined;
      const pallet = type === 'pallet' ? state.pallets.find(row => row.id === id) : state.pallets.find(row => row.id === (box?.parentPalletId ?? item?.palletId));
      const shelf = state.shelves.find(row => row.id === (pallet?.shelfId ?? box?.shelfId ?? item?.shelfId));
      let center = object.groundPosition;
      if (!center && box) center = getBoxWorldXZ(box, state.shelves, state.pallets);
      if (!center && item) center = getItemWorldXZ(item, state.shelves, state.pallets, state.items);
      if (!center && pallet?.groundPosition) center = pallet.groundPosition;
      if (!center && pallet && shelf) {
        const localX = getShelfLevelPalletSlotX(shelf, pallet.shelfLevel, pallet.position);
        const localZ = getShelfLevelPalletSlotZ(shelf, pallet.shelfLevel, pallet.position);
        center = [shelf.position[0] + localX * Math.cos(shelf.rotation) + localZ * Math.sin(shelf.rotation), shelf.position[2] - localX * Math.sin(shelf.rotation) + localZ * Math.cos(shelf.rotation)];
      }
      if (!center) return null;
      const rotationOffset = (shelf?.rotation ?? 0) + (type !== 'pallet' ? pallet?.rotation ?? 0 : 0) + (type === 'item' ? box?.rotation ?? 0 : 0);
      return { id, type, rotationOffset, center, floorY: 0, width: object.sizeW ?? 0.8, depth: object.sizeD ?? 1.2, rotation: (object.rotation ?? 0) + rotationOffset, roomId: object.roomId, floorIndex: object.floorIndex };
    }
    const object = state.sceneObjects.find(row => row.id === id);
    if (!object || object.kind === 'floor') return null;
    if (object.id.startsWith('plan2d:')) {
      if (object.kind !== 'wall') return null;
      const key = `${object.roomId}:${object.floorIndex}`;
      const wall = state.warehouse2DPlans[key]?.elements.filter(row => row.kind === 'wall' && object.id.startsWith(`plan2d:${key}:${row.id}:`))
        .sort((a, b) => b.id.length - a.id.length)[0];
      if (!wall) return null;
      return { id, type: 'sceneObject', center: [wall.x, wall.z], floorY: object.floorIndex * 3.2,
        width: wall.width, depth: wall.depth, rotation: -wall.rotation, roomId: object.roomId, floorIndex: object.floorIndex };
    }
    const size = normalizeSceneObjectSize(object.kind, object);
    return { id, type: 'sceneObject', center: [object.position[0], object.position[2]], floorY: object.position[1], width: size.sizeW, depth: size.sizeD, rotation: object.rotation, roomId: object.roomId, floorIndex: object.floorIndex };
  }
  const shelf = state.shelves.find(row => row.id === state.selectedShelfId);
  return shelf ? { id: shelf.id, type: 'shelf', center: [shelf.position[0], shelf.position[2]], floorY: shelf.position[1], width: shelf.width, depth: shelf.depth, rotation: shelf.rotation, roomId: shelf.roomId, floorIndex: shelf.floorIndex } : null;
}

/** Shared feedback for rotation by a floor handle, toolbar or keyboard. */
export function ObjectRotationProjection({ onActiveChange }: { onActiveChange?: (id: string | null) => void }) {
  const [projection, setProjection] = useState<Projection | null>(null);
  useEffect(() => {
    let active: Projection | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clear = () => { clearTimeout(timer); active = null; setProjection(null); onActiveChange?.(null); };
    const unsubscribe = useWarehouseStore.subscribe((state, previous) => {
      const current = selectedFootprint(state);
      const before = selectedFootprint(previous);
      if (!current || !before || current.id !== before.id) { if (active) clear(); return; }
      if (active && !previous.objectRotationDragging && state.objectRotationDragging) clear();
      if (current.rotation !== before.rotation) {
        clearTimeout(timer);
        active = {
          ...current,
          startRotation: active?.id === current.id ? active.startRotation : before.rotation,
          guides: projectWarehouseFootprint({ movingId: current.id, raw: current.center, width: current.width, depth: current.depth, rotation: current.rotation, roomId: current.roomId ?? state.activeRoomId, floorIndex: current.floorIndex ?? state.activeFloorIndex, shelves: state.shelves, sceneObjects: state.sceneObjects, pallets: state.pallets, boxes: state.boxes, items: state.items, previousGuides: active?.guides }),
        };
        setProjection(active);
        onActiveChange?.(active.id);
        if (!state.objectRotationDragging) timer = setTimeout(clear, 900);
      } else if (active && (current.center[0] !== before.center[0] || current.center[1] !== before.center[1])) {
        clear();
      } else if (active && previous.objectRotationDragging && !state.objectRotationDragging) {
        timer = setTimeout(clear, 900);
      }
    });
    return () => { unsubscribe(); clearTimeout(timer); onActiveChange?.(null); };
  }, [onActiveChange]);

  if (!projection) return null;
  const { center, floorY, width, depth, rotation, startRotation, guides } = projection;
  const radius = Math.hypot(width, depth) / 2 + 0.4;
  const sweep = rotation - startRotation;
  const visibleSweep = Math.min(Math.abs(sweep), Math.PI * 2);
  const direction = Math.sign(sweep) || 1;
  const point = (angle: number, distance = radius): [number, number, number] => [Math.cos(angle) * distance, 0, -Math.sin(angle) * distance];
  const circle = Array.from({ length: 97 }, (_, index) => point(index * Math.PI * 2 / 96));
  const arc = Array.from({ length: 65 }, (_, index) => point(startRotation + direction * visibleSweep * index / 64));
  const label = point(startRotation + direction * visibleSweep / 2, radius + 0.75);
  const angle = Math.abs(sweep * 180 / Math.PI).toFixed(1);
  const major = Math.round(rotation / MAJOR_ANGLE_STEP) * MAJOR_ANGLE_STEP;
  const aligned = Math.abs(rotation - major) < 0.00001;
  const currentDegrees = Math.round(((rotation * 180 / Math.PI) % 360 + 360) % 360) % 360;
  const accent = aligned ? '#60856e' : '#526f88';
  const originalCorners: [number, number, number][] = [
    [-width / 2, -depth / 2], [width / 2, -depth / 2],
    [width / 2, depth / 2], [-width / 2, depth / 2], [-width / 2, -depth / 2],
  ].map(([x, z]) => [x * Math.cos(startRotation) + z * Math.sin(startRotation), 0, -x * Math.sin(startRotation) + z * Math.cos(startRotation)]);

  return <group>
    <DragProjectionGuide to={center} floorY={floorY} width={width} depth={depth} rotation={rotation} guides={guides} />
    <group position={[center[0], floorY + 0.07, center[1]]}>
      <Line points={originalCorners} color="#94a0aa" lineWidth={1} dashed dashSize={0.1} gapSize={0.08} transparent opacity={0.6} depthTest={false} depthWrite={false} raycast={noRaycast} />
      <Line points={circle} color="#82909d" lineWidth={1} dashed dashSize={0.09} gapSize={0.08} transparent opacity={0.65} depthTest={false} depthWrite={false} raycast={noRaycast} />
      {Array.from({ length: 8 }, (_, index) => {
        const tickAngle = index * MAJOR_ANGLE_STEP;
        const tickActive = aligned && Math.abs(Math.atan2(Math.sin(rotation - tickAngle), Math.cos(rotation - tickAngle))) < 0.00001;
        return <Line key={index} points={[point(tickAngle, radius - 0.12), point(tickAngle, radius + 0.12)]} color={tickActive ? '#60856e' : '#8a96a1'} lineWidth={tickActive ? 2.5 : index % 2 === 0 ? 1.5 : 1} transparent opacity={tickActive ? 1 : 0.65} depthTest={false} depthWrite={false} raycast={noRaycast} />;
      })}
      <mesh rotation={[-Math.PI / 2, 0, 0]} raycast={noRaycast}>
        <circleGeometry args={[radius, 64, startRotation + Math.min(0, sweep), visibleSweep]} />
        <meshBasicMaterial color="#7391a8" transparent opacity={0.1} side={DoubleSide} depthWrite={false} />
      </mesh>
      <Line points={[[0, 0, 0], point(startRotation)]} color="#8a96a1" lineWidth={1.2} dashed dashSize={0.12} gapSize={0.09} transparent depthTest={false} depthWrite={false} raycast={noRaycast} />
      <Line points={[[0, 0, 0], point(rotation)]} color={accent} lineWidth={1.6} transparent depthTest={false} depthWrite={false} raycast={noRaycast} />
      <Line points={arc} color={accent} lineWidth={2} transparent depthTest={false} depthWrite={false} raycast={noRaycast} />
      <Html center position={label} style={{ pointerEvents: 'none' }}>
        <div aria-label={aligned ? `Выравнивание: ${currentDegrees} градусов` : `Угол поворота: ${angle} градусов`} className="pointer-events-none select-none whitespace-nowrap rounded border border-slate-200/60 bg-white/85 px-1 py-0.5 text-[10px] font-medium leading-none tabular-nums" style={{ color: accent }}>
          {aligned ? `${currentDegrees}° ✓` : `${sweep < 0 ? '−' : '+'}${angle}°`}
        </div>
      </Html>
    </group>
  </group>;
}
