import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, ArrowDown, ArrowUp, Database, Filter, RefreshCw, Search, X } from 'lucide-react';
import { PageShell } from '@/components/editorial/PageShell';
import { useAuthStore } from '@/store/authStore';
import { useSearchParams } from 'react-router-dom';

type AuditEvent = {
  id: number;
  eventId: string;
  userId: number | null;
  userLogin: string;
  source: string;
  actionType: string;
  entityType: string;
  entityId: string;
  entityName: string;
  oneCId: string;
  quantityDelta: number | null;
  status: string;
  requestId: string;
  before: unknown;
  after: unknown;
  details: unknown;
  createdAt: string;
};

const ACTION_LABELS: Record<string, string> = {
  add: 'Добавление',
  update: 'Изменение',
  remove: 'Удаление',
  add_one: 'Добавлена единица',
  remove_one: 'Убрана единица',
  move: 'Перемещение',
  products_request: 'Запрос к 1С',
  products_response: 'Ответ 1С',
  configuration_update: 'Настройки 1С',
  state_save: 'Сохранение склада',
};

const ENTITY_LABELS: Record<string, string> = {
  item: 'Товар',
  box: 'Коробка',
  pallet: 'Палета',
  shelf: 'Стеллаж',
  floor_zone: 'Зона',
  room: 'Помещение',
  scene_object: '3D-объект',
  floor_plan: 'План пола',
  integration: 'Интеграция',
  warehouse: 'Склад',
};

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('ru-RU');
}

function prettyJson(value: unknown) {
  if (value === null || value === undefined || (typeof value === 'object' && Object.keys(value as object).length === 0)) return 'Нет данных';
  return JSON.stringify(value, null, 2);
}

function eventSnapshotLabel(event: AuditEvent, side: 'before' | 'after') {
  const value = side === 'before' ? event.before : event.after;
  if (value !== null && value !== undefined && !(typeof value === 'object' && Object.keys(value as object).length === 0)) {
    return prettyJson(value);
  }
  if (event.status === 'error' && event.actionType === 'state_save') {
    return side === 'after'
      ? 'Сохранение не выполнено — нового состояния склада нет.'
      : 'Для этой исторической ошибки снимок состояния не был записан.';
  }
  if (event.actionType === 'add' && side === 'before') return 'Объект создан — состояния «до» нет.';
  if (event.actionType === 'remove' && side === 'after') return 'Объект удалён — состояния «после» нет.';
  return 'Нет данных';
}

function errorMessage(event: AuditEvent) {
  if (event.status !== 'error') return '';
  if (typeof event.details === 'string') return event.details;
  if (event.details && typeof event.details === 'object') {
    const details = event.details as Record<string, unknown>;
    for (const key of ['error', 'message', 'reason']) {
      if (typeof details[key] === 'string' && details[key]) return details[key];
    }
  }
  return 'Операция завершилась с ошибкой. Откройте технические детали.';
}

