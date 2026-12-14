import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import homeLogo from '@/assets/home-logo.jpg';
import './LegalDocumentLayout.css';

type LegalDocumentLayoutProps = {
  navTag: string;
  title: string;
  updated?: string;
  children: ReactNode;
};

export function LegalDocumentLayout({ navTag, title, updated = 'март 2026', children }: LegalDocumentLayoutProps) {
  const { pathname } = useLocation();
  const documents = [
    { to: '/legal/terms', label: 'Пользовательское соглашение' },
    { to: '/legal/privacy', label: 'Политика конфиденциальности' },
    { to: '/legal/personal-data', label: 'Согласие на обработку персональных данных' },
    { to: '/cookies', label: 'Политика cookie' },
  ];

  return (
    <div className="legal-page">
      <header className="legal-page__header">
        <Link to="/" className="legal-page__brand" aria-label="Open Factory — на главную">
          <img src={homeLogo} alt="" />
          <span>OPEN FACTORY<strong>Умный склад</strong></span>
        </Link>
        <Link to="/" className="legal-page__back">← На главную</Link>
      </header>

      <main className="legal-page__main">
        <div className="legal-page__hero">
          <span className="legal-page__eyebrow">OPEN FACTORY / {navTag}</span>
          <h1>{title}</h1>
          <p>Последнее обновление: {updated}</p>
        </div>
        <div className="legal-page__layout">
          <aside className="legal-page__sidebar">
            <p>Документы</p>
            <nav aria-label="Юридические документы">
              {documents.map(({ to, label }) => (
                <Link key={to} to={to} aria-current={pathname === to ? 'page' : undefined}>
                  {label}
                </Link>
              ))}
            </nav>
          </aside>
          <article className="legal-page__article space-y-8 text-sm leading-relaxed text-slate-600">{children}</article>
        </div>
      </main>

      <footer className="legal-page__footer">
        <span>© {new Date().getFullYear()} Open Factory</span>
        <Link to="/">На главную ↗</Link>
      </footer>
    </div>
  );
}
