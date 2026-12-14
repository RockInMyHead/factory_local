import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { CustomerOrders } from './CustomerOrders';
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const products = [{ id: 1, name: 'Насос', article: 'P-1', uom: 'шт', status: 'active' }];

it('previews OCR without changing rows and requires explicit application and saving', async () => {
  const order = { id: 9, number: 'OCR-9', customerName: 'Клиент', dueDate: '', priority: 'normal', notes: '',
    status: 'draft', version: 1, sourceDocumentId: 7, sourceText: 'Насос 3 шт\nЦена: 100',
    lines: [{ rawName: 'Ручная строка', productId: null, quantity: 1, uom: 'шт' }] };
  const writes: string[] = [];
  const request = async <T,>(url: string, options?: RequestInit): Promise<T> => {
    if (options) writes.push(url);
    if (url.endsWith('/ocr-preview')) return { preview: { version: 1, sourceLineCount: 2,
      lines: [{ rawName: 'Насос', productId: 1, productName: 'Насос', quantity: 3, uom: 'шт', lineNumber: 1, sourceLine: 'Насос 3 шт', issue: '' }],
      skipped: [{ lineNumber: 2, text: 'Цена: 100', reason: 'Не удалось выделить количество' }] } } as T;
    if (options?.method === 'PUT') return { order: { ...JSON.parse(options.body as string), version: 2 } } as T;
    return (url.endsWith('/9') ? { order } : { orders: [order] }) as T;
  };
  const confirmed = vi.fn();
  render(<CustomerOrders products={products} canEdit requestJson={request} onConfirmed={confirmed} onDemand={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: /OCR-9 · Клиент/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Разобрать строки OCR' }));
  await screen.findByLabelText('Предложения OCR');
  expect(screen.getByLabelText('Строка 1: исходное название')).toHaveValue('Ручная строка');
  expect(writes).toEqual(['/api/production/customer-orders/9/ocr-preview']);
  expect(screen.getByText(/Не перенесены: 1/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Заменить строки черновика предложениями' }));
  expect(screen.getByLabelText('Количество строки 1')).toHaveValue(3);
  expect(screen.getByLabelText('Изделие строки 1')).toHaveValue('1');
  expect(screen.getByRole('button', { name: 'Подтвердить и создать потребности' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Разобрать строки OCR' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Подтвердить и создать потребности' })).toBeEnabled());
  expect(writes).toEqual(['/api/production/customer-orders/9/ocr-preview', '/api/production/customer-orders/9']);
  expect(confirmed).not.toHaveBeenCalled();
});

it('saves multiple lines and requires saving dirty changes before confirmation', async () => {
  let saved: Record<string, unknown> | null = null;
  const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
  const request = async <T,>(url: string, options?: RequestInit): Promise<T> => {
    if (!options) return { orders: saved ? [saved] : [] } as T;
    const body = JSON.parse(options.body as string); requests.push({ url, body });
    if (url.endsWith('/confirm')) {
      saved = { ...saved, status: 'confirmed', version: 3, confirmedByLabel: 'Иван',
        lines: (saved!.lines as Array<Record<string, unknown>>).map((line, index) => ({ ...line, demandId: 10 + index, demandStatus: 'confirmed' })) };
    } else saved = { ...body, id: 7, version: options.method === 'POST' ? 1 : 2, status: 'draft' };
    return { order: saved } as T;
  };
  const confirmed = vi.fn(async () => {}); const onDemand = vi.fn();
  render(<CustomerOrders products={products} canEdit requestJson={request} onConfirmed={confirmed} onDemand={onDemand} />);
  fireEvent.click(screen.getByRole('button', { name: 'Новый клиентский заказ' }));
  fireEvent.change(screen.getByLabelText('Номер заказа'), { target: { value: 'К-1' } });
  fireEvent.change(screen.getByLabelText('Клиент'), { target: { value: 'Покупатель' } });
  fireEvent.change(screen.getByLabelText('Срок заказа'), { target: { value: '2026-11-20' } });
  fireEvent.change(screen.getByLabelText('Изделие строки 1'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('Количество строки 1'), { target: { value: '3' } });
  fireEvent.click(screen.getByRole('button', { name: 'Добавить строку' }));
  fireEvent.change(screen.getByLabelText('Изделие строки 2'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('Количество строки 2'), { target: { value: '4' } });
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Подтвердить и создать потребности' })).toBeEnabled());
  fireEvent.change(screen.getByLabelText('Количество строки 1'), { target: { value: '5' } });
  expect(screen.getByRole('button', { name: 'Подтвердить и создать потребности' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Подтвердить и создать потребности' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Подтвердить и создать потребности' }));
  await screen.findByRole('button', { name: 'Потребность #10 · confirmed' });
  expect(confirmed).toHaveBeenCalledOnce();
  expect(requests.at(-1)).toEqual({ url: '/api/production/customer-orders/7/confirm', body: { version: 2 } });
  expect(screen.getByLabelText('Количество строки 1')).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Сохранить черновик' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Потребность #10 · confirmed' })); expect(onDemand).toHaveBeenCalledWith(10);
});

it('readers can review OCR and linked lines without editing or confirmation controls', async () => {
  const order = { id: 8, number: 'К-2', customerName: 'Заказчик', dueDate: '2026-11-20', priority: 'normal', notes: '',
    status: 'confirmed', version: 2, sourceDocumentId: 5, sourceDocumentName: 'Заказ.pdf', sourceText: 'Насос: 3 шт',
    lines: [{ id: 1, rawName: 'Насос', productId: 1, productName: 'Насос', quantity: 3, uom: 'шт', demandId: 10, demandStatus: 'confirmed' }] };
  const request = async <T,>(url: string): Promise<T> => (url.endsWith('/8') ? { order } : { orders: [order] }) as T;
  render(<CustomerOrders products={products} canEdit={false} requestJson={request} onConfirmed={vi.fn()} onDemand={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: /К-2 · Заказчик/ }));
  await screen.findByText('Насос: 3 шт');
  expect(screen.getByLabelText('Клиент')).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Новый клиентский заказ' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Подтвердить и создать потребности' })).not.toBeInTheDocument();
});
