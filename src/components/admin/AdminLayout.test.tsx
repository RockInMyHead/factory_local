import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, it, expect } from 'vitest';
import { AdminLayout, AdminSection } from './AdminLayout';
describe('admin subpages', () => {
  function show(url: string) { render(<MemoryRouter initialEntries={[url]}><Routes><Route path="/admin/:section?" element={<AdminLayout><AdminSection pages={['proposal-requests']}><p>Список заявок</p></AdminSection><AdminSection pages={['users']}><p>Список пользователей</p></AdminSection></AdminLayout>}/></Routes></MemoryRouter>); }
  it('renders only the selected section', () => { show('/admin/proposal-requests'); expect(screen.getByText('Список заявок')).toBeInTheDocument(); expect(screen.queryByText('Список пользователей')).not.toBeInTheDocument(); });
  it('redirects legacy hash links', async () => { show('/admin#proposal-requests'); expect(await screen.findByText('Список заявок')).toBeInTheDocument(); });
  it('does not show admin panels on unknown subpage', () => { show('/admin/unknown'); expect(screen.getByRole('heading', {name:'Раздел не найден'})).toBeInTheDocument(); expect(screen.queryByText('Список заявок')).not.toBeInTheDocument(); });
});
