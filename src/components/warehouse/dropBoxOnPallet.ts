import { Raycaster, Vector2, type Camera, type Scene } from 'three';
import { toast } from 'sonner';
import { canUser, useAuthStore } from '@/store/authStore';
import { useWarehouseStore } from '@/store/warehouseStore';

export function dropBoxOnPallet(
  camera: Camera, scene: Scene, canvas: HTMLCanvasElement, boxId: string, event: PointerEvent, saveUndo: boolean,
) {
  if (!canUser(useAuthStore.getState().user, 'edit_warehouse')) return;
  const { left, top, width, height } = canvas.getBoundingClientRect();
  const x = (event.clientX - left) / width;
  const y = (event.clientY - top) / height;
  if (x < 0 || x > 1 || y < 0 || y > 1) return;

  const palletMeshes: Scene['children'] = [];
  scene.traverseVisible(object => {
    if (typeof object.userData.warehousePalletId === 'string') palletMeshes.push(object);
  });
  const ray = new Raycaster();
  ray.setFromCamera(new Vector2(2 * x - 1, 1 - 2 * y), camera);
  const hit = ray.intersectObjects(palletMeshes, true)[0];
  let object = hit?.object;
  while (object) {
    const palletId = object.userData.warehousePalletId;
    if (typeof palletId === 'string') {
      if (useWarehouseStore.getState().moveBoxToPallet(boxId, palletId, saveUndo)) toast.success('Коробка перемещена на палету');
      else toast.error('Коробка не помещается на эту палету или палета недоступна');
      return true;
    }
    object = object.parent ?? undefined;
  }
}
