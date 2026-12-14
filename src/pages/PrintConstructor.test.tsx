import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadPrintTemplates } from '@/lib/printTemplates';
import PrintConstructor from './PrintConstructor';

vi.mock('@/lib/printTemplateLayout', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/printTemplateLayout')>(),
  paintPrintTemplate: vi.fn(),
  preparePrintTemplateQr: vi.fn(() => new Promise(() => {})),
}));

beforeEach(() => vi.stubGlobal('ResizeObserver', class {
  observe() {}
  disconnect() {}
}));

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

it('keeps incomplete dimensions while typing and saves decimal label and QR sizes on commit', () => {
  render(<MemoryRouter><PrintConstructor demoMode /></MemoryRouter>);

  const width = screen.getByRole('textbox', { name: 'Ширина этикетки в миллиметрах' });
  fireEvent.change(width, { target: { value: '' } });
  expect(width).toHaveValue('');
  fireEvent.change(width, { target: { value: '8' } });
  expect(width).toHaveValue('8');
  expect(loadPrintTemplates()[0].paperWidthMm).toBe(60);
  fireEvent.change(width, { target: { value: '85,5' } });
  width.focus();
  fireEvent.keyDown(width, { key: 'Enter' });
  expect(loadPrintTemplates()[0].paperWidthMm).toBe(85.5);

  fireEvent.click(screen.getByRole('button', { name: 'QR' }));
  const qrWidth = screen.getByRole('textbox', { name: 'Ширина' });
  const qrHeight = screen.getByRole('textbox', { name: 'Высота' });
  fireEvent.change(qrWidth, { target: { value: '1' } });
  fireEvent.change(qrWidth, { target: { value: '17,5' } });
  fireEvent.blur(qrWidth);
  fireEvent.change(qrHeight, { target: { value: '21.5' } });
  fireEvent.blur(qrHeight);
  expect(loadPrintTemplates()[0].elements[0]).toMatchObject({ width: 17.5, height: 21.5 });
});

it('grows a QR at the bottom-right corner by moving it inside the label', () => {
  render(<MemoryRouter><PrintConstructor demoMode /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'QR' }));

  for (const [name, value] of [['X, мм', '37'], ['Y, мм', '7'], ['Ширина', '40'], ['Высота', '28']]) {
    const input = screen.getByRole('textbox', { name });
    fireEvent.change(input, { target: { value } });
    fireEvent.blur(input);
  }

  expect(loadPrintTemplates()[0].elements[0]).toMatchObject({ x: 20, y: 2, width: 40, height: 28 });
});

it('expands the paper with a dragged corner and keeps the opposite corner fixed', () => {
  const { container } = render(<MemoryRouter><PrintConstructor demoMode /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'QR' }));
  const canvas = screen.getByLabelText('Полотно этикетки');
  const handle = container.querySelector('[data-resize-corner="se"]')!;
  Object.defineProperty(canvas, 'setPointerCapture', { value: vi.fn() });

  const pointer = (type: string, target: Element, clientX: number, clientY: number) => {
    const event = new MouseEvent(type, { bubbles: true, clientX, clientY });
    fireEvent(target, Object.assign(event, { pointerId: 1 }));
  };

  pointer('pointerdown', handle, 0, 0);
  // The planner camera starts at 60 px/mm when jsdom supplies no viewport dimensions.
  pointer('pointermove', canvas, 60 * 20, 60 * 5);
  pointer('pointermove', canvas, 60 * 40, 60 * 10);
  pointer('pointerup', canvas, 60 * 40, 60 * 10);

  const template = loadPrintTemplates()[0];
  expect(template).toMatchObject({ paperWidthMm: 65, paperHeightMm: 36 });
  expect(template.elements[0]).toMatchObject({ x: 2, y: 3, width: 63, height: 33 });
  fireEvent.keyDown(canvas, { key: 'z', ctrlKey: true });
  expect(loadPrintTemplates()[0]).toMatchObject({ paperWidthMm: 60, paperHeightMm: 30 });
  expect(loadPrintTemplates()[0].elements[0]).toMatchObject({ width: 23, height: 23 });
});

