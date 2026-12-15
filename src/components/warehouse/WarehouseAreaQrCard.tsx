import { useRef, useState, type ReactNode } from 'react';
import { Copy, MapPin } from 'lucide-react';
import QRCode from 'react-qr-code';
import { toast } from 'sonner';
import { BrandIcon } from '@/components/product/BrandIcon';
import { QrPrintOptions } from '@/components/product/QrPrintOptions';
import { AddPrintTemplateLink } from '@/components/product/AddPrintTemplateLink';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { copyText } from '@/lib/clipboard';
import { getSelectedPrintTemplateId, loadPrintTemplates, setSelectedPrintTemplateId, type PrintObjectData } from '@/lib/printTemplates';
import { buildLocationQr, type LocationCard } from '@/lib/warehouseLocationQr';
import { useAuthStore } from '@/store/authStore';
import './WarehouseCellCard.css';

export function WarehouseAreaQrCard({ card, onClose, companyId, companyName, children }: {
  card: LocationCard;
  onClose: () => void;
  companyId?: number | null;
  companyName?: string | null;
  children?: ReactNode;
}) {
  const user = useAuthStore(s => s.user);
  const container = useRef<HTMLDivElement>(null);
  const [templates] = useState(loadPrintTemplates);
  const [templateId, setTemplateId] = useState(getSelectedPrintTemplateId);
  const template = templates.find(row => row.id === templateId) ?? templates[0];
  const value = buildLocationQr(card.target, companyId ?? user?.companyId);
  const area = `${card.area.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} м²`;
  const target = card.target;
  const objectId = target.kind === 'zone' ? target.id
    : target.kind === 'room' ? `${target.roomId}:${target.floor}:${target.boundary}` : `${target.roomId}:${target.floor}`;
  const printData: PrintObjectData = {
    objectType: card.type,
    objectId,
    name: card.title,
    location: card.subtitle,
    qrValue: value,
    company: companyName ?? user?.companyName ?? '',
    dimensions: card.dimensions ? `${card.dimensions} · ${area}` : area,
    quantity: '', weight: '', contentsCount: '', printedAt: new Date().toLocaleString('ru-RU'),
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="warehouse-cell-card data-[state=open]:animate-none data-[state=closed]:animate-none"
        onKeyDown={(event) => event.stopPropagation()}>
        <DialogHeader className="warehouse-cell-header">
          <span className="warehouse-cell-icon"><BrandIcon name="warehouse" size={25} /></span>
          <div className="warehouse-cell-address">
            <DialogTitle>{card.title}</DialogTitle>
            <DialogDescription><MapPin size={14} aria-hidden="true" />{card.subtitle}</DialogDescription>
          </div>
        </DialogHeader>
        <div className="warehouse-cell-body">
          <section className="warehouse-cell-section" aria-label="Площадь">
            <h3 className="warehouse-cell-section-heading">{card.target.kind === 'zone' ? card.type : 'Площадь'}</h3>
            <p className="warehouse-cell-empty"><strong>{area}</strong>{card.dimensions && ` · ${card.dimensions}`}</p>
          </section>
          {children}
          {value && <section className="warehouse-cell-section" aria-label="QR-код">
            <h3 className="warehouse-cell-section-heading">QR-код</h3>
            <div className="warehouse-cell-qr-layout">
              <div className="flex justify-center">
                <div ref={container} className="inline-block rounded-lg bg-white p-2 ring-1 ring-slate-200">
                  <QRCode aria-label="QR-код объекта" value={value} size={96} level="M" />
                </div>
              </div>
              <div className="warehouse-cell-qr-actions">
                <div className="warehouse-cell-template">
                  <Select value={template?.id ?? ''} onValueChange={id => { setTemplateId(id); setSelectedPrintTemplateId(id); }}>
                    <SelectTrigger aria-label="Шаблон печати" className="h-10 rounded-xl border-slate-200 bg-white text-xs font-semibold text-slate-700">
                      <SelectValue placeholder="Шаблон печати" />
                    </SelectTrigger>
                    <SelectContent className="warehouse-cell-template-menu">
                      {templates.map(row => <SelectItem key={row.id} value={row.id}>{row.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <div className="mt-1.5"><AddPrintTemplateLink /></div>
                </div>
                <Button type="button" variant="outline"
                  className="col-span-2 h-10 rounded-xl border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-sky-50 hover:text-slate-900"
                  onClick={async () => {
                  if (await copyText(value)) toast.success('Ссылка QR-кода скопирована');
                  else toast.error('Не удалось скопировать');
                }}><Copy size={15} aria-hidden="true" />Копировать ссылку</Button>
              </div>
            </div>
            <div className="warehouse-cell-print-options">
              <QrPrintOptions container={container} title={card.title} value={value} printData={printData} template={template} />
            </div>
          </section>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
