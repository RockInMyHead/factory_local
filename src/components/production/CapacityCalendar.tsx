import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

type Center = { id?: number; name: string; shiftMinutes: number; shiftsPerDay: number; resourceCount: number; workingDays: number[] };
type Exception = { id: number; workCenterName: string; date: string; availableMinutes: number; reason: string };
type Props = { canEdit: boolean; requestJson: <T>(url: string, options?: RequestInit) => Promise<T>; onChanged: () => void };
const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const emptyCenter = (): Center => ({ name: '', shiftMinutes: 480, shiftsPerDay: 1, resourceCount: 1, workingDays: [1, 2, 3, 4, 5] });
const fieldClass = 'mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-950';

export function CapacityCalendar({ canEdit, requestJson, onChanged }: Props) {
  const [centers, setCenters] = useState<Center[]>([]);
  const [exceptions, setExceptions] = useState<Exception[]>([]);
  const [draft, setDraft] = useState<Center>(emptyCenter);
  const [exceptionDraft, setExceptionDraft] = useState({ workCenterName: '', date: '', availableMinutes: 0, reason: '' });
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void requestJson<{ centers: Center[]; exceptions: Exception[] }>('/api/production/capacity', { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) { setCenters(data.centers); setExceptions(data.exceptions); } })
      .catch((error) => { if (!controller.signal.aborted) toast.error(error instanceof Error ? error.message : 'Не удалось загрузить мощности'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [requestJson]);
  return (
    <section className="mt-6 rounded-[2rem] border border-slate-100 bg-white p-5 md:p-7" aria-label="Мощности и календарь">
      <h2 className="text-2xl font-black text-slate-950">Мощности и календарь</h2>
      <p className="mt-2 text-sm text-slate-600">Название рабочего центра должно совпадать с Routing. Мощность дня = минут в смене × смен × параллельных ресурсов. Выпущенные заказы занимают время до завершения или отмены.</p>
      <details className="mt-4">
        <summary className="cursor-pointer font-bold text-emerald-800">Настроить рабочие центры и календарь</summary>
        <div className="mt-4 grid gap-5 lg:grid-cols-2">
          <div className="space-y-3">
            {loading ? <p>Загрузка…</p> : !centers.length ? <p className="text-sm text-amber-700">Центры ещё не настроены. CRP не подтвердит мощность для неизвестного центра.</p> : centers.map((row) => (
              <button type="button" disabled={!canEdit} key={row.id} className="w-full rounded-2xl border border-slate-200 bg-slate-50 p-3 text-left" onClick={() => setDraft(structuredClone(row))}>
                <p className="font-bold text-slate-950">{row.name}</p>
                <p className="mt-1 text-sm text-slate-600">{row.shiftMinutes} мин × {row.shiftsPerDay} смен × {row.resourceCount} ресурсов · {row.workingDays.map((day) => weekdays[day - 1]).join(', ') || 'Нет рабочих дней'}</p>
              </button>
            ))}
          </div>
          {canEdit && <form className="grid gap-3 sm:grid-cols-2" onSubmit={async (event) => {
            event.preventDefault(); setBusy(true);
            try {
              const data = await requestJson<{ center: Center }>('/api/production/capacity/centers', { method: 'PUT', body: JSON.stringify(draft) });
              setCenters((current) => [...current.filter((row) => row.id !== data.center.id), data.center]);
              setDraft(data.center); onChanged(); toast.success('Рабочий центр сохранён. Пересчитайте CRP.');
            } catch (error) { toast.error(error instanceof Error ? error.message : 'Не удалось сохранить центр'); }
            finally { setBusy(false); }
          }}>
            <label className="text-sm font-bold text-slate-700 sm:col-span-2">Название центра (как в Routing)<input required className={fieldClass} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
            <label className="text-sm font-bold text-slate-700">Минут в смене<input required type="number" min="1" max="1440" className={fieldClass} value={draft.shiftMinutes} onChange={(event) => setDraft({ ...draft, shiftMinutes: Number(event.target.value) })} /></label>
            <label className="text-sm font-bold text-slate-700">Смен в день<input required type="number" min="1" step="1" className={fieldClass} value={draft.shiftsPerDay} onChange={(event) => setDraft({ ...draft, shiftsPerDay: Number(event.target.value) })} /></label>
            <label className="text-sm font-bold text-slate-700">Параллельных ресурсов<input required type="number" min="1" max="1000" step="1" className={fieldClass} value={draft.resourceCount} onChange={(event) => setDraft({ ...draft, resourceCount: Number(event.target.value) })} /></label>
            <fieldset className="sm:col-span-2"><legend className="text-sm font-bold text-slate-700">Рабочие дни</legend><div className="mt-2 flex flex-wrap gap-3">{weekdays.map((day, index) => <label key={day} className="flex items-center gap-1 text-sm text-slate-700"><input type="checkbox" checked={draft.workingDays.includes(index + 1)} onChange={(event) => setDraft({ ...draft, workingDays: event.target.checked ? [...draft.workingDays, index + 1] : draft.workingDays.filter((value) => value !== index + 1) })} />{day}</label>)}</div></fieldset>
            <Button disabled={busy || loading} type="submit" className="bg-emerald-700 text-white hover:bg-emerald-800">Сохранить центр</Button>
            <Button disabled={busy} type="button" variant="outline" className="bg-white text-slate-700 hover:bg-slate-50" onClick={() => setDraft(emptyCenter())}>Новый центр</Button>
            <p className="text-xs text-slate-500 sm:col-span-2">Сохранение обновляет центр с тем же названием. Другое название создаёт отдельный центр.</p>
          </form>}
        </div>
        <h3 className="mt-6 text-lg font-black text-slate-950">Исключения календаря</h3>
        <p className="mt-1 text-sm text-slate-600">Укажите суммарную доступную мощность центра на дату. 0 минут — выходной или полный простой. Исключение заменяет обычный график только на этот день.</p>
        {canEdit && <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={async (event) => {
          event.preventDefault(); setBusy(true);
          try {
            const data = await requestJson<{ exception: Exception }>('/api/production/capacity/exceptions', { method: 'PUT', body: JSON.stringify(exceptionDraft) });
            setExceptions((current) => [...current.filter((row) => row.id !== data.exception.id), data.exception]);
            onChanged(); toast.success('Календарь изменён. Пересчитайте CRP.');
          } catch (error) { toast.error(error instanceof Error ? error.message : 'Не удалось сохранить календарь'); }
          finally { setBusy(false); }
        }}>
          <label className="text-sm font-bold text-slate-700">Рабочий центр<select required className={fieldClass} value={exceptionDraft.workCenterName} onChange={(event) => setExceptionDraft({ ...exceptionDraft, workCenterName: event.target.value })}><option value="">Выберите центр</option>{centers.map((row) => <option key={row.id} value={row.name}>{row.name}</option>)}</select></label>
          <label className="text-sm font-bold text-slate-700">Дата исключения<input required type="date" className={fieldClass} value={exceptionDraft.date} onChange={(event) => setExceptionDraft({ ...exceptionDraft, date: event.target.value })} /></label>
          <label className="text-sm font-bold text-slate-700">Доступно минут на дату<input required type="number" min="0" className={fieldClass} value={exceptionDraft.availableMinutes} onChange={(event) => setExceptionDraft({ ...exceptionDraft, availableMinutes: Number(event.target.value) })} /></label>
          <label className="text-sm font-bold text-slate-700">Причина<input className={fieldClass} placeholder="Праздник, ремонт, дополнительная смена" value={exceptionDraft.reason} onChange={(event) => setExceptionDraft({ ...exceptionDraft, reason: event.target.value })} /></label>
          <Button disabled={busy || loading || !centers.length} className="bg-emerald-700 text-white hover:bg-emerald-800" type="submit">Сохранить исключение</Button>
        </form>}
        <div className="mt-3 space-y-2">{exceptions.map((row) => <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-slate-50 p-3"><p className="text-sm text-slate-700">{row.date} · {row.workCenterName} · {row.availableMinutes} мин · {row.reason || 'Исключение'}</p>{canEdit && <Button disabled={busy} type="button" variant="outline" className="border-rose-200 bg-white text-rose-700 hover:bg-rose-50" onClick={async () => {
          setBusy(true);
          try { await requestJson(`/api/production/capacity/exceptions/${row.id}`, { method: 'DELETE' }); setExceptions((current) => current.filter((other) => other.id !== row.id)); onChanged(); }
          catch (error) { toast.error(error instanceof Error ? error.message : 'Не удалось удалить исключение'); }
          finally { setBusy(false); }
        }}>Удалить исключение</Button>}</div>)}</div>
      </details>
    </section>
  );
}
