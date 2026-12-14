import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { WorkspaceShell } from './WorkspaceShell';

describe('WorkspaceShell', () => {
  it('shows the branded navigation and the current workspace section', () => {
    render(
      <MemoryRouter initialEntries={['/documents']}>
        <WorkspaceShell tag="DOCUMENT OCR" title="Документы склада" intro="Описание раздела">
          <div>Список документов</div>
        </WorkspaceShell>
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Документы склада' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Умный склад — на главную' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('banner', { name: 'Навигация склада' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Все разделы склада' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Поиск товара (название, id, описание)…')).toBeInTheDocument();
    expect(screen.getByText('Список документов')).toBeInTheDocument();
    expect(screen.getByRole('contentinfo')).toBeInTheDocument();
  });
});
