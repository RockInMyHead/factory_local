import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ProductionProcurement } from './ProductionProcurement';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
it('shows pending audit delivery, then delivered status after refresh for a reader', async () => {
  let delivered = '';
  const request = async <T,>(url: string): Promise<T> => (url.includes('stock-movements') ? {
    movements: [{ id: 1, itemName: 'Сталь', quantityDelta: -4, movementType: 'material_issue', quantityBefore: 10,
      quantityAfter: 6, createdAt: '2026-10-15T10:00:00Z', actorLabel: 'Иван', auditDeliveredAt: delivered }],
  } : { orders: [] }) as T;
  render(<ProductionProcurement canEdit={false} requestJson={request} />);
  expect(await screen.findByText('Ожидает передачи в журнал WMS')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Создать' })).not.toBeInTheDocument();
  delivered = '2026-10-15T10:00:30Z';
  fireEvent.click(screen.getByRole('button', { name: 'Обновить' }));
  expect(await screen.findByText('Передано в журнал WMS')).toBeInTheDocument();
  expect(screen.queryByText('Ожидает передачи в журнал WMS')).not.toBeInTheDocument();
});
