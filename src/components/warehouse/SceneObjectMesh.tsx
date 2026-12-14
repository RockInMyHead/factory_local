import { Html } from '@react-three/drei';
import { ThreeEvent, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import { DoubleSide } from 'three';
import * as THREE from 'three';
import {
  DEFAULT_WALL_SIZE,
  getDefaultSceneObjectSize,
  normalizeSceneObjectSize,
  type WarehouseSceneObject,
  SCENE_OBJECT_LABELS,
  useWarehouseStore,
} from '@/store/warehouseStore';
import { useCanEditWarehouse } from '@/store/authStore';
import { toast } from 'sonner';
import { DragProjectionGuide } from './DragProjectionGuide';
import { usePlacementAssist } from './placementAssist';
import { snapWarehouseDrag } from './dragSnap';
import { groundSnapRadius } from './dragScreenSnap';
import { createDragProjection } from './dragProjection';
import { WallResizeHandles } from './WallResizeHandles';

const COLORS: Record<WarehouseSceneObject['kind'], string> = {
  floor: '#e8edf3',
  wall: '#64748b',
  curb: '#94a3b8',
  stairs: '#475569',
  tree: '#16a34a',
  entrance: '#0284c7',
  exit: '#dc2626',
  gate: '#334155',
  door: '#92400e',
  window: '#7dd3fc',
  column: '#71717a',
  fence: '#475569',
  barrier: '#f97316',
  ramp: '#94a3b8',
  elevator: '#2563eb',
  office: '#cbd5e1',
  checkpoint: '#eab308',
  fire_extinguisher: '#ef4444',
  charging_station: '#22c55e',
  sign: '#facc15',
};

const metal = { metalness: 0.12, roughness: 0.58 };
const wallDragPoint = new THREE.Vector3();

function buildFloorGrid(width: number, depth: number) {
  const halfW = width / 2;
  const halfD = depth / 2;
  const points: number[] = [];
  for (let x = Math.ceil(-halfW); x <= Math.floor(halfW); x += 1) points.push(x, 0, -halfD, x, 0, halfD);
  for (let z = Math.ceil(-halfD); z <= Math.floor(halfD); z += 1) points.push(-halfW, 0, z, halfW, 0, z);
  points.push(-halfW, 0, -halfD, halfW, 0, -halfD);
  points.push(-halfW, 0, halfD, halfW, 0, halfD);
  points.push(-halfW, 0, -halfD, -halfW, 0, halfD);
  points.push(halfW, 0, -halfD, halfW, 0, halfD);
  return new Float32Array(points);
}

function Label({ text, y, visible = true }: { text: string; y: number; visible?: boolean }) {
  return (
    <Html center position={[0, y, 0]} distanceFactor={10} style={{ pointerEvents: 'none', display: visible ? 'block' : 'none' }}>
      <div className="whitespace-nowrap rounded-full bg-slate-950 px-2 py-1 text-[10px] font-bold text-white shadow">
        {text}
      </div>
    </Html>
  );
}

function PlanFloorModel({ object }: { object: WarehouseSceneObject }) {
  const width = Math.max(0.1, object.sizeW ?? 1);
  const depth = Math.max(0.1, object.sizeD ?? 1);
  const gridPositions = useMemo(() => buildFloorGrid(width, depth), [width, depth]);

  return (
    <group position={[0, 0.018, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[width, depth]} />
        <meshStandardMaterial color="#e8edf3" roughness={0.92} metalness={0.02} side={DoubleSide} />
      </mesh>
      <lineSegments position={[0, 0.004, 0]} frustumCulled={false}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" array={gridPositions} count={gridPositions.length / 3} itemSize={3} />
        </bufferGeometry>
        <lineBasicMaterial color="#b7c4d3" transparent opacity={0.52} depthWrite={false} />
      </lineSegments>
    </group>
  );
}

function ObjectModel({ object, label, color }: { object: WarehouseSceneObject; label: string; color: string }) {
  const { kind } = object;
  switch (kind) {
    case 'floor':
      return <PlanFloorModel object={object} />;
    case 'wall': {
      const wallW = object.sizeW ?? DEFAULT_WALL_SIZE.sizeW;
      const wallD = object.sizeD ?? DEFAULT_WALL_SIZE.sizeD;
      const wallH = object.sizeH ?? DEFAULT_WALL_SIZE.sizeH;
      return (
        <group>
          <mesh castShadow receiveShadow position={[0, wallH / 2, 0]}>
            <boxGeometry args={[wallW, wallH, wallD]} />
            <meshStandardMaterial color="#e2e6ea" {...metal} />
          </mesh>
        </group>
      );
    }
    case 'curb':
      return (
        <group>
          <mesh castShadow receiveShadow position={[0, 0.15, 0]}>
            <boxGeometry args={[2.8, 0.3, 0.34]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.74} />
          </mesh>
          {[-1, 0, 1].map((px) => (
            <mesh key={px} position={[px, 0.32, 0]}>
              <boxGeometry args={[0.08, 0.04, 0.34]} />
              <meshStandardMaterial color="#64748b" roughness={0.7} />
            </mesh>
          ))}
        </group>
      );
    case 'stairs':
      return (
        <group>
          {[0, 1, 2, 3, 4].map((step) => (
            <mesh key={step} castShadow receiveShadow position={[0, 0.08 + step * 0.12, -0.62 + step * 0.28]}>
              <boxGeometry args={[1.45, 0.16 + step * 0.08, 0.28]} />
              <meshStandardMaterial color={step % 2 ? '#64748b' : '#475569'} roughness={0.66} />
            </mesh>
          ))}
          {[-0.82, 0.82].map((px) => (
            <mesh key={px} castShadow position={[px, 0.62, 0]}>
              <boxGeometry args={[0.06, 0.92, 1.65]} />
              <meshStandardMaterial color="#1f2937" roughness={0.55} />
            </mesh>
          ))}
        </group>
      );
    case 'tree':
      return (
        <group>
          <mesh castShadow position={[0, 0.55, 0]}>
            <cylinderGeometry args={[0.1, 0.16, 1.1, 14]} />
            <meshStandardMaterial color="#854d0e" roughness={0.82} />
          </mesh>
          <mesh castShadow position={[0, 1.32, 0]}>
            <sphereGeometry args={[0.48, 18, 14]} />
            <meshStandardMaterial color="#15803d" roughness={0.78} />
          </mesh>
          <mesh castShadow position={[0.22, 1.6, -0.1]}>
            <sphereGeometry args={[0.34, 16, 12]} />
            <meshStandardMaterial color="#16a34a" roughness={0.78} />
          </mesh>
        </group>
      );
    case 'entrance':
    case 'exit':
      return (
        <group>
          <mesh castShadow receiveShadow position={[0, 1.05, 0]}>
            <boxGeometry args={[1.45, 2.1, 0.16]} />
            <meshStandardMaterial color={kind === 'entrance' ? '#0ea5e9' : '#ef4444'} roughness={0.55} />
          </mesh>
          <mesh position={[0, 1.05, 0.11]}>
            <boxGeometry args={[0.82, 1.35, 0.04]} />
            <meshStandardMaterial color="#e0f2fe" transparent opacity={0.72} roughness={0.18} />
          </mesh>
          <mesh position={[0, 2.28, 0.16]}>
            <boxGeometry args={[1.6, 0.34, 0.08]} />
            <meshStandardMaterial color="#020617" roughness={0.5} />
          </mesh>
          <Label text={kind === 'entrance' ? 'ВХОД' : 'ВЫХОД'} y={2.28} />
        </group>
      );
    case 'gate':
      return (
        <group>
          {[-0.9, 0.9].map((px) => (
            <mesh key={px} castShadow position={[px, 1.05, 0]}>
              <boxGeometry args={[0.14, 2.1, 0.14]} />
              <meshStandardMaterial color="#334155" roughness={0.48} />
            </mesh>
          ))}
          <mesh castShadow position={[0, 2.08, 0]}>
            <boxGeometry args={[2.1, 0.14, 0.14]} />
            <meshStandardMaterial color="#334155" roughness={0.48} />
          </mesh>
          {[0.55, 1.05, 1.55].map((py) => (
            <mesh key={py} castShadow position={[0, py, 0]}>
              <boxGeometry args={[1.8, 0.07, 0.08]} />
              <meshStandardMaterial color="#64748b" roughness={0.54} />
            </mesh>
          ))}
        </group>
      );
    case 'door':
      return (
        <group>
          <mesh castShadow receiveShadow position={[0, 1, 0]}>
            <boxGeometry args={[0.95, 2, 0.14]} />
            <meshStandardMaterial color="#92400e" roughness={0.42} />
          </mesh>
          <mesh position={[0.32, 1, 0.09]}>
            <sphereGeometry args={[0.055, 12, 8]} />
            <meshStandardMaterial color="#facc15" metalness={0.5} roughness={0.25} />
          </mesh>
          <mesh castShadow position={[0, 2.06, 0]}>
            <boxGeometry args={[1.14, 0.12, 0.18]} />
            <meshStandardMaterial color="#1f2937" roughness={0.55} />
          </mesh>
        </group>
      );
    case 'window':
      return (
        <group>
          <mesh castShadow receiveShadow position={[0, 1.05, 0]}>
            <boxGeometry args={[1.45, 1.05, 0.08]} />
            <meshStandardMaterial color="#bae6fd" transparent opacity={0.58} roughness={0.12} />
          </mesh>
          <mesh position={[0, 1.05, 0.06]}>
            <boxGeometry args={[1.58, 0.08, 0.08]} />
            <meshStandardMaterial color="#334155" roughness={0.5} />
          </mesh>
          <mesh position={[0, 1.05, 0.07]}>
            <boxGeometry args={[0.08, 1.16, 0.08]} />
            <meshStandardMaterial color="#334155" roughness={0.5} />
          </mesh>
        </group>
      );
    case 'column':
      return (
        <group>
          <mesh castShadow receiveShadow position={[0, 0.08, 0]}>
            <cylinderGeometry args={[0.34, 0.34, 0.16, 24]} />
            <meshStandardMaterial color="#a1a1aa" roughness={0.62} />
          </mesh>
          <mesh castShadow receiveShadow position={[0, 1.05, 0]}>
            <cylinderGeometry args={[0.22, 0.26, 2.1, 28]} />
            <meshStandardMaterial color="#71717a" roughness={0.56} />
          </mesh>
        </group>
      );
    case 'fence':
      return (
        <group>
          {[-1.05, -0.35, 0.35, 1.05].map((px) => (
            <mesh key={px} castShadow position={[px, 0.6, 0]}>
              <boxGeometry args={[0.08, 1.2, 0.08]} />
              <meshStandardMaterial color="#475569" roughness={0.52} />
            </mesh>
          ))}
          {[0.35, 0.82].map((py) => (
            <mesh key={py} castShadow position={[0, py, 0]}>
              <boxGeometry args={[2.35, 0.08, 0.08]} />
              <meshStandardMaterial color="#475569" roughness={0.52} />
            </mesh>
          ))}
        </group>
      );
    case 'barrier':
      return (
        <group>
          <mesh castShadow position={[-0.9, 0.45, 0]}>
            <cylinderGeometry args={[0.16, 0.2, 0.9, 18]} />
            <meshStandardMaterial color="#1f2937" roughness={0.5} />
          </mesh>
          <mesh castShadow position={[0.25, 0.85, 0]} rotation={[0, 0, -0.18]}>
            <boxGeometry args={[2.25, 0.12, 0.12]} />
            <meshStandardMaterial color="#f97316" roughness={0.5} />
          </mesh>
          {[-0.35, 0.35, 1.05].map((px) => (
            <mesh key={px} position={[px, 0.86, 0.07]}>
              <boxGeometry args={[0.18, 0.13, 0.02]} />
              <meshStandardMaterial color="#ffffff" roughness={0.4} />
            </mesh>
          ))}
        </group>
      );
    case 'ramp':
      return (
        <group>
          <mesh castShadow receiveShadow position={[0, 0.18, 0]} rotation={[-0.28, 0, 0]}>
            <boxGeometry args={[1.9, 0.18, 1.55]} />
            <meshStandardMaterial color="#94a3b8" roughness={0.72} />
          </mesh>
          {[-0.82, 0.82].map((px) => (
            <mesh key={px} castShadow position={[px, 0.42, 0]}>
              <boxGeometry args={[0.08, 0.38, 1.6]} />
              <meshStandardMaterial color="#64748b" roughness={0.64} />
            </mesh>
          ))}
        </group>
      );
    case 'elevator':
      return (
        <group>
          <mesh castShadow receiveShadow position={[0, 1.1, 0]}>
            <boxGeometry args={[1.35, 2.2, 1.1]} />
            <meshStandardMaterial color="#64748b" roughness={0.46} />
          </mesh>
          <mesh position={[0, 1.08, 0.58]}>
            <boxGeometry args={[0.72, 1.6, 0.04]} />
            <meshStandardMaterial color="#dbeafe" transparent opacity={0.54} roughness={0.18} />
          </mesh>
          <mesh position={[0.55, 1.2, 0.62]}>
            <boxGeometry args={[0.12, 0.38, 0.04]} />
            <meshStandardMaterial color="#020617" roughness={0.5} />
          </mesh>
        </group>
      );
    case 'office':
      return (
        <group>
          <mesh castShadow receiveShadow position={[0, 0.85, 0]}>
            <boxGeometry args={[1.9, 1.7, 1.35]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.7} />
          </mesh>
          <mesh castShadow position={[0, 1.84, 0]}>
            <boxGeometry args={[2.05, 0.16, 1.5]} />
            <meshStandardMaterial color="#94a3b8" roughness={0.62} />
          </mesh>
          {[-0.48, 0.48].map((px) => (
            <mesh key={px} position={[px, 1.02, 0.7]}>
              <boxGeometry args={[0.42, 0.36, 0.04]} />
              <meshStandardMaterial color="#7dd3fc" transparent opacity={0.65} roughness={0.18} />
            </mesh>
          ))}
        </group>
      );
    case 'checkpoint':
      return (
        <group>
          <mesh castShadow receiveShadow position={[0, 0.75, 0]}>
            <boxGeometry args={[1.35, 1.5, 1.2]} />
            <meshStandardMaterial color="#fef3c7" roughness={0.62} />
          </mesh>
          <mesh castShadow position={[0, 1.6, 0]}>
            <boxGeometry args={[1.55, 0.16, 1.38]} />
            <meshStandardMaterial color="#eab308" roughness={0.5} />
          </mesh>
          <mesh position={[0, 0.92, 0.62]}>
            <boxGeometry args={[0.72, 0.46, 0.04]} />
            <meshStandardMaterial color="#bae6fd" transparent opacity={0.62} roughness={0.2} />
          </mesh>
        </group>
      );
    case 'fire_extinguisher':
      return (
        <group>
          <mesh castShadow receiveShadow position={[0, 0.48, 0]}>
            <cylinderGeometry args={[0.16, 0.18, 0.82, 24]} />
            <meshStandardMaterial color="#dc2626" roughness={0.42} />
          </mesh>
          <mesh castShadow position={[0, 0.93, 0]}>
            <cylinderGeometry args={[0.09, 0.09, 0.16, 16]} />
            <meshStandardMaterial color="#111827" roughness={0.35} />
          </mesh>
          <mesh position={[0.15, 0.96, 0]} rotation={[0, 0, Math.PI / 2]}>
            <torusGeometry args={[0.12, 0.014, 8, 18]} />
            <meshStandardMaterial color="#111827" roughness={0.35} />
          </mesh>
          <mesh position={[0, 0.48, 0.17]}>
            <boxGeometry args={[0.22, 0.18, 0.02]} />
            <meshStandardMaterial color="#ffffff" roughness={0.35} />
          </mesh>
        </group>
      );
    case 'charging_station':
      return (
        <group>
          <mesh castShadow receiveShadow position={[0, 0.62, 0]}>
            <boxGeometry args={[0.45, 1.24, 0.28]} />
            <meshStandardMaterial color="#16a34a" roughness={0.5} />
          </mesh>
          <mesh position={[0, 0.82, 0.15]}>
            <boxGeometry args={[0.28, 0.32, 0.03]} />
            <meshStandardMaterial color="#dcfce7" roughness={0.24} />
          </mesh>
          <mesh position={[0.32, 0.38, 0.02]} rotation={[0, 0, 0.35]}>
            <torusGeometry args={[0.22, 0.018, 8, 24, Math.PI * 1.35]} />
            <meshStandardMaterial color="#111827" roughness={0.4} side={DoubleSide} />
          </mesh>
        </group>
      );
    case 'sign':
      return (
        <group>
          <mesh castShadow position={[0, 0.55, 0]}>
            <cylinderGeometry args={[0.035, 0.035, 1.1, 12]} />
            <meshStandardMaterial color="#475569" roughness={0.52} />
          </mesh>
          <mesh castShadow receiveShadow position={[0, 1.18, 0]}>
            <boxGeometry args={[0.72, 0.42, 0.06]} />
            <meshStandardMaterial color="#facc15" roughness={0.46} />
          </mesh>
          <Label text="!" y={1.18} />
        </group>
      );
    default:
      return (
        <mesh castShadow receiveShadow position={[0, 0.5, 0]}>
          <boxGeometry args={[1.1, 1, 0.9]} />
          <meshStandardMaterial color={color} roughness={0.68} />
        </mesh>
      );
  }
}

function getSceneObjectRenderScale(object: WarehouseSceneObject): [number, number, number] {
  if (object.kind === 'wall' || object.kind === 'floor') return [1, 1, 1];
  const fallback = getDefaultSceneObjectSize(object.kind);
  const size = normalizeSceneObjectSize(object.kind, object);
  return [
    size.sizeW / fallback.sizeW,
    size.sizeH / fallback.sizeH,
    size.sizeD / fallback.sizeD,
  ];
}

export function SceneObjectMesh({ object }: { object: WarehouseSceneObject }) {
  const { camera, gl } = useThree();
  const dragRef = useRef<{
    pointerId: number;
    project: ReturnType<typeof createDragProjection>;
    captureTarget?: {
      hasPointerCapture?: (pointerId: number) => boolean;
      releasePointerCapture?: (pointerId: number) => void;
    };
    offsetX: number;
    offsetZ: number;
    startClientX: number;
    startClientY: number;
    moved: boolean;
    undoSaved: boolean;
  } | null>(null);
  const dragListenerCleanupRef = useRef<(() => void) | null>(null);
  const suppressClickRef = useRef(false);
  const [hovered, setHovered] = useState(false);
  const [dragOrigin, setDragOrigin] = useState<[number, number] | null>(null);
  const [dragGuides, setDragGuides] = useState<ReturnType<typeof snapWarehouseDrag>['guides']>([]);
  const dragGuidesRef = useRef<ReturnType<typeof snapWarehouseDrag>['guides']>([]);
  const selectedTool = useWarehouseStore((s) => s.selectedTool);
  const selectedItemId = useWarehouseStore((s) => s.selectedItemId);
  const selectedObjectType = useWarehouseStore((s) => s.selectedObjectType);
  const highlightedItemId = useWarehouseStore((s) => s.highlightedItemId);
  const highlightedObjectType = useWarehouseStore((s) => s.highlightedObjectType);
  const selectItem = useWarehouseStore((s) => s.selectItem);
  const removeSceneObject = useWarehouseStore((s) => s.removeSceneObject);
  const setSceneObjectPosition = useWarehouseStore((s) => s.setSceneObjectPosition);
  const setObjectRotationDragging = useWarehouseStore((s) => s.setObjectRotationDragging);
  const canEditWarehouse = useCanEditWarehouse();
  const color = COLORS[object.kind] || '#64748b';
  const [x, y, z] = object.position;
  const label = object.name || SCENE_OBJECT_LABELS[object.kind];
  const objectSize = normalizeSceneObjectSize(object.kind, object);
  const renderScale = getSceneObjectRenderScale(object);
  const isSelected =
    (selectedObjectType === 'sceneObject' && selectedItemId === object.id) ||
    (highlightedObjectType === 'sceneObject' && highlightedItemId === object.id);
  const isPlan2DObject = object.id.startsWith('plan2d:');
  const canDragObject = canEditWarehouse && selectedTool === 'move' && (!isPlan2DObject || object.kind === 'wall');

  useEffect(() => () => {
    dragListenerCleanupRef.current?.();
    if (dragRef.current) setObjectRotationDragging(false);
    dragRef.current = null;
    document.body.style.cursor = '';
  }, [setObjectRotationDragging]);

  if (object.kind === 'floor') {
    return (
      <group position={[x, y, z]} rotation={[0, object.rotation, 0]} scale={object.scale}>
        <ObjectModel object={object} label={label} color={color} />
      </group>
    );
  }

  const handleObjectPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.intersections.some(hit => hit.object.userData.wallResizeHandle === object.id)) return;
    if (!canDragObject || e.button !== 0) return;
    const project = createDragProjection(camera, gl.domElement, e.point.y);
    const point = project(e.nativeEvent.clientX, e.nativeEvent.clientY);
    if (!point) return;
    wallDragPoint.copy(point);
    e.nativeEvent.preventDefault();
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
    selectItem(object.id, 'sceneObject');
    dragRef.current = {
      pointerId: e.pointerId,
      project,
      captureTarget: e.target as unknown as {
        hasPointerCapture?: (pointerId: number) => boolean;
        releasePointerCapture?: (pointerId: number) => void;
      },
      offsetX: object.position[0] - wallDragPoint.x,
      offsetZ: object.position[2] - wallDragPoint.z,
      startClientX: e.nativeEvent.clientX,
      startClientY: e.nativeEvent.clientY,
      moved: false,
      undoSaved: false,
    };
    const onPointerEnd = (event: PointerEvent) => endObjectDrag(event.pointerId);
    const onBlur = () => {
      if (dragRef.current) endObjectDrag(dragRef.current.pointerId);
    };
    window.addEventListener('pointerup', onPointerEnd, true);
    window.addEventListener('pointercancel', onPointerEnd, true);
    window.addEventListener('blur', onBlur);
    dragListenerCleanupRef.current = () => {
      window.removeEventListener('pointerup', onPointerEnd, true);
      window.removeEventListener('pointercancel', onPointerEnd, true);
      window.removeEventListener('blur', onBlur);
    };
    setDragOrigin([object.position[0], object.position[2]]);
    setObjectRotationDragging(true);
    document.body.style.cursor = 'grabbing';
    (e.target as unknown as { setPointerCapture?: (pointerId: number) => void }).setPointerCapture?.(e.pointerId);
  };

  const handleObjectPointerMove = (e: ThreeEvent<PointerEvent>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const point = drag.project(e.nativeEvent.clientX, e.nativeEvent.clientY);
    if (!point) return;
    wallDragPoint.copy(point);
    e.nativeEvent.preventDefault();
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
    if (!drag.moved && Math.hypot(e.nativeEvent.clientX - drag.startClientX, e.nativeEvent.clientY - drag.startClientY) >= 5) {
      drag.moved = true;
      suppressClickRef.current = true;
    }
    if (!drag.moved) return;
    const state = useWarehouseStore.getState();
    const currentObjectPosition = state.sceneObjects.find((row) => row.id === object.id)?.position ?? object.position;
    const snap = snapWarehouseDrag({
      movingId: object.id,
      raw: [wallDragPoint.x + drag.offsetX, wallDragPoint.z + drag.offsetZ],
      width: objectSize.sizeW,
      depth: objectSize.sizeD,
      rotation: object.rotation,
      roomId: object.roomId ?? state.activeRoomId,
      floorIndex: object.floorIndex ?? state.activeFloorIndex,
      shelves: state.shelves,
      sceneObjects: state.sceneObjects,
      pallets: state.pallets,
      boxes: state.boxes,
      items: state.items,
      disableSnap: e.nativeEvent.altKey || !usePlacementAssist.getState().enabled,
      movementStep: 0.001,
      snapRadius: groundSnapRadius(camera, gl.domElement, [wallDragPoint.x + drag.offsetX, wallDragPoint.z + drag.offsetZ]),
      previousGuides: dragGuidesRef.current,
      from: [currentObjectPosition[0], currentObjectPosition[2]],
      blockWalls: !['wall', 'door', 'window', 'entrance', 'exit', 'gate'].includes(object.kind),
      wallContact: object.kind === 'wall',
      allowWallTransfer: !['wall', 'door', 'window', 'entrance', 'exit', 'gate'].includes(object.kind),
    });
    dragGuidesRef.current = snap.guides;
    setDragGuides(snap.guides);
    const changed = setSceneObjectPosition(object.id, snap.position, !drag.undoSaved);
    if (changed) drag.undoSaved = true;
  };

  const endObjectDrag = (pointerId: number) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== pointerId) return;
    dragListenerCleanupRef.current?.();
    dragListenerCleanupRef.current = null;
    const target = drag.captureTarget;
    if (target && (!target.hasPointerCapture || target.hasPointerCapture(pointerId))) target.releasePointerCapture?.(pointerId);
    dragRef.current = null;
    setDragOrigin(null);
    dragGuidesRef.current = [];
    setDragGuides([]);
    setObjectRotationDragging(false);
    document.body.style.cursor = '';
    if (drag.moved) {
      window.setTimeout(() => { suppressClickRef.current = false; }, 0);
    }
  };

  const finishObjectDrag = (e: ThreeEvent<PointerEvent>) => {
    e.nativeEvent.preventDefault();
    e.stopPropagation();
    endObjectDrag(e.pointerId);
  };

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.intersections.some(hit => hit.object.userData.wallResizeHandle === object.id)) return;
    e.stopPropagation();
    if (suppressClickRef.current) return;
    if (selectedTool === 'delete' && canEditWarehouse) {
      removeSceneObject(object.id);
      return;
    }
    if (selectedTool === 'select' || ((selectedTool === 'move' || selectedTool === 'rotate') && canEditWarehouse)) {
      // Move pointerdown already selects this object. The following click
      // must not toggle that freshly established selection off on release.
      selectItem(selectedTool === 'select' && isSelected ? null : object.id, 'sceneObject');
    }
  };

  return (<>
    {object.kind === 'wall' && selectedObjectType === 'sceneObject' && selectedItemId === object.id && canDragObject && <WallResizeHandles object={object} />}
    {dragOrigin && <DragProjectionGuide to={[x, z]} floorY={y} width={objectSize.sizeW} depth={objectSize.sizeD} rotation={object.rotation} guides={dragGuides} />}
    <group
      position={[x, y, z]}
      rotation={[0, object.rotation, 0]}
      scale={object.scale}
      onClick={handleClick}
      onPointerDown={handleObjectPointerDown}
      onPointerMove={handleObjectPointerMove}
      onPointerUp={finishObjectDrag}
      onPointerCancel={finishObjectDrag}
      onPointerOver={(e) => {
        if (e.intersections.some(hit => hit.object.userData.wallResizeHandle === object.id)) return;
        e.stopPropagation();
        setHovered(true);
        document.body.style.cursor = selectedTool === 'delete' ? 'not-allowed' : canDragObject ? 'grab' : selectedTool === 'rotate' ? 'grab' : 'pointer';
      }}
      onPointerOut={() => {
        setHovered(false);
        document.body.style.cursor = '';
      }}
    >
      <group scale={renderScale}>
        <ObjectModel object={object} label={label} color={color} />
      </group>
      <Label text={label} y={objectSize.sizeH + 0.45} visible={hovered || isSelected} />
      {(isSelected || (hovered && selectedTool === 'delete')) && (
        <mesh position={[0, objectSize.sizeH / 2, 0]} raycast={() => {}}>
          <boxGeometry args={[objectSize.sizeW + 0.35, objectSize.sizeH + 0.35, objectSize.sizeD + 0.35]} />
          <meshBasicMaterial
            color={selectedTool === 'delete' ? '#ef4444' : '#3b82f6'}
            wireframe
            transparent
            opacity={0.55}
            depthWrite={false}
          />
        </mesh>
      )}
    </group>
  </>
  );
}