export default function AuditLog() {
  const token = useAuthStore((state) => state.token);
  const [searchParams, setSearchParams] = useSearchParams();
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [source, setSource] = useState('');
  const [status, setStatus] = useState(searchParams.get('status') === 'error' ? 'error' : '');
  const [oneCId, setOneCId] = useState('');
  const [entityId, setEntityId] = useState('');
  const [selected, setSelected] = useState<AuditEvent | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError('');
    try {
      const query = new URLSearchParams({ limit: '500' });
      if (source) query.set('source', source);
      if (oneCId.trim()) query.set('oneCId', oneCId.trim());
      if (entityId.trim()) query.set('entityId', entityId.trim());
      const response = await fetch(`/api/director/audit-events?${query.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await response.json().catch(() => ({}))) as { events?: AuditEvent[]; error?: string };
      if (!response.ok) throw new Error(data.error || 'Не удалось загрузить журнал');
      setEvents(data.events || []);
      setSelected((current) => current && data.events?.some((event) => event.eventId === current.eventId) ? current : null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ошибка журнала аудита');
    } finally {
      setLoading(false);
    }
  }, [entityId, oneCId, source, token]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (status === 'error' && !selected) {
      setSelected(events.find((event) => event.status === 'error') || null);
    }
  }, [events, selected, status]);

  const summary = useMemo(() => ({
    total: events.length,
    warehouse: events.filter((event) => event.source !== '1c').length,
    oneC: events.filter((event) => event.source === '1c').length,
    errors: events.filter((event) => event.status === 'error').length,
  }), [events]);
  const visibleEvents = useMemo(
    () => status ? events.filter((event) => event.status === status) : events,
    [events, status],
  );

  const selectStatus = (nextStatus: string) => {
    setStatus(nextStatus);
    const nextParams = new URLSearchParams(searchParams);
    if (nextStatus) nextParams.set('status', nextStatus);
    else nextParams.delete('status');
    setSearchParams(nextParams, { replace: true });
    if (nextStatus === 'error') {
      setSelected(events.find((event) => event.status === 'error') || null);
    }
  };

  return (
    <PageShell
      tag="AUDIT TRAIL"
      title="Журнал аудита"
      intro="Полная история операций склада и обмена с 1С: кто, когда и что изменил."
      backTo="/employees"
      size="wide"
    >
      <div className="space-y-5">
        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            { label: 'Всего событий', value: summary.total, icon: Database, tone: 'text-slate-950' },
            { label: 'Склад', value: summary.warehouse, icon: Activity, tone: 'text-sky-700' },
            { label: '1С', value: summary.oneC, icon: RefreshCw, tone: 'text-violet-700' },
            { label: 'Ошибки', value: summary.errors, icon: AlertTriangle, tone: summary.errors ? 'text-rose-700' : 'text-emerald-700' },
          ].map(({ label, value, icon: Icon, tone }) => (
            <button
              key={label}
              type="button"
              onClick={() => label === 'Ошибки' ? selectStatus('error') : undefined}
              className={`rounded-3xl border bg-white/85 p-4 text-left shadow-[0_12px_30px_rgba(15,23,42,0.05)] ${
                label === 'Ошибки'
                  ? `transition hover:border-rose-300 hover:bg-rose-50/70 ${status === 'error' ? 'border-rose-300 ring-2 ring-rose-100' : 'border-white/70'}`
                  : 'cursor-default border-white/70'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">{label}</p>
                <Icon className={`h-4 w-4 ${tone}`} />
              </div>
              <p className={`mt-2 text-3xl font-black tracking-[-0.05em] ${tone}`}>{value}</p>
              {label === 'Ошибки' && value > 0 && <p className="mt-1 text-[10px] font-bold text-rose-600">Нажмите, чтобы посмотреть</p>}
            </button>
          ))}
        </section>

        <section className="rounded-[2rem] border border-white/70 bg-white/85 p-4 shadow-[0_18px_40px_rgba(15,23,42,0.06)] sm:p-5">
          <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.18em] text-slate-500">
            <Filter className="h-4 w-4 text-sky-600" />
            Фильтры
          </div>
          <div className="mt-4 grid gap-3 lg:grid-cols-[0.8fr_0.8fr_1fr_1fr_auto_auto]">
            <select
              value={source}
              onChange={(event) => setSource(event.target.value)}
              className="min-h-11 rounded-2xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-sky-500"
              aria-label="Источник"
            >
              <option value="">Все источники</option>
              <option value="warehouse">Склад</option>
              <option value="warehouse_mobile">Мобильный QR</option>
              <option value="warehouse_public_qr">Публичный QR</option>
              <option value="1c">1С</option>
            </select>
            <select
              value={status}
              onChange={(event) => selectStatus(event.target.value)}
              className="min-h-11 rounded-2xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-sky-500"
              aria-label="Статус"
            >
              <option value="">Все статусы</option>
              <option value="success">Успешные</option>
              <option value="error">Только ошибки</option>
            </select>
            <label className="relative">
              <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
              <input
                value={oneCId}
                onChange={(event) => setOneCId(event.target.value)}
                placeholder="ID товара из 1С"
                className="min-h-11 w-full rounded-2xl border border-slate-200 bg-white pl-10 pr-3 text-sm text-slate-800 outline-none focus:border-sky-500"
              />
            </label>
            <label className="relative">
              <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
              <input
                value={entityId}
                onChange={(event) => setEntityId(event.target.value)}
                placeholder="ID объекта склада"
                className="min-h-11 w-full rounded-2xl border border-slate-200 bg-white pl-10 pr-3 text-sm text-slate-800 outline-none focus:border-sky-500"
              />
            </label>
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl bg-slate-950 px-4 text-[10px] font-black uppercase tracking-[0.12em] text-white disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              Применить
            </button>
            <button
              type="button"
              onClick={() => {
                setSource('');
                selectStatus('');
                setOneCId('');
                setEntityId('');
              }}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 text-[10px] font-black uppercase tracking-[0.12em] text-slate-600"
            >
              <X className="h-4 w-4" />
              Сбросить
            </button>
          </div>
        </section>

        {error && <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}

        <section className="grid min-h-[32rem] gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(22rem,0.9fr)]">
          <div className="overflow-hidden rounded-[2rem] border border-white/70 bg-white/85 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <div className="border-b border-slate-100 px-5 py-4">
              <p className="text-sm font-black text-slate-950">{loading ? 'Загрузка…' : `${status === 'error' ? 'Ошибки' : 'События'} · ${visibleEvents.length}`}</p>
            </div>
            <div className="max-h-[44rem] overflow-y-auto p-3 sm:p-4">
              <div className="space-y-2">
                {visibleEvents.map((event) => (
                  <button
                    key={event.eventId}
                    type="button"
                    onClick={() => setSelected(event)}
                    className={`w-full rounded-2xl border p-4 text-left transition ${
                      selected?.eventId === event.eventId
                        ? 'border-sky-300 bg-sky-50 ring-2 ring-sky-100'
                        : 'border-slate-100 bg-slate-50/80 hover:border-sky-200'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${
                        event.status === 'error' ? 'bg-rose-500' : event.source === '1c' ? 'bg-violet-500' : 'bg-sky-500'
                      }`} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <p className="min-w-0 font-black text-slate-950">
                            {ACTION_LABELS[event.actionType] || event.actionType}
                            {event.entityName ? ` · ${event.entityName}` : ''}
                          </p>
                          <span className="shrink-0 text-[10px] text-slate-400">{formatDate(event.createdAt)}</span>
                        </div>
                        <p className="mt-1 truncate text-xs text-slate-500">
                          {event.userLogin || 'system'} · {event.source === '1c' ? '1С' : 'Склад'} · {ENTITY_LABELS[event.entityType] || event.entityType}
                        </p>
                        {event.status === 'error' && (
                          <p className="mt-2 line-clamp-2 rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold leading-5 text-rose-700">
                            {errorMessage(event)}
                          </p>
                        )}
                        <div className="mt-2 flex flex-wrap gap-2">
                          {event.oneCId && <span className="rounded-full bg-violet-50 px-2.5 py-1 font-mono text-[10px] text-violet-700">1С: {event.oneCId}</span>}
                          {event.quantityDelta !== null && event.quantityDelta !== 0 && (
                            <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-black ${
                              event.quantityDelta > 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                            }`}>
                              {event.quantityDelta > 0 ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}
                              {event.quantityDelta > 0 ? '+' : ''}{event.quantityDelta} ед.
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </button>
                ))}
                {!loading && visibleEvents.length === 0 && (
                  <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 py-10 text-center text-sm text-slate-500">
                    По выбранным фильтрам событий нет.
                  </div>
                )}
              </div>
            </div>
          </div>

          <aside className="rounded-[2rem] border border-white/70 bg-slate-950 p-5 text-white shadow-[0_24px_60px_rgba(15,23,42,0.16)] sm:p-6">
            {selected ? (
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-sky-300">Детали события</p>
                <h2 className="mt-2 text-2xl font-black tracking-[-0.04em]">
                  {ACTION_LABELS[selected.actionType] || selected.actionType}
                </h2>
                {selected.status === 'error' && (
                  <div className="mt-4 rounded-2xl border border-rose-400/20 bg-rose-400/10 px-4 py-3">
                    <p className="text-[9px] font-black uppercase tracking-[0.16em] text-rose-300">Причина ошибки</p>
                    <p className="mt-1 break-words text-sm font-semibold leading-6 text-rose-100">{errorMessage(selected)}</p>
                  </div>
                )}
                <dl className="mt-5 grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
                  {[
                    ['Время', formatDate(selected.createdAt)],
                    ['Пользователь', selected.userLogin || 'system'],
                    ['Источник', selected.source === '1c' ? '1С' : selected.source],
                    ['Объект', `${ENTITY_LABELS[selected.entityType] || selected.entityType} ${selected.entityName || selected.entityId}`],
                    ['ID 1С', selected.oneCId || '—'],
                    ['Статус', selected.status],
                  ].map(([label, value]) => (
                    <div key={label} className="rounded-2xl bg-white/[0.06] px-3 py-3">
                      <dt className="text-[9px] font-black uppercase tracking-[0.14em] text-slate-500">{label}</dt>
                      <dd className="mt-1 break-words font-bold text-slate-100">{value}</dd>
                    </div>
                  ))}
                </dl>
                <div className="mt-5 grid gap-3">
                  <details className="rounded-2xl bg-white/[0.06] p-4">
                    <summary className="cursor-pointer text-xs font-black uppercase tracking-[0.12em] text-sky-200">До изменения</summary>
                    <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap break-all text-[11px] leading-5 text-slate-300">{eventSnapshotLabel(selected, 'before')}</pre>
                  </details>
                  <details className="rounded-2xl bg-white/[0.06] p-4" open>
                    <summary className="cursor-pointer text-xs font-black uppercase tracking-[0.12em] text-sky-200">После изменения</summary>
                    <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap break-all text-[11px] leading-5 text-slate-300">{eventSnapshotLabel(selected, 'after')}</pre>
                  </details>
                  <details className="rounded-2xl bg-white/[0.06] p-4">
                    <summary className="cursor-pointer text-xs font-black uppercase tracking-[0.12em] text-sky-200">Технические детали</summary>
                    <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap break-all text-[11px] leading-5 text-slate-300">{prettyJson(selected.details)}</pre>
                  </details>
                </div>
              </div>
            ) : (
              <div className="flex min-h-[24rem] flex-col items-center justify-center text-center">
                <Database className="h-10 w-10 text-sky-300" />
                <h2 className="mt-4 text-xl font-black">Выберите событие</h2>
                <p className="mt-2 max-w-xs text-sm leading-6 text-slate-400">
                  Здесь появятся пользователь, объект, ID 1С и состояние данных до и после операции.
                </p>
              </div>
            )}
          </aside>
        </section>
      </div>
    </PageShell>
  );
}
