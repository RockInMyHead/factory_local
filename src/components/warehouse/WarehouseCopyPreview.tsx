import { useEffect } from 'react';
import { useThree } from '@react-three/fiber';
import { Raycaster, Vector2, type Object3D } from 'three';
import { createDragProjection } from './dragProjection';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { canUser, useCanEditWarehouse, useAuthStore } from '@/store/authStore';
import { useWarehouseStore } from '@/store/warehouseStore';
import type { CopyGhost } from '@/store/warehouseCopyPlacement';

function confirmCopies() {
  const state = useWarehouseStore.getState();
  if (!state.copyPreview || !canUser(useAuthStore.getState().user, 'edit_warehouse')) return;
  const count = state.copyPreview.request.count;
  const result = state.confirmCopyPreview();
  if (result === 'placed') toast.success(`Размещено копий: ${count}`);
  if (result === 'stale') toast.info('Склад изменился. Проверьте расстановку перед подтверждением.');
}

const ignoreRaycast = () => {};

function CopyModel({ ghost, index, draggable }: { ghost: CopyGhost; index: number; draggable: boolean }) {
  const [width,height,depth] = ghost.size;
  const tint = '#3b82f6';
  return <group position={ghost.position} rotation={[0,ghost.rotation,0]}>
    <mesh {...(draggable ? {userData:{copyGhostIndex:index}} : {raycast:ignoreRaycast})}>
      <boxGeometry args={ghost.size} />
      <meshBasicMaterial color={tint} transparent opacity={0.25} depthWrite={false} />
    </mesh>
    <mesh raycast={ignoreRaycast}>
      <boxGeometry args={ghost.size} />
      <meshBasicMaterial color={tint} transparent opacity={0.8} wireframe depthWrite={false} />
    </mesh>
    {ghost.levels?.map(y => <mesh key={y} raycast={ignoreRaycast} position={[0,y-height/2+0.01,0]}>
      <boxGeometry args={[width,0.025,depth]} />
      <meshBasicMaterial color={tint} transparent opacity={0.52} depthWrite={false} />
    </mesh>)}
  </group>;
}

export function WarehouseCopyGhosts() {
  const { gl, camera, scene } = useThree();
  const canvas = gl.domElement;
  const preview = useWarehouseStore(state => state.copyPreview);
  useEffect(() => {
    let rightClick: { id: number; x: number; y: number; moved: boolean } | null = null;
    let drag: { pointerId: number; index: number; offset: [number,number]; project: ReturnType<typeof createDragProjection> } | null = null;
    const startDrag = (event: PointerEvent) => {
      const current = useWarehouseStore.getState().copyPreview;
      if (event.button !== 0 || !current || !canUser(useAuthStore.getState().user, 'edit_warehouse')) return;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const ray = new Raycaster();
      ray.setFromCamera(new Vector2(2*(event.clientX-rect.left)/rect.width-1, 1-2*(event.clientY-rect.top)/rect.height),camera);
      const meshes: Object3D[] = [];
      scene.traverseVisible(object => { if (typeof object.userData.copyGhostIndex === 'number') meshes.push(object); });
      const hit = ray.intersectObjects(meshes,false)[0];
      if (!hit) return;
      const index = hit.object.userData.copyGhostIndex as number;
      const ghost = current.ghosts[index];
      if (!ghost || current.destinations[index]?.kind !== 'floor') return;
      const project = createDragProjection(camera,canvas,ghost.position[1]);
      const point = project(event.clientX,event.clientY);
      if (!point) return;
      drag = {pointerId:event.pointerId,index,project,offset:[ghost.position[0]-point.x,ghost.position[2]-point.z]};
      canvas.setPointerCapture(event.pointerId);
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const dragMove = (event: PointerEvent) => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      event.stopImmediatePropagation();
      const point = drag.project(event.clientX,event.clientY);
      if (point) useWarehouseStore.getState().moveCopyGhost(drag.index,[point.x+drag.offset[0],point.z+drag.offset[1]]);
    };
    const endDrag = (event: PointerEvent) => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      if (event.type === 'pointerup') dragMove(event);
      event.stopImmediatePropagation();
      drag = null;
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    };
    const down = (event: PointerEvent) => {
      if (event.button !== 2 || !useWarehouseStore.getState().copyPreview) return;
      rightClick = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    };
    const move = (event: PointerEvent) => {
      if (rightClick && Math.hypot(event.clientX-rightClick.x,event.clientY-rightClick.y)>6) rightClick.moved=true;
    };
    const clear = () => { rightClick = null; };
    const up = (event: PointerEvent) => {
      if (!rightClick || event.button!==2 || event.pointerId!==rightClick.id) return;
      move(event);
      const isClick = !rightClick.moved;
      clear();
      if (isClick) confirmCopies();
    };
    const click = (event: MouseEvent) => {
      if (useWarehouseStore.getState().copyPreview) event.stopPropagation();
    };
    canvas.addEventListener('pointerdown',startDrag,true);
    canvas.addEventListener('pointermove',dragMove,true);
    canvas.addEventListener('pointerup',endDrag,true);
    canvas.addEventListener('pointercancel',endDrag,true);
    canvas.addEventListener('pointerdown',down);
    canvas.addEventListener('pointermove',move);
    canvas.addEventListener('pointerup',up);
    canvas.addEventListener('pointercancel',clear);
    canvas.addEventListener('pointerleave',clear);
    canvas.addEventListener('click',click,true);
    return () => {
      canvas.removeEventListener('pointerdown',startDrag,true);
      canvas.removeEventListener('pointermove',dragMove,true);
      canvas.removeEventListener('pointerup',endDrag,true);
      canvas.removeEventListener('pointercancel',endDrag,true);
      canvas.removeEventListener('pointerdown',down);
      canvas.removeEventListener('pointermove',move);
      canvas.removeEventListener('pointerup',up);
      canvas.removeEventListener('pointercancel',clear);
      canvas.removeEventListener('pointerleave',clear);
      canvas.removeEventListener('click',click,true);
    };
  },[canvas,camera,scene]);
  return <>{preview?.ghosts.map((ghost,i)=><CopyModel key={i} index={i} ghost={ghost}
    draggable={preview.destinations[i]?.kind === 'floor'} />)}</>;
}

