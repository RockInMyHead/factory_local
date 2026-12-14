import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

type Receipt = {
  id: number; materialItemId: string; materialName: string; quantity: number;
  uom: string; expectedDate: string; supplier: string; status: 'expected' | 'received' | 'cancelled';
};
type Props = {
  demandId: number;
  materials: Array<{ materialItemId?: string; materialName: string; uom: string }>;
  canEdit: boolean;
  requestJson: <T>(url: string, options?: RequestInit) => Promise<T>;
  onChanged: () => void;
};
const fieldClass = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-950';

export function ExpectedReceipts({ demandId, materials, canEdit, requestJson, onChanged }: Props) {
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [materialItemId, setMaterialItemId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [expectedDate, setExpectedDate] = useState('');
  const [supplier, setSupplier] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const options = materials.filter((row, index) => row.materialItemId && materials.findIndex((other) => other.materialItemId === row.materialItemId) === index);
  const selectedMaterial = options.find((row) => row.materialItemId === materialItemId);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void requestJson<{ receipts: Receipt[] }>(`/api/production/demands/${demandId}/receipts`, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setReceipts(data.receipts); })
      .catch((error) => { if (!controller.signal.aborted) toast.error(error instanceof Error ? error.message : 'Не удалось загрузить поставки'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [demandId, requestJson]);

  const changeReceipt = async (id: number, status: 'received' | 'cancelled') => {
    setBusy(true);
    try {
      const data = await requestJson<{ receipt: Receipt }>(`/api/production/receipts/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      setReceipts((current) => current.map((row) => row.id === id ? data.receipt : row));
      onChanged();
      toast.success(status === 'received' ? 'Поставка принята: складской остаток увеличен. Пересчитайте MRP.' : 'Поставка отменена. Пересчитайте MRP.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось изменить поставку');
    } finally { setBusy(false); }
  };

  return (
    <section className="mt-6 rounded-3xl border border-sky-100 bg-white p-4" aria-label="Ожидаемые поставки">
      <h4 className="text-xl font-black text-slate-950">Ожидаемые поставки</h4>
      <p className="mt-2 text-sm text-slate-600">Партии закреплены за этой потребностью. MRP учитывает только ожидаемые поставки не позднее её срока. Без срока поставки в расчёт не входят.</p>
      <p className="mt-2 text-sm font-semibold text-slate-600">«Принять на склад» увеличивает остаток материала. Используйте эту кнопку при фактическом поступлении и не приходуйте ту же партию отдельно.</p>
      {canEdit && (
        <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          try {
            const data = await requestJson<{ receipt: Receipt }>(`/api/production/demands/${demandId}/receipts`, {
              method: 'POST', body: JSON.stringify({ materialItemId, quantity: Number(quantity), expectedDate, supplier }),
            });
            setReceipts((current) => [...current, data.receipt]);
            setQuantity('');
            onChanged();
            toast.success('Поставка добавлена. Пересчитайте MRP.');
          } catch (error) { toast.error(error instanceof Error ? error.message : 'Не удалось добавить поставку'); }
          finally { setBusy(false); }
        }}>
          <label className="text-sm font-bold text-slate-700">Материал из BOM<select required className={fieldClass} value={materialItemId} onChange={(event) => setMaterialItemId(event.target.value)}><option value="">Выберите материал</option>{options.map((row) => <option key={row.materialItemId} value={row.materialItemId}>{row.materialName} · {row.materialItemId}</option>)}</select></label>
          <label className="text-sm font-bold text-slate-700">Количество{selectedMaterial ? `, ${selectedMaterial.uom}` : ''}<input required type="number" min="0.001" step="0.001" className={fieldClass} value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label>
          <label className="text-sm font-bold text-slate-700">Дата поступления<input required type="date" className={fieldClass} value={expectedDate} onChange={(event) => setExpectedDate(event.target.value)} /></label>
          <label className="text-sm font-bold text-slate-700">Поставщик / номер заказа<input className={fieldClass} value={supplier} onChange={(event) => setSupplier(event.target.value)} /></label>
          <Button disabled={busy || loading || !options.length} className="bg-sky-700 text-white hover:bg-sky-800" type="submit">Добавить поставку</Button>
          {!options.length && <p className="text-sm text-amber-700">Сначала укажите складские SKU материалов в BOM изделия.</p>}
        </form>
      )}
      <div className="mt-4 space-y-2">
        {loading ? <p className="text-sm text-slate-500">Загрузка поставок…</p> : !receipts.length ? <p className="text-sm text-slate-500">Поставок пока нет.</p> : receipts.map((row) => (
          <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-slate-50 p-3">
            <div><p className="font-bold text-slate-950">{row.materialName} · {row.quantity} {row.uom}</p><p className="text-sm text-slate-600">{row.expectedDate} · {row.supplier || 'Поставщик не указан'} · {row.status === 'expected' ? 'Ожидается' : row.status === 'received' ? 'Принята на склад' : 'Отменена'}</p></div>
            {canEdit && row.status === 'expected' && <div className="flex flex-wrap gap-2"><Button disabled={busy} type="button" className="bg-emerald-700 text-white hover:bg-emerald-800" onClick={() => void changeReceipt(row.id, 'received')}>Принять на склад</Button><Button disabled={busy} type="button" variant="outline" className="border-rose-200 bg-white text-rose-700 hover:bg-rose-50 hover:text-rose-800" onClick={() => void changeReceipt(row.id, 'cancelled')}>Отменить поставку</Button></div>}
          </div>
        ))}
      </div>
    </section>
  );
}
