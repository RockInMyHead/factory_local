import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { ProposalRequestSection } from './ProposalRequestSection';

afterEach(() => vi.unstubAllGlobals());

it('sends the approved form data and shows confirmation', async () => {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true, id: 1 }) });
  vi.stubGlobal('fetch', fetchMock);
  render(<MemoryRouter><ProposalRequestSection /></MemoryRouter>);

  fireEvent.change(screen.getByRole('textbox', { name: 'Ваше имя' }), { target: { value: 'Иван Иванов' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Email или телефон' }), { target: { value: 'ivan@example.ru' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /Я ознакомлен/ }));
  fireEvent.submit(screen.getByRole('button', { name: /Отправить запрос/ }).closest('form')!);

  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Заявка отправлена'));
  expect(fetchMock).toHaveBeenCalledWith('/api/proposal-requests', expect.objectContaining({ method: 'POST' }));
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
    name: 'Иван Иванов', contact: 'ivan@example.ru', consent: true,
  });
});

it('keeps the form available after a server error', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: 'Попробуйте позже' }) }));
  render(<MemoryRouter><ProposalRequestSection /></MemoryRouter>);
  fireEvent.submit(screen.getByRole('button', { name: /Отправить запрос/ }).closest('form')!);
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Попробуйте позже'));
  expect(screen.getByRole('button', { name: /Отправить запрос/ })).toBeEnabled();
});
