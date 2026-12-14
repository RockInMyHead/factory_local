import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CitySelector } from './CitySelector';

describe('CitySelector', () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);
  it('confirms and remembers the suggested city', () => {
    render(<CitySelector />);
    fireEvent.click(screen.getByText('Да, всё верно'));
    expect(localStorage.getItem('open-factory-city')).toBe('Москва');
    expect(screen.queryByText('Вы в Москве?')).toBeNull();
  });
  it('restores a selection without prompting again', () => {
    localStorage.setItem('open-factory-city', 'Казань');
    render(<CitySelector />);
    expect(screen.getByRole('button', { name: 'Ваш город: Казань. Изменить' })).toBeTruthy();
    expect(screen.queryByText('Вы в Москве?')).toBeNull();
  });
  it('allows searching and choosing a city outside the list', () => {
    render(<CitySelector />);
    fireEvent.click(screen.getByText('Другой город'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Поиск города' }), { target: { value: 'Зеленоград' } });
    fireEvent.click(screen.getByText('Выбрать «Зеленоград»'));
    expect(localStorage.getItem('open-factory-city')).toBe('Зеленоград');
  });
});
