import { PlanCards } from '@/pages/Pricing';
import {
  QrCode,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { ResultsSection } from '@/components/home/ResultsSection';
import { EquipmentSection } from '@/components/home/EquipmentSection';
import { WarehousePreviewSection } from '@/components/home/WarehousePreviewSection';
import { ProposalRequestSection } from '@/components/home/ProposalRequestSection';
import { McpSection } from '@/components/home/McpSection';
import ecosystemVisual from '@/assets/home-ecosystem-visual.webp';
import ecosystemSmall from '@/assets/home-ecosystem-visual-480.webp';
import bitrixLogo from '@/assets/home-logo-bitrix24.png';
import oneCLogo from '@/assets/home-logo-1c.png';
import amoLogo from '@/assets/home-logo-amocrm.png';
import { SiteHeader, SiteFooter } from '@/components/home/SiteChrome';
import './Home.css';

const homeStructuredData = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': 'https://open-factory.ru/#organization',
      name: 'Open Factory',
      url: 'https://open-factory.ru/',
      logo: 'https://open-factory.ru/open-factory-logo.jpg',
    },
    {
      '@type': 'WebSite',
      '@id': 'https://open-factory.ru/#website',
      name: 'Open Factory',
      alternateName: 'OpenFactory',
      url: 'https://open-factory.ru/',
      publisher: { '@id': 'https://open-factory.ru/#organization' },
      inLanguage: 'ru-RU',
    },
  ],
};

function Home() {

  return (
    <main className="min-h-screen overflow-hidden bg-[#eef3f8] font-['Inter','SF_Pro_Display','Helvetica_Neue',Arial,sans-serif] text-[#07111f]">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(homeStructuredData).replace(/</g, '\\u003c') }} />
      <section className="home-hero" aria-labelledby="home-hero-title">
        <SiteHeader />

        <div className="home-hero__content">
          <h1 id="home-hero-title">Знайте всё<br /><span>о своем складе в 3D</span></h1>
          <div className="home-hero__bottom">
            <div className="home-hero__intro">
              <p>OpenFactory помогает контролировать остатки, перемещения, сотрудников и складские операции в одной системе — без хаоса, потерь и слепых зон.</p>
              <div className="home-hero__actions">
                <Link to="/demo">Запросить демо</Link>
                <a href="#product">Посмотреть как работает</a>
              </div>
            </div>
            <p className="home-hero__statement">ОТ ОСТАТКОВ ДО ДЕЙСТВИЙ<br /><span>КАЖДОГО СОТРУДНИКА</span></p>
          </div>
        </div>
      </section>

      <section id="product" className="home-ecosystem" aria-labelledby="home-ecosystem-title">
        <div className="home-ecosystem__visual">
          <img src={ecosystemVisual} srcSet={`${ecosystemSmall} 480w, ${ecosystemVisual} 864w`} sizes="(max-width: 850px) calc(100vw - 36px), 32vw" width={864} height={1140} loading="lazy" decoding="async" alt="3D-иллюстрация умного склада с коробками" />
        </div>
        <div className="home-ecosystem__content">
          <div className="home-ecosystem__description">
            <h2 id="home-ecosystem-title">OPEN FACTORY — единая экосистема<br />
              <span>управления вашим складом</span>
            </h2>
            <div className="home-ecosystem__copy">
              <span className="home-ecosystem__accent" aria-hidden="true" />
              <p>OpenFactory объединяет 1С, Битрикс24, amoCRM, QR-коды, адресное хранение и трекеры в одной системе.</p>
            </div>
          </div>
          <div className="home-ecosystem__integrations" aria-label="Интеграции и инструменты">
            <div className="home-ecosystem__integration home-ecosystem__integration--bitrix"><img src={bitrixLogo} alt="Битрикс24" width={398} height={280} loading="lazy" decoding="async" /></div>
            <div className="home-ecosystem__integration home-ecosystem__integration--one-c"><img src={oneCLogo} alt="1С" width={231} height={207} loading="lazy" decoding="async" /></div>
            <div className="home-ecosystem__integration home-ecosystem__integration--amo"><img src={amoLogo} alt="amoCRM" width={362} height={362} loading="lazy" decoding="async" /></div>
            <div className="home-ecosystem__integration home-ecosystem__integration--qr"><QrCode aria-label="QR-коды" size={56} strokeWidth={1.6} /></div>
          </div>
        </div>
      </section>

      <ResultsSection />
      <EquipmentSection />
      <WarehousePreviewSection />
      <McpSection />
      <section id="pricing" className="home-pricing" aria-labelledby="home-pricing-title">
        <p className="home-pricing__eyebrow">ВЫБЕРИТЕ СВОЙ ФОРМАТ</p>
        <h2 id="home-pricing-title">Тарифы <span>для вашего склада</span></h2>
        <PlanCards publicPage />
      </section>
      <ProposalRequestSection />

      <SiteFooter />
    </main>
  );
}

export default Home;
