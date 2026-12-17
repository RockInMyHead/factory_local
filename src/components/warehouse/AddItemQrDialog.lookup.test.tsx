import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AddItemQrDialog } from './AddItemQrDialog';
import { useAuthStore } from '@/store/authStore';
import { useWarehouseStore } from '@/store/warehouseStore';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it.each(['1e6570f6-d83f-11f1-8358-4ab9ed257691', '562'])('finds the 1C product using %s', async (query) => {
  const id = '1e6570f6-d83f-11f1-8358-4ab9ed257691';
  useAuthStore.setState({ token: 'test-token', user: { id: 1, role: 'admin', oneC: { enabled: true } } as never });
  useWarehouseStore.setState({ addItemTargetPalletId: 'test-pallet', pallets: [{ id: 'test-pallet', name: 'Палета', roomId: 'room_main' }] as never, items: [], boxes: [], shelves: [] });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true, json: async () => ({ enabled: true, products: { [id]: { id, code: '000000562', name: 'Тестовая гайка M8', quantity: 20 } } }),
  }));
  const { fetchOneCCatalog } = await import('@/lib/oneC');
  expect(await fetchOneCCatalog('test-token')).toMatchObject({ enabled: true });
  render(<MemoryRouter><AddItemQrDialog /></MemoryRouter>);
  expect(screen.getByRole('link', { name: 'Добавить шаблон' })).toHaveAttribute('href', '/constructor');
  fireEvent.change(screen.getByLabelText('ID из 1С'), { target: { value: query } });
  await waitFor(() => expect(screen.getByText('Доступно в 1С: 20 шт.')).toBeInTheDocument(), { timeout: 2000 });
  expect(screen.queryByText('Ищем товар в 1С…')).not.toBeInTheDocument();
});

it('stops waiting even when the response body hangs and ignores abort', async () => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => new Promise(() => {}) }));
    const { fetchOneCCatalog } = await import('@/lib/oneC');
    const result = expect(fetchOneCCatalog('test-token')).rejects.toThrow('1С не ответила вовремя');
    await vi.advanceTimersByTimeAsync(12000);
    await result;
  } finally {
    vi.useRealTimers();
  }
});
