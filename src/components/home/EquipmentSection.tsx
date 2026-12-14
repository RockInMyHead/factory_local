import { Clock3, ListChecks, Radio, ScanLine, Weight, Wifi, Wrench } from 'lucide-react';
import stationImage from '@/assets/home-positioning-station.webp';
import trackerImage from '@/assets/home-wearable-tracker.webp';
import stationSmall from '@/assets/home-positioning-station-640.webp';
import trackerSmall from '@/assets/home-wearable-tracker-640.webp';
import './EquipmentSection.css';

const stationFeatures = [
  {
    icon: Wrench,
    title: 'Быстрый монтаж',
    text: 'Крепится как обычная камера видеонаблюдения. Установили, включили — работает.',
  },
  {
    icon: ListChecks,
    title: 'Порядок на складе',
    text: 'Помогает найти нужный груз или погрузчик за секунду, а не бегать по огромному помещению в поисках.',
  },
  {
    icon: Wifi,
    title: 'Радиус действия',
    text: '«Слышит» метки на вашем складе на расстоянии примерно 100–150 метров.',
  },
];

const trackerFeatures = [
  {
    icon: Clock3,
    title: 'Время работы',
    text: 'Одного заряда хватает на целую рабочую смену (8–12 часов).',
  },
  {
    icon: Weight,
    title: 'Вес и размер',
    text: 'Очень лёгкий — 70 граммов. Сотрудник быстро забывает о нём во время работы.',
  },
  {
    icon: Radio,
    title: 'Связь',
    text: 'Работает в паре со станциями на потолке. Данные передаются автоматически.',
  },
];

function FeatureList({ features }: { features: typeof stationFeatures }) {
  return (
    <div className="home-equipment__features">
      {features.map(({ icon: Icon, title, text }) => (
        <div className="home-equipment__feature" key={title}>
          <span className="home-equipment__icon"><Icon size={18} strokeWidth={1.8} aria-hidden="true" /></span>
          <h4>{title}</h4>
          <p>{text}</p>
        </div>
      ))}
    </div>
  );
}

export function EquipmentSection() {
  return (
    <section id="trackers" className="home-equipment" aria-labelledby="home-equipment-title">
      <h2 id="home-equipment-title">Высокоточные трекеры<br /><span>для траектории в режиме онлайн</span></h2>

      <div className="home-equipment__row">
        <div className="home-equipment__photo">
          <img src={stationImage} srcSet={`${stationSmall} 640w, ${stationImage} 1024w`} sizes="(max-width: 800px) calc(100vw - 36px), 36vw" width={1024} height={1024} decoding="async" alt="Базовая станция позиционирования на складском стеллаже" loading="lazy" />
        </div>
        <article className="home-equipment__card">
          <div className="home-equipment__station-head">
            <div>
              <h3>Базовая станция позиционирования</h3>
              <p className="home-equipment__intro">Устройство представляет собой стационарный приёмник (якорь), формирующий сеть радиопозиционирования на складе. Оно принимает сигналы от активных меток (тегов), закреплённых на технике или грузах, и передаёт данные об их местоположении на сервер.</p>
            </div>
            <div className="home-equipment__accuracy"><strong>20 см</strong><span>точность позиционирования на складе</span></div>
          </div>
          <FeatureList features={stationFeatures} />
        </article>
      </div>

      <div className="home-equipment__row home-equipment__row--tracker">
        <article className="home-equipment__card">
          <div>
            <h3>Носимый трекер сотрудника</h3>
            <p className="home-equipment__intro">Это компактное устройство размером с небольшую коробочку, которое сотрудник берёт в начале смены и крепит на пояс или карман. Простыми словами — это личный «маячок» работника.</p>
          </div>
          <FeatureList features={trackerFeatures} />
        </article>
        <div className="home-equipment__photo home-equipment__photo--tracker">
          <img src={trackerImage} srcSet={`${trackerSmall} 640w, ${trackerImage} 1024w`} sizes="(max-width: 800px) calc(100vw - 36px), 36vw" width={1024} height={1024} decoding="async" alt="Носимый трекер на рабочей одежде сотрудника" loading="lazy" />
          <span className="home-equipment__photo-marker" aria-hidden="true"><ScanLine size={22} /></span>
        </div>
      </div>
    </section>
  );
}
