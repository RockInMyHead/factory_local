import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CapacityCalendar } from './CapacityCalendar';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const center = { id: 1, name: 'Линия', shiftMinutes: 300, shiftsPerDay: 2, resourceCount: 3, workingDays: [1, 2, 3, 4, 5] };

describe('capacity calendar', () => {
  it('saves a work calendar and a zero-capacity repair date, then removes the exception', async () => {
    const calls: Array<{ url: string; body?: string }> = [];
    const requestJson = async <T,>(url: string, options?: RequestInit): Promise<T> => {
      calls.push({ url, body: options?.body as string | undefined });
      if (url.endsWith('/centers')) return { center: { ...center, ...JSON.parse(options?.body as string) } } as T;
      if (url.endsWith('/exceptions') && options?.method === 'PUT') return { exception: { id: 3, ...JSON.parse(options.body as string) } } as T;
      if (options?.method === 'DELETE') return { ok: true } as T;
      return { centers: [], exceptions: [] } as T;
    };
    const changed = vi.fn();
    render(<CapacityCalendar canEdit requestJson={requestJson} onChanged={changed} />);
    fireEvent.click(screen.getByText('Настроить рабочие центры и календарь'));
    await screen.findByText(/Центры ещё не настроены/);
    fireEvent.change(screen.getByLabelText('Название центра (как в Routing)'), { target: { value: 'Линия' } });
    fireEvent.change(screen.getByLabelText('Минут в смене'), { target: { value: '300' } });
    fireEvent.change(screen.getByLabelText('Смен в день'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Параллельных ресурсов'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить центр' }));
    await screen.findByText('Линия', { selector: 'p' });
    const payload = JSON.parse(calls.find((row) => row.url.endsWith('/centers'))?.body || '{}');
    expect(payload).toMatchObject({ shiftMinutes: 300, shiftsPerDay: 2, resourceCount: 3, workingDays: [1, 2, 3, 4, 5] });
    fireEvent.change(screen.getByLabelText('Рабочий центр'), { target: { value: 'Линия' } });
    fireEvent.change(screen.getByLabelText('Дата исключения'), { target: { value: '2026-11-17' } });
    fireEvent.change(screen.getByLabelText('Причина'), { target: { value: 'Ремонт' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить исключение' }));
    await screen.findByText('2026-11-17 · Линия · 0 мин · Ремонт');
    fireEvent.click(screen.getByRole('button', { name: 'Удалить исключение' }));
    await waitFor(() => expect(screen.queryByText('2026-11-17 · Линия · 0 мин · Ремонт')).not.toBeInTheDocument());
    expect(changed).toHaveBeenCalledTimes(3);
  });

  it('shows calendar data without editing forms to readers', async () => {
    const requestJson = async <T,>(): Promise<T> => ({ centers: [center], exceptions: [] } as T);
    render(<CapacityCalendar canEdit={false} requestJson={requestJson} onChanged={vi.fn()} />);
    fireEvent.click(screen.getByText('Настроить рабочие центры и календарь'));
    await screen.findByText('Линия');
    expect(screen.queryByRole('button', { name: 'Сохранить центр' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Дата исключения')).not.toBeInTheDocument();
  });
});
