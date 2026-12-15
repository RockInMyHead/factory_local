import { useState } from 'react';
import { toast } from 'sonner';
import { useCanEditWarehouse } from '@/store/authStore';
import { useWarehouseStore } from '@/store/warehouseStore';

export function PendingWarehouseItems() {
  const items = useWarehouseStore(state => state.items);
  const boxes = useWarehouseStore(state => state.boxes);
  const pallets = useWarehouseStore(state => state.pallets);
  const room = useWarehouseStore(state => state.activeRoomId);
  const floor = useWarehouseStore(state => state.activeFloorIndex);
  const canEdit = useCanEditWarehouse();
  const [selected, setSelected] = useState('');
  const [target, setTarget] = useState('floor');
  const inScope = (row: { roomId?: string; floorIndex?: number }) =>
    (row.roomId ?? room) === room && (row.floorIndex ?? 0) === floor;
  const pending = items.filter(item => item.pendingPlacement && !item.boxId &&
    !item.palletId && !item.shelfId && !item.groundPosition && inScope(item));
  if (!pending.length) return null;
  const current = pending.find(item => item.id === selected) ?? pending[0];

  return <aside aria-label="Товары без места хранения" className="absolute left-1/2 top-20 z-20 w-80 max-w-[90vw] -translate-x-1/2 rounded-xl border border-blue-200 bg-white p-3 text-sm text-slate-900 shadow-lg">
    <strong>Товары без места хранения · {pending.length}</strong>
    <select aria-label="Товар без места хранения" value={current.id} onChange={event => setSelected(event.target.value)}
      className="mt-2 w-full rounded border border-slate-300 bg-white p-2 text-slate-900">
      {pending.map(item => <option key={item.id} value={item.id}>{item.name || 'Товар'} · {item.quantity ?? 1} шт.</option>)}
    </select>
    {canEdit && <form className="mt-2 flex gap-2" onSubmit={event => {
      event.preventDefault();
      const state = useWarehouseStore.getState();
      const ok = target === 'floor' ? state.placePendingItemOnFloor(current.id)
        : target.startsWith('box:') ? state.moveItemToBox(current.id,target.slice(4))
        : state.moveItemToPallet(current.id,target.slice(7));
      if (!ok) toast.error('Товар не удалось разместить. Проверьте свободное место.');
    }}>
      <select aria-label="Место хранения" value={target} onChange={event => setTarget(event.target.value)}
        className="min-w-0 flex-1 rounded border border-slate-300 bg-white p-2 text-slate-900">
        <option value="floor">На пол</option>
        {boxes.filter(inScope).map(box => <option key={box.id} value={`box:${box.id}`}>{box.name}</option>)}
        {pallets.filter(inScope).map(pallet => <option key={pallet.id} value={`pallet:${pallet.id}`}>{pallet.name}</option>)}
      </select>
      <button type="submit" className="rounded bg-blue-600 px-2 text-white">Поставить</button>
    </form>}
  </aside>;
}
