import { useConfirmedLabels } from '@/store/warehouseLabels';
import { useWarehouseSaveStatus } from '@/store/warehouseSaveStatus';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWarehouseStore, MAX_ITEMS_PER_LAYER, MAX_LAYERS_PER_PALLET, type WarehouseItem } from '@/store/warehouseStore';
import { InfoPanel } from '@/components/warehouse/InfoPanel';
import { AddItemQrDialog } from '@/components/warehouse/AddItemQrDialog';
import { QRActionModal } from '@/components/warehouse/QRActionModal';
import Employees from '@/pages/Employees';
import {
  createDefaultPrintTemplate, savePrintTemplates, setSelectedPrintTemplateId,
  PRINT_TEMPLATE_SELECTED_KEY, PRINT_TEMPLATE_STORAGE_KEY,
} from '@/lib/printTemplates';

vi.mock('@/store/authStore', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/store/authStore')>(),
  useAuthStore: Object.assign(
    (select: (state: unknown) => unknown) => select({ token: 'test-token', user: null }),
    { getState: () => ({ token: 'test-token', user: null }) },
  ),
  useCanEditWarehouse: () => true,
}));

function floorPallet() {
  return { id: 'qa-floor', name: 'Палета QA', shelfId: null, shelfLevel: 0, position: 0, groundPosition: [2, 2] as [number, number] };
}

