import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from 'recharts';
import './HomeConversionCharts.css';

export type ConversionReport = {
  sources?: { name: string; sessions: number }[];
  funnel?: { home: number; demo: number; formStart: number; proposalSuccess: number };
  detailStartedAt?: string | null;
};
const colors = ['#397fc8', '#54b8c4', '#7164d7', '#e8ad53', '#90a9c5', '#bbcee3'];
const number = (value: number) => value.toLocaleString('ru-RU');
const percent = (value: number, total: number) => total ? `${(100 * value / total).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%` : '—';
export function HomeConversionCharts({ data }: { data: ConversionReport }) {
  const sources = data.sources || [];
  const funnel = data.funnel || { home: 0, demo: 0, formStart: 0, proposalSuccess: 0 };
  const total = sources.reduce((sum, source) => sum + source.sessions, 0);
  const stages = [{ label: 'Посещение главной', value: funnel.home }, { label: 'Начало заполнения', value: funnel.formStart }, { label: 'Заявка принята', value: funnel.proposalSuccess }];
  return <div className="home-conversions">
    <section className="home-conversions__panel" aria-labelledby="analytics-sources">
      <div className="home-conversions__heading"><div><span className="home-conversions__eyebrow">ОТКУДА ПРИХОДЯТ</span><h3 id="analytics-sources">Источники переходов</h3></div><span className="home-conversions__badge">{number(total)} визитов</span></div>
      {total > 0 ? <><div className="home-conversions__donut"><ResponsiveContainer width="100%" height={240}><PieChart><Pie data={sources} dataKey="sessions" nameKey="name" innerRadius={75} outerRadius={105} paddingAngle={3} stroke="none" isAnimationActive={false}>{sources.map((source, index) => <Cell key={source.name} fill={colors[index % colors.length]}/>)}</Pie><Tooltip formatter={(value: number) => [number(value), 'Визиты']}/></PieChart></ResponsiveContainer><div className="home-conversions__center"><strong>{number(total)}</strong><span>визитов</span></div></div><ul className="home-conversions__legend">{sources.map((source, index) => <li key={source.name}><i style={{ background: colors[index % colors.length] }}/><span>{source.name}</span><strong>{number(source.sessions)}</strong><small>{percent(source.sessions, total)}</small></li>)}</ul></> : <div className="home-conversions__empty">Источники появятся после новых посещений с согласием на аналитику. Старые просмотры остаются в общем отчёте.</div>}
    </section>
    <section className="home-conversions__panel" aria-labelledby="analytics-funnel">
      <div className="home-conversions__heading"><div><span className="home-conversions__eyebrow">ПУТЬ ДО ОБРАЩЕНИЯ</span><h3 id="analytics-funnel">Воронка заявок</h3></div><span className="home-conversions__badge">{percent(funnel.proposalSuccess, funnel.home)} конверсия</span></div>
      {funnel.home > 0 ? <><ol className="home-conversions__funnel">{stages.map((stage, index) => <li key={stage.label}><div className="home-conversions__stage"><span><b>0{index + 1}</b>{stage.label}</span><strong>{number(stage.value)}</strong></div><div className="home-conversions__track"><div style={{ width: `${100 * stage.value / funnel.home}%`, background: colors[index] }}/></div><small>{index === 0 ? 'Все учтённые визиты главной' : `${percent(stage.value, stages[index - 1].value)} от предыдущего этапа · ${percent(stage.value, funnel.home)} от посещений`}</small></li>)}</ol><div className="home-conversions__demo"><span>Отдельная ветка · Открыли демо<strong>{number(funnel.demo)}</strong></span><span className="home-conversions__demo-rate">{percent(funnel.demo, funnel.home)}<small>от визитов главной</small></span></div></> : <div className="home-conversions__empty">Пока нет новых визитов для построения воронки. Нули не заменяют отсутствующую историю.</div>}
      <p className="home-conversions__footnote">Один этап учитывается один раз за визит. Демо не обязательно для отправки заявки. Успех — положительный ответ сервера формы; блокировщики могут мешать учёту.</p>
    </section>
  </div>;
}
