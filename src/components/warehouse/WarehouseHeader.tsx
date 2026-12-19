import { localWarehouse } from '@/lib/localWarehouse';
import { BrandIcon } from '@/components/product/BrandIcon';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, ChevronDown, Grid2X2, Box, ListTodo, LogOut } from 'lucide-react';
import homeLogo from '@/assets/home-logo.jpg';
import { canUser, companyHasFeature, useAuthStore } from '@/store/authStore';
import { useWarehouseStore } from '@/store/warehouseStore';
import { useTaskNotifications } from '@/hooks/useTaskNotifications';
import { ItemSearch } from './ItemSearch';
import { ScanQrModal } from './ScanQrModal';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import './WarehouseHeader.css';

type WarehouseHeaderProps = {
  /** Demo-only legacy controls; authenticated pages use the shared controls below. */
  children?: ReactNode;
  viewMode?: '2d' | '3d';
  onToggleView?: () => void;
  onCreateWarehouse?: () => void;
  onEmployees?: () => void;
  extraMenu?: ReactNode;
};

export function WarehouseHeader({ children, viewMode = '3d', onToggleView, onCreateWarehouse, onEmployees, extraMenu }: WarehouseHeaderProps) {
  const user = useAuthStore(state => state.user);
  const logout = useAuthStore(state => state.logout);
  const navigate = useNavigate();
  const rooms = useWarehouseStore(state => state.rooms);
  const activeRoomId = useWarehouseStore(state => state.activeRoomId);
  const setRoom = useWarehouseStore(state => state.setActiveWarehouseRoom);
  const [scanOpen, setScanOpen] = useState(false);
  const taskCount = useTaskNotifications(!children);
  const floorIndex = useWarehouseStore(state => state.activeFloorIndex);
  const setFloor = useWarehouseStore(state => state.setActiveFloorIndex);
  const room = rooms.find(row => row.id === activeRoomId);
  const title = room?.name || user?.companyName || 'Склад';
  const displayName = user?.displayName || user?.fullName || user?.login || 'Аккаунт';
  const links = [
    { to: '/tasks', label: 'Задачи', visible: true },
    { to: '/documents', icon: 'documents' as const, label: 'Документы', visible: true },
    { to: '/production', icon: 'production' as const, label: 'Производство', visible: canUser(user, 'view_production') },
    { to: '/employees', icon: 'employees' as const, label: 'Сотрудники', visible: canUser(user, 'manage_employees') },
    { to: '/employees/tree', label: 'Структура команды', visible: canUser(user, 'manage_employees') },
    { to: '/warehouse-tables', label: 'Таблицы склада', visible: user?.role !== 'employee' },
    { to: '/constructor', icon: 'printer' as const, label: 'Конструктор этикеток', visible: true },
    { to: '/virtual-warehouse', icon: 'printer' as const, label: 'Виртуальный склад', visible: import.meta.env.VITE_SCLAD_TSD === 'true' },
    { to: '/tsd', icon: 'integrations' as const, label: 'Подключение ТСД', visible: import.meta.env.VITE_SCLAD_TSD === 'true' },
    { to: '/monitoring', icon: 'tracking' as const, label: 'Мониторинг сотрудников', visible: true },
    { to: '/ai-connections', icon: 'integrations' as const, label: 'Подключения ИИ', visible: true },
    { to: '/audit', label: 'Аудит', visible: canUser(user, 'manage_employees') },
    { to: '/movements', icon: 'movements' as const, label: 'Движение товаров', visible: canUser(user, 'manage_employees') },
    { to: '/app/import', label: 'Импорт товаров', visible: user?.role !== 'employee' },
    {
      icon: 'integrations' as const,
      to: localWarehouse || companyHasFeature(user, 'oneCIntegration') ? '/app?onec=1' : '/app/pricing?request=1c',
      label: localWarehouse || companyHasFeature(user, 'oneCIntegration') ? 'Номенклатура 1С' : 'Подключить 1С',
      visible: user?.role !== 'employee' && (!localWarehouse || companyHasFeature(user, 'oneCIntegration')),
    },
    ...(!localWarehouse ? [{ to: '/app/pricing', label: 'Тарифы', visible: true }] : []),
  ].filter(link => link.visible);
  const menuLinks = links.map(link => <DropdownMenuItem key={link.to} asChild><Link to={link.to}>{link.icon && <BrandIcon name={link.icon} />}{link.label}</Link></DropdownMenuItem>);

  if (children) return <div className="warehouse-shell-dock system-header__dock">{children}</div>;

  return <>
    <header className="system-header" aria-label="Навигация склада">
      <div className="warehouse-shell-dock system-header__dock">
        <Link to="/" className="warehouse-shell-brand" aria-label="Умный склад — на главную">
          <img src={homeLogo} alt="" width={28} height={28} className="h-7 w-7 shrink-0 rounded-lg object-contain" />
          <span className="hidden whitespace-nowrap lg:inline">Умный склад</span>
        </Link>
        <div className="warehouse-shell-divider" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild><button type="button" className="warehouse-shell-crumb hidden lg:flex" title={title}><BrandIcon name="warehouse" /><span>Склады</span><span>/</span><strong>{title}</strong><ChevronDown size={14}/></button></DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="system-header__dropdown">
            {rooms.map(row => <DropdownMenuItem key={row.id} onSelect={() => { setRoom(row.id); navigate('/app'); }}>{row.name}</DropdownMenuItem>)}
            {room && room.floors > 1 && <><DropdownMenuSeparator/>{Array.from({ length: room.floors }, (_, index) => <DropdownMenuItem key={`floor-${index}`} aria-current={index === floorIndex ? 'true' : undefined} onSelect={() => { setFloor(index); navigate('/app'); }}>Этаж {index + 1}</DropdownMenuItem>)}</>}
            {canUser(user, 'edit_warehouse') && <><DropdownMenuSeparator/>{onCreateWarehouse && <DropdownMenuItem onSelect={onCreateWarehouse}>Создать склад</DropdownMenuItem>}<DropdownMenuItem onSelect={() => { navigate('/app'); window.setTimeout(() => window.dispatchEvent(new Event('product-rename-warehouse')), 100); }}>Переименовать склад</DropdownMenuItem></>}
            <DropdownMenuSeparator/><DropdownMenuItem asChild><Link to="/app">Открыть карту склада</Link></DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="system-header__search"><ItemSearch onPicked={() => navigate('/app')}/></div>
        <div className="header-nav-actions hidden shrink-0 items-center gap-1 md:flex">
          {canUser(user, 'edit_warehouse') && <button type="button" className="warehouse-shell-nav-button" onClick={() => onToggleView ? onToggleView() : navigate('/app?view=2d')}>{viewMode === '2d' ? <Box size={16}/> : <Grid2X2 size={16}/>} {viewMode === '2d' ? '3D план' : '2D план'}</button>}
          {companyHasFeature(user, 'scanner') && <button type="button" className="warehouse-shell-nav-button" aria-label="Сканировать QR" onClick={() => setScanOpen(true)}><BrandIcon name="scan-qr" /><span className="hidden xl:inline">Сканировать</span></button>}
          <DropdownMenu><DropdownMenuTrigger asChild><button type="button" className="warehouse-shell-nav-button" aria-label="Действия склада"><ListTodo size={16}/><span className="hidden xl:inline">Действия</span><ChevronDown className="hidden xl:block" size={14}/></button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="system-header__dropdown"><DropdownMenuItem asChild><Link to="/actions/receiving"><BrandIcon name="receiving" />Приёмка</Link></DropdownMenuItem><DropdownMenuItem asChild><Link to="/actions/inventory"><BrandIcon name="inventory" />Инвентаризация</Link></DropdownMenuItem></DropdownMenuContent>
          </DropdownMenu>
        </div>
        <button type="button" className="warehouse-shell-icon-button relative" onClick={() => navigate('/tasks')} aria-label="Уведомления"><Bell size={16}/>{taskCount > 0 && <span className="system-header__badge">{taskCount > 99 ? '99+' : taskCount}</span>}</button>
        {canUser(user, 'manage_employees') && <button type="button" className="warehouse-shell-action-button hidden 2xl:inline-flex" onClick={() => onEmployees ? onEmployees() : navigate('/employees')}><BrandIcon name="employees" />Сотрудники</button>}
        <DropdownMenu><DropdownMenuTrigger asChild><button type="button" className="warehouse-shell-action-button" aria-label="Все разделы склада">Ещё<ChevronDown size={14}/></button></DropdownMenuTrigger><DropdownMenuContent align="end" className="system-header__dropdown">{menuLinks}
          <DropdownMenuSeparator/>
          {rooms.map(row => <DropdownMenuItem key={`mobile-room-${row.id}`} onSelect={() => { setRoom(row.id); navigate('/app'); }}>Склад: {row.name}</DropdownMenuItem>)}
          {companyHasFeature(user, 'scanner') && <DropdownMenuItem onSelect={() => setScanOpen(true)}><BrandIcon name="scan-qr" />Сканировать QR</DropdownMenuItem>}
          {canUser(user, 'edit_warehouse') && <DropdownMenuItem onSelect={() => onToggleView ? onToggleView() : navigate('/app?view=2d')}>{viewMode === '2d' ? '3D план' : '2D план'}</DropdownMenuItem>}
          {extraMenu && <><DropdownMenuSeparator/>{extraMenu}</>}</DropdownMenuContent></DropdownMenu>
        <DropdownMenu><DropdownMenuTrigger asChild><button type="button" className="warehouse-shell-profile" aria-label="Меню аккаунта"><span className="warehouse-shell-avatar overflow-hidden">{user?.photoUrl ? <img src={user.photoUrl} alt="" className="h-full w-full object-cover"/> : displayName.slice(0, 1).toUpperCase()}</span><span className="hidden max-w-[7rem] truncate 2xl:block">{displayName}</span><ChevronDown size={14}/></button></DropdownMenuTrigger><DropdownMenuContent align="end" className="system-header__dropdown"><DropdownMenuItem asChild><Link to="/account"><BrandIcon name="settings" />Кабинет и настройки</Link></DropdownMenuItem>{user?.role === 'admin' && <DropdownMenuItem asChild><Link to="/admin">Админ</Link></DropdownMenuItem>}{menuLinks}<DropdownMenuSeparator/><DropdownMenuItem onSelect={() => { logout(); navigate('/login'); }}><LogOut size={15}/>Выйти</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
      </div>
    </header>
    {scanOpen && <ScanQrModal open={scanOpen} onOpenChange={setScanOpen}/>}
  </>;
}
