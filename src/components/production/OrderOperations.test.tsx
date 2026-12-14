import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OrderOperations, type OrderOperation } from './OrderOperations';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const operation: OrderOperation = { id: 1, position: 1, name: 'Сборка', workCenter: 'Цех', resourceCode: '', plannedMinutes: 10,
  actualMinutes: null, status: 'pending', goodQuantity: null, scrapQuantity: null,
  startedAt: '', completedAt: '', startedByLabel: '', completedByLabel: '', notes: '' };
const order = { id: 11, status: 'in_progress', quantity: 5, uom: 'шт', executionTracked: true, finishedSkuItemId: 'sku',
  goodQuantity: null, scrapQuantity: null, operations: [operation, { ...operation, id: 2, position: 2, name: 'Проверка' }] };
const requestJson = async <T,>(): Promise<T> => ({ order } as T);

describe('order execution', () => {
  it('blocks starting a later operation until its predecessor is complete', () => {
    render(<OrderOperations order={order} canEdit requestJson={requestJson} onUpdated={vi.fn()} />);
    const buttons = screen.getAllByRole('button', { name: 'Начать операцию' });
    expect(buttons[0]).toBeEnabled();
    expect(buttons[1]).toBeDisabled();
  });
  it('submits explicit final output and time without closing the order', async () => {
    const active = { ...order, operations: [{ ...operation, status: 'in_progress' as const }] };
    const calls: Array<{ url: string; body: unknown }> = [];
    const update = vi.fn();
    const request = async <T,>(url: string, options?: RequestInit): Promise<T> => {
      calls.push({ url, body: JSON.parse(options?.body as string) });
      return { order: { ...active, goodQuantity: 3, scrapQuantity: 2 } } as T;
    };
    render(<OrderOperations order={active} canEdit requestJson={request} onUpdated={update} />);
    fireEvent.change(screen.getByLabelText('Фактическое время, мин'), { target: { value: '12.5' } });
    fireEvent.change(screen.getByLabelText('Годный выпуск, шт'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Брак, шт'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Завершить операцию' }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(calls).toEqual([{ url: '/api/production/orders/11/operations/1/status', body: { status: 'done', actualMinutes: 12.5, goodQuantity: 3, scrapQuantity: 2, notes: '' } }]);
  });
  it('shows facts to readers without mutation controls', () => {
    const done = { ...order, goodQuantity: 3, scrapQuantity: 2, operations: [{ ...operation, status: 'done' as const,
      actualMinutes: 12, completedAt: '2026-10-15T10:00:00Z', completedByLabel: 'Иван' }] };
    render(<OrderOperations order={done} canEdit={false} requestJson={requestJson} onUpdated={vi.fn()} />);
    expect(screen.getByText(/Годный выпуск: 3 шт; брак: 2 шт/)).toBeInTheDocument();
    expect(screen.getByText(/Завершил: Иван/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
