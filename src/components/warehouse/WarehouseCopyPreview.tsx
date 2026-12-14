import { useEffect } from 'react';
import { useThree } from '@react-three/fiber';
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

function CopyModel({ ghost }: { ghost: CopyGhost }) {
  const [width,height,depth] = ghost.size;
  const tint = '#3b82f6';
  return <group position={ghost.position} rotation={[0,ghost.rotation,0]}>
    <mesh raycast={ignoreRaycast}>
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
  const canvas = useThree(state => state.gl.domElement);
  const preview = useWarehouseStore(state => state.copyPreview);
  useEffect(() => {
    let rightClick: { id: number; x: number; y: number; moved: boolean } | null = null;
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
    canvas.addEventListener('pointerdown',down);
    canvas.addEventListener('pointermove',move);
    canvas.addEventListener('pointerup',up);
    canvas.addEventListener('pointercancel',clear);
    canvas.addEventListener('pointerleave',clear);
    canvas.addEventListener('click',click,true);
    return () => {
      canvas.removeEventListener('pointerdown',down);
      canvas.removeEventListener('pointermove',move);
      canvas.removeEventListener('pointerup',up);
      canvas.removeEventListener('pointercancel',clear);
      canvas.removeEventListener('pointerleave',clear);
      canvas.removeEventListener('click',click,true);
    };
  },[canvas]);
  return <>{preview?.ghosts.map((ghost,i)=><CopyModel key={i} ghost={ghost}/>)}</>;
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
  return <aside aria-label="Предпросмотр копий" className="absolute bottom-16 left-1/2 z-20 w-[min(25rem,calc(100vw-1.5rem))] -translate-x-1/2 rounded-xl border border-[#d7e2ef] bg-white p-3 text-sm text-slate-900 shadow-lg">
    <strong>Копии на карте</strong>
    <p role="status" className="my-1 text-xs text-slate-600">{ready
      ? `Найдено мест: ${available}. Нажмите правой кнопкой на карте или «Разместить».`
      : `Найдено мест: ${available} из ${preview.request.count}. Уменьшите количество.`}</p>
    <div className="mt-2 flex gap-2">
      <Button type="button" size="sm" variant="outline" className="border-slate-300 bg-white text-slate-900 hover:bg-slate-100 hover:text-slate-950"
        onClick={cancel}>Отмена</Button>
      <Button type="button" size="sm" disabled={!ready} className="bg-blue-600 text-white hover:bg-blue-700" onClick={confirmCopies}>Разместить</Button>
    </div>
  </aside>;
}
