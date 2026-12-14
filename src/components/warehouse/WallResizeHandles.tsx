import { Html } from '@react-three/drei';
import { type ThreeEvent, useThree } from '@react-three/fiber';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { MousePointer2 } from 'lucide-react';
import './shelf-double-click-hint.css';
import { normalizeSceneObjectSize, useWarehouseStore, type WarehouseSceneObject } from '@/store/warehouseStore';

type Axis = 'width' | 'depth' | 'height';

export function WallResizeHandles({ object }: { object: WarehouseSceneObject }) {
  const { camera } = useThree();
  const [active, setActive] = useState(false);
  const [showHint, setShowHint] = useState(true);
  useEffect(() => {
    setShowHint(true);
    const timeout = window.setTimeout(() => setShowHint(false), 3500);
    return () => window.clearTimeout(timeout);
  }, [object.id]);
  const drag = useRef<null | {
    pointerId: number; axis: Axis; sign: number; start: THREE.Vector3;
    plane: THREE.Plane; wall: WarehouseSceneObject; undoSaved: boolean;
    target: { releasePointerCapture?: (id: number) => void };
  }>(null);
  const size = normalizeSceneObjectSize('wall', object);
  const finish = () => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    current.target.releasePointerCapture?.(current.pointerId);
    useWarehouseStore.getState().setObjectRotationDragging(false);
    setActive(false);
    document.body.style.cursor = '';
  };
  useEffect(() => {
    const end = (e: PointerEvent) => { if (drag.current?.pointerId === e.pointerId) finish(); };
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    window.addEventListener('blur', finish);
    return () => {
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('blur', finish);
      finish();
    };
  }, []);
  const start = (e: ThreeEvent<PointerEvent>, axis: Axis, sign: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.nativeEvent.preventDefault();
    const normal = axis === 'height' ? camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize() : new THREE.Vector3(0, 1, 0);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, e.point);
    const point = e.ray.intersectPlane(plane, new THREE.Vector3());
    if (!point) return;
    const target = e.target as unknown as { setPointerCapture: (id: number) => void; releasePointerCapture: (id: number) => void };
    target.setPointerCapture(e.pointerId);
    drag.current = { pointerId: e.pointerId, axis, sign, start: point, plane, wall: structuredClone(object), undoSaved: false, target };
    useWarehouseStore.getState().setObjectRotationDragging(true);
    setActive(true);
    setShowHint(false);
    document.body.style.cursor = 'grabbing';
  };
  const move = (e: ThreeEvent<PointerEvent>) => {
    const current = drag.current;
    if (!current || current.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const point = e.ray.intersectPlane(current.plane, new THREE.Vector3());
    if (!point) return;
    const delta = point.sub(current.start).applyAxisAngle(new THREE.Vector3(0, 1, 0), -current.wall.rotation);
    const base = normalizeSceneObjectSize('wall', current.wall);
    const key = current.axis === 'width' ? 'sizeW' : current.axis === 'depth' ? 'sizeD' : 'sizeH';
    const change = current.axis === 'width' ? delta.x * current.sign : current.axis === 'depth' ? delta.z * current.sign : delta.y;
    const next = normalizeSceneObjectSize('wall', { ...base, [key]: Math.round((base[key] + change) * 100) / 100 });
    const shift = new THREE.Vector3(current.axis === 'width' ? (next.sizeW - base.sizeW) * current.sign / 2 : 0, 0, current.axis === 'depth' ? (next.sizeD - base.sizeD) * current.sign / 2 : 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), current.wall.rotation);
    const position: [number, number, number] = [current.wall.position[0] + shift.x, current.wall.position[1], current.wall.position[2] + shift.z];
    if (Math.abs(next[key] - base[key]) < 0.001 && !current.undoSaved) return;
    const before = useWarehouseStore.getState().sceneObjects.find(row => row.id === object.id);
    useWarehouseStore.getState().resizeSceneWall(object.id, { ...next, position }, !current.undoSaved);
    if (useWarehouseStore.getState().sceneObjects.find(row => row.id === object.id) !== before) current.undoSaved = true;
  };
  const handles: { axis: Axis; sign: number; position: [number, number, number] }[] = [
    { axis: 'width', sign: -1, position: [-size.sizeW / 2, 0.15, 0] },
    { axis: 'width', sign: 1, position: [size.sizeW / 2, 0.15, 0] },
    { axis: 'depth', sign: -1, position: [0, 0.15, -size.sizeD / 2] },
    { axis: 'depth', sign: 1, position: [0, 0.15, size.sizeD / 2] },
    { axis: 'height', sign: 1, position: [0, size.sizeH, 0] },
  ];
  return <group position={object.position} rotation={[0, object.rotation, 0]}>
    {handles.map(({ axis, sign, position }) => <mesh key={`${axis}-${sign}`} position={position} userData={{ wallResizeHandle: object.id }} renderOrder={100}
      onPointerDown={e => start(e, axis, sign)} onPointerMove={move}
      onClick={e => e.stopPropagation()} onPointerUp={e => { e.stopPropagation(); finish(); }}
      onPointerOver={e => { e.stopPropagation(); document.body.style.cursor = 'grab'; }}
      onPointerOut={() => { if (!drag.current) document.body.style.cursor = ''; }}>
      <sphereGeometry args={[0.13, 16, 12]} />
      <meshBasicMaterial color="white" depthTest={false} />
    </mesh>)}
    {(showHint || active) && <Html position={[size.sizeW / 2 + 0.5, 0.5, 0]} style={{ pointerEvents: 'none' }}>
      {active ? <div className="pointer-events-none whitespace-nowrap rounded-lg border border-slate-200/70 bg-white/90 px-2 py-1 text-[11px] tabular-nums text-slate-600 shadow-sm">
        {size.sizeW.toFixed(2)} × {size.sizeD.toFixed(2)} × {size.sizeH.toFixed(2)} м
      </div> : <div className="shelf-double-click-hint wall-resize-hint" role="status" aria-live="polite">
        <span className="shelf-double-click-hint__cursor wall-resize-hint__gesture" aria-hidden="true">
          <span className="wall-resize-hint__track" />
          <span className="wall-resize-hint__point" />
          <MousePointer2 size={20} strokeWidth={1.8} />
        </span>
        <span className="shelf-double-click-hint__content">
          <strong>Потяните точку</strong>
          <small>Зажмите и потяните</small>
        </span>
      </div>}
    </Html>}
  </group>;
}
