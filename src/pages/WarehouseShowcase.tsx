import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowUpRight, Box, Check, ChevronDown, Clock3, Crosshair, Layers3, MapPin, Maximize2, Minus, Navigation, Package, Pause, Play, Plus, RotateCcw, Search, Truck, Warehouse, X } from 'lucide-react';
import { ShowcaseScene } from '@/components/showcase/ShowcaseScene';
import { SHOWCASE_ACTORS } from '@/components/showcase/showcaseSimulation';
import './WarehouseShowcase.css';

const steps = ['Заказ создан', 'Подготовка', 'Погрузка', 'В пути', 'Доставлено'];

export default function WarehouseShowcase() {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [running, setRunning] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [roofVisible, setRoofVisible] = useState(true);
  const [routesVisible, setRoutesVisible] = useState(true);
  const [labelsVisible, setLabelsVisible] = useState(true);
  const [follow, setFollow] = useState(false);
  const [ready, setReady] = useState(false);
  const [query, setQuery] = useState('');
  const [overviewRequest, setOverviewRequest] = useState(0);
  const [zoomRequest, setZoomRequest] = useState({ value: 0, serial: 0 });
  const [seconds, setSeconds] = useState(0);
  const viewport = useRef<HTMLDivElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  useEffect(() => { if (sidebar.current) sidebar.current.scrollTop = 0; }, [selectedId, overviewRequest]);
  const runningRef = useRef(running);
  useEffect(() => { runningRef.current = running; }, [running]);
  useEffect(() => {
    let previous = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      if (runningRef.current && !document.hidden) setSeconds((value) => value + Math.min((now - previous) / 1000, 0.6));
      previous = now;
    }, 500);
    return () => window.clearInterval(timer);
  }, []);
  const onReady = useCallback(() => setReady(true), []);
  const onNavigate = useCallback(() => setFollow(false), []);
  const selectActor = useCallback((id: string) => {
    setSelectedId(id);
    setFollow(false);
    setOverviewRequest((value) => value + 1);
    if (SHOWCASE_ACTORS.find((actor) => actor.id === id)?.kind === 'forklift') setRoofVisible(false);
  }, []);
  const overview = useCallback(() => { setSelectedId(null); setFollow(false); setOverviewRequest((value) => value + 1); }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') overview();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [overview]);
  const selected = SHOWCASE_ACTORS.find((actor) => actor.id === selectedId);
  const actors = SHOWCASE_ACTORS.filter((actor) => `${actor.name} ${actor.task} ${actor.shipment}`.toLowerCase().includes(query.toLowerCase()));
  const progress = Math.floor(seconds / 12) % steps.length;
  const zoom = (value: number) => setZoomRequest((current) => ({ value, serial: current.serial + 1 }));

  return <div className="showcase-page" ref={viewport}>
    <header className="showcase-header">
      <Link to="/" className="showcase-brand"><span><Warehouse size={23} /></span><div>OPEN FACTORY<small>Обзор склада</small></div></Link>
      <div className="showcase-site"><Warehouse size={17} /><div>Склад Северный<small>3 дока · демонстрационная территория</small></div><ChevronDown size={14} /></div>
      <label className="showcase-search"><Search size={17} /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Найти технику или поставку" aria-label="Найти технику или поставку" /></label>
      <span className="showcase-demo"><i />Демо</span>
      <Link className="showcase-back" to="/app"><ArrowLeft size={16} /><span>Мой склад</span></Link>
    </header>

    <main className="showcase-main">
      <div className="showcase-canvas" aria-label="Интерактивная 3D-карта демонстрационного склада">
        <ShowcaseScene selectedId={selectedId} running={running} roofVisible={roofVisible} routesVisible={routesVisible} labelsVisible={labelsVisible} follow={follow} overviewRequest={overviewRequest} zoomRequest={zoomRequest} onSelect={selectActor} onReady={onReady} onNavigate={onNavigate} />
      </div>
      {!ready && <div className="showcase-loading"><Warehouse size={28} />Готовим обзор склада…</div>}

      <div className="showcase-metrics">
        <div><span className="showcase-stat-icon"><Package size={19} /></span><p>Поставки на карте<strong>3<small>демо-сценария</small></strong></p></div>
        <div><span className="showcase-stat-icon"><Truck size={19} /></span><p>Техника на территории<strong>4<small>2 ТС · 2 погрузчика</small></strong></p></div>
        <div className="showcase-metric-last"><span className="showcase-stat-icon"><Box size={19} /></span><p>Доки склада<strong>3<small>приёмка и отгрузка</small></strong></p></div>
      </div>

      <div className="showcase-tools" role="group" aria-label="Управление картой">
        <button title="Приблизить" aria-label="Приблизить" onClick={() => zoom(1)}><Plus size={19} /></button>
        <button title="Отдалить" aria-label="Отдалить" onClick={() => zoom(-1)}><Minus size={19} /></button>
        <span />
        <button title="Общий обзор" aria-label="Общий обзор" onClick={overview}><RotateCcw size={18} /></button>
        <button title="Показать стеллажи" aria-label="Показать стеллажи" aria-pressed={!roofVisible} className={!roofVisible ? 'is-active' : ''} onClick={() => setRoofVisible((value) => !value)}><Layers3 size={18} /></button>
        <button title="На весь экран" aria-label="На весь экран" onClick={async () => { if (document.fullscreenElement) await document.exitFullscreen(); else await viewport.current?.requestFullscreen(); }}><Maximize2 size={17} /></button>
      </div>

      <aside className="showcase-sidebar" ref={sidebar}>
        {selected && <section className="showcase-card showcase-detail" key={selected.id}>
          <div className="showcase-card-heading"><span className="showcase-avatar">{selected.kind === 'truck' ? <Truck size={22} /> : <Package size={22} />}</span><div><small>{selected.kind === 'truck' ? 'Транспорт' : 'Погрузчик'}</small><h1>{selected.name}</h1></div><button aria-label="Закрыть карточку" onClick={overview}><X size={17} /></button></div>
          <div className="showcase-status"><span />{running ? 'Выполняет задачу' : 'Сценарий приостановлен'}</div>
          <h2>{selected.task}</h2>
          <dl><div><dt>Поставка</dt><dd>{selected.shipment}</dd></div><div><dt>Груз</dt><dd>{selected.cargo}</dd></div><div><dt>Локация</dt><dd>Склад Северный</dd></div><div><dt>Данные</dt><dd>Демонстрационные</dd></div></dl>
          <button className={`showcase-follow ${follow ? 'is-active' : ''}`} aria-pressed={follow} onClick={() => setFollow((value) => !value)}><Crosshair size={16} />{follow ? 'Следуем за объектом' : 'Следить за объектом'}</button>
        </section>}

        <section className="showcase-card showcase-fleet">
          <div className="showcase-fleet-heading"><h2>Техника на карте</h2><span>{actors.length}</span></div>
          <div className="showcase-fleet-list">
            {actors.map((actor) => <button key={actor.id} className={`showcase-fleet-row ${actor.id === selectedId ? 'is-selected' : ''}`} onClick={() => selectActor(actor.id)}><span className="showcase-fleet-icon">{actor.kind === 'truck' ? <Truck size={18} /> : <Package size={18} />}</span><span><strong>{actor.name}</strong><small>{actor.task}</small></span><ArrowUpRight size={15} /></button>)}
            {actors.length === 0 && <p className="showcase-empty">Ничего не найдено</p>}
          </div>
          <div className="showcase-layer-options"><label><input type="checkbox" checked={labelsVisible} onChange={(event) => setLabelsVisible(event.target.checked)} />Метки объектов</label><label><input type="checkbox" checked={routesVisible} onChange={(event) => setRoutesVisible(event.target.checked)} />Маршрут</label></div>
        </section>
      </aside>

      {!selected && <div className="showcase-intro"><span><Navigation size={19} /></span><div><strong>Весь склад — в одном обзоре</strong><p>Выберите погрузчик или машину, чтобы увидеть маршрут и задачу.</p></div></div>}

      <section className="showcase-timeline showcase-card" aria-label="Этапы демонстрационной поставки">
        <div className="showcase-timeline-header"><span><Navigation size={15} />{selected ? `Поставка ${selected.shipment}` : 'Демонстрация перемещений'}</span><button aria-label={running ? 'Приостановить анимацию' : 'Продолжить анимацию'} onClick={() => setRunning((value) => !value)}>{running ? <Pause size={14} /> : <Play size={14} />}{running ? 'Пауза' : 'Продолжить'}</button></div>
        {selected ? <div className="showcase-steps">{steps.map((step, index) => <div key={step} className={index <= progress ? 'is-complete' : ''}><span>{index < progress ? <Check size={12} /> : index === progress ? <span className="showcase-step-dot" /> : index + 1}</span><small>{step}</small></div>)}</div> : <p className="showcase-navigation-note"><MapPin size={15} />Перетаскивание — панорама · правая кнопка — поворот · колесо — масштаб</p>}
        <div className="showcase-demo-note"><Clock3 size={12} />{running ? 'Анимация демонстрационных данных' : 'Анимация на паузе'}</div>
      </section>
    </main>
  </div>;
}
