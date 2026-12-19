import { PendingWarehouseItems } from '@/components/warehouse/PendingWarehouseItems';
import * as qrExport from '@/lib/qrExport';
import { formatItemPrintName, getBoxPrintContents } from '@/lib/printTemplates';
import { MemoryRouter } from 'react-router-dom';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { InfoPanel } from '@/components/warehouse/InfoPanel';
import { QRActionModal } from '@/components/warehouse/QRActionModal';
import { useWarehouseStore, type Pallet, type Box, type WarehouseItem, MAX_ITEMS_PER_LAYER, MAX_LAYERS_PER_PALLET } from '@/store/warehouseStore';

vi.mock('@/store/authStore', async importOriginal => ({
  ...await importOriginal<typeof import('@/store/authStore')>(),
  useCanEditWarehouse: () => true,
}));

it('opens a floor pallet box in the warehouse card with its own QR and editable details', () => {
  const state = useWarehouseStore.getState;
  state().resetWarehouse();
  const pallet: Pallet = {
    id: 'test-floor-pallet', name: 'Палета 76', shelfId: null, shelfLevel: 0, position: 0,
    condition: 'normal', groundPosition: [0, 0], roomId: state().activeRoomId, floorIndex: 0,
  };
  useWarehouseStore.setState({ pallets: [pallet] });
  const boxId = state().addBoxToPallet(pallet.id)!;
  state().selectItem(boxId, 'box', true);

  render(<MemoryRouter><InfoPanel companyId={22} /><QRActionModal /></MemoryRouter>);

  const card = within(screen.getByRole('region', { name: 'Карточка коробки' }));
  expect(card.getByRole('heading', { name: 'Коробка 1' })).toBeTruthy();
  expect(card.getByText('На полу · Палета 76')).toBeTruthy();
  expect(card.getByText('Коробка пока пуста')).toBeTruthy();
  expect(card.getByLabelText('QR-код коробки Коробка 1')).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();

  fireEvent.change(card.getByLabelText('Связь с 1С · ID коробки'), { target: { value: '000123' } });
  expect(state().boxes[0].oneCId).toBe('000123');
  fireEvent.click(card.getByRole('button', { name: 'Целая' }));
  expect(state().boxes[0].condition).toBe('damaged');
});

it('copies a shelf box from its card and edits sale visibility on the new item only', () => {
  const state = useWarehouseStore.getState;
  state().resetWarehouse();
  state().addShelf([0, 0, 0]);
  const boxId = state().addBox(state().shelves[0].id, 0)!;
  const itemId = state().addItem(boxId, 'Тестовая гайка', '#2299cc', '', {sizeW:.1,sizeD:.1,sizeH:.1}, true, 0, '0000123', 4)!;
  state().updateItemFields(itemId, { batchNumber:'DEMO-1' });
  state().selectItem(boxId, 'box', true);
  render(<MemoryRouter><InfoPanel companyId={22} /><QRActionModal /></MemoryRouter>);
  const card = () => within(screen.getByRole('region', {name:'Карточка коробки'}));
  const originalQr = card().getByLabelText('QR-код коробки Коробка 1').outerHTML;
  fireEvent.click(card().getByRole('button', {name:'Копия'}));
  fireEvent.click(screen.getByRole('button', {name:'Предпросмотр'}));
  expect(state().boxes).toHaveLength(1);
  expect(state().copyPreview?.ghosts).toHaveLength(1);
  act(() => {
    expect(state().confirmCopyPreview()).toBe('placed');
    state().selectItem(state().boxes.find(box=>box.id!==boxId)!.id, 'box', true);
  });
  expect(card().getByLabelText('QR-код коробки Коробка 2').outerHTML).not.toBe(originalQr);
  expect(card().getByText('× 4')).toBeTruthy();
  fireEvent.click(card().getByRole('button', {name:/Тестовая гайка/}));
  fireEvent.click(screen.getByRole('checkbox', {name:'Скрыть для продаж'}));
  expect(state().items.find(item=>item.id===state().selectedItemId)?.hiddenForSales).toBe(true);
  expect(state().items.find(item=>item.id===itemId)?.hiddenForSales).not.toBe(true);
});

