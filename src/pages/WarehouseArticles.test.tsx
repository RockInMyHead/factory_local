import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import WarehouseArticles from './WarehouseArticles';
afterEach(cleanup);
describe('practical warehouse guides', () => {
  for (const slug of ['warehouse-plan', 'warehouse-labeling', 'find-product-address-qr', 'warehouse-map-or-wms', 'pallet-accounting', 'warehouse-movement-log']) {
    it(`renders ${slug} with product, demo and checklist links`, () => {
      render(<MemoryRouter initialEntries={[`/guides/${slug}`]}><WarehouseArticles/></MemoryRouter>);
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(screen.getByRole('link', { name: 'Скачать чек-лист запуска (TXT)' })).toHaveAttribute('href', '/downloads/warehouse-launch-checklist.txt');
      expect(screen.getByRole('link', { name: 'Открыть демонстрационный склад →' })).toHaveAttribute('href', '/demo');
      expect(screen.getByRole('link', { name: 'Возможности и ограничения продукта →' }).getAttribute('href')).toMatch(/^\/solutions\//);
    });
  }
  it('keeps pallet and movement examples clearly illustrative', () => {
    const pallet = render(<MemoryRouter initialEntries={['/guides/pallet-accounting']}><WarehouseArticles/></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Пример контрольной записи' })).toBeInTheDocument();
    expect(screen.getByText(/не данные реального склада/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Иллюстрация учёта палет/ })).toHaveAttribute('width', '1200');
    pallet.unmount();
    render(<MemoryRouter initialEntries={['/guides/warehouse-movement-log']}><WarehouseArticles/></MemoryRouter>);
    expect(screen.getByText(/не скриншот журнала перемещений/)).toBeInTheDocument();
    expect(screen.getByText(/Поле ID из 1С не означает автоматический обмен с 1С/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Иллюстрация перемещения палеты/ })).toHaveAttribute('width', '1200');
  });
});
