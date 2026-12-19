import { beforeEach, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { putWarehouseState } from '@/hooks/useWarehouseSync';
import { createAutoMoveTask } from '@/lib/taskApi';
import { saveBoxAndRequestMove } from './placePalletBox';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/useWarehouseSync', () => ({ putWarehouseState: vi.fn() }));
vi.mock('@/lib/taskApi', () => ({ createAutoMoveTask: vi.fn() }));

const task = { objectType: 'box', objectId: 'box-13', objectName: 'Коробка 13', target: { palletId: 'pallet' } };
beforeEach(() => vi.resetAllMocks());

it('reports a task rejection separately after the warehouse was saved', async () => {
  vi.mocked(putWarehouseState).mockResolvedValue(new Response(null, { status: 200 }));
  vi.mocked(createAutoMoveTask).mockRejectedValue(new Error('В компании нет сотрудников для автоматического назначения'));
  await saveBoxAndRequestMove('test-session', task);
  expect(createAutoMoveTask).toHaveBeenCalledWith('test-session', task);
  expect(toast.error).toHaveBeenCalledWith('Коробка сохранена. Задача на перенос не создана: В компании нет сотрудников для автоматического назначения');
});

it('preserves local changes and skips the task when saving the warehouse fails', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    vi.mocked(putWarehouseState).mockRejectedValue(new Error('Склад уже сохранён более свежим снимком'));
    await saveBoxAndRequestMove('test-session', task);
    expect(createAutoMoveTask).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith('Склад не сохранился. Коробка пока видна на карте.');
  } finally { log.mockRestore(); }
});
