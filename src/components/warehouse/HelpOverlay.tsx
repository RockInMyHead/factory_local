import { useWarehouseStore } from '@/store/warehouseStore';
import { useCanEditWarehouse } from '@/store/authStore';
import { EW } from '@/lib/editorialWarehouse';
import { cn } from '@/lib/utils';
import { useState } from 'react';
import { Redo2, Undo2 } from 'lucide-react';
import { toast } from 'sonner';

const hints: Record<string, string> = {
  select: 'Клик на товар — QR; на стеллаж — параметры и тип нагрузки',
  shelf: 'Клик по полу — новый стеллаж (балка 3500 мм, до 4 палет)',
  zone:
    'Зажмите и протяните по полу',
  pallet: 'Клик по ярусу — палета в ряд (ячейки 775×1200 мм по сетке 3100 мм)',
  item:
    'Клик по палете — товар с габаритами из пресета в панели (мм, шаблон со стеллажа, N коробок на слой; до 15 слоёв)',
  coil:
    'Клик по зоне хранения — бублик из накатанного металла. Новые бублики рядом автоматически укладываются в промежутки между нижним рядом.',
  delete: 'Клик по палете, товару или зоне на полу — удалить',
  deleteEmployee: 'Клик по палете, товару или зоне — удалить (стеллаж удаляет только администратор)',
};

export const HelpOverlay = ({ showOnboarding = true }: { showOnboarding?: boolean }) => {
  const [open, setOpen] = useState(false);
  const tool = useWarehouseStore((s) => s.selectedTool);
  const canEditWarehouse = useCanEditWarehouse();

  const text =
    tool === 'delete' && !canEditWarehouse
      ? hints.deleteEmployee
      : hints[tool] ?? hints.select;

  const camHint = 'Камера: мышь — ЛКМ сдвиг, ПКМ вращение, колесо масштаб; телефон — 1 палец сдвиг, 2 пальца вращение и щипок.';

  const undoLastChange = useWarehouseStore((s) => s.undoLastChange);
  const redoLastChange = useWarehouseStore((s) => s.redoLastChange);

  const undo = () => {
    if (undoLastChange()) toast.success('Последнее действие отменено');
    else toast.info('Нечего отменять');
  };

  const redo = () => {
    if (redoLastChange()) toast.success('Действие повторено');
    else toast.info('Нечего повторять');
  };

  return (
    <div className="absolute bottom-4 left-3 z-20 sm:top-auto">
      {open && <div id="warehouse-help" className="mb-2 w-[min(80vw,320px)] rounded-xl border border-slate-200 bg-white p-4 shadow-lg">
        <p className="mb-2 text-xs font-semibold text-slate-800">Управление складом</p>
        {showOnboarding && <button onClick={() => window.dispatchEvent(new Event("product-onboarding"))}>Первые шаги</button>}
        <p className={cn(EW.helpText, 'text-left')}>{text}</p>
        <p className="mt-2 text-[11px] leading-relaxed text-slate-500">{camHint}</p>
      </div>}
      <div className="plan-history" role="group" aria-label="История изменений">
        <button type="button" className="plan-icon-button" title="Отменить" aria-label="Отменить" onClick={undo}><Undo2 size={17} /></button>
        <button type="button" className="plan-icon-button" title="Повторить" aria-label="Повторить" onClick={redo}><Redo2 size={17} /></button>
        <span className="plan-divider" />
        <button type="button" className="plan-help-button" aria-expanded={open} aria-controls="warehouse-help" onClick={() => setOpen(!open)} aria-label="Управление и горячие клавиши">?</button>
      </div>
    </div>
  );
};
