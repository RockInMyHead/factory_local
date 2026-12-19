import { toast } from 'sonner';
import { activeTiers } from '@/store/shelfLevels';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { Minus, Plus, QrCode, Trash2 } from 'lucide-react';
import { useWarehouseStore, getShelfTotalHeight, getShelfLevelHeight, getShelfLevelLoadLimitKg, getShelfSlotColumnCount, getShelfSlotRowCount, MIN_SHELF_LENGTH_M, MAX_SHELF_LENGTH_M, MIN_SHELF_DEPTH_M, MAX_SHELF_DEPTH_M, type Shelf } from '@/store/warehouseStore';

const actionClass = 'inline-flex min-h-10 min-w-0 items-center justify-center gap-1.5 rounded-xl border border-[#d7e2ef] bg-white px-2 py-1.5 text-xs font-semibold leading-snug text-[#111827] transition hover:border-blue-200 hover:bg-blue-50/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40 [&>svg]:shrink-0';

function NumberControl({ label, value, min, max, step = 1, unit, onCommit }: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string; onCommit: (value: number) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = (raw: string) => {
    const parsed = Number(raw);
    const next = raw.trim() && Number.isFinite(parsed) ? Math.min(max, Math.max(min, Math.round(parsed))) : value;
    setDraft(String(next));
    if (next !== value) onCommit(next);
  };
  return <div className="min-w-0">
    <label htmlFor={id} className="mb-1.5 flex items-center justify-between gap-1 text-sm font-bold text-[#52627a]">{label}<span className="text-xs font-bold text-[#96a3b7]">{unit}</span></label>
    <div className="flex h-12 overflow-hidden rounded-xl border border-[#d7e2ef] bg-white shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-100">
      <button type="button" aria-label={`Уменьшить: ${label}`} disabled={value <= min} onClick={() => commit(String(value - step))} className="flex w-8 shrink-0 items-center justify-center text-slate-500 hover:bg-slate-100 disabled:opacity-30"><Minus className="h-3.5 w-3.5" /></button>
      <input id={id} type="number" inputMode="numeric" min={min} max={max} step={step} value={draft} onChange={e => setDraft(e.target.value)} onBlur={e => commit(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setDraft(String(value)); e.preventDefault(); } }} className="w-full min-w-0 bg-transparent text-center text-lg font-semibold tabular-nums text-[#0f172a] outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" />
      <button type="button" aria-label={`Увеличить: ${label}`} disabled={value >= max} onClick={() => commit(String(value + step))} className="flex w-8 shrink-0 items-center justify-center text-slate-500 hover:bg-slate-100 disabled:opacity-30"><Plus className="h-3.5 w-3.5" /></button>
    </div>
  </div>;
}

