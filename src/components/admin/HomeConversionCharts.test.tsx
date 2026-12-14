import { render, screen } from '@testing-library/react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { HomeConversionCharts } from './HomeConversionCharts';
describe('conversion dashboard', () => {
  beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }));
  afterEach(() => vi.unstubAllGlobals());
  it('shows honest empty states for legacy reports', () => {
    render(<HomeConversionCharts data={{}}/>);
    expect(screen.getByText(/Источники появятся/)).toBeInTheDocument();
    expect(screen.getByText(/Пока нет новых визитов/)).toBeInTheDocument();
  });
  it('renders application funnel and independent demo branch', () => {
    render(<HomeConversionCharts data={{ sources: [{ name: 'Google', sessions: 10 }], funnel: { home: 10, demo: 8, formStart: 4, proposalSuccess: 2 } }}/>);
    expect(screen.getByText('Google')).toBeInTheDocument();
    expect(screen.getByText('20% конверсия')).toBeInTheDocument();
    expect(screen.getByText('Заявка принята')).toBeInTheDocument();
    expect(screen.getByText(/Отдельная ветка/)).toBeInTheDocument();
  });
});
