import { ArrowUpRight } from 'lucide-react';
import './ResultsSection.css';
import searchImage from '@/assets/home-feature-search.webp';
import phoneImage from '@/assets/home-feature-phone.webp';
import labelsImage from '@/assets/home-feature-labels.webp';
import storageImage from '@/assets/home-feature-storage.webp';

const facts = [
  { title: 'Поиск на карте', text: 'Найдите товар по названию и сразу увидите его место на 3D-карте.', image: searchImage, alt: 'Стеллаж с выделенным местом хранения товара' },
  { title: 'Склад в телефоне', text: 'Сканируйте QR и находите товары с телефона — без отдельного ТСД.', image: phoneImage, alt: 'Телефон со сканером QR рядом с коробками' },
  { title: 'QR-этикетки', text: 'Печатайте из браузера или скачивайте этикетки в PDF и PNG.', image: labelsImage, alt: 'Принтер этикеток и коробка с QR-маркировкой' },
  { title: 'У каждого товара — адрес', text: 'Стеллаж, ярус, ячейка. Понятное место для каждой позиции.', image: storageImage, alt: 'Коробки в отдельных ячейках стеллажа' },
];

export function ResultsSection() {
  return (
    <section className="home-results" aria-labelledby="home-results-title">
      <header className="home-results__heading">
        <div>
          <p className="home-results__eyebrow">ВОЗМОЖНОСТИ OPEN FACTORY</p>
          <h2 id="home-results-title">Что вы получаете<br /><span>на своём складе</span></h2>
        </div>
        <p className="home-results__intro">Товары, адреса и поиск —<br />в одном рабочем пространстве.</p>
      </header>
      <div className="home-results__grid">
        {facts.map(({ title, text, image, alt }) => (
          <article className="home-results__card" key={title}>
            <img className="home-results__image" src={image} alt={alt} width={960} height={640} loading="lazy" decoding="async" />
            <div className="home-results__copy"><h3>{title}</h3><p className="home-results__description">{text}</p></div>
          </article>
        ))}
      </div>
      <aside className="home-results__integration" aria-label="Подключение 1С">
        <div><p className="home-results__eyebrow">СВЯЗЬ С ВАШИМ УЧЁТОМ</p><h3>Интеграция с 1С</h3><p>Читаем номенклатуру и остатки из 1С. Двусторонний обмен в разработке.</p></div>
        <div className="home-results__offer"><p>От 30 000 ₽/мес.</p><span>Стоимость месячного пилота засчитывается в подписку.</span><a href="/pricing">Посмотреть тарифы <ArrowUpRight size={18} aria-hidden="true" /></a></div>
      </aside>
    </section>
  );
}
