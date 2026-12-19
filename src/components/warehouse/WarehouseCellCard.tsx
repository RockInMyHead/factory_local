import { ChevronRight, MapPin } from 'lucide-react';
import { BrandIcon } from '@/components/product/BrandIcon';
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import './WarehouseCellCard.css';

type CellContent = {
  id: string;
  objectType: 'item' | 'box' | 'pallet' | 'shelf';
  name: string;
  meta: string;
};

export function WarehouseCellHeader({ shelfName, level, slot }: { shelfName: string; level: number; slot: number }) {
  return (
    <DialogHeader className="warehouse-cell-header">
      <span className="warehouse-cell-icon"><BrandIcon name="rack" size={24} /></span>
      <div className="warehouse-cell-address">
        <DialogTitle>Ячейка {slot + 1}</DialogTitle>
        <DialogDescription>
          <MapPin size={14} aria-hidden="true" />
          <span>{shelfName} <span aria-hidden="true">·</span> <span>Полка {level + 1}</span></span>
        </DialogDescription>
      </div>
    </DialogHeader>
  );
}

export function WarehouseCellContents({ contents, onOpen }: {
  contents: CellContent[];
  onOpen: (id: string, type: CellContent['objectType']) => void;
}) {
  return (
    <section className="warehouse-cell-section" aria-label="Содержимое">
      <h3 className="warehouse-cell-section-heading">Содержимое
        {contents.length > 0 && <span className="warehouse-cell-count">{contents.length}</span>}
      </h3>
      {contents.length > 0 ? (
        <ul className="warehouse-cell-contents">
          {contents.map(({ id, objectType, name, meta }) => (
            <li key={`${objectType}:${id}`}>
              <button type="button" className="warehouse-cell-row" onClick={() => onOpen(id, objectType)}
                aria-label={`Открыть карточку: ${name}`}>
                <span className="warehouse-cell-row-icon">
                  <BrandIcon name={objectType === 'pallet' ? 'pallet' : objectType === 'shelf' ? 'rack' : 'package'} size={22} />
                </span>
                <span className="warehouse-cell-row-text"><strong>{name}</strong><small>{meta}</small></span>
                <ChevronRight size={17} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="warehouse-cell-empty">В ячейке пока ничего нет</p>}
    </section>
  );
}