describe('QA report regressions', () => {
  beforeEach(() => {
    useWarehouseStore.getState().resetWarehouse();
    useWarehouseStore.setState({ pallets: [floorPallet()], shelves: [], boxes: [], items: [] });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: 'Нет тестового сервера' }) }));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('unpacks a box and then repacks the same stock without creating a new item', () => {
    const box = { id: 'source', name: 'Коробка', shelfId: null, shelfLevel: 0, position: 0,
      groundPosition: [2, 2] as [number, number], sizeW: 1, sizeD: 1, sizeH: 1, color: '', parentPalletId: null };
    const item: WarehouseItem = { id: 'stock', name: 'Гайка', color: '', description: '', sizeW: .1, sizeD: .1,
      sizeH: .1, weightKg: 0, quantity: 10, palletId: null, boxId: 'source', layer: 0, position: 0 };
    useWarehouseStore.setState({ boxes: [box, { ...box, id: 'target' }], items: [item] });
    const { unpackBox, moveItemToBox } = useWarehouseStore.getState();
    expect(unpackBox('source')).toBe(true);
    expect(useWarehouseStore.getState().boxes.map(row => row.id)).toEqual(['target']);
    expect(useWarehouseStore.getState().items).toEqual([expect.objectContaining({ id: 'stock', quantity: 10, boxId: null, groundPosition: null })]);
    expect(useWarehouseStore.getState().items[0].pendingPlacement).toEqual([2, 2]);
    expect(moveItemToBox('stock', 'target')).toBe(true);
    expect(useWarehouseStore.getState().items[0].pendingPlacement).toBeNull();
    useWarehouseStore.setState({ boxes: [box, { ...box, id: 'target' }], items: [item] });
    expect(unpackBox('source', 'target')).toBe(true);
    expect(useWarehouseStore.getState().items[0].pendingPlacement).toBeNull();
    expect(useWarehouseStore.getState().items).toEqual([expect.objectContaining({ id: 'stock', quantity: 10, boxId: 'target' })]);
  });

  it('adds one named item inside a floor pallet through the actual dialog', () => {
    useWarehouseStore.getState().openAddItemDialog('qa-floor');
    render(<MemoryRouter><AddItemQrDialog /></MemoryRouter>);
    expect(screen.queryByRole('button', { name: 'Из 1С' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Название товара'), { target: { value: 'Резистор' } });
    fireEvent.change(screen.getByLabelText('Количество'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить товар' }));
    expect(useWarehouseStore.getState().items).toEqual([expect.objectContaining({ name: 'Резистор', palletId: 'qa-floor' })]);
  });

  it('opens the add-item dialog from the pallet quick action', () => {
    useWarehouseStore.getState().selectItem('qa-floor', 'pallet', true);
    render(<MemoryRouter><InfoPanel /></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'Добавить шаблон' })).toHaveAttribute('href', '/constructor');
    fireEvent.click(screen.getByRole('button', { name: 'Добавить товар' }));
    expect(useWarehouseStore.getState().addItemTargetPalletId).toBe('qa-floor');
    expect(useWarehouseStore.getState().itemInfoOpen).toBe(false);
  });

  it('opens pallet items and only deletes them after confirmation', () => {
    const store = useWarehouseStore.getState();
    const id = store.addItem('qa-floor', 'Тест на палете', '');
    store.selectItem('qa-floor','pallet',true);
    render(<MemoryRouter><InfoPanel /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button',{name:'Добавить коробку'}));
    expect(useWarehouseStore.getState().boxes[0].parentPalletId).toBe('qa-floor');
    const confirm = vi.spyOn(window,'confirm').mockReturnValue(false);
    try {
      fireEvent.click(screen.getByRole('button',{name:'Удалить товар Тест на палете'}));
      expect(useWarehouseStore.getState().items).toHaveLength(1);
      fireEvent.click(screen.getByRole('button',{name:'Открыть товар Тест на палете'}));
      expect(useWarehouseStore.getState().selectedItemId).toBe(id);
      act(() => store.selectItem('qa-floor','pallet',true));
      confirm.mockReturnValue(true);
      fireEvent.click(screen.getByRole('button',{name:'Удалить товар Тест на палете'}));
      expect(useWarehouseStore.getState().items).toHaveLength(0);
    } finally { confirm.mockRestore(); }
  });

  it('opens the pallet card by clicking its name inside a shelf level', () => {
    const store = useWarehouseStore.getState();
    store.addShelf([0, 0, 0]);
    const shelf = useWarehouseStore.getState().shelves[0];
    store.addPallet(shelf.id, 0);
    const pallet = useWarehouseStore.getState().pallets.find((row) => row.shelfId === shelf.id)!;
    store.selectItem(`shelf-level:${shelf.id}:0`, 'shelfLevel', true);
    render(<MemoryRouter><InfoPanel /><QRActionModal /></MemoryRouter>);
    fireEvent.click(screen.getByText('Что внутри · 1'));
    fireEvent.click(screen.getByRole('button', { name: `Открыть карточку: ${pallet.name}` }));
    expect(useWarehouseStore.getState()).toMatchObject({
      selectedItemId: pallet.id,
      selectedObjectType: 'pallet',
      itemInfoOpen: true,
    });
    expect(screen.getByLabelText(/^QR-код палеты Палета /)).toBeInTheDocument();
  });

  it('offers the selected label template and constructor directly on the shelf card', () => {
    const label = createDefaultPrintTemplate();
    savePrintTemplates([label, { ...label, id: 'shelf-label', name: 'Стеллаж 70×35', paperWidthMm: 70, paperHeightMm: 35 }]);
    setSelectedPrintTemplateId('shelf-label');
    try {
      const store = useWarehouseStore.getState();
      store.addShelf([0, 0, 0]);
      store.selectShelf(useWarehouseStore.getState().shelves[0].id);
      render(<MemoryRouter><InfoPanel /></MemoryRouter>);

      expect(screen.getByRole('combobox', { name: 'Шаблон этикетки' })).toHaveTextContent('Стеллаж 70×35');
      expect(screen.getByRole('link', { name: 'Добавить шаблон' })).toHaveAttribute('href', '/constructor');
      expect(screen.queryByRole('button', { name: 'Открыть QR стеллажа' })).not.toBeInTheDocument();
    } finally {
      localStorage.removeItem(PRINT_TEMPLATE_STORAGE_KEY);
      localStorage.removeItem(PRINT_TEMPLATE_SELECTED_KEY);
    }
  });

  it('opens shelf addresses and pallets from the front view and preserves physical tier numbers', () => {
    const store = useWarehouseStore.getState();
    store.addShelf([0, 0, 0]);
    const shelf = useWarehouseStore.getState().shelves[0];
    store.addPallet(shelf.id, 0);
    const pallet = useWarehouseStore.getState().pallets.find(p => p.shelfId === shelf.id)!;
    store.removeShelfLevel(shelf.id, 1, true);
    store.setShelfLevelSlotGrid(shelf.id, 2, 2, 2);
    store.selectShelf(shelf.id);
    const {container} = render(<MemoryRouter><InfoPanel /></MemoryRouter>);
    const button = (name: string) => screen.getByRole('button', { name });
    expect(screen.queryByRole('button', { name: 'Полка 2' })).toBeNull();
    expect(container.querySelector('.shelf-preview__bare-pallet')).not.toBeNull();
    act(() => { store.addItem(pallet.id, 'Болт', ''); });
    expect(container.querySelector('.shelf-preview__loaded-pallet')).not.toBeNull();
    fireEvent.click(button('Скрыть вид спереди'));
    expect(screen.queryByText('Вид спереди')).toBeNull();
    fireEvent.click(button('Открыть вид спереди'));
    fireEvent.click(button('Полка 3'));
    expect(useWarehouseStore.getState()).toMatchObject({
      selectedItemId: 'shelf-level:' + shelf.id + ':2', selectedObjectType: 'shelfLevel', itemInfoOpen: true,
    });
    fireEvent.click(button('Полка 3, ячейка 4'));
    expect(button('Полка 3, ячейка 4')).toHaveAttribute('aria-pressed','true');
    expect(useWarehouseStore.getState()).toMatchObject({
      selectedItemId: 'shelf-slot:' + shelf.id + ':2:3', selectedObjectType: 'shelfSlot', itemInfoOpen: true,
    });
    fireEvent.click(container.querySelector('.shelf-preview__pallet-button')!);
    expect(useWarehouseStore.getState()).toMatchObject({selectedObjectType:'pallet', selectedItemId:pallet.id});
    expect(screen.queryByText('Вид спереди')).toBeNull();
  });

  it('shows shelf labels only once the warehouse has confirmed a saved label', () => {
    const store = useWarehouseStore.getState();
    store.addShelf([0, 0, 0]);
    const { id } = useWarehouseStore.getState().shelves[0];
    store.selectShelf(id);
    const prev = useWarehouseSaveStatus.getState();
    const labels = useConfirmedLabels.getState();
    try {
      useWarehouseSaveStatus.setState({dirty:false});
      useConfirmedLabels.setState({shelves:[]});
      render(<MemoryRouter><InfoPanel companyId={22} /></MemoryRouter>);
      expect(screen.getByText('Этикетка появится после сохранения склада.')).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Печать' })).toBeNull();
      act(() => { useConfirmedLabels.setState({shelves:[{id, labelId:'aa-bb'}]}); });
      expect(screen.getByRole('button', { name: 'Печать' })).toBeVisible();
      act(() => { useWarehouseSaveStatus.setState({dirty:true}); });
      expect(screen.queryByRole('button', { name: 'Печать' })).toBeNull();
    } finally {
      act(() => { useWarehouseSaveStatus.setState(prev); useConfirmedLabels.setState(labels); });
    }
  });

  it('restores empty tiers at the original address and refuses to delete occupied tiers', () => {
    const store = useWarehouseStore.getState();
    store.addShelf([0, 0, 0]);
    const shelf = useWarehouseStore.getState().shelves[0];
    store.setShelfTierHeight(shelf.id, 2, 2.5);
    store.addPallet(shelf.id, 0);
    store.addPallet(shelf.id, 2);
    const pallet = useWarehouseStore.getState().pallets.find((row) => row.shelfId === shelf.id && row.shelfLevel === 0)!;
    store.addItem(pallet.id, 'Товар на ярусе', '');
    store.setShelfBeamTiers(shelf.id, 2);
    expect(useWarehouseStore.getState().shelves[0].beamTiers).toBe(4);
    store.selectShelf(shelf.id);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    try {
      render(<MemoryRouter><InfoPanel /></MemoryRouter>);
      fireEvent.click(screen.getByRole('tab', { name: 'Ярусы' }));
      fireEvent.click(screen.getByRole('button', { name: 'Удалить ярус 2' }));
      expect(confirm).not.toHaveBeenCalled();
      expect(useWarehouseStore.getState().shelves[0]).toMatchObject({ beamTiers: 4, removedLevels: [1], levelHeights: [1.8, 1.8, 2.5, 1.8] });
      expect(useWarehouseStore.getState().pallets).toContainEqual(expect.objectContaining({ shelfId: shelf.id, shelfLevel: 2 }));
      fireEvent.click(screen.getByRole('button', { name: 'Удалить ярус 1' }));
      expect(confirm).not.toHaveBeenCalled();
      expect(useWarehouseStore.getState().items).toHaveLength(1);
      expect(useWarehouseStore.getState().addBox(shelf.id, 1)).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Восстановить ярус 2' }));
      expect(useWarehouseStore.getState().shelves[0]).toMatchObject({ removedLevels: [], levelHeights: [1.8, 1.8, 2.5, 1.8] });
      expect(useWarehouseStore.getState().pallets.filter(p => p.shelfId === shelf.id)).toHaveLength(2);
    } finally {
      confirm.mockRestore();
    }
  });

  it('keeps the empty shelf cell QR card compact until extra controls are opened', () => {
    const store = useWarehouseStore.getState();
    store.addShelf([0, 0, 0]);
    const shelf = useWarehouseStore.getState().shelves[0];
    store.selectItem(`shelf-slot:${shelf.id}:0:0`, 'shelfSlot', true);
    render(<MemoryRouter><QRActionModal /></MemoryRouter>);

    expect(screen.getByRole('heading', { name: 'Ячейка 1' })).toBeVisible();
    expect(screen.getByText('Полка 1')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Добавить товар сюда' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Печать' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Добавить шаблон' })).toHaveAttribute('href', '/constructor');
    expect(screen.queryByText('Внутри пока ничего нет')).not.toBeInTheDocument();
    const printSummary = screen.getByText('Скачивание и настройки печати');
    expect(printSummary.closest('details')).not.toHaveAttribute('open');
    expect(screen.queryByRole('textbox', { name: /ID товара/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Проверить ID в 1С' }));
    expect(screen.getByRole('textbox', { name: /ID товара/ })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Сохранить' })).toBeVisible();
  });

  it('shows the item name, creation date, location and history action in the item card', () => {
    useWarehouseStore.setState({
      items: [{
        id: 'qa-item', name: 'Гайка М8', description: '', color: '#fff', sizeW: .1, sizeD: .1, sizeH: .1,
        weightKg: 0, quantity: 4, palletId: null, boxId: null, groundPosition: [2, 3], layer: 0, position: 0,
        createdAt: '2026-11-18T12:00:00.000Z',
      }],
    });
    useWarehouseStore.getState().selectItem('qa-item', 'item', true);
    render(<MemoryRouter><QRActionModal /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: /Гайка М8/ })).toBeInTheDocument();
    expect(screen.getByText('Пол: 2.0, 3.0')).toBeVisible();
    expect(screen.getByText('Дата добавления').nextElementSibling).toHaveTextContent(/2026/);
    expect(screen.getByRole('button', { name: 'История товара' })).toBeInTheDocument();
  });

  it('retains the pallet capacity limit and rejects orphaned shelf references', () => {
    const store = useWarehouseStore.getState();
    const count = MAX_ITEMS_PER_LAYER * MAX_LAYERS_PER_PALLET;
    for (let i = 0; i < count; i++) expect(store.addItem('qa-floor', `Товар ${i}`, '')).not.toBeNull();
    expect(store.addItem('qa-floor', 'Лишний', '')).toBeNull();
    expect(useWarehouseStore.getState().items).toHaveLength(count);
    useWarehouseStore.setState({ pallets: [{ ...floorPallet(), shelfId: 'missing-shelf' }], items: [] });
    expect(store.addItem('qa-floor', 'Товар', '')).toBeNull();
  });

  it('continues to enforce clearance below the next shelf beam', () => {
    useWarehouseStore.getState().addShelf([0, 0, 0]);
    const shelf = useWarehouseStore.getState().shelves[0];
    useWarehouseStore.getState().addPallet(shelf.id, 0);
    const pallet = useWarehouseStore.getState().pallets.find(p => p.shelfId === shelf.id)!;
    expect(pallet).toBeDefined();
    const item: WarehouseItem = { id: 'tall', name: 'Высокий', color: '', description: '', sizeW: .1, sizeD: .1, sizeH: 10, weightKg: 0, quantity: 1, palletId: pallet.id, boxId: null, layer: 0, position: 0 };
    useWarehouseStore.setState({ items: [item] });
    expect(useWarehouseStore.getState().addItem(pallet.id, 'Ещё один', '')).toBeNull();
  });

  it('does not send an employee POST when login or password is blank', async () => {
    const { container } = render(<MemoryRouter><Employees /></MemoryRouter>);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    await screen.findByText('Нет тестового сервера');
    const login = container.querySelector<HTMLInputElement>('input[name="new-employee-login"]')!;
    const password = container.querySelector<HTMLInputElement>('input[name="new-employee-passphrase"]')!;
    for (const [name, pass] of [['', ''], ['worker', '  '], ['  ', 'secret']]) {
      fireEvent.change(login, { target: { value: name } });
      fireEvent.change(password, { target: { value: pass } });
      fireEvent.submit(login.closest('form')!);
      expect(screen.getByText('Логин и пароль обязательны')).toBeInTheDocument();
    }
    expect(vi.mocked(fetch).mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(0);
  });
});
