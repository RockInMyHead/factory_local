import { WarehouseHeader } from '@/components/warehouse/WarehouseHeader';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import homeLogo from '@/assets/home-logo.jpg';
import './WorkspaceShell.css';

type WorkspaceShellProps = {
  tag: string;
  title: string;
  intro: string;
  size?: 'wide' | 'full';
  workspace?: boolean;
  children: ReactNode;
};

export function WorkspaceShell({ tag, title, intro, size = 'wide', workspace = false, children }: WorkspaceShellProps) {
  return (
    <div className={`workspace-shell${workspace ? ' workspace-shell--desk' : ''}`}>
      <WarehouseHeader />

      <main id="workspace-main" className={`workspace-shell__main workspace-shell__main--${size}`}>
        <section className="workspace-shell__hero" aria-labelledby="workspace-page-title">
          <div className="workspace-shell__hero-copy">
            <p className="workspace-shell__eyebrow">OPEN FACTORY / {tag}</p>
            <h1 id="workspace-page-title">{title}</h1>
            <p className="workspace-shell__intro">{intro}</p>
          </div>
        </section>
        <div className="workspace-shell__content">{children}</div>
      </main>

      {!workspace && <WorkspaceFooter />}
    </div>
  );
}

export function WorkspaceFooter() {
  return (
    <footer className="workspace-shell__footer">
      <Link to="/" className="workspace-shell__footer-brand">
        <img src={homeLogo} alt="" width={800} height={800} loading="lazy" decoding="async" />
        <span>OPEN FACTORY<small>Умный склад</small></span>
      </Link>
      <nav aria-label="Навигация по рабочим разделам">
        <Link to="/documents">Документы</Link>
        <Link to="/production">Производство</Link>
        <Link to="/app">Склад</Link>
      </nav>
      <span>© {new Date().getFullYear()} Open Factory</span>
    </footer>
  );
}
