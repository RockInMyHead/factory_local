import { BrandIcon } from '@/components/product/BrandIcon';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, PackageSearch, RefreshCw, Search } from 'lucide-react';
import { PageShell } from '@/components/editorial/PageShell';
import { useAuthStore } from '@/store/authStore';

type Movement = {
  id: number;
  eventId: string;
  userLogin: string;
  type: 'receipt' | 'shipment' | 'transfer';
  itemId: string;
  itemName: string;
  oneCId: string;
  quantity: number;
  fromLocation: string;
  toLocation: string;
  createdAt: string;
};

const TYPE_META = {
  receipt: { label: 'Приход', icon: 'receiving' as const, className: 'bg-emerald-50 text-emerald-700' },
  shipment: { label: 'Расход', icon: 'shipping' as const, className: 'bg-rose-50 text-rose-700' },
  transfer: { label: 'Перемещение', icon: 'movements' as const, className: 'bg-sky-50 text-sky-700' },
};

function displayDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('ru-RU');
}

export default function WarehouseMovements() {
  const token = useAuthStore((state) => state.token);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [type, setType] = useState('');
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');

  const query = useCallback(() => {
    const params = new URLSearchParams({ limit: '5000' });
    if (type) params.set('type', type);
    if (search.trim()) params.set('search', search.trim());
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    return params;
  }, [from, search, to, type]);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError('');
    try {
      const response = await fetch(`/api/director/warehouse-movements?${query()}`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await response.json().catch(() => ({})) as { movements?: Movement[]; error?: string };
      if (!response.ok) throw new Error(data.error || 'Не удалось загрузить движения');
      setMovements(data.movements || []);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ошибка журнала движений');
    } finally {
      setLoading(false);
    }
  }, [query, token]);

  useEffect(() => { void load(); }, [load]);

  const totals = useMemo(() => ({
    receipt: movements.filter((row) => row.type === 'receipt').reduce((sum, row) => sum + row.quantity, 0),
    shipment: movements.filter((row) => row.type === 'shipment').reduce((sum, row) => sum + row.quantity, 0),
    transfer: movements.filter((row) => row.type === 'transfer').reduce((sum, row) => sum + row.quantity, 0),
  }), [movements]);

  const exportCsv = async () => {
    if (!token) return;
    setExporting(true);
    setError('');
    try {
      const response = await fetch(`/api/director/warehouse-movements.csv?${query()}`, { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) {
        const data = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(data.error || 'Не удалось подготовить CSV');
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `движения-склада-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ошибка выгрузки CSV');
    } finally {
      setExporting(false);
    }
  };

  return (
    <PageShell tag="WAREHOUSE FLOW" title="Движение товаров" intro="Подробная история прихода, расхода и внутренних перемещений по складу." backTo="/employees" size="wide">
      <div className="space-y-5">
        <section className="grid gap-3 sm:grid-cols-3">
          {(['receipt', 'shipment', 'transfer'] as const).map((key) => {
            const meta = TYPE_META[key];
            return <div key={key} className="rounded-3xl border border-white/70 bg-white/85 p-5 shadow-[0_12px_30px_rgba(15,23,42,0.05)]">
              <div className="flex items-center justify-between"><p className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400">{meta.label}</p><BrandIcon name={meta.icon} className="h-5 w-5 text-slate-400" /></div>
              <p className="mt-2 text-3xl font-black tracking-[-0.05em] text-slate-950">{totals[key].toLocaleString('ru-RU')} <span className="text-sm text-slate-400">шт.</span></p>
            </div>;
          })}
        </section>

        <section className="rounded-[2rem] border border-white/70 bg-white/85 p-4 shadow-[0_18px_40px_rgba(15,23,42,0.06)] sm:p-5">
          <div className="grid gap-3 lg:grid-cols-[0.8fr_1.4fr_0.8fr_0.8fr_auto_auto]">
            <select value={type} onChange={(event) => setType(event.target.value)} className="min-h-11 rounded-2xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-sky-500">
              <option value="">Все операции</option><option value="receipt">Приход</option><option value="shipment">Расход</option><option value="transfer">Перемещение</option>
            </select>
            <label className="relative"><Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-400" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Товар, ID 1С, сотрудник или место" className="min-h-11 w-full rounded-2xl border border-slate-200 bg-white pl-10 pr-3 text-sm outline-none focus:border-sky-500" /></label>
            <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} aria-label="Дата с" className="min-h-11 rounded-2xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-sky-500" />
            <input type="date" value={to} onChange={(event) => setTo(event.target.value)} aria-label="Дата по" className="min-h-11 rounded-2xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-sky-500" />
            <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl bg-slate-950 px-4 text-[10px] font-black uppercase tracking-[0.12em] text-white disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Применить</button>
            <button type="button" onClick={() => void exportCsv()} disabled={exporting || loading} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl bg-sky-500 px-4 text-[10px] font-black uppercase tracking-[0.12em] text-white disabled:opacity-50"><Download className="h-4 w-4" />{exporting ? 'Выгрузка…' : 'Скачать CSV'}</button>
          </div>
          <p className="mt-3 text-xs text-slate-500">В CSV попадут только записи, соответствующие выбранным фильтрам. Файл открывается в Excel с русскими заголовками.</p>
        </section>

        {error && <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}

        <section className="overflow-hidden rounded-[2rem] border border-white/70 bg-white/90 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] border-collapse text-left">
              <thead className="bg-slate-950 text-white"><tr>{['Дата и время', 'Операция', 'Товар', 'Количество', 'Откуда', 'Куда', 'Сотрудник'].map((label) => <th key={label} className="px-4 py-4 text-[10px] font-black uppercase tracking-[0.14em]">{label}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100">
                {movements.map((row) => { const meta = TYPE_META[row.type];  return <tr key={row.eventId} className="align-top transition hover:bg-sky-50/40">
                  <td className="whitespace-nowrap px-4 py-4 text-xs font-medium text-slate-500">{displayDate(row.createdAt)}</td>
                  <td className="px-4 py-4"><span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[10px] font-black uppercase ${meta.className}`}><BrandIcon name={meta.icon} className="h-3.5 w-3.5" />{meta.label}</span></td>
                  <td className="px-4 py-4"><p className="max-w-[16rem] font-bold text-slate-950">{row.itemName || 'Без названия'}</p><p className="mt-1 font-mono text-[10px] text-slate-400">Склад: {row.itemId}{row.oneCId ? ` · 1С: ${row.oneCId}` : ''}</p></td>
                  <td className="whitespace-nowrap px-4 py-4 text-lg font-black text-slate-950">{row.quantity.toLocaleString('ru-RU')} <span className="text-xs text-slate-400">шт.</span></td>
                  <td className="max-w-[19rem] px-4 py-4 text-xs leading-5 text-slate-600">{row.fromLocation}</td>
                  <td className="max-w-[19rem] px-4 py-4 text-xs font-semibold leading-5 text-slate-800">{row.toLocation}</td>
                  <td className="px-4 py-4 text-sm font-bold text-slate-700">{row.userLogin || 'system'}</td>
                </tr>; })}
              </tbody>
            </table>
          </div>
          {!loading && movements.length === 0 && <div className="flex flex-col items-center px-5 py-14 text-center"><PackageSearch className="h-10 w-10 text-slate-300" /><p className="mt-3 font-bold text-slate-700">Движений пока нет</p><p className="mt-1 text-sm text-slate-500">Новые операции начнут фиксироваться после обновления.</p></div>}
        </section>
      </div>
    </PageShell>
  );
}
