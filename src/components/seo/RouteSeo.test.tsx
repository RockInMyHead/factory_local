import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RouteSeo } from './RouteSeo';

afterEach(() => {
  cleanup();
  document.head.querySelector('link[rel="canonical"]')?.remove();
});

describe('RouteSeo', () => {
  it('sets a large social preview for a practical guide', () => {
    render(<MemoryRouter initialEntries={['/guides/warehouse-plan']}><RouteSeo /></MemoryRouter>);
    expect(document.head.querySelector('meta[property="og:image"]')?.getAttribute('content')).toContain('seo-warehouse-plan');
    expect(document.head.querySelector('meta[name="twitter:card"]')?.getAttribute('content')).toBe('summary_large_image');
  });
  it('sets a solution image and removes stale image on a private route', () => {
    const rendered = render(<MemoryRouter initialEntries={['/solutions/addressed-storage']}><RouteSeo /></MemoryRouter>);
    expect(document.head.querySelector('meta[property="og:image"]')?.getAttribute('content')).toContain('seo-addressed-storage');
    expect(document.head.querySelector('meta[name="twitter:card"]')?.getAttribute('content')).toBe('summary_large_image');
    rendered.unmount();
    render(<MemoryRouter initialEntries={['/app']}><RouteSeo /></MemoryRouter>);
    expect(document.head.querySelector('meta[property="og:image"]')).toBeNull();
  });
  it('sets a unique canonical and title on a public page', () => {
    render(<MemoryRouter initialEntries={['/legal/privacy']}><RouteSeo /></MemoryRouter>);
    expect(document.title).toBe('Политика конфиденциальности — Open Factory');
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe('https://open-factory.ru/legal/privacy');
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('index, follow');
  });

  it('removes canonical and marks application routes noindex', () => {
    render(<MemoryRouter initialEntries={['/app']}><RouteSeo /></MemoryRouter>);
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex, nofollow');
    expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();
  });
});
