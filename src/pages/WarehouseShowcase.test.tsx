import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { useWarehouseStore } from '@/store/warehouseStore';
import WarehouseShowcase from './WarehouseShowcase';

vi.mock('@/components/showcase/ShowcaseScene', () => ({
  ShowcaseScene: ({ onSelect }: { onSelect: (id: string) => void }) => <button onClick={() => onSelect('forklift-1')}>Выбрать погрузчик в сцене</button>,
}));
afterEach(() => vi.unstubAllGlobals());

it('keeps the real warehouse untouched when selecting, pausing and changing the overview', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const warehouseBefore = useWarehouseStore.getState();
  render(<MemoryRouter><WarehouseShowcase /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Выбрать погрузчик в сцене' }));
  expect(screen.getByRole('heading', { name: 'ПГ-01' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Приостановить анимацию' }));
  expect(screen.getByText('Сценарий приостановлен')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Общий обзор' }));
  expect(screen.queryByRole('heading', { name: 'ПГ-01' })).not.toBeInTheDocument();
  expect(useWarehouseStore.getState()).toBe(warehouseBefore);
});
