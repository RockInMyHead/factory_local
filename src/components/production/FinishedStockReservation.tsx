import { useEffect, useState } from 'react';
import { toast } from 'sonner';

type Reservation = { itemId: string; quantity: number; actorLabel: string; updatedAt: string };
type RequestJson = <T>(url: string, options?: RequestInit) => Promise<T>;
export function FinishedStockReservation({ demandId, canEdit, requestJson, onChanged }: {
  demandId: number; canEdit: boolean; requestJson: RequestJson; onChanged: () => void;
}) {
  const [reservation, setReservation] = useState<Reservation | null>(null);
  const [quantity, setQuantity] = useState('');
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const url = `/api/production/demands/${demandId}/finished-reservation`;
  useEffect(() => {
    let active = true;
    requestJson<{ reservation: Reservation | null }>(url).then(data => {
      if (active) { setReservation(data.reservation || null); setQuantity(data.reservation?.quantity ? String(data.reservation.quantity) : ''); }
    }).catch(error => { if (active) { setFailed(true); toast.error(error instanceof Error ? error.message : 'Не удалось загрузить резерв'); } })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [url, requestJson]);
  async function save(value: number) {
    setBusy(true);
    try {
      const data = await requestJson<{ reservation: Reservation | null }>(url, { method: 'PUT', body: JSON.stringify({ quantity: value }) });
      setReservation(data.reservation); setQuantity(data.reservation?.quantity ? String(data.reservation.quantity) : '');
      onChanged(); toast.success(value ? 'Готовая продукция зарезервирована' : 'Резерв освобождён');
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Не удалось изменить резерв'); }
    finally { setBusy(false); }
  }
  return <section aria-label="Резерв готовой продукции" className="mt-4 space-y-3 rounded-2xl border border-blue-100 bg-blue-50 p-4 text-slate-900">
    <h4 className="font-bold">Резерв готовой продукции</h4>
    <p className="text-sm">{failed ? 'Резерв не загружен. Обновите страницу.' : busy ? 'Загрузка…' : `Зарезервировано: ${reservation?.quantity || 0}`}</p>
    {reservation?.quantity ? <p className="break-words text-xs">SKU: {reservation.itemId}{reservation.actorLabel ? ` · ${reservation.actorLabel}` : ''}</p> : null}
    <p className="text-xs">Резерв закрепляет готовый остаток за этой потребностью и не меняет физическое количество. Он удерживается и после завершения потребности. После отдельной складской отгрузки освободите резерв вручную; отмена потребности освобождает его автоматически.</p>
    {canEdit && <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); void save(Number(quantity)); }}>
      <label className="min-w-0 flex-1 text-xs">Количество резерва<input type="number" min="0" step="0.001" required disabled={busy || failed} value={quantity} onChange={event => setQuantity(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-950" /></label>
      <button disabled={busy || failed} className="rounded-xl bg-blue-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-40">Зарезервировать</button>
      {Boolean(reservation?.quantity) && <button type="button" disabled={busy} onClick={() => void save(0)} className="rounded-xl border border-blue-300 bg-white px-3 py-2 text-sm font-bold text-blue-800 disabled:opacity-40">Освободить резерв</button>}
    </form>}
  </section>;
}
