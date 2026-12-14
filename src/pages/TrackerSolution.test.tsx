import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TrackerSolution, { trackerPath } from './TrackerSolution';
import { RouteSeo } from '@/components/seo/RouteSeo';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function page() { return render(<MemoryRouter initialEntries={[trackerPath]}><RouteSeo/><TrackerSolution/></MemoryRouter>); }
describe('public tracker landing', () => {
  it('renders indexable content, brand navigation, canonical and pilot CTA', () => {
    const { container } = page();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Трекеры сотрудников на складе');
    expect(document.querySelector('link[rel="canonical"]')).toHaveAttribute('href', `https://open-factory.ru${trackerPath}`);
    expect(document.querySelector('meta[name="robots"]')).toHaveAttribute('content', 'index, follow');
    expect(screen.getByRole('link', { name: 'Оставить заявку' })).toHaveAttribute('href', '/#proposal');
    expect(screen.getByRole('link', { name: /Скачать чек-лист/ })).toHaveAttribute('download');
    expect(screen.getByRole('banner').querySelector('img')).toBeInTheDocument();
    expect(screen.getByRole('contentinfo').querySelector('img')).toBeInTheDocument();
    const schema = JSON.parse(container.querySelector('script[type="application/ld+json"]')!.textContent!);
    expect(schema.itemListElement.at(-1).item).toBe(`https://open-factory.ru${trackerPath}`);
  });
  it('switches illustrative modes without contacting an API or claiming live data', () => {
    const fetchSpy = vi.fn(); vi.stubGlobal('fetch', fetchSpy);
    page();
    for (const [label, heading] of [['Маршруты', 'Как проходил маршрут'], ['Тепловая карта', 'Где чаще приходили координаты'], ['Позиции', 'Где получена последняя точка']]) {
      fireEvent.click(screen.getByRole('button', { name: label }));
      expect(screen.getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.getByText(/три условных сотрудника/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Оборудование и точность — после проверки' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Тепловая карта' }));
    expect(screen.getByText(/не готовая оценка занятости/)).toBeInTheDocument();
  });
  it('keeps SVG definitions unique and section links valid', () => {
    const { container } = page();
    const ids = [...container.querySelectorAll('[id]')].map(el => el.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const link of container.querySelectorAll('a[href^="#"]')) {
      expect(container.querySelector(link.getAttribute('href')!)).not.toBeNull();
    }
  });
});
