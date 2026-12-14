import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { toast } from 'sonner';

type PurchaseOrder = {
  id: number; demandId: number; mrpRunId: number; supplierName: string; expectedOn: string;
  status: 'draft' | 'ordered' | 'received' | 'cancelled';
  items: Array<{ id: number; materialName: string; quantity: number; uom: string; expectedReceiptId: number | null }>;
};
type Movement = { id: number; itemName: string; quantityDelta: number; movementType: string;
  quantityBefore: number; quantityAfter: number; createdAt: string; actorLabel: string; auditDeliveredAt?: string };
type RequestJson = <T>(url: string, options?: RequestInit) => Promise<T>;

export function ProductionProcurement({ requestJson, canEdit, mrpRunId, demandId }: {
  requestJson: RequestJson; canEdit: boolean; mrpRunId?: number; demandId?: number | 'new';
}) {
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [supplierName, setSupplierName] = useState('');
  const [expectedOn, setExpectedOn] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const [purchaseData, movementData] = await Promise.all([
        requestJson<{ orders: PurchaseOrder[] }>('/api/production/purchase-orders'),
        requestJson<{ movements: Movement[] }>('/api/production/stock-movements?limit=100'),
      ]);
      setOrders(purchaseData.orders || []);
      setMovements(movementData.movements || []);
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Не удалось загрузить закупки и движения'); }
  }, [requestJson]);
  useEffect(() => { void refresh(); }, [refresh]);
  async function createOrder(event: FormEvent) {
    event.preventDefault();
    if (!mrpRunId) return;
    setBusy(true);
    try {
      await requestJson(`/api/production/mrp-runs/${mrpRunId}/purchase-orders`, {
        method: 'POST', body: JSON.stringify({ supplierName, expectedOn }),
      });
      setSupplierName(''); setExpectedOn(''); await refresh();
      toast.success('Заказ поставщику создан');
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Не удалось создать закупку'); }
    finally { setBusy(false); }
  }
  async function changeStatus(order: PurchaseOrder, status: PurchaseOrder['status']) {
    const message = status === 'received' ? 'Принять все позиции и увеличить остатки на складе?'
      : status === 'cancelled' ? 'Отменить заказ поставщику?' : 'Отправить заказ поставщику и создать ожидаемые поставки?';
    if (!window.confirm(message)) return;
    setBusy(true);
    try {
      await requestJson(`/api/production/purchase-orders/${order.id}/status`, { method: 'PUT', body: JSON.stringify({ status }) });
      await refresh(); toast.success('Статус закупки обновлён');
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Не удалось изменить закупку'); }
    finally { setBusy(false); }
  }
  return <section className="mt-6 grid gap-5 lg:grid-cols-2">
    <div className="rounded-[2rem] border border-white/70 bg-white/85 p-5 shadow-sm">
      <h2 className="text-2xl font-black text-slate-950">Закупочные заказы</h2>
      <p className="mt-2 text-sm text-slate-500">Заказ создаётся из актуального MRP. После отправки позиции становятся ожидаемыми поставками этой потребности.</p>
      {canEdit && mrpRunId && demandId !== 'new' && <form onSubmit={createOrder} className="mt-4 grid gap-2 sm:grid-cols-[1fr_160px_auto]">
        <input aria-label="Поставщик" required value={supplierName} onChange={(event) => setSupplierName(event.target.value)} placeholder="Поставщик" className="rounded-xl border border-slate-200 px-3 py-2 text-sm" />
        <input aria-label="Дата поставки" required type="date" value={expectedOn} onChange={(event) => setExpectedOn(event.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm" />
        <button disabled={busy} className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">Создать</button>
      </form>}
      <div className="mt-4 space-y-3">{orders.length ? orders.map((order) => <div key={order.id} className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
        <div className="flex justify-between gap-3"><strong>#{order.id} · {order.supplierName}</strong><span className="text-xs font-bold text-blue-700">{order.status}</span></div>
        <p className="mt-1 text-xs text-slate-500">Поставка {order.expectedOn} · потребность #{order.demandId} · MRP #{order.mrpRunId}</p>
        <p className="mt-2 text-sm text-slate-700">{order.items.map((item) => `${item.materialName}: ${item.quantity} ${item.uom}`).join(' · ')}</p>
        {canEdit && <div className="mt-3 flex gap-2">{order.status === 'draft' && <button disabled={busy} onClick={() => void changeStatus(order, 'ordered')} className="rounded-xl bg-blue-600 px-3 py-2 text-xs font-bold text-white">Отправить</button>}
          {order.status === 'ordered' && <button disabled={busy} onClick={() => void changeStatus(order, 'received')} className="rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white">Принять</button>}
          {['draft', 'ordered'].includes(order.status) && <button disabled={busy} onClick={() => void changeStatus(order, 'cancelled')} className="rounded-xl bg-white px-3 py-2 text-xs font-bold text-rose-600">Отменить</button>}</div>}
      </div>) : <p className="text-sm text-slate-400">Заказов поставщикам пока нет.</p>}</div>
    </div>
    <div className="rounded-[2rem] border border-white/70 bg-white/85 p-5 shadow-sm">
      <div className="flex items-center justify-between gap-3"><h2 className="text-2xl font-black text-slate-950">Движения материалов</h2><button onClick={() => void refresh()} className="text-xs font-bold text-blue-700">Обновить</button></div>
      <p className="mt-2 text-sm text-slate-500">Выдача, возврат, приход материалов и выпуск продукции — с остатком до и после операции.</p>
      <div className="mt-4 max-h-[460px] space-y-2 overflow-auto">{movements.length ? movements.map((row) => <div key={row.id} className="rounded-2xl border border-slate-100 bg-slate-50 p-3">
        <div className="flex justify-between gap-3 text-sm font-bold"><span>{row.itemName}</span><span className={row.quantityDelta < 0 ? 'text-rose-600' : 'text-emerald-700'}>{row.quantityDelta > 0 ? '+' : ''}{row.quantityDelta}</span></div>
        <p className={`mt-1 text-xs ${row.auditDeliveredAt ? 'text-emerald-700' : 'text-amber-700'}`}>{row.auditDeliveredAt ? 'Передано в журнал WMS' : 'Ожидает передачи в журнал WMS'}</p>
        <p className="mt-1 text-xs text-slate-500">{row.movementType} · {row.quantityBefore} → {row.quantityAfter} · {new Date(row.createdAt).toLocaleString('ru-RU')}{row.actorLabel ? ` · ${row.actorLabel}` : ''}</p>
      </div>) : <p className="text-sm text-slate-400">Движений пока нет.</p>}</div>
    </div>
  </section>;
}
