import { useState } from 'react';
import { Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useWarehouseStore } from '@/store/warehouseStore';
import { getPalletPlacementScope, MAX_WAREHOUSE_COPY_COUNT, type EquipmentCopyType } from '@/store/warehouseCopyPlacement';

function PalletDestinationSelect({ value, onChange, initialLabel, excludedPalletId }: {
  value: string; onChange: (id: string) => void; initialLabel: string; excludedPalletId?: string | null;
}) {
  const pallets = useWarehouseStore(state => state.pallets);
  const shelves = useWarehouseStore(state => state.shelves);
  const activeRoomId = useWarehouseStore(state => state.activeRoomId);
  const activeFloorIndex = useWarehouseStore(state => state.activeFloorIndex);
  const targets = pallets.filter(pallet => pallet.id !== excludedPalletId &&
    getPalletPlacementScope({ shelves, activeRoomId, activeFloorIndex }, pallet));

  return <label className="grid gap-1.5 text-sm font-medium">
    Куда поставить
    <select value={value} onChange={event => onChange(event.target.value)}
      className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-950 focus-visible:outline-blue-600">
      <option value="">{initialLabel}</option>
      {targets.map(pallet => {
        const shelf = shelves.find(row => row.id === pallet.shelfId);
        return <option key={pallet.id} value={pallet.id}>
          {pallet.name || 'Палета'} · {shelf ? `${shelf.name} · полка ${pallet.shelfLevel + 1}` : 'На полу'}
        </option>;
      })}
    </select>
  </label>;
}

export function WarehouseCopyButton({ id, type, name }: { id: string; type: EquipmentCopyType; name: string }) {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState('1');
  const [contents, setContents] = useState(type === 'box');
  const [palletId, setPalletId] = useState('');
  const quantity = Number(count);
  const valid = Number.isSafeInteger(quantity) && quantity > 0 && quantity <= MAX_WAREHOUSE_COPY_COUNT;

  function changeOpen(next: boolean) {
    if (next) {
      const current = useWarehouseStore.getState().copyPreview?.request;
      if (current?.id === id && current.type === type) {
        setCount(String(current.count));
        setContents(current.contents);
        setPalletId(current.palletId ?? '');
      }
    }
    setOpen(next);
  }

  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogTrigger asChild>
      <Button type="button" variant="outline" aria-label="Копия"
        className="min-h-9 rounded-lg border-[#d7e2ef] bg-white px-3 text-xs font-semibold text-[#214b75] hover:bg-[#eef4fb]">
        <Copy size={15} aria-hidden="true" />Копия
      </Button>
    </DialogTrigger>
    <DialogContent className="w-[calc(100vw-2rem)] max-w-sm rounded-2xl bg-white text-slate-950">
      <DialogHeader>
        <DialogTitle>Копирование</DialogTitle>
        <DialogDescription className="break-words">{name}</DialogDescription>
      </DialogHeader>
      <form className="grid gap-4" onSubmit={event => {
        event.preventDefault();
        if (!valid) return;
        if (useWarehouseStore.getState().startCopyPreview({ id, type, count: quantity, contents, ...(palletId ? { palletId } : {}) })) setOpen(false);
        else toast.error('Не удалось подготовить копии. Уменьшите количество и проверьте, что объект на текущем этаже.');
      }}>
        <label className="grid gap-1.5 text-sm font-medium">
          Количество копий
          <Input type="number" inputMode="numeric" min={1} max={MAX_WAREHOUSE_COPY_COUNT} step={1} required
            className="border-slate-300 bg-white text-slate-950 ring-offset-white focus-visible:ring-blue-600"
            value={count} onChange={event => setCount(event.target.value)} />
        </label>
        {type === 'box' && <PalletDestinationSelect value={palletId} onChange={setPalletId} initialLabel="Рядом с исходной коробкой" />}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={contents}
            onChange={event => setContents(event.target.checked)} />
          Копировать содержимое
        </label>
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="outline" className="border-slate-300 bg-white text-slate-900 hover:bg-slate-100 hover:text-slate-950"
            onClick={() => setOpen(false)}>Отмена</Button>
          <Button type="submit" disabled={!valid} className="bg-blue-600 text-white hover:bg-blue-700">Предпросмотр</Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}

export function WarehouseBoxPalletButton({ boxId, parentPalletId }: { boxId: string; parentPalletId?: string | null }) {
  const [open, setOpen] = useState(false);
  const [palletId, setPalletId] = useState('');
  return <Dialog open={open} onOpenChange={next => { setOpen(next); if (next) setPalletId(''); }}>
    <DialogTrigger asChild>
      <Button type="button" variant="outline"
        className="min-h-9 rounded-lg border-slate-300 bg-white px-3 text-xs font-semibold text-[#214b75] hover:bg-slate-100">
        Поставить на палету
      </Button>
    </DialogTrigger>
    <DialogContent className="w-[calc(100vw-2rem)] max-w-sm rounded-2xl bg-white text-slate-950">
      <DialogHeader>
        <DialogTitle>Поставить коробку на палету</DialogTitle>
        <DialogDescription>Коробка переедет вместе с содержимым.</DialogDescription>
      </DialogHeader>
      <form className="grid gap-4" onSubmit={event => {
        event.preventDefault();
        if (!palletId) return;
        if (useWarehouseStore.getState().moveBoxToPallet(boxId, palletId)) {
          setOpen(false);
          toast.success('Коробка перемещена на палету');
        } else toast.error('Коробка не помещается на выбранную палету или палета недоступна');
      }}>
        <PalletDestinationSelect value={palletId} onChange={setPalletId} initialLabel="Выберите палету" excludedPalletId={parentPalletId} />
        <Button type="submit" disabled={!palletId} className="bg-blue-600 text-white hover:bg-blue-700">Переместить</Button>
      </form>
    </DialogContent>
  </Dialog>;
}
