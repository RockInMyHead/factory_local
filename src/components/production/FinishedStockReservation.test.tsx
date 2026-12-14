import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { FinishedStockReservation } from './FinishedStockReservation';
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

it('loads, reserves and releases stock using explicit quantities', async () => {
  const calls: number[] = [];
  const request = async <T,>(_url: string, options?: RequestInit): Promise<T> => {
    if (!options) return { reservation: null } as T;
    const { quantity } = JSON.parse(options.body as string); calls.push(quantity);
    return { reservation: { itemId: 'pump', quantity, actorLabel: 'Иван', updatedAt: '' } } as T;
  };
  const changed = vi.fn();
  render(<FinishedStockReservation demandId={4} canEdit requestJson={request} onChanged={changed} />);
  await screen.findByText('Зарезервировано: 0');
  fireEvent.change(screen.getByLabelText('Количество резерва'), { target: { value: '3' } });
  fireEvent.click(screen.getByRole('button', { name: 'Зарезервировать' }));
  await screen.findByText('Зарезервировано: 3');
  fireEvent.click(screen.getByRole('button', { name: 'Освободить резерв' }));
  await screen.findByText('Зарезервировано: 0');
  expect(calls).toEqual([3, 0]); expect(changed).toHaveBeenCalledTimes(2);
});

it('shows held stock without write controls to a reader', async () => {
  const request = async <T,>(): Promise<T> => ({ reservation: { itemId: 'pump', quantity: 2, actorLabel: 'Иван', updatedAt: '' } } as T);
  render(<FinishedStockReservation demandId={4} canEdit={false} requestJson={request} onChanged={vi.fn()} />);
  await screen.findByText('Зарезервировано: 2');
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});
