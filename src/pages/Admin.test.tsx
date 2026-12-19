import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Admin from './Admin';

vi.mock('@/store/authStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/authStore')>();
  return { ...actual, useAuthStore: (select: (state: unknown) => unknown) => select({ token: 'test-token', user: { role: 'admin' }, logout: vi.fn() }) };
});

const panels = [
  ['maintenance', 'Технические работы'],
  ['ai', 'Отдельные ключи для LLM и OCR'],
  ['proposal-requests', 'Заявки на персональное предложение'],
  ['support', 'Поддержка складов'],
  ['warehouses', 'Состояние пространств'],
  ['activations', 'Активации приложения'],
  ['system', 'Uptime и база'],
  ['activity', 'Последние операции'],
  ['errors', 'Журнал проблем'],
  ['companies', 'Создать компанию, склад и директора'],
  ['bots', 'Боты агента для складов'],
] as const;
function show(section: string) {
  render(<MemoryRouter initialEntries={[`/admin/${section}`]}><Routes><Route path="/admin/:section?" element={<Admin />} /></Routes></MemoryRouter>);
}
describe('Admin section isolation', () => {
  beforeEach(() => vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))));
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it.each(panels)('%s only mounts its own controls', (section, title) => {
    show(section);
    expect(screen.getByRole('heading', { name: title, level: 3 })).toBeInTheDocument();
    for (const [other, heading] of panels) {
      if (other !== section) expect(screen.queryByRole('heading', { name: heading, level: 3 })).not.toBeInTheDocument();
    }
  });
  it('overview contains shortcuts, not settings forms', () => {
    show('overview');
    expect(screen.getByRole('heading', { name: 'Обзор', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /ИИ и OCR Открыть раздел/ })).toHaveAttribute('href', '/admin/ai');
    expect(screen.queryByRole('heading', { name: 'Отдельные ключи для LLM и OCR', level: 3 })).not.toBeInTheDocument();
  });
  it('keeps subscriptions and promo codes out of the local dashboard', () => {
    show('overview');
    expect(screen.queryByRole('link', { name: 'Промокоды' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Подписки' })).not.toBeInTheDocument();
  });
  it('user creation opens on the users page', () => {
    show('overview');
    fireEvent.click(screen.getByRole('button', { name: 'Создать пользователя' }));
    expect(screen.getByRole('heading', { name: 'Пользователи', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Новый пользователь', level: 3 })).toBeInTheDocument();
  });
});
