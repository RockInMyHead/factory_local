import { localWarehouse } from '@/lib/localWarehouse';
import { BrandIcon } from '@/components/product/BrandIcon';
import { Link } from 'react-router-dom';
import { Send } from 'lucide-react';
import { useAuthStore } from '@/store/authStore';
import { CitySelector } from '@/components/home/CitySelector';
import homeLogo from '@/assets/home-logo.jpg';
import { OPEN_COOKIE_CONSENT_EVENT } from '@/lib/cookieConsent';
import '@/pages/Home.css';

export function SiteHeader() {
  const user = useAuthStore((state) => state.user);
  const appLink = user ? '/app' : '/login';
  return (
    <header className="home-hero__header">
      <Link to="/" className="home-hero__brand" aria-label="Open Factory — главная">
        <img src={homeLogo} alt="" width={800} height={800} decoding="async" />
        <span>OPEN FACTORY<br /><strong>Умный склад</strong></span>
      </Link>
      <nav className="home-hero__nav" aria-label="Главная навигация">
        <a href="/#product">Продукт</a>
        <a href="/#trackers">Трекеры</a>
        <a href="/#contacts">Контакты</a>
      </nav>
      <div className="home-hero__account">
        <CitySelector />
        {!user && <Link className="home-hero__login" to="/login">Войти</Link>}
        <Link className="home-hero__start" to={appLink}>{user ? <><BrandIcon name="warehouse" className="mr-1 inline-block rounded-sm bg-white align-middle" />Перейти в склад</> : 'Начать'}</Link>
      </div>
    </header>
  );
}

export function SiteFooter() {
  if (localWarehouse) return null;
  return (
    <footer id="contacts" className="home-footer">
      <div className="home-footer__main">
        <Link to="/" className="home-footer__brand" aria-label="Open Factory — главная">
          <img src={homeLogo} alt="" width={800} height={800} loading="lazy" decoding="async" />
          <span>OPEN FACTORY<small>Умный склад</small></span>
        </Link>
        <nav className="home-footer__legal" aria-label="Возможности склада">
          <h2>Возможности склада</h2>
          <Link to="/solutions/3d-warehouse-plan">План склада в 2D и 3D</Link>
          <Link to="/solutions/addressed-storage">Адресное хранение</Link>
          <Link to="/solutions/warehouse-product-search">Поиск товара на складе</Link>
          <Link to="/solutions/employee-tracking">Трекеры сотрудников на складе</Link>
          <Link to="/guides/addressed-storage-start">Как внедрить адресное хранение</Link>
        </nav>
        <nav className="home-footer__legal" aria-label="Практика склада">
          <h2>Практика склада</h2>
          <Link to="/guides/warehouse-plan">План и расстановка стеллажей</Link>
          <Link to="/guides/warehouse-labeling">Маркировка ячеек и палет</Link>
          <Link to="/guides/find-product-address-qr">Поиск товара по адресу и QR</Link>
          <Link to="/guides/warehouse-map-or-wms">Карта склада или WMS</Link>
          <Link to="/guides/pallet-accounting">Учёт палет на складе</Link>
          <Link to="/guides/warehouse-movement-log">Перемещение товаров</Link>
        </nav>
        <nav className="home-footer__legal" aria-label="Юридическая информация">
          <h2>Юридическая информация</h2>
          <Link to="/legal/terms">Пользовательское соглашение</Link>
          <Link to="/legal/privacy">Политика конфиденциальности</Link>
          <Link to="/legal/personal-data">Согласие на обработку персональных данных</Link>
          <Link to="/cookies">Политика использования файлов cookie</Link>
        </nav>
      </div>
      <div className="home-footer__bottom">
        <span>© {new Date().getFullYear()} Open Factory</span>
        <a className="home-footer__telegram" href="https://t.me/openfactory" target="_blank" rel="noopener noreferrer" aria-label="Telegram-канал Open Factory">
          <Send size={17} aria-hidden="true" /> <span>Telegram-канал · @openfactory</span>
        </a>
        <button type="button" onClick={() => window.dispatchEvent(new Event(OPEN_COOKIE_CONSENT_EVENT))}>Настройки cookie</button>
      </div>
    </footer>
  );
}
