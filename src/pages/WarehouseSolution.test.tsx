import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect } from 'vitest';
import WarehouseSolution, { warehouseSolutions } from './WarehouseSolution';
import { RouteSeo } from '@/components/seo/RouteSeo';

describe('warehouse landing pages', () => {
  for (const page of warehouseSolutions) it(`renders unique content and SEO for ${page.path}`, () => {
    render(<MemoryRouter initialEntries={[page.path]}><RouteSeo/><WarehouseSolution/></MemoryRouter>);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(page.title);
    expect(document.head.querySelector('link[rel="canonical"]')).toHaveAttribute('href', `https://open-factory.ru${page.path}`);
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute('content', 'index, follow');
    expect(screen.getByRole('link', { name: 'Оставить заявку' })).toHaveAttribute('href', '/#proposal');
    expect(screen.getByRole('link', { name: 'Открыть демо' })).toHaveAttribute('href', '/demo');
    expect(screen.getByLabelText('Иллюстративный пример')).toBeInTheDocument();
    const schema = JSON.parse(document.querySelector('script[type="application/ld+json"]')!.textContent!);
    expect(schema['@type']).toBe('BreadcrumbList');
    expect(schema.itemListElement[1].item).toBe(`https://open-factory.ru${page.path}`);
  });
  it('has no made-up ratings or FAQ rich result claims', () => {
    render(<MemoryRouter initialEntries={['/solutions/addressed-storage']}><WarehouseSolution/></MemoryRouter>);
    const schema = document.querySelector('script[type="application/ld+json"]')!.textContent!;
    expect(schema).not.toContain('aggregateRating');
    expect(schema).not.toContain('FAQPage');
    expect(screen.getByText('Нужна ли автоматическая замена 1С или WMS?')).toBeInTheDocument();
  });
  it('lets visitors explore an illustrative address without changing warehouse data', () => {
    render(<MemoryRouter initialEntries={['/solutions/addressed-storage']}><WarehouseSolution/></MemoryRouter>);
    expect(screen.getByText('А–03–2–04')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Стеллаж' }), { target: { value: '07' } });
    expect(screen.getByText('А–07–2–04')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Как выбрать программу для адресного хранения' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Скачать чек-лист запуска ↗' })).toHaveAttribute('href', '/downloads/warehouse-launch-checklist.txt');
    expect(screen.getByRole('link', { name: 'разбора различий между картой и WMS' })).toHaveAttribute('href', '/guides/warehouse-map-or-wms');
  });
  it('links each landing to its relevant practical guide', () => {
    render(<MemoryRouter initialEntries={['/solutions/warehouse-product-search']}><WarehouseSolution/></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'Прочитать пошаговую инструкцию ↗' })).toHaveAttribute('href', '/guides/find-product-address-qr');
    expect(screen.queryByRole('heading', { name: 'Как выбрать программу для адресного хранения' })).not.toBeInTheDocument();
  });
});
