import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { useAuthStore } from '@/store/authStore';
import Inventory from './Inventory';
import { useWarehouseStore } from '@/store/warehouseStore';
import { buildLocationQr } from '@/lib/warehouseLocationQr';
import { buildWarehouseItemQr } from '@/lib/warehouseItemQr';

vi.mock('@/components/warehouse/WarehouseHeader', () => ({ WarehouseHeader: () => null }));
const warehouseLoad = vi.hoisted(() => ({ value: 'ready' }));
vi.mock('@/hooks/useWarehouseSync', () => ({ useWarehouseSync: () => warehouseLoad.value }));

it.each(['manual', 'scanner'])('confirms only the scanned box contents and ignores repeat scans (%s)', mode => {
  useAuthStore.setState({ user: { companyId: 22 } as never });
  useWarehouseStore.setState({
    shelves: [{ id: 'rack-1', name: 'Стеллаж 1' }],
    pallets: [],
    boxes: [{ id: 'box-1', shelfId: 'rack-1', name: 'Коробка 1' }, { id: 'box-2', shelfId: 'rack-1', name: 'Коробка 2' }],
    items: [{ id: 'item-1', name: 'Болт М10', boxId: 'box-1', quantity: 3 },
      { id: 'item-2', name: 'Болт М10', boxId: 'box-2', quantity: 3 }],
  } as unknown as Parameters<typeof useWarehouseStore.setState>[0]);
  render(<MemoryRouter><Inventory /></MemoryRouter>);
  const scan = (id: string) => {
    if (mode === 'scanner') {
      const target = document.activeElement ?? document.body;
      for (const key of 'https://open-factory.ru/public/item/' + id) fireEvent.keyDown(target, { key });
      expect(fireEvent.keyDown(target, { key: 'Enter' })).toBe(false);
      return;
    }
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'https://open-factory.ru/public/item/' + id } });
    fireEvent.keyDown(input, { key: 'Enter' });
  };
  if (mode === 'scanner') (document.activeElement as HTMLElement)?.blur();
  scan('rack-1');
  scan('warehouse-object%3A22%3Abox%3Abox-1');
  fireEvent.click(screen.getByRole('button', { name: 'Подтвердить содержимое' }));
  expect(screen.getByText('3/3')).toBeTruthy();
  expect(screen.getByText('0/3')).toBeTruthy();
  if (mode === 'scanner') {
    const finish = screen.getByRole('button', { name: 'Завершить инвентаризацию' });
    finish.focus();
    expect(fireEvent.keyDown(finish, { key: 'Enter' })).toBe(true);
  }
  scan('warehouse-object%3A22%3Abox%3Abox-1');
  scan('warehouse-object%3A22%3Aitem%3Aitem-1');
  expect(screen.getByText('3/3')).toBeTruthy();
  expect(screen.queryByText('Лишние сканы')).toBeNull();
});

it('starts on the first item without a click and repeats the same area with empty counts', () => {
  useAuthStore.setState({ user: { companyId: 22 } as never });
  useWarehouseStore.setState({
    shelves: [{ id: 's-1', name: 'Стеллаж А' }],
    pallets: [],
    floorZones: [],
    boxes: [{ id: 'b-copy', shelfId: 's-1', name: 'Коробка' }],
    items: [{ id: 'i-copy', name: 'Болт', boxId: 'b-copy', quantity: 3 }],
  } as unknown as Parameters<typeof useWarehouseStore.setState>[0]);
  render(<MemoryRouter><Inventory /></MemoryRouter>);
  const scan = (raw: string) => {
    for (const key of raw) fireEvent.keyDown(document.body, { key });
    fireEvent.keyDown(document.body, { key: 'Enter' });
  };
  const code = buildWarehouseItemQr(22, 'i-copy', window.location.origin);
  scan(code);
  expect(screen.getByRole('heading', { name: 'Стеллаж А' })).toBeTruthy();
  expect(screen.getByText('3/3')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Завершить инвентаризацию' }));
  expect(screen.getByText('Есть расхождения')).toBeTruthy();
  scan('warehouse-object:22:box:b-copy');
  expect(screen.getByText('0/1')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Повторить инвентаризацию' }));
  expect(screen.getByRole('heading', { name: 'Стеллаж А' })).toBeTruthy();
  expect(screen.getByText('0/3')).toBeTruthy();
  scan(code);
  expect(screen.getByText('3/3')).toBeTruthy();
});

it('accepts a printed zone QR for this company and checks only its floor', () => {
  useAuthStore.setState({ user: { companyId: 22 } as never });
  const zone = { id: 'zone', name: 'Зона А', roomId: 'room_main', floorIndex: 0, minX: 0, maxX: 5, minZ: 0, maxZ: 5 };
  useWarehouseStore.setState({
    shelves: [], boxes: [], pallets: [], floorZones: [zone],
    items: [{ id: 'here', name: 'Болты', groundPosition: [2, 2], floorIndex: 0, quantity: 2 },
      { id: 'upstairs', name: 'Гайки на другом этаже', groundPosition: [2, 2], floorIndex: 1 }],
  } as unknown as Parameters<typeof useWarehouseStore.setState>[0]);
  render(<MemoryRouter><Inventory /></MemoryRouter>);
  const scan = (companyId: number) => {
    for (const key of buildLocationQr({ kind: 'zone', id: 'zone' }, companyId)) fireEvent.keyDown(document.body, { key });
    fireEvent.keyDown(document.body, { key: 'Enter' });
  };
  scan(23);
  expect(screen.queryByRole('heading', { name: 'Зона А' })).toBeNull();
  scan(22);
  expect(screen.getByRole('heading', { name: 'Зона А' })).toBeTruthy();
  const results = within(screen.getByRole('heading', { name: 'Сверка' }).parentElement!);
  expect(results.getByText('Болты')).toBeTruthy();
  expect(results.queryByText('Гайки на другом этаже')).toBeNull();
});

it('retains the first barcode while the warehouse loads', () => {
  useAuthStore.setState({ user: { companyId: 22 } as never });
  useWarehouseStore.setState({
    shelves: [{ id:'after-load', name:'Стеллаж после загрузки', labelId:'shelf-label' }],
    floorZones: [], boxes: [], pallets: [], items: [],
  } as unknown as Parameters<typeof useWarehouseStore.setState>[0]);
  const view = <MemoryRouter><Inventory /></MemoryRouter>;
  warehouseLoad.value = 'loading';
  const mounted = render(view);
  try {
    for (const key of 'warehouse-label:22:shelf:shelf-label') fireEvent.keyDown(document.body,{key});
    fireEvent.keyDown(document.body,{key:'Enter'});
    expect(screen.queryByRole('heading',{name:'Стеллаж после загрузки'})).toBeNull();
    warehouseLoad.value = 'ready';
    mounted.rerender(<MemoryRouter><Inventory /></MemoryRouter>);
    expect(screen.getByRole('heading',{name:'Стеллаж после загрузки'})).toBeTruthy();
  } finally { warehouseLoad.value = 'ready'; }
});
