import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Box, Expand, Minus, Plus, UserRound, Warehouse } from 'lucide-react';
import warehouseImage from '@/assets/home-warehouse-map.webp';
import warehouseSmall from '@/assets/home-warehouse-map-800.webp';
import './WarehousePreviewSection.css';

const metrics = [
  { value: '12', label: 'сотрудники', icon: UserRound, tone: 'orange' },
  { value: '3', label: 'палеты', icon: Warehouse, tone: 'green' },
  { value: '56', label: 'объекты', icon: Box, tone: 'cyan' },
  { value: '2', label: 'зоны', icon: Expand, tone: 'slate' },
] as const;

const layers = [
  { label: 'Сотрудники', color: '#477dd0' },
  { label: 'Зоны', color: '#78b87b' },
  { label: 'Стеллажи', color: '#94a4bd' },
  { label: 'Техника', color: '#cf9b5d' },
  { label: 'Объекты', color: '#56afce' },
  { label: 'Палеты', color: '#9a83c7' },
];

const markers = [
  { layer: 'Сотрудники', left: '30%', top: '52%' },
  { layer: 'Сотрудники', left: '77%', top: '47%' },
  { layer: 'Зоны', left: '18%', top: '29%' },
  { layer: 'Стеллажи', left: '47%', top: '40%' },
  { layer: 'Техника', left: '67%', top: '65%' },
  { layer: 'Объекты', left: '58%', top: '33%' },
  { layer: 'Палеты', left: '34%', top: '70%' },
];

export function WarehousePreviewSection() {
  const [zoom, setZoom] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const [visibleLayers, setVisibleLayers] = useState(() => new Set(layers.map((layer) => layer.label)));

  const changeZoom = (delta: number) => setZoom((current) => Math.min(1.7, Math.max(1, +(current + delta).toFixed(2))));
  const toggleLayer = (label: string) => setVisibleLayers((current) => {
    const next = new Set(current);
    if (next.has(label)) next.delete(label);
    else next.add(label);
    return next;
  });

  return (
    <section className="home-warehouse-preview" aria-labelledby="home-warehouse-preview-title">
      <h2 id="home-warehouse-preview-title">Посмотрите, как система<br /><span>работает на реальном складе</span></h2>
      <div className="home-warehouse-preview__layout">
        <div className={`home-warehouse-preview__visual${expanded ? ' home-warehouse-preview__visual--expanded' : ''}`}>
          <div className="home-warehouse-preview__image-wrap">
            <img src={warehouseImage} srcSet={`${warehouseSmall} 800w, ${warehouseImage} 1610w`} sizes={expanded ? '100vw' : '(max-width: 900px) calc(100vw - 36px), 70vw'} width={1610} height={977} decoding="async" alt="Вид сверху на склад с рядами стеллажей, палетами и погрузчиками" loading="lazy" style={{ transform: `scale(${zoom})` }} />
            {markers.filter((marker) => visibleLayers.has(marker.layer)).map((marker, index) => (
              <span
                className="home-warehouse-preview__marker"
                key={`${marker.layer}-${index}`}
                title={marker.layer}
                style={{ left: marker.left, top: marker.top, background: layers.find((layer) => layer.label === marker.layer)?.color }}
              />
            ))}
          </div>
          <div className="home-warehouse-preview__zoom" aria-label="Масштаб карты">
            <button type="button" onClick={() => changeZoom(.15)} aria-label="Приблизить карту"><Plus size={18} /></button>
            <button type="button" onClick={() => changeZoom(-.15)} aria-label="Отдалить карту" disabled={zoom <= 1}><Minus size={18} /></button>
          </div>
          <button className="home-warehouse-preview__expand" type="button" onClick={() => setExpanded((value) => !value)} aria-label={expanded ? 'Свернуть карту' : 'Развернуть карту'}><Expand size={19} /></button>
        </div>

        <aside className="home-warehouse-preview__sidebar" aria-label="Обзор склада">
          <div className="home-warehouse-preview__metrics">
            {metrics.map(({ value, label, icon: Icon, tone }) => (
              <div className="home-warehouse-preview__metric" key={label}>
                <strong>{value}</strong><span>{label}</span><Icon className={`home-warehouse-preview__metric-icon home-warehouse-preview__metric-icon--${tone}`} size={23} strokeWidth={1.8} aria-hidden="true" />
                <i className={`home-warehouse-preview__metric-dot home-warehouse-preview__metric-dot--${tone}`} aria-hidden="true" />
              </div>
            ))}
          </div>
          <div className="home-warehouse-preview__map-options">
            <p className="home-warehouse-preview__online"><span aria-hidden="true" />Онлайн карта склада №23</p>
            <div className="home-warehouse-preview__layers">
              {layers.map(({ label, color }) => (
                <label key={label}>
                  <input type="checkbox" checked={visibleLayers.has(label)} onChange={() => toggleLayer(label)} style={{ accentColor: color }} />
                  {label}
                </label>
              ))}
            </div>
            <Link className="home-warehouse-preview__action" to="/app">Перейти к данным для вашего склада</Link>
          </div>
        </aside>
      </div>
    </section>
  );
}