it('scales the text when its block is resized on the canvas', () => {
  const { container } = render(<MemoryRouter><PrintConstructor demoMode /></MemoryRouter>);
  fireEvent.click(screen.getAllByRole('button', { name: 'Поле' })[0]);
  const canvas = screen.getByLabelText('Полотно этикетки');
  const handle = container.querySelector('[data-resize-corner="se"]')!;
  Object.defineProperty(canvas, 'setPointerCapture', { value: vi.fn() });

  for (const [type, target, x, y] of [
    ['pointerdown', handle, 0, 0],
    ['pointermove', canvas, 1800, 420],
    ['pointerup', canvas, 1800, 420],
  ] as const) {
    fireEvent(target, Object.assign(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }), { pointerId: 1 }));
  }

  expect(loadPrintTemplates()[0].elements[1]).toMatchObject({ width: 60, height: 14, fontSize: 8 });
});

it('steps paper dimensions by one millimeter and stops at the minimum', () => {
  render(<MemoryRouter><PrintConstructor demoMode /></MemoryRouter>);
  const height = screen.getByRole('textbox', { name: 'Высота этикетки в миллиметрах' });
  const decrease = screen.getByRole('button', { name: 'Уменьшить: Высота этикетки в миллиметрах' });
  const increase = screen.getByRole('button', { name: 'Увеличить: Высота этикетки в миллиметрах' });

  fireEvent.click(decrease);
  expect(height).toHaveValue('29');
  fireEvent.click(increase);
  expect(height).toHaveValue('30');
  fireEvent.change(height, { target: { value: '15,5' } });
  fireEvent.blur(height);
  fireEvent.click(decrease);
  expect(height).toHaveValue('15');
  expect(decrease).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Увеличить: Ширина этикетки в миллиметрах' }));
  expect(loadPrintTemplates()[0]).toMatchObject({ paperWidthMm: 61, paperHeightMm: 15 });
});

it.each(['Delete', 'Backspace'])('copies, pastes, deletes with %s and undoes blocks without intercepting text input', (deleteKey) => {
  render(<MemoryRouter><PrintConstructor demoMode /></MemoryRouter>);
  const qr = screen.getByRole('button', { name: 'QR' });
  const initial = loadPrintTemplates()[0].elements;
  fireEvent.click(qr);
  fireEvent.keyDown(qr, { key: 'с', code: 'KeyC', ctrlKey: true });
  fireEvent.keyDown(qr, { key: 'v', metaKey: true });

  const pasted = loadPrintTemplates()[0].elements[initial.length]!;
  expect(pasted).toMatchObject({ kind: 'qr', x: 4, y: 5, width: 23, height: 23 });
  expect(pasted.id).not.toBe(initial[0].id);
  expect(loadPrintTemplates()[0].elements).toHaveLength(initial.length + 1);

  const name = screen.getByRole('textbox', { name: 'Название шаблона' });
  expect(fireEvent.keyDown(name, { key: deleteKey })).toBe(true);
  expect(fireEvent.keyDown(name, { key: 'z', ctrlKey: true })).toBe(true);
  expect(loadPrintTemplates()[0].elements).toHaveLength(initial.length + 1);

  fireEvent.keyDown(qr, { key: deleteKey });
  expect(loadPrintTemplates()[0].elements).toEqual(initial);
  fireEvent.keyDown(qr, { key: 'z', ctrlKey: true });
  expect(loadPrintTemplates()[0].elements[initial.length]).toEqual(pasted);
  fireEvent.keyDown(qr, { key: 'z', ctrlKey: true });
  expect(loadPrintTemplates()[0].elements).toEqual(initial);
});
