import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { FulfillmentDecision } from './FulfillmentDecision';
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const plan = { planToken: 'fresh-token', demand: { id: 5, status: 'confirmed', uom: 'шт' },
  inventory: { shortageQuantity: 3, fromStockQuantity: 2 }, materialRequirements: [{ projectedShortageQuantity: 6 }],
  decision: null, decisionHistory: [] };

it('submits the chosen strategy with the preview token and version without creating an order', async () => {
  const writes = vi.fn();
  const request = async <T,>(url: string, options?: RequestInit): Promise<T> => {
    writes(url, options); return { plan } as T;
  };
  const changed = vi.fn(async () => {});
  render(<FulfillmentDecision plan={plan} canEdit requestJson={request} onChanged={changed} />);
  expect(screen.getByRole('option', { name: 'Покрыть готовым остатком' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Вариант обеспечения'), { target: { value: 'procurement' } });
  fireEvent.change(screen.getByLabelText('Комментарий к решению'), { target: { value: 'Согласовать поставку' } });
  fireEvent.click(screen.getByRole('button', { name: 'Подтвердить решение диспетчера' }));
  await waitFor(() => expect(changed).toHaveBeenCalledOnce());
  expect(writes).toHaveBeenCalledExactlyOnceWith('/api/production/demands/5/fulfillment-decision', {
    method: 'POST', body: JSON.stringify({ strategy: 'procurement', notes: 'Согласовать поставку', version: 0, planToken: 'fresh-token' }),
  });
});
it('readers see author, stale warning and history without mutation controls', () => {
  const decision = { version: 2, strategy: 'production', notes: 'Проверено', actorLabel: 'Иван', createdAt: '2026-10-22T10:00:00Z',
    stockQuantity: 2, productionQuantity: 3, stale: true };
  render(<FulfillmentDecision plan={{ ...plan, decision, decisionHistory: [decision] }} canEdit={false} requestJson={vi.fn()} onChanged={vi.fn()} />);
  expect(screen.getByRole('status')).toHaveTextContent('Исходные данные изменились');
  expect(screen.getByText('История решений')).toBeInTheDocument();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Вариант обеспечения')).not.toBeInTheDocument();
});
it('unsaved demand changes and missing preview tokens block confirmation', () => {
  const { rerender } = render(<FulfillmentDecision plan={plan} canEdit disabled requestJson={vi.fn()} onChanged={vi.fn()} />);
  expect(screen.getByRole('button')).toBeDisabled();
  rerender(<FulfillmentDecision plan={{ ...plan, planToken: undefined }} canEdit requestJson={vi.fn()} onChanged={vi.fn()} />);
  expect(screen.getByRole('button')).toBeDisabled();
});
it('a rejected stale write does not report success or refresh as if it saved', async () => {
  const changed = vi.fn();
  const request = vi.fn(async () => { throw new Error('План или решение изменились — пересчитайте обеспечение'); });
  render(<FulfillmentDecision plan={plan} canEdit requestJson={request} onChanged={changed} />);
  fireEvent.click(screen.getByRole('button'));
  await waitFor(() => expect(screen.getByRole('button')).toBeEnabled());
  expect(changed).not.toHaveBeenCalled();
});
