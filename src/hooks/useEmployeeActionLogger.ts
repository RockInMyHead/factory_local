import { useEffect, useRef } from 'react';
import { useAuthStore } from '@/store/authStore';
import { useWarehouseStore, type Shelf, type Pallet, type Box, type WarehouseItem } from '@/store/warehouseStore';

/**
 * Хук, который отслеживает изменения в warehouseStore и отправляет
 * действия сотрудника на сервер для логирования.
 * Срабатывает только для пользователей с ролью 'employee'.
 */
export function useEmployeeActionLogger() {
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const isHydrated = useRef(false);
  const prevRef = useRef<{
    shelves: Shelf[];
    pallets: Pallet[];
    boxes: Box[];
    items: WarehouseItem[];
  } | null>(null);

  useEffect(() => {
    if (!token || !user || (user.role !== 'employee' && user.role !== 'director')) {
      isHydrated.current = false;
      prevRef.current = null;
      return;
    }

    // Wait for hydration, then capture initial state
    const unsubHydrate = useWarehouseStore.subscribe((state) => {
      const hasData = state.shelves.length > 0 || state.pallets.length > 0 || state.boxes.length > 0 || state.items.length > 0;
      if (hasData && !isHydrated.current) {
        isHydrated.current = true;
        prevRef.current = {
          shelves: [...state.shelves],
          pallets: [...state.pallets],
          boxes: [...state.boxes],
          items: [...state.items],
        };
      }
    });

    const unsubChanges = useWarehouseStore.subscribe((state, previous) => {
      if (state.shelves === previous.shelves && state.pallets === previous.pallets &&
          state.boxes === previous.boxes && state.items === previous.items) return;
      if (!isHydrated.current || !prevRef.current) return;
      const prev = prevRef.current;
      const now = {
        shelves: state.shelves,
        pallets: state.pallets,
        boxes: state.boxes,
        items: state.items,
      };

      const actions: Array<{
        actionType: string;
        targetType: string;
        targetId: string;
        targetName: string;
        details: string;
      }> = [];

      // Detect added pallets
      for (const p of now.pallets) {
        if (!prev.pallets.find((op) => op.id === p.id)) {
          actions.push({
            actionType: 'add',
            targetType: 'pallet',
            targetId: p.id,
            targetName: p.name,
            details: `Палета добавлена на стеллаж ${p.shelfId}, уровень ${p.shelfLevel}, позиция ${p.position}`,
          });
        }
      }

      // Detect removed pallets
      for (const p of prev.pallets) {
        if (!now.pallets.find((op) => op.id === p.id)) {
          actions.push({
            actionType: 'remove',
            targetType: 'pallet',
            targetId: p.id,
            targetName: p.name,
            details: `Палета убрана со стеллажа ${p.shelfId}`,
          });
        }
      }

      // Detect added boxes
      for (const b of now.boxes) {
        if (!prev.boxes.find((ob) => ob.id === b.id)) {
          const onPallet = b.parentPalletId ? ` (на палете ${b.parentPalletId})` : '';
          actions.push({
            actionType: 'add',
            targetType: 'box',
            targetId: b.id,
            targetName: b.name,
            details: `Коробка добавлена на стеллаж ${b.shelfId}, уровень ${b.shelfLevel}${onPallet}`,
          });
        }
      }

      // Detect removed boxes
      for (const b of prev.boxes) {
        if (!now.boxes.find((ob) => ob.id === b.id)) {
          actions.push({
            actionType: 'remove',
            targetType: 'box',
            targetId: b.id,
            targetName: b.name,
            details: `Коробка убрана со стеллажа ${b.shelfId}`,
          });
        }
      }

      // Detect added items
      for (const it of now.items) {
        if (!prev.items.find((oi) => oi.id === it.id)) {
          const location = it.palletId
            ? `на палете ${it.palletId}`
            : it.boxId
              ? `в коробке ${it.boxId}`
              : 'неизвестно';
          actions.push({
            actionType: 'add',
            targetType: 'item',
            targetId: it.id,
            targetName: it.name,
            details: JSON.stringify({
              event: 'item_added',
              oneCId: it.oneCId || '',
              quantity: Number(it.quantity ?? 1),
              location,
              palletId: it.palletId || null,
              boxId: it.boxId || null,
              shelfId: it.shelfId || null,
              layer: it.layer,
              position: it.position,
            }),
          });
        }
      }

      // Detect removed items
      for (const it of prev.items) {
        if (!now.items.find((oi) => oi.id === it.id)) {
          actions.push({
            actionType: 'remove',
            targetType: 'item',
            targetId: it.id,
            targetName: it.name,
            details: JSON.stringify({
              event: 'item_removed',
              oneCId: it.oneCId || '',
              quantity: Number(it.quantity ?? 1),
              palletId: it.palletId || null,
              boxId: it.boxId || null,
              shelfId: it.shelfId || null,
            }),
          });
        }
      }

      // Detect quantity changes on an existing item.
      for (const it of now.items) {
        const oldItem = prev.items.find((candidate) => candidate.id === it.id);
        if (!oldItem) continue;
        const previousQuantity = Number(oldItem.quantity ?? 1);
        const quantity = Number(it.quantity ?? 1);
        if (previousQuantity === quantity) continue;
        actions.push({
          actionType: 'update',
          targetType: 'item',
          targetId: it.id,
          targetName: it.name,
          details: JSON.stringify({
            event: 'quantity_changed',
            oneCId: it.oneCId || oldItem.oneCId || '',
            previousQuantity,
            quantity,
            delta: quantity - previousQuantity,
          }),
        });
      }

      // Send actions to server
      if (actions.length > 0) {
        for (const action of actions) {
          fetch('/api/employee/actions', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(action),
          }).catch((err) => console.error('Failed to log employee action:', err));
        }
      }

      prevRef.current = now;
    });

    return () => {
      unsubHydrate();
      unsubChanges();
    };
  }, [token, user]);
}
