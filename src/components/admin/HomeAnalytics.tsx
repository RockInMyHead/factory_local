import { useEffect, useState } from 'react';
import { AreaChart, Area, CartesianGrid, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { HomeConversionCharts, type ConversionReport } from './HomeConversionCharts';

type Activity = { registrations?: number; actions?: number };
type Report = Activity & ConversionReport & { days: ({ date: string; users: number; views: number } & Activity)[]; users: number; views: number; sampled: boolean; updatedAt: string; startedAt: string };
export function HomeAnalytics({ token }: { token: string | null }) {
  const [period, setPeriod] = useState(30);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setData(null); setError('');
    void fetch(`/api/admin/home-analytics?days=${period}`, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal })
      .then(async response => { const body = await response.json(); if (!response.ok) throw new Error(body.error || 'Не удалось загрузить отчёт'); return body as Report; })
      .then(setData).catch(reason => { if (!controller.signal.aborted) setError(reason.message || 'Ошибка загрузки'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [period, revision, token]);
  const formatDate = (date: string) => `${date.slice(8, 10)}.${date.slice(5, 7)}`;
  return <section aria-label="Посещаемость главной страницы">
    <div className="flex flex-wrap items-center justify-between gap-4"><div><h2 className="text-xl font-bold">Посещения и активность</h2><p className="admin-analytics__note">open-factory.ru · Собственная статистика · время Москвы</p></div><div className="flex items-center gap-3"><select aria-label="Период аналитики" className="rounded-lg border border-blue-200 bg-white p-3" value={period} onChange={event => setPeriod(Number(event.target.value))}>{[7, 30, 90].map(days => <option key={days} value={days}>Последние {days} дней</option>)}</select><button className="rounded-lg bg-blue-700 px-4 py-3 text-white" disabled={loading} onClick={() => setRevision(value => value + 1)}>Обновить отчёт</button></div></div>
    {loading && <p role="status" className="py-8">Загружаем посещаемость…</p>}
    {error && <div role="alert" className="my-5 rounded-xl border border-blue-200 bg-white p-6"><h3 className="font-bold">Статистика недоступна</h3><p className="mt-3">{error}</p></div>}
    {data && <><div className="admin-analytics__cards"><div className="admin-analytics__card"><span>Уникальные посетители за период</span><strong>{data.users.toLocaleString('ru-RU')}</strong></div><div className="admin-analytics__card"><span>Просмотры главной страницы</span><strong>{data.views.toLocaleString('ru-RU')}</strong></div>
      <div className="admin-analytics__card"><span>Регистрации за период</span><strong>{data.registrations?.toLocaleString('ru-RU') ?? '—'}</strong></div>
      <div className="admin-analytics__card"><span title="Учтённые операции с товарами и складом, поиск, QR и импорт">Действия за период</span><strong>{data.actions?.toLocaleString('ru-RU') ?? '—'}</strong></div>
    </div><div className="admin-analytics__chart rounded-xl"><h3 className="font-bold">Посещения и активность по дням</h3>{data.users === 0 && <p className="admin-analytics__note">За выбранный период Система не зарегистрировала посетителей главной.</p>}<div className="mt-6 h-80"><ResponsiveContainer width="100%" height="100%"><AreaChart data={data.days} margin={{ top: 10, right: 15, left: 0, bottom: 10 }}><defs><linearGradient id="homeAnalyticsFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#397fc8" stopOpacity={0.35}/><stop offset="100%" stopColor="#397fc8" stopOpacity={0.02}/></linearGradient></defs><CartesianGrid stroke="#dbe6f4" vertical={false}/><XAxis dataKey="date" tickFormatter={formatDate} minTickGap={30}/><YAxis allowDecimals={false}/><Tooltip labelFormatter={label => formatDate(String(label))}/><Legend/><Area type="monotone" dataKey="users" name="Посетители" stroke="#397fc8" strokeWidth={3} fill="url(#homeAnalyticsFill)" isAnimationActive={false}/><Area type="linear" dataKey="registrations" name="Регистрации" stroke="#087d60" strokeWidth={2} fill="none" strokeDasharray="5 3" isAnimationActive={false}/>
      <Area type="linear" dataKey="actions" name="Действия" stroke="#824bb0" strokeWidth={2} fill="none" isAnimationActive={false}/>
    </AreaChart></ResponsiveContainer></div><details className="mt-4"><summary className="cursor-pointer">Данные по дням</summary><table className="mt-3 w-full text-left"><thead><tr><th>Дата</th><th>Посетители</th><th>Просмотры</th><th>Регистрации</th><th>Действия</th></tr></thead><tbody>{data.days.map(day => <tr key={day.date}><td>{day.date}</td><td>{day.users}</td><td>{day.views}</td><td>{day.registrations ?? '—'}</td><td>{day.actions ?? '—'}</td></tr>)}</tbody></table></details></div></>}
    {data && <HomeConversionCharts data={data}/>}
  </section>;
}
