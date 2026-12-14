import { useThree } from '@react-three/fiber';
import { useEffect, useState } from 'react';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { toast } from 'sonner';
import { useWarehouseStore } from '@/store/warehouseStore';
import { useAuthStore, canUser } from '@/store/authStore';

/** Resolve the cursor against the floor using the current camera at paste time. */
export function CursorPaste() {
  const { camera, gl } = useThree();
  const [inserted, setInserted] = useState<[number, number] | null>(null);
  useEffect(() => {
    if (!inserted) return;
    const timer = window.setTimeout(() => setInserted(null), 1200);
    return () => window.clearTimeout(timer);
  }, [inserted]);
  useEffect(() => {
    let cursor: { x: number; y: number } | null = null;
    const track = (event: PointerEvent) => { cursor = { x: event.clientX, y: event.clientY }; };
    const leave = () => { cursor = null; };
    const paste = (event: Event) => {
      if (!canUser(useAuthStore.getState().user, 'edit_warehouse')) return;
      if (!cursor) { toast.info('Наведите курсор на карту для вставки'); return; }
      const rect = gl.domElement.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2((cursor.x - rect.left) / rect.width * 2 - 1, -(cursor.y - rect.top) / rect.height * 2 + 1), camera);
      const point = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
      if (!point) return;
      if (useWarehouseStore.getState().pasteCopiedObject([point.x, point.z], (event as CustomEvent<{ disableSnap: boolean }>).detail?.disableSnap)) setInserted([point.x, point.z]);
      else toast.info('Не удалось вставить: скопируйте объект и выберите свободное место');
    };
    gl.domElement.addEventListener('pointermove', track);
    gl.domElement.addEventListener('pointerleave', leave);
    window.addEventListener('warehouse-paste-at-cursor', paste);
    return () => {
      gl.domElement.removeEventListener('pointermove', track);
      gl.domElement.removeEventListener('pointerleave', leave);
      window.removeEventListener('warehouse-paste-at-cursor', paste);
    };
  }, [camera, gl]);
  return inserted ? <Html position={[inserted[0], 0.2, inserted[1]]} style={{ pointerEvents: 'none' }}>
    <div className="pointer-events-none whitespace-nowrap rounded-full border border-slate-200 bg-white/95 px-3 py-1.5 text-xs font-medium text-slate-600 shadow-sm" style={{ animation: 'shelf-hint-enter 260ms ease-out both', transform: 'translate(16px, 16px)' }}>✓ Копия вставлена</div>
  </Html> : null;
}
