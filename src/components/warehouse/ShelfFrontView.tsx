import { useMemo, type CSSProperties } from 'react';
import { Package } from 'lucide-react';
import shelfImage from '@/assets/shelf-front-reference.webp';
import { activeTiers } from '@/store/shelfLevels';
import {
  getShelfLevelSlotColumnCount, getShelfLevelSlotCount, getShelfTotalHeight,
  useWarehouseStore, type Pallet, type Shelf,
} from '@/store/warehouseStore';
import './ShelfFrontView.css';

type Props = {
  shelf: Shelf;
  level?: number;
  slot?: number;
  onHide: () => void;
  onAddress: (level: number, slot?: number) => void;
  onPallet: (id: string) => void;
};

// The web artwork is a single rack. Crop individual bays and braces to match
// the actual number of tiers and columns, including per-tier overrides.
function RackPart({ className, viewBox }: { className: string; viewBox: string }) {
  return <svg className={className} viewBox={viewBox} preserveAspectRatio="none" aria-hidden="true" focusable="false">
    <image href={shelfImage} width="1199" height="1312" />
  </svg>;
}

export const shelfViewButton = 'rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600';

export function ShelfFrontView({ shelf, level, slot, onAddress, onPallet, onHide }: Props) {
  const pallets = useWarehouseStore(s => s.pallets);
  const boxes = useWarehouseStore(s => s.boxes);
  const items = useWarehouseStore(s => s.items);
  const levels = activeTiers(shelf).reverse().map(index => ({
    index, columns: getShelfLevelSlotColumnCount(shelf, index), count: getShelfLevelSlotCount(shelf, index),
  }));
  const columns = Math.max(1, ...levels.map(row => row.columns));
  const uniform = levels.every(row => row.columns === columns && row.count === columns);
  const contents = useMemo(() => {
    const placed = new Map<string, Pallet>();
    const loaded = new Set<string>();
    const cartons = new Set<string>();
    const goods = new Set<string>();
    for (const p of pallets) {
      if (p.shelfId === shelf.id) placed.set(p.shelfLevel + '/' + p.position, p);
    }
    for (const b of boxes) {
      if (b.parentPalletId) loaded.add(b.parentPalletId);
      else if (b.shelfId === shelf.id) cartons.add(b.shelfLevel + '/' + b.position);
    }
    for (const item of items) {
      if (item.palletId) loaded.add(item.palletId);
      else if (!item.boxId && item.shelfId === shelf.id) goods.add((item.shelfLevel ?? 0) + '/' + (item.shelfSlot ?? 0));
    }
    return { placed, loaded, cartons, goods };
  }, [shelf.id, pallets, boxes, items]);

  return <figure className="shelf-preview">
    <figcaption className="shelf-preview__heading">
      <span className="truncate">{shelf.name}</span><small>Вид спереди</small>
    </figcaption>
    <div className="mt-2 flex justify-end">
      <button className={shelfViewButton} type="button" onClick={onHide}>Скрыть вид спереди</button>
    </div>
    {level !== undefined && <p aria-live="polite" className="shelf-preview__selection">
      Полка {level + 1}{slot !== undefined && ' · ячейка ' + (slot + 1)}
    </p>}
    <div className="shelf-preview__rack" role="group" aria-label="Полки и ячейки стеллажа"
      style={{ '--rack-min-width': (42 + 48 * columns) + 'px', '--rack-columns': columns } as CSSProperties}>
      <div className="shelf-preview__top" aria-hidden="true"><span /></div>
      {levels.map(row => <div key={row.index} className="shelf-preview__level" data-active={level === row.index}>
        <button type="button" className="shelf-preview__level-button" aria-label={'Полка ' + (row.index + 1)}
          aria-pressed={level === row.index} onClick={() => onAddress(row.index)}>{row.index + 1}</button>
        <div className="shelf-preview__cells" style={{ '--shelf-columns': row.columns } as CSSProperties}>
          {Array.from({ length: row.count }, (_, index) => {
            const address = row.index + '/' + index;
            const pallet = contents.placed.get(address);
            const palletName = pallet?.name?.trim() || 'Палета';
            const number = /^палл?ета\s+№?\s*(\d+)$/iu.exec(palletName)?.[1];
            const label = 'Полка ' + (row.index + 1) + ', ячейка ' + (index + 1);
            const active = level === row.index && slot === index;
            return <div key={index} className="shelf-preview__cell" data-active={active}>
              <RackPart className="shelf-preview__bay" viewBox="520 140 252 155" />
              {index % row.columns === 0 && <RackPart className="shelf-preview__brace shelf-preview__brace--left" viewBox="205 142 48 152" />}
              {index % row.columns === row.columns - 1 && <RackPart className="shelf-preview__brace shelf-preview__brace--right" viewBox="1034 325 49 152" />}
              <button type="button" className="shelf-preview__cell-button" aria-label={label}
                aria-pressed={active} onClick={() => onAddress(row.index, index)}>
                <span className="shelf-preview__cell-number" data-show={!uniform}>{index + 1}</span>
                {!pallet && (contents.cartons.has(address) ? <RackPart className="shelf-preview__box" viewBox="541 358 109 89" />
                  : contents.goods.has(address) ? <Package className="shelf-preview__item" /> : null)}
              </button>
              {pallet && <button type="button" className="shelf-preview__pallet-button"
                aria-label={palletName + ', ' + label.toLowerCase()} onClick={() => onPallet(pallet.id)}>
                {contents.loaded.has(pallet.id)
                  ? <RackPart className="shelf-preview__loaded-pallet" viewBox="535 358 226 126" />
                  : <span className="shelf-preview__bare-pallet" aria-hidden="true" />}
                {number && <span className="shelf-preview__pallet-number">{number}</span>}
              </button>}
            </div>;
          })}
        </div>
      </div>)}
      <div className="shelf-preview__base" aria-hidden="true"><span /></div>
      {uniform && <div className="shelf-preview__columns" aria-hidden="true">
        {Array.from({ length: columns }, (_, i) => <span key={i}>{i + 1}</span>)}
      </div>}
    </div>
    <dl className="shelf-preview__dimensions">
      {([['Длина', shelf.width], ['Глубина', shelf.depth], ['Высота', getShelfTotalHeight(shelf)]] as const)
        .map(([name, meters]) => <div key={name}><dt>{name}</dt>
          <dd className="font-semibold text-[#263e66]">{Math.round(meters * 1000).toLocaleString('ru-RU')} мм</dd>
        </div>)}
    </dl>
  </figure>;
}
