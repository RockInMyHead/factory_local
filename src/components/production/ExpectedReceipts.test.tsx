import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ExpectedReceipts } from './ExpectedReceipts';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const receipt = { id: 7, materialItemId: 'steel', materialName: 'Сталь', quantity: 8, uom: 'кг', expectedDate: '2026-11-20', supplier: 'Завод', status: 'expected' };
const materials = [{ materialItemId: 'steel', materialName: 'Сталь', uom: 'кг' }];

describe('expected supplies', () => {
  it('creates a supply with an explicit material, quantity and date, then receives it', async () => {
    const calls: Array<{ url: string; body?: string }> = [];
    const requestJson = async <T,>(url: string, options?: RequestInit): Promise<T> => {
      calls.push({ url, body: options?.body as string | undefined });
      if (options?.method === 'POST') return { receipt } as T;
      if (options?.method === 'PATCH') return { receipt: { ...receipt, status: 'received' } } as T;
      return { receipts: [] } as T;
    };
    const onChanged = vi.fn();
    render(<ExpectedReceipts demandId={4} materials={materials} canEdit requestJson={requestJson} onChanged={onChanged} />);
    await screen.findByText('Поставок пока нет.');
    fireEvent.change(screen.getByLabelText('Материал из BOM'), { target: { value: 'steel' } });
    fireEvent.change(screen.getByLabelText('Количество, кг'), { target: { value: '8' } });
    fireEvent.change(screen.getByLabelText('Дата поступления'), { target: { value: '2026-11-20' } });
    fireEvent.change(screen.getByLabelText('Поставщик / номер заказа'), { target: { value: 'Завод' } });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить поставку' }));
    await screen.findByText('Сталь · 8 кг');
    expect(JSON.parse(calls.find((call) => call.body)?.body || '{}')).toEqual({ materialItemId: 'steel', quantity: 8, expectedDate: '2026-11-20', supplier: 'Завод' });
    fireEvent.click(screen.getByRole('button', { name: 'Принять на склад' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Принять на склад' })).not.toBeInTheDocument());
    expect(calls.at(-1)).toEqual({ url: '/api/production/receipts/7/status', body: JSON.stringify({ status: 'received' }) });
    expect(onChanged).toHaveBeenCalledTimes(2);
  });

  it('shows supplies without mutation controls for a reader', async () => {
    const requestJson = async <T,>(): Promise<T> => ({ receipts: [receipt] } as T);
    render(<ExpectedReceipts demandId={4} materials={materials} canEdit={false} requestJson={requestJson} onChanged={vi.fn()} />);
    await screen.findByText('Сталь · 8 кг');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
