import { Html, Line } from '@react-three/drei';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { RotateCw } from 'lucide-react';
import * as THREE from 'three';
import { useCanEditWarehouse } from '@/store/authStore';
import { useWarehouseStore } from '@/store/warehouseStore';
import { snapRotation } from './rotationSnap';
import { selectedFootprint } from './ObjectRotationProjection';

const ARC_RADIUS = 0.46;
const ARC_POINTS = Array.from({ length: 33 }, (_, index) => {
  const angle = index * Math.PI / 32;
  return [Math.cos(angle) * ARC_RADIUS, 0, Math.sin(angle) * ARC_RADIUS] as [number, number, number];
});
// Tangential arrowheads make the floor guide read as rotation in either direction.
const ARROW_HEADS = [-1, 1].map(side => [
  [side * ARC_RADIUS - 0.09, 0, 0.12],
  [side * ARC_RADIUS, 0, 0],
  [side * ARC_RADIUS + 0.09, 0, 0.12],
] as [number, number, number][]);

function displayDegrees(radians: number) {
  return Math.round(((((radians * 180 / Math.PI) % 360) + 360) % 360)) % 360;
}

/** A floor-level rotation guide outside the selected shelf's front-right foot. */
export function ShelfCornerRotationHandle({ angleHiddenForId }: { angleHiddenForId?: string | null }) {
  const canEditWarehouse = useCanEditWarehouse();
  const selectedTool = useWarehouseStore(state => state.selectedTool);
  const state = useWarehouseStore();
  const footprint = selectedFootprint(state);
  const shelf = footprint ? { ...footprint, position: [footprint.center[0], footprint.floorY, footprint.center[1]] as [number, number, number] } : null;
  const setObjectRotation = useWarehouseStore(state => state.setObjectRotation);
  const setObjectRotationDragging = useWarehouseStore(state => state.setObjectRotationDragging);
  const { gl } = useThree();
  const [dragging, setDragging] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const dragRef = useRef<{ pointerId: number; centerX: number; centerZ: number; lastAngle: number; travel: number; startRotation: number; undoSaved: boolean; heldAngle: number | null } | null>(null);
  const floorPlaneRef = useRef(new THREE.Plane());
  const floorPointRef = useRef(new THREE.Vector3());

  useEffect(() => {
    const stopDrag = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      setDragging(false);
      setObjectRotationDragging(false);
      gl.domElement.style.cursor = '';
    };
    window.addEventListener('blur', stopDrag);
    return () => {
      window.removeEventListener('blur', stopDrag);
      if (dragRef.current) setObjectRotationDragging(false);
      dragRef.current = null;
      gl.domElement.style.cursor = '';
    };
  }, [gl.domElement, setObjectRotationDragging]);

  if (!canEditWarehouse || selectedTool !== 'move' || !shelf) return null;

  const arcX = shelf.width / 2 + 0.38;
  const arcZ = shelf.depth / 2 + 0.18;
  const active = hovered || focused || dragging;
  const guideColor = dragging ? '#335d7b' : active ? '#526f88' : '#738292';
  const angleFromEvent = (event: ThreeEvent<PointerEvent>, centerX: number, centerZ: number) => {
    floorPlaneRef.current.setFromNormalAndCoplanarPoint(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(centerX, shelf.position[1] + 0.04, centerZ),
    );
    const point = event.ray.intersectPlane(floorPlaneRef.current, floorPointRef.current) ?? event.point;
    return Math.atan2(point.z - centerZ, point.x - centerX);
  };

  const finishDrag = (event: ThreeEvent<PointerEvent>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    const target = event.target as unknown as { hasPointerCapture?: (id: number) => boolean; releasePointerCapture?: (id: number) => void };
    if (target.hasPointerCapture?.(event.pointerId)) target.releasePointerCapture?.(event.pointerId);
    dragRef.current = null;
    setDragging(false);
    setObjectRotationDragging(false);
    gl.domElement.style.cursor = '';
  };

  const rotateFromKeyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 15 : 5;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home') return;
    event.preventDefault();
    event.stopPropagation();
    const nextDegrees = event.key === 'Home' ? 0 : displayDegrees(shelf.rotation) + (event.key === 'ArrowLeft' ? -step : step);
    setObjectRotation(shelf.id, shelf.type, nextDegrees * Math.PI / 180 - (shelf.rotationOffset ?? 0), true);
  };

  return (
    <group position={[shelf.position[0], shelf.position[1] + 0.04, shelf.position[2]]} rotation={[0, shelf.rotation, 0]}>
      <group position={[arcX, 0, arcZ]}>
        <Line points={ARC_POINTS} color="#f5f7f9" lineWidth={4} transparent opacity={0.65} depthTest={false} depthWrite={false} renderOrder={1} />
        <Line points={ARC_POINTS} color={guideColor} lineWidth={active ? 2 : 1.6} transparent depthTest={false} depthWrite={false} renderOrder={2} />
        {ARROW_HEADS.map((points, index) => (
          <Line key={index} points={points} color={guideColor} lineWidth={active ? 2 : 1.6} transparent depthTest={false} depthWrite={false} renderOrder={2} />
        ))}
        <mesh
          rotation={[Math.PI / 2, 0, 0]}
          position={[0, 0.018, 0]}
          onPointerDown={event => {
            if (event.button !== 0) return;
            event.stopPropagation();
            (event.target as unknown as { setPointerCapture?: (id: number) => void }).setPointerCapture?.(event.pointerId);
            dragRef.current = {
              pointerId: event.pointerId,
              centerX: shelf.position[0],
              centerZ: shelf.position[2],
              lastAngle: angleFromEvent(event, shelf.position[0], shelf.position[2]),
              travel: 0,
              startRotation: shelf.rotation,
              undoSaved: false,
              heldAngle: null,
            };
            setDragging(true);
            setObjectRotationDragging(true);
            gl.domElement.style.cursor = 'grabbing';
          }}
          onPointerMove={event => {
            const drag = dragRef.current;
            if (!drag || drag.pointerId !== event.pointerId) return;
            event.stopPropagation();
            const currentAngle = angleFromEvent(event, drag.centerX, drag.centerZ);
            drag.travel += Math.atan2(Math.sin(currentAngle - drag.lastAngle), Math.cos(currentAngle - drag.lastAngle));
            drag.lastAngle = currentAngle;
            const raw = drag.startRotation - drag.travel;
            const snapped = snapRotation(raw, drag.heldAngle, event.altKey, event.shiftKey);
            drag.heldAngle = snapped.held;
            const next = snapped.angle;
            if (!drag.undoSaved && Math.abs(next - drag.startRotation) < Math.PI / 180) return;
            setObjectRotation(shelf.id, shelf.type, next - (shelf.rotationOffset ?? 0), !drag.undoSaved);
            drag.undoSaved = true;
          }}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onPointerOver={event => { event.stopPropagation(); setHovered(true); if (!dragging) gl.domElement.style.cursor = 'grab'; }}
          onPointerOut={() => { setHovered(false); if (!dragging) gl.domElement.style.cursor = ''; }}
        >
          <ringGeometry args={[0.25, 0.68, 48, 1, 0, Math.PI]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} side={THREE.DoubleSide} />
        </mesh>
        <Html center position={[0.78, 0.03, 0.25]} style={{ pointerEvents: 'none', opacity: angleHiddenForId === shelf.id ? 0 : 1 }}>
          <div
            role="slider"
            aria-label="Поворот объекта"
            aria-valuemin={0}
            aria-valuemax={359}
            aria-valuenow={displayDegrees(shelf.rotation)}
            aria-valuetext={`${displayDegrees(shelf.rotation)} градусов`}
            tabIndex={0}
            title="Поворот · привязка к 45° · Alt — свободно · Shift — шаг 15° · стрелки — шаг 5°"
            onKeyDown={rotateFromKeyboard}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            className="pointer-events-none relative flex translate-y-5 items-center gap-1 rounded-full border px-1.5 py-1 font-[Inter,sans-serif] text-[10px] font-medium leading-none tabular-nums outline-none transition-colors duration-150 motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:ring-offset-2"
            style={{ color: guideColor, background: active ? 'rgba(255,255,255,0.96)' : 'rgba(248,250,252,0.78)', borderColor: active ? '#d5dee6' : 'transparent' }}
          >
            <RotateCw size={11} strokeWidth={1.6} aria-hidden="true" />
            <span>{displayDegrees(shelf.rotation)}°</span>
          </div>
        </Html>
      </group>
    </group>
  );
}
