import { useState } from 'react';
import { toast } from 'sonner';

export type Decision = { version: number; strategy: string; notes: string; actorLabel: string; createdAt: string;
  stockQuantity: number; productionQuantity: number; stale?: boolean };
type Plan = { planToken?: string; demand: { id?: number; status: string; uom: string };
  inventory: { shortageQuantity: number; fromStockQuantity: number };
  materialRequirements: Array<{ projectedShortageQuantity: number }>;
  decision?: Decision | null; decisionHistory?: Decision[] };
const labels: Record<string, string> = { stock: 'Покрыть готовым остатком', production: 'Остаток + производство дефицита', procurement: 'Сначала закупить материалы' };
export function FulfillmentDecision({ plan, canEdit, disabled = false, requestJson, onChanged }: {
  plan: Plan; canEdit: boolean; disabled?: boolean;
  requestJson: <T>(url: string, options?: RequestInit) => Promise<T>; onChanged: () => Promise<void>;
}) {
  const [strategy, setStrategy] = useState(plan.decision?.strategy || (plan.inventory.shortageQuantity ? 'production' : 'stock'));
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const decision = plan.decision;
  const strategyAllowed = strategy === 'stock' ? plan.inventory.shortageQuantity === 0
    : strategy === 'production' ? plan.inventory.shortageQuantity > 0
    : plan.materialRequirements.some(row => row.projectedShortageQuantity > 0);
  async function save() {
    setBusy(true);
    try {
      await requestJson(`/api/production/demands/${plan.demand.id}/fulfillment-decision`, {
        method: 'POST', body: JSON.stringify({ strategy, notes, version: decision?.version || 0, planToken: plan.planToken }),
      });
      await onChanged(); setNotes(''); toast.success('Решение диспетчера сохранено');
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Не удалось сохранить решение'); }
    finally { setBusy(false); }
  }
  return <section aria-label="Решение диспетчера" className="mt-4 space-y-3 rounded-2xl border border-blue-200 bg-blue-50 p-4 text-slate-950">
    <h4 className="font-bold">Решение диспетчера</h4>
    {decision ? <div className="space-y-1 text-sm">
      <p className="font-bold">{labels[decision.strategy]} · Версия {decision.version}</p>
      <p>Со склада: {decision.stockQuantity} {plan.demand.uom} · Произвести: {decision.productionQuantity} {plan.demand.uom}</p>
      <p className="text-xs">{decision.actorLabel || 'Пользователь'} · {new Date(decision.createdAt).toLocaleString('ru-RU')}</p>
      {decision.notes && <p className="whitespace-pre-wrap break-words text-xs">{decision.notes}</p>}
      {decision.stale && <p role="status" className="font-bold text-amber-900">Исходные данные изменились. Подтвердите решение заново перед созданием заказа.</p>}
    </div> : <p className="text-sm">Решение ещё не зафиксировано.</p>}
    <p className="text-xs">Подтверждение закрепляет готовый остаток резервом. Закупочные и производственные заказы создаются отдельно. Вариант закупки относится к материалам для производства.</p>
    {canEdit && !['done','cancelled'].includes(plan.demand.status) && <div className="space-y-3">
      <label className="block text-xs">Вариант обеспечения<select className="mt-1 w-full rounded-xl border border-slate-300 bg-white p-2 text-sm" disabled={busy || disabled} value={strategy} onChange={event => setStrategy(event.target.value)}>
        {Object.entries(labels).map(([value,label]) => <option key={value} value={value} disabled={value === 'stock' ? plan.inventory.shortageQuantity > 0 : value === 'production' ? plan.inventory.shortageQuantity <= 0 : !plan.materialRequirements.some(row => row.projectedShortageQuantity > 0)}>{label}</option>)}
      </select></label>
      <label className="block text-xs">Комментарий к решению<textarea className="mt-1 w-full rounded-xl border border-slate-300 bg-white p-2 text-sm" value={notes} disabled={busy || disabled} maxLength={2000} onChange={event => setNotes(event.target.value)} /></label>
      <button type="button" disabled={busy || disabled || !plan.planToken || !strategyAllowed} onClick={() => void save()} className="rounded-xl bg-blue-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-40">Подтвердить решение диспетчера</button>
      {disabled && <p className="text-xs">Сохраните изменения потребности и пересчитайте обеспечение перед подтверждением.</p>}
    </div>}
    {!!plan.decisionHistory?.length && <details><summary className="cursor-pointer text-sm font-bold">История решений</summary>
      <ul className="mt-2 space-y-2 text-xs">{plan.decisionHistory.map(row => <li key={row.version} className="break-words">
        #{row.version} · {labels[row.strategy]} · Со склада: {row.stockQuantity} · Произвести: {row.productionQuantity} · {row.actorLabel || 'Пользователь'} · {new Date(row.createdAt).toLocaleString('ru-RU')}
        {row.notes && <p className="whitespace-pre-wrap">{row.notes}</p>}
      </li>)}</ul><p className="mt-2 text-xs">Показаны последние 10 решений.</p>
    </details>}
  </section>;
}