it('adds a thirteenth box from the pallet card and opens a lower box from its contents', () => {
  const state = useWarehouseStore.getState;
  state().resetWarehouse();
  const pallet: Pallet = { id: 'stack', name: 'Палета 76', shelfId: null, shelfLevel: 0, position: 0,
    condition: 'normal', groundPosition: [0, 0] };
  useWarehouseStore.setState({ pallets: [pallet] });
  for (let index = 0; index < MAX_ITEMS_PER_LAYER; index++) state().addBoxToPallet(pallet.id);
  const firstBoxId = state().boxes[0].id;
  state().selectItem(pallet.id, 'pallet', true);
  render(<MemoryRouter><InfoPanel companyId={22} /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Добавить коробку' }));
  expect(state().boxes).toHaveLength(MAX_ITEMS_PER_LAYER + 1);
  fireEvent.click(within(document.querySelector('.pallet-contents-layout') as HTMLElement).getByText('Коробка 1', {exact:true}));
  expect(state().selectedItemId).toBe(firstBoxId);
  expect(within(screen.getByRole('region', { name: 'Карточка коробки' })).getByRole('heading', { name: 'Коробка 1' })).toBeTruthy();
});


it('adds the exact quantity to a box on a rack beyond the pallet slot count', () => {
  const state = useWarehouseStore.getState;
  state().resetWarehouse();
  state().addShelf([0, 0, 0]);
  const shelf = state().shelves[0];
  const box: Box = {
    id: 'rack-box', name: 'Коробка крепежа', parentPalletId: null, shelfId: shelf.id, shelfLevel: 0,
    position: 1, condition: 'normal', color: '#d97706', sizeW: 0.42, sizeD: 0.4, sizeH: 0.32,
    roomId: state().activeRoomId, floorIndex: 0,
  };
  const contents: WarehouseItem[] = Array.from({ length: MAX_ITEMS_PER_LAYER * MAX_LAYERS_PER_PALLET }, (_, index) => ({
    id: `bolt-${index}`, name: 'Крепёж', description: '', qrTag: '',
    position: index % MAX_ITEMS_PER_LAYER, layer: Math.floor(index / MAX_ITEMS_PER_LAYER), color: '#3b82f6',
    palletId: null, boxId: box.id, sizeW: 0.005, sizeD: 0.005, sizeH: 0.005,
    weightKg: 0, quantity: 1,
  }));
  useWarehouseStore.setState({ boxes: [box], items: contents });

  const dims = { sizeW: 0.02, sizeD: 0.03, sizeH: 0.045 };
  expect(state().addItem(box.id, 'Гайка', '', '', { ...dims, sizeW: 0.43 }, true, 0, '', 1)).toBeNull();
  expect(state().addItem(box.id, 'Гайка', '', '', dims, true, 0, '', 100_000)).toBeNull();
  expect(state().items).toHaveLength(contents.length);
  const id = state().addItem(box.id, 'Гайка', '', '', dims, true, 0, '', 3);
  expect(id).toBeTruthy();
  expect(state().items.find(item => item.id === id)).toMatchObject({
    ...dims, boxId: box.id, palletId: null, shelfId: null, quantity: 3,
  });
});

it('uses product names and distinct batch numbers in the box label', () => {
  expect(getBoxPrintContents([
    { name: 'Болт М10', batchNumber: ' LOT-1 ', oneCId: '000000834' },
    { name: 'Болт М10', batchNumber: 'LOT-2', oneCId: '000000834' },
    { name: 'Гайка М8', batchNumber: 'LOT-1', oneCId: '000012345' },
    { name: 'Шайба' },
  ])).toEqual({ contentsCount: 'Болт М10\nГайка М8\nШайба', batchNumber: 'LOT-1, LOT-2', objectId: '000000834\n000012345' });
  expect(getBoxPrintContents([])).toEqual({ contentsCount: 'Пусто', batchNumber: '', objectId: '' });
});

it('prints the 1C catalog code with leading zeros and falls back to the saved ID', () => {
  expect(formatItemPrintName('Болт М10', 'onec-guid', '000000834')).toBe('Болт М10 / 000000834');
  expect(formatItemPrintName('Болт М10', '000000834')).toBe('Болт М10 / 000000834');
  expect(formatItemPrintName('Болт М10')).toBe('Болт М10');
});

it('prints the short catalog code for a product linked by GUID', () => {
  const guid = 'b0d73c93-817e-11f0-8dcd-54802856c13b';
  const products = [{ name: 'Болт М10', oneCId: guid }, { name: 'Гайка М8', oneCId: '000001234' }];
  expect(getBoxPrintContents(products, { [guid]: '000008344' }).objectId).toBe('000008344\n000001234');
  expect(getBoxPrintContents(products).objectId).toBe('000001234');
});

it('sends a separate QR label for every box from the pallet card', () => {
  const state = useWarehouseStore.getState;
  state().resetWarehouse();
  const pallet: Pallet = { id: 'bulk-pallet', name: 'Палета 9', shelfId: null, shelfLevel: 0, position: 0, condition: 'normal', groundPosition: [0, 0] };
  useWarehouseStore.setState({ pallets: [pallet] });
  const first = state().addBoxToPallet(pallet.id);
  const second = state().addBoxToPallet(pallet.id);
  const third = state().addBoxToPallet(pallet.id);
  const otherPallet = {...pallet, id: 'other-pallet'};
  useWarehouseStore.setState({ pallets: [pallet, otherPallet] });
  state().addBoxToPallet(otherPallet.id);
  state().selectItem(pallet.id, 'pallet', true);
  const print = vi.spyOn(qrExport, 'printQrLabelsBatch').mockImplementation(() => new Promise(() => {}));
  try {
    render(<MemoryRouter><InfoPanel companyId={22} /></MemoryRouter>);
    expect(screen.queryByRole('region', {name:'Вид палеты спереди'})).toBeNull();
    expect(screen.queryByRole('button', {name:/Вид сверху|Вид спереди/})).toBeNull();
    const button = screen.getByRole('button', { name: 'Печать QR всех коробок 3' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(print).toHaveBeenCalledTimes(1);
    const labels = print.mock.calls[0][0];
    expect(labels.map(({ data }) => decodeURIComponent(data.qrValue).split('/').pop())).toEqual([
      `warehouse-object:22:box:${first}`, `warehouse-object:22:box:${second}`, `warehouse-object:22:box:${third}`,
    ]);
    expect(labels.every(({ container }) => container.querySelector('svg'))).toBe(true);
  } finally {
    print.mockRestore();
  }
});

it('requires confirmation to unpack a box and preserves its stock when confirmed', () => {
  const state = useWarehouseStore.getState;
  state().resetWarehouse();
  state().addShelf([0,0,0]);
  const boxId = state().addBox(state().shelves[0].id,0)!;
  const itemId = state().addItem(boxId,'Гайка','#2299cc','',{sizeW:.1,sizeD:.1,sizeH:.1},true,0,'00123',4)!;
  const floorItemId = state().addItem(boxId,'Винт','#2299cc','',{sizeW:.1,sizeD:.1,sizeH:.1},true,0,'00124',2)!;
  const palletItemId = state().addItem(boxId,'Шайба','#2299cc','',{sizeW:.1,sizeD:.1,sizeH:.1},true,0,'00125',3)!;
  state().selectItem(boxId,'box',true);
  render(<MemoryRouter><InfoPanel companyId={22} /><PendingWarehouseItems /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button',{name:'Расформировать коробку'}));
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button',{name:'Отмена'}));
  expect(state().boxes.some(box=>box.id===boxId)).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'Расформировать коробку'}));
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button',{name:'Да, расформировать'}));
  expect(state().boxes.some(box=>box.id===boxId)).toBe(false);
  expect(state().items.find(item=>item.id===itemId)).toMatchObject({boxId:null,quantity:4,oneCId:'00123'});
  const targetPallet: Pallet = {id:'target',name:'Палета назначения',shelfId:null,groundPosition:[5,5],shelfLevel:0,position:0};
  let targetBox = '';
  act(() => {
    useWarehouseStore.setState({pallets:[targetPallet]});
    targetBox = state().addBoxToPallet(targetPallet.id)!;
  });
  const put = (id: string, target: string) => {
    fireEvent.change(screen.getByLabelText('Товар без места хранения'),{target:{value:id}});
    fireEvent.change(screen.getByLabelText('Место хранения'),{target:{value:target}});
    fireEvent.click(screen.getByRole('button',{name:'Поставить'}));
  };
  put(itemId,'box:'+targetBox);
  put(palletItemId,'pallet:'+targetPallet.id);
  put(floorItemId,'floor');
  expect(state().items.find(item=>item.id===itemId)?.boxId).toBe(targetBox);
  expect(state().items.find(item=>item.id===palletItemId)?.palletId).toBe(targetPallet.id);
  expect(state().items.find(item=>item.id===floorItemId)?.groundPosition).toBeTruthy();
  expect(screen.queryByLabelText('Товары без места хранения')).toBeNull();
});
