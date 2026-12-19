import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import { Vector3, type Group } from 'three';
import { toast } from 'sonner';
import { useWarehouseStore } from '@/store/warehouseStore';
import { canUser, useAuthStore } from '@/store/authStore';
import { createDragProjection } from './dragProjection';

export function PalletBoxDrag({ id, enabled, children }: { id: string; enabled: boolean; children: ReactNode }) {
  const {camera,gl} = useThree();
  const group = useRef<Group>(null);
  const cleanup = useRef<(() => void) | null>(null);
  const [preview,setPreview] = useState<{ center:[number,number,number]; size:[number,number,number] } | null>(null);
  useEffect(() => () => cleanup.current?.(), []);

  function start(event: ThreeEvent<PointerEvent>) {
    if (!enabled || event.button !== 0 || cleanup.current) return;
    event.stopPropagation();
    event.nativeEvent.stopImmediatePropagation();
    event.nativeEvent.preventDefault();
    const canvas = gl.domElement;
    const pointerId = event.pointerId;
    const startX = event.nativeEvent.clientX;
    const startY = event.nativeEvent.clientY;
    const project = createDragProjection(camera,canvas,0);
    const state = useWarehouseStore.getState();
    const box = state.boxes.find(row => row.id === id);
    if (!box) return;
    state.selectItem(id,'box',false);
    state.setObjectRotationDragging(true);
    document.body.style.cursor = 'grabbing';

    function cancel() {
      window.removeEventListener('pointerup',finish,true);
      window.removeEventListener('pointermove',move,true);
      window.removeEventListener('pointercancel',cancel,true);
      window.removeEventListener('blur',cancel);
      cleanup.current = null;
      setPreview(null);
      useWarehouseStore.getState().setObjectRotationDragging(false);
      document.body.style.cursor = '';
    }
    function move(pointer: PointerEvent) {
      if (pointer.pointerId !== pointerId || Math.hypot(pointer.clientX-startX,pointer.clientY-startY)<5) return;
      const point = project(pointer.clientX,pointer.clientY);
      if (point && box && group.current) {
        const local = group.current.worldToLocal(new Vector3(point.x,box.sizeH/2,point.z));
        setPreview({center:[local.x,local.y,local.z],size:[box.sizeW,box.sizeH,box.sizeD]});
      }
    }
    function finish(release: PointerEvent) {
      if (release.pointerId !== pointerId) return;
      cancel();
      if (Math.hypot(release.clientX-startX,release.clientY-startY)<5 ||
          !canUser(useAuthStore.getState().user,'edit_warehouse')) return;
      const rect = canvas.getBoundingClientRect();
      if (release.clientX<rect.left || release.clientX>rect.right || release.clientY<rect.top || release.clientY>rect.bottom) return;
      const ground = project(release.clientX,release.clientY);
      if (ground && useWarehouseStore.getState().moveBoxToFloor(id,[ground.x,ground.z])) {
        toast.success('Коробка поставлена на пол');
      } else toast.error('Выберите свободное место на полу');
    }
    window.addEventListener('pointerup',finish,true);
    window.addEventListener('pointermove',move,true);
    window.addEventListener('pointercancel',cancel,true);
    window.addEventListener('blur',cancel);
    cleanup.current = cancel;
  }

  return <group ref={group} onPointerDown={start}>
    {children}
    {preview && <mesh position={preview.center} raycast={() => {}}>
      <boxGeometry args={preview.size} />
      <meshBasicMaterial color="#3b82f6" transparent opacity={0.3} depthWrite={false} />
    </mesh>}
  </group>;
}
