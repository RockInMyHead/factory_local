import { localWarehouse } from '@/lib/localWarehouse';
import { useEffect, useRef, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useAuthStore } from '@/store/authStore';
import homeLogo from '@/assets/home-logo.jpg';
import { ArrowUpRight, LogOut } from 'lucide-react';
import './AdminLayout.css';

const allPages = [
  ['overview', 'Обзор'], ['warehouses', 'Склады'], ['companies', 'Создать компанию'],
  ['users', 'Пользователи'], ...(!localWarehouse ? [['product', 'Подписки'] as const] : []), ['proposal-requests', 'Заявки'], ['support', 'Поддержка'],
  ['ai', 'ИИ и OCR'], ['maintenance', 'Технические работы'], ['promo-codes', 'Промокоды'],
  ['bots', 'Боты'], ['activations', 'Активации'], ['system', 'Состояние сервера'],
  ['activity', 'Операции'], ['errors', 'Ошибки'], ['analytics', 'Аналитика'],
] as const;
export const adminPages = allPages.filter(([id]) => !localWarehouse || id !== 'promo-codes');

export function AdminSection({ pages, children }: { pages: string[]; children: ReactNode }) {
  const { section = 'overview' } = useParams();
  return pages.includes(section) ? <>{children}</> : null;
}

export function AdminLayout({ children, onLogout, page }: { children: ReactNode; onLogout?: () => void; page?: string }) {
  const { section: routeSection = 'overview' } = useParams();
  const section = page ?? routeSection;
  const location = useLocation();
  const navigate = useNavigate();
  const logout = useAuthStore(state => state.logout);
  const handleLogout = onLogout ?? (() => { logout(); navigate('/login', { replace: true }); });
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (location.hash === '#proposal-requests') navigate('/admin/proposal-requests', { replace: true });
    if (location.hash === '#support-messages') navigate('/admin/support', { replace: true });
    if (!location.hash && (location.pathname === '/admin' || location.pathname === '/admin/')) navigate('/admin/overview', { replace: true });
    if (section === 'settings') navigate('/admin/ai', { replace: true });
  }, [location.hash, location.pathname, section, navigate]);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [section]);
  const title = adminPages.find(([id]) => id === section)?.[1];
  return <>
    <main className="admin-site">
    <header className="admin-site__header"><Link to="/" className="admin-site__brand"><img src={homeLogo} alt=""/><span>OPEN FACTORY<small>Панель администратора</small></span></Link><div className="admin-site__header-actions"><Link to="/app">Открыть склад</Link><button type="button" onClick={handleLogout}><LogOut size={16} aria-hidden="true"/>Выйти</button></div></header>
    <div className="admin-site__layout"><aside><nav aria-label="Разделы админки">{adminPages.map(([id, label]) => <NavLink key={id} to={`/admin/${id}`}>{label}</NavLink>)}</nav></aside>
    <div className="admin-site__content"><p className="admin-site__eyebrow">УПРАВЛЕНИЕ / {title || 'НЕИЗВЕСТНЫЙ РАЗДЕЛ'}</p><h1 ref={heading} tabIndex={-1}>{title || 'Раздел не найден'}</h1>{title ? <>{children}{section === 'overview' && <div className="admin-site__shortcuts">{adminPages.filter(([id]) => id !== 'overview').map(([id, label]) => <Link key={id} to={`/admin/${id}`}><h2>{label}</h2><span>Открыть раздел <ArrowUpRight size={16} aria-hidden="true"/></span></Link>)}</div>}</> : <Link to="/admin/overview">Вернуться к обзору</Link>}</div></div>
    </main>
  </>;
}