export function ShelfSettings({ shelf, loads, onRemove, contents }: { shelf: Shelf; loads: number[]; onRemove: () => void; contents?: ReactNode }) {
  const [section, setSection] = useState<'dimensions' | 'levels' | 'slots' | 'contents'>('dimensions');
  const store = useWarehouseStore;
  const highestOccupiedLevel = useWarehouseStore(s => Math.max(-1,
    ...s.pallets.filter(p => p.shelfId === shelf.id).map(p => p.shelfLevel),
    ...s.boxes.filter(b => b.shelfId === shelf.id).map(b => b.shelfLevel),
    ...s.items.filter(i => i.shelfId === shelf.id).map(i => i.shelfLevel ?? 0)));
  const levels = activeTiers(shelf);
  const minimumTiers = Math.max(1, levels.filter(index => index <= highestOccupiedLevel).length);
  const columns = getShelfSlotColumnCount(shelf);
  const rows = getShelfSlotRowCount(shelf);
  const auto = shelf.slotColumns == null && shelf.slotRows == null;
  const removeLevel = (level: number) => {
    const result = store.getState().removeShelfLevel(shelf.id, level, true);
    if (result.status === 'occupied') {
      toast.error(`Освободите ярус ${level + 1} перед удалением`, {
        description: `Палеты: ${result.pallets}, коробки: ${result.boxes}, товары: ${result.items}`,
      });
    }
  };

  return <section className="overflow-hidden rounded-2xl border border-[#d7e2ef] bg-[#f8fbff]/90" aria-label="Настройки стеллажа">
    <div className="p-4">
      <div className="mb-4 grid grid-cols-4 gap-1 rounded-xl bg-[#eef3f9] p-1" role="tablist" aria-label="Разделы карточки стеллажа">
        {([['dimensions', 'Размеры'], ['levels', 'Ярусы'], ['slots', 'Ячейки'], ['contents', 'Содержимое']] as const).map(([key, label]) => <button type="button" key={key} role="tab" aria-selected={section === key} onClick={() => setSection(key)} className={`min-h-10 rounded-lg px-1 text-xs font-semibold transition ${section === key ? 'bg-blue-600 text-white shadow-sm' : 'text-[#53627a] hover:bg-white/70 hover:text-[#111827]'}`}>{label}</button>)}
      </div>
      {section === 'dimensions' && <div className="space-y-4">
        <div className="shelf-dimensions-grid grid grid-cols-2 gap-3">
          <NumberControl label="Длина" unit="мм" value={Math.round(shelf.width * 1000)} min={MIN_SHELF_LENGTH_M * 1000} max={MAX_SHELF_LENGTH_M * 1000} step={100} onCommit={v => store.getState().setShelfWidth(shelf.id, v / 1000)} />
          <NumberControl label="Глубина" unit="мм" value={Math.round(shelf.depth * 1000)} min={MIN_SHELF_DEPTH_M * 1000} max={MAX_SHELF_DEPTH_M * 1000} step={50} onCommit={v => store.getState().setShelfDepth(shelf.id, v / 1000)} />
          <NumberControl label="Ярусов" value={levels.length} min={minimumTiers} max={14} onCommit={v => store.getState().setShelfBeamTiers(shelf.id, v)} />
          <NumberControl label="Общая высота" unit="мм" value={Math.round(getShelfTotalHeight(shelf) * 1000)} min={Math.max(800, shelf.beamTiers * 550)} max={Math.min(12000, shelf.beamTiers * 3500)} step={100} onCommit={v => store.getState().setShelfTotalHeight(shelf.id, v / 1000)} />
        </div>
      </div>}
      {section === 'levels' && <div className="space-y-3">
        <NumberControl label="Высота для всех ярусов" unit="мм" value={Math.round(shelf.levelHeight * 1000)} min={550} max={3500} step={50} onCommit={v => store.getState().setShelfLevelHeight(shelf.id, v / 1000)} />
        <p className="text-[11px] text-slate-500">Изменение этого значения заменит индивидуальные высоты.</p>
        {!!shelf.removedTierHistory?.length && shelf.beamTiers < 14 && (
          <button type="button" className="w-full rounded-xl border border-blue-300 bg-white p-2 text-sm font-semibold text-blue-800"
            onClick={() => store.getState().restoreShelfLevel(shelf.id)}>
            Восстановить ярус {Math.min(shelf.beamTiers, shelf.removedTierHistory.at(-1)!.level) + 1}
          </button>
        )}
        {shelf.removedLevels?.map(level => (
          <button key={level} type="button" className={actionClass + ' w-full text-blue-700'} onClick={() => store.getState().restoreShelfLevel(shelf.id, level)}>
            <Plus className="h-4 w-4" /> Восстановить ярус {level + 1}
          </button>
        ))}
        {levels.map(level => {
          const limit = getShelfLevelLoadLimitKg(shelf, level);
          const load = loads[level] ?? 0;
          return <div key={level} className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800">Ярус {level + 1}</span>
              <div className="flex items-center gap-1">
                <button type="button" aria-label={`QR яруса ${level + 1}`} onClick={() => store.getState().selectItem(`shelf-level:${shelf.id}:${level}`, 'shelfLevel', true)} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100"><QrCode className="h-4 w-4" /></button>
                <button
                  type="button"
                  aria-label={`Удалить ярус ${level + 1}`}
                  title={levels.length <= 1 ? 'В стеллаже должен остаться один ярус' : `Удалить ярус ${level + 1}`}
                  disabled={levels.length <= 1}
                  onClick={() => removeLevel(level)}
                  className="rounded-md p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <NumberControl label={`Высота яруса ${level + 1}`} unit="мм" value={Math.round(getShelfLevelHeight(shelf, level) * 1000)} min={550} max={3500} step={50} onCommit={v => store.getState().setShelfTierHeight(shelf.id, level, v / 1000)} />
              <NumberControl label={`Лимит яруса ${level + 1}`} unit="кг" value={limit} min={100} max={10000} step={50} onCommit={v => store.getState().setShelfTierLoadLimit(shelf.id, level, v)} />
            </div>
            <div className={`mt-3 text-[11px] ${load > limit ? 'text-rose-600' : 'text-slate-500'}`}>{load > limit ? 'Перегрузка' : 'Нагрузка'}: {Math.round(load * 10) / 10} / {limit} кг</div>
            <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-slate-100"><div className={`h-full ${load > limit ? 'bg-rose-500' : 'bg-blue-500'}`} style={{ width: `${Math.min(100, load / limit * 100)}%` }} /></div>
          </div>;
        })}
      </div>}
      {section === 'slots' && <div className="space-y-4">
        <div className="flex items-center justify-between gap-2"><div><p className="text-xs font-semibold text-slate-900">{columns * rows} ячеек на ярус</p><p className="mt-1 text-[11px] text-slate-500">{auto ? 'Автоматически, шаг 1 000 мм' : 'Размер сетки задан вручную'}</p></div><button type="button" className={actionClass} disabled={auto} onClick={() => store.getState().setShelfSlotGrid(shelf.id, null, null)}>Авто</button></div>
        <div className="grid grid-cols-2 gap-3">
          <NumberControl label="По длине" value={columns} min={1} max={24} onCommit={v => store.getState().setShelfSlotGrid(shelf.id, v, shelf.slotRows ?? null)} />
          <NumberControl label="По глубине" value={rows} min={1} max={24} onCommit={v => store.getState().setShelfSlotGrid(shelf.id, shelf.slotColumns ?? null, v)} />
        </div>
        <div aria-hidden="true" className="grid gap-1 rounded-lg border border-slate-200 bg-white p-2" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>{Array.from({ length: columns * rows }, (_, i) => <div key={i} className="h-4 rounded-sm border border-blue-200 bg-blue-50" />)}</div>
        <p className="text-[11px] leading-relaxed text-slate-500">Сетка по умолчанию для ярусов. Индивидуальные настройки ячеек доступны ниже, в содержимом яруса.</p>
      </div>}
    </div>
    {section === 'contents' && contents && <div role="tabpanel" className="border-t border-[#d7e2ef] p-4 pt-3">{contents}</div>}
    <div className="flex justify-end border-t border-[#d7e2ef] px-4 py-3"><button type="button" title="Удалить стеллаж" aria-label="Удалить стеллаж" onClick={onRemove} className="rounded-xl border border-rose-100 bg-white p-2.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button></div>
  </section>;
}
