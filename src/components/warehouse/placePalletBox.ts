import { toast } from 'sonner';
import { putWarehouseState } from '@/hooks/useWarehouseSync';
import { createAutoMoveTask } from '@/lib/taskApi';
import { canUser, useAuthStore } from '@/store/authStore';
import { MAX_BOXES_PER_PALLET, useWarehouseStore } from '@/store/warehouseStore';

export function placePalletBox(palletId: string) {
  const store = useWarehouseStore.getState();
  const pallet = store.pallets.find(row => row.id === palletId);
  if (!pallet) return;
  const boxId = store.addBoxToPallet(palletId);
  if (!boxId) {
    toast.error(`На палете уже ${MAX_BOXES_PER_PALLET} коробок`);
    return;
  }

  const { token, user } = useAuthStore.getState();
  const box = useWarehouseStore.getState().boxes.find(row => row.id === boxId);
  if (!box || !token || !canUser(user, 'manage_employees')) return;
  const shelf = store.shelves.find(row => row.id === pallet.shelfId);
  const label = shelf
    ? `${shelf.name || 'Стеллаж'}, ярус ${pallet.shelfLevel + 1}, палета ${pallet.name}`
    : `Палета ${pallet.name}`;
  void saveBoxAndRequestMove(token, {
      objectType: 'box',
      objectId: boxId,
      objectName: box.name,
      sourceQrId: box.name,
      target: { palletId, label, qrId: pallet.name },
  });
}

export async function saveBoxAndRequestMove(token: string, payload: Parameters<typeof createAutoMoveTask>[1]) {
  try {
    await putWarehouseState(token);
  } catch (error) {
    console.error('Не удалось сохранить коробку', error);
    toast.error('Склад не сохранился. Коробка пока видна на карте.');
    return;
  }
  try {
    await createAutoMoveTask(token, payload);
    toast.success('Сотруднику назначена задача на перенос коробки');
  } catch (error) {
    const reason = error instanceof Error ? error.message : '';
    toast.error(`Коробка сохранена. Задача на перенос не создана${reason ? `: ${reason}` : '.'}`);
  }
}