export function WarehouseCopyControls() {
  const preview = useWarehouseStore(state => state.copyPreview);
  const roomId = useWarehouseStore(state => state.activeRoomId);
  const floorIndex = useWarehouseStore(state => state.activeFloorIndex);
  const tool = useWarehouseStore(state => state.selectedTool);
  const cancel = useWarehouseStore(state => state.cancelCopyPreview);
  const canEdit = useCanEditWarehouse();
  useEffect(() => () => { cancel(); }, [cancel]);
  useEffect(() => {
    if (preview && (!canEdit || roomId!==preview.scope.roomId || floorIndex!==preview.scope.floorIndex || tool!=='select')) cancel();
  }, [preview,roomId,floorIndex,tool,canEdit,cancel]);
  useEffect(() => {
    if (!preview) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('[role="dialog"][data-state="open"][aria-modal="true"]')) cancel();
    };
    window.addEventListener('keydown',escape);
    return () => window.removeEventListener('keydown',escape);
  },[preview,cancel]);
  if (!preview || !canEdit) return null;
  const available = preview.destinations.length;
  const ready = available === preview.request.count;
  const movable = preview.destinations.some(slot => slot.kind === 'floor');
  return <aside aria-label="Предпросмотр копий" className="absolute bottom-16 left-1/2 z-20 w-[min(25rem,calc(100vw-1.5rem))] -translate-x-1/2 rounded-xl border border-[#d7e2ef] bg-white p-3 text-sm text-slate-900 shadow-lg">
    <strong>Копии на карте</strong>
    <p role="status" className="my-1 text-xs text-slate-600">{ready
      ? `Найдено мест: ${available}. ${movable ? 'Перетащите копии левой кнопкой. ' : ''}Нажмите правой кнопкой на карте или «Разместить».`
      : `Найдено мест: ${available} из ${preview.request.count}. Уменьшите количество.`}</p>
    <div className="mt-2 flex gap-2">
      <Button type="button" size="sm" variant="outline" className="border-slate-300 bg-white text-slate-900 hover:bg-slate-100 hover:text-slate-950"
        onClick={cancel}>Отмена</Button>
      <Button type="button" size="sm" disabled={!ready} className="bg-blue-600 text-white hover:bg-blue-700" onClick={confirmCopies}>Разместить</Button>
    </div>
  </aside>;
}
