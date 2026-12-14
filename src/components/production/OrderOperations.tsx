import { useState } from 'react';
import { toast } from 'sonner';

export type OrderOperation = {
  id: number; position: number; name: string; workCenter: string; resourceCode: string;
  plannedMinutes: number; actualMinutes: number | null; status: 'pending' | 'in_progress' | 'done';
  plannedStartDate?: string; plannedEndDate?: string;
  goodQuantity: number | null; scrapQuantity: number | null;
  startedAt: string; completedAt: string; startedByLabel: string; completedByLabel: string; notes: string;
};
type ExecutionOrder = {
  id: number; status: string; quantity: number; uom: string; executionTracked: boolean;
  finishedSkuItemId: string; goodQuantity: number | null; scrapQuantity: number | null; operations: OrderOperation[];
};
const field = 'w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-950';

export function OrderOperations<T extends ExecutionOrder>({ order, canEdit, requestJson, onUpdated }: {
  order: T; canEdit: boolean; requestJson: <R>(url: string, options?: RequestInit) => Promise<R>; onUpdated: (order: T) => void;
}) {
  const [busy, setBusy] = useState(false);
  async function update(operation: OrderOperation, payload: object) {
    setBusy(true);
    try {
      const data = await requestJson<{ order: T }>(`/api/production/orders/${order.id}/operations/${operation.id}/status`, {
        method: 'PUT', body: JSON.stringify(payload),
      });
      onUpdated(data.order);
      toast.success('Операция обновлена');
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Не удалось обновить операцию'); }
    finally { setBusy(false); }
  }
  if (!order.executionTracked) return <p className="mt-3 text-xs text-slate-500">Заказ создан до учёта операций: завершение по прежнему порядку.</p>;
  return <section aria-label={`Операции заказа ${order.id}`} className="mt-4 space-y-3 rounded-2xl bg-slate-50 p-3 text-slate-900">
    <p className="font-bold">Операции: {order.operations.filter(row => row.status === 'done').length} / {order.operations.length}</p>
    <p className="text-xs">Маршрут сохранён при создании заказа.{['planned', 'released'].includes(order.status) ? ' Для выполнения переведите заказ в работу.' : ''}</p>
    {order.operations.some(row => row.status !== 'pending') && order.status !== 'done' && <p className="text-xs">После начала операций обычная отмена недоступна.</p>}
    {!order.finishedSkuItemId && <p className="text-xs">SKU не привязан: выпуск будет зафиксирован без прихода готовой продукции на склад.</p>}
    {order.goodQuantity != null && <p className="font-bold">Годный выпуск: {order.goodQuantity} {order.uom}; брак: {order.scrapQuantity} {order.uom}</p>}
    {order.operations.map((operation, index) => <div key={operation.id} className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
      <p className="font-bold">{operation.position}. {operation.name}</p>
      <p className="text-xs">{operation.workCenter} {operation.resourceCode} · план {operation.plannedMinutes} мин · {operation.status === 'done' ? `завершена, факт ${operation.actualMinutes} мин` : operation.status === 'in_progress' ? 'в работе' : 'ожидает'}</p>
      {operation.plannedStartDate && <p className="text-xs font-semibold text-blue-700">По календарю: {operation.plannedStartDate} → {operation.plannedEndDate}</p>}
      {operation.startedAt && <p className="text-xs">Начал: {operation.startedByLabel}, {new Date(operation.startedAt).toLocaleString('ru-RU')}</p>}
      {operation.completedAt && <p className="text-xs">Завершил: {operation.completedByLabel}, {new Date(operation.completedAt).toLocaleString('ru-RU')}</p>}
      {operation.notes && <p className="break-words text-xs">{operation.notes}</p>}
      {canEdit && order.status === 'in_progress' && operation.status === 'pending' && <button type="button" disabled={busy || order.operations.slice(0, index).some(row => row.status !== 'done')} onClick={() => update(operation, { status: 'in_progress' })} className="rounded-xl bg-blue-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-40">Начать операцию</button>}
      {canEdit && order.status === 'in_progress' && operation.status === 'in_progress' && <OperationCompletion key={operation.id} order={order} final={index === order.operations.length - 1} busy={busy} onSubmit={payload => update(operation, payload)} />}
    </div>)}
  </section>;
}

function OperationCompletion({ order, final, busy, onSubmit }: { order: ExecutionOrder; final: boolean; busy: boolean; onSubmit: (payload: object) => Promise<void> }) {
  const [minutes, setMinutes] = useState('');
  const [good, setGood] = useState('');
  const [scrap, setScrap] = useState('0');
  const [notes, setNotes] = useState('');
  return <form className="space-y-2" onSubmit={event => { event.preventDefault(); void onSubmit({ status: 'done', actualMinutes: Number(minutes), notes, ...(final ? { goodQuantity: Number(good), scrapQuantity: Number(scrap) } : {}) }); }}>
    <label className="block text-xs">Фактическое время, мин<input className={field} type="number" min="0" step="0.001" required disabled={busy} value={minutes} onChange={event => setMinutes(event.target.value)} /></label>
    {final && <div className="grid gap-2 sm:grid-cols-2">
      <label className="text-xs">Годный выпуск, {order.uom}<input className={field} type="number" min="0" max={order.quantity} step="0.001" required disabled={busy} value={good} onChange={event => setGood(event.target.value)} /></label>
      <label className="text-xs">Брак, {order.uom}<input className={field} type="number" min="0" max={order.quantity} step="0.001" required disabled={busy} value={scrap} onChange={event => setScrap(event.target.value)} /></label>
    </div>}
    <label className="block text-xs">Примечание<input className={field} maxLength={2000} disabled={busy} value={notes} onChange={event => setNotes(event.target.value)} /></label>
    <p className="text-xs">{final ? `Годный выпуск + брак = ${order.quantity} ${order.uom}, включая уже проведённые частичные выпуски. ` : ''}Складской остаток меняется при проведении выпуска или закрытии партии. Исправления проведённого выпуска оформляются отдельно с причиной и историей.</p>
    <button disabled={busy} className="rounded-xl bg-emerald-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-40">Завершить операцию</button>
  </form>;
}
