import { WarehouseHeader } from '@/components/warehouse/WarehouseHeader';
import { EmailConsent } from '@/components/product/EmailConsent';
import { ChangeEvent, FormEvent, PointerEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  CheckCircle2,
  ChevronDown,
  Ellipsis,
  Eye,
  EyeOff,
  Headphones,
  KeyRound,
  MessageCircle,
  Send,
  Upload,
  X,
} from 'lucide-react';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { useWarehouseStore } from '@/store/warehouseStore';
import homeLogo from '@/assets/home-logo.jpg';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import './Account.css';

const ROLE_LABEL_RU: Record<string, string> = {
  director: 'Директор',
  employee: 'Сотрудник',
  admin: 'Администратор',
};

const PERM_LABEL_RU: Record<string, string> = {
  view_warehouse: 'Просмотр склада',
  edit_warehouse: 'Редактирование склада',
  manage_company: 'Управление компанией',
  manage_users: 'Управление пользователями',
  manage_employees: 'Управление сотрудниками',
  actions: 'Действия склада',
  receiving: 'Приёмка',
  inventory: 'Инвентаризация',
  scanner: 'Сканирование',
};

const WORK_DAY_LABELS: Record<string, string> = {
  mon: 'Пн',
  tue: 'Вт',
  wed: 'Ср',
  thu: 'Чт',
  fri: 'Пт',
  sat: 'Сб',
  sun: 'Вс',
};

const MAX_PROFILE_PHOTO_BYTES = 10 * 1024 * 1024;

function displayRole(user: AuthUser | null) {
  return user?.warehouseRole || (user?.role ? ROLE_LABEL_RU[user.role] : '') || 'Роль не указана';
}

function formatPermissions(perms: string[] | undefined) {
  if (!perms?.length) return ['Права не указаны'];
  return perms.map((p) => PERM_LABEL_RU[p] || p);
}

function formatWorkDays(days?: string[]) {
  if (!days?.length) return 'дни не указаны';
  return days.map((day) => WORK_DAY_LABELS[day] || day).join(', ');
}

function formatSchedule(user: AuthUser | null) {
  if (!user?.workTimeFrom && !user?.workTimeTo) return 'время не указано';
  return `${user.workTimeFrom || '—'}–${user.workTimeTo || '—'}`;
}

function getInitials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('') || 'OF';
}

const editableInput =
  'h-12 w-full rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-900 outline-none placeholder:text-slate-400 focus:border-blue-500 focus:ring-4 focus:ring-blue-100';

type SupportMessage = {
  id: number;
  direction: 'user' | 'admin';
  message: string;
  createdAt: string;
};

const Account = () => {
  const user = useAuthStore((s) => s.user);
  const token = useAuthStore((s) => s.token);
  const logout = useAuthStore((s) => s.logout);
  const setUser = useAuthStore((s) => s.setUser);
  const resetWarehouse = useWarehouseStore((s) => s.resetWarehouse);
  const navigate = useNavigate();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [photoDraft, setPhotoDraft] = useState(user?.photoUrl || '');
  const [cropSource, setCropSource] = useState('');
  const [cropScale, setCropScale] = useState(1);
  const [cropOffset, setCropOffset] = useState({ x: 0, y: 0 });
  const [dragStart, setDragStart] = useState<{ pointerId: number; x: number; y: number; startX: number; startY: number } | null>(null);
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [supportMessages, setSupportMessages] = useState<SupportMessage[]>([]);
  const [supportDraft, setSupportDraft] = useState('');
  const [supportLoading, setSupportLoading] = useState(false);
  const [supportSending, setSupportSending] = useState(false);
  const cropFrameRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setPhotoDraft(user?.photoUrl || '');
  }, [user?.photoUrl]);

  const displayName = user?.displayName || user?.fullName || user?.login || 'Пользователь';
  const initials = useMemo(() => getInitials(displayName), [displayName]);
  const rating = user?.performanceRating;
  const ratingScore = Math.max(0, Math.min(100, Number(rating?.score || 0)));
  const permissions = formatPermissions(user?.permissions);
  const canEditStaffData = user?.role === 'director' || user?.role === 'admin' || user?.permissions?.includes('manage_users') || user?.permissions?.includes('manage_employees');
  const passwordRules = [
    { label: 'Не менее 8 символов', ok: newPassword.length >= 8 },
    { label: 'Есть заглавные буквы', ok: /[A-ZА-ЯЁ]/.test(newPassword) },
    { label: 'Есть строчные буквы', ok: /[a-zа-яё]/.test(newPassword) },
    { label: 'Есть цифры', ok: /\d/.test(newPassword) },
    { label: 'Есть специальные символы', ok: /[^A-Za-zА-Яа-яЁё0-9]/.test(newPassword) },
  ];

  const handleLogout = () => {
    resetWarehouse();
    logout();
    navigate('/login', { replace: true });
  };

  const handlePhotoFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = '';
    if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) {
      toast.error('Выберите PNG, JPG или WebP');
      return;
    }
    if (file.size > MAX_PROFILE_PHOTO_BYTES) {
      toast.error('Фото слишком большое. Максимум 10 МБ.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setCropSource(String(reader.result || ''));
      setCropScale(1);
      setCropOffset({ x: 0, y: 0 });
      setDragStart(null);
    };
    reader.onerror = () => toast.error('Не удалось прочитать фото');
    reader.readAsDataURL(file);
  };

  const handleCropPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragStart({
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      startX: cropOffset.x,
      startY: cropOffset.y,
    });
  };

  const handleCropPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragStart || dragStart.pointerId !== event.pointerId) return;
    setCropOffset({
      x: dragStart.startX + event.clientX - dragStart.x,
      y: dragStart.startY + event.clientY - dragStart.y,
    });
  };

  const handleCropPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (dragStart?.pointerId === event.pointerId) setDragStart(null);
  };

  const applyCrop = async () => {
    if (!cropSource) return;
    try {
      const image = new Image();
      image.onload = () => {
        const outputSize = 512;
        const previewSize = cropFrameRef.current?.clientWidth || 280;
        const canvas = document.createElement('canvas');
        canvas.width = outputSize;
        canvas.height = outputSize;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          toast.error('Не удалось подготовить фото');
          return;
        }
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(0, 0, outputSize, outputSize);
        const coverScale = Math.max(outputSize / image.width, outputSize / image.height) * cropScale;
        const offsetRatio = outputSize / previewSize;
        const drawWidth = image.width * coverScale;
        const drawHeight = image.height * coverScale;
        const dx = (outputSize - drawWidth) / 2 + cropOffset.x * offsetRatio;
        const dy = (outputSize - drawHeight) / 2 + cropOffset.y * offsetRatio;
        ctx.drawImage(image, dx, dy, drawWidth, drawHeight);
        setPhotoDraft(canvas.toDataURL('image/jpeg', 0.88));
        setCropSource('');
        setDragStart(null);
      };
      image.onerror = () => toast.error('Не удалось обрезать фото');
      image.src = cropSource;
    } catch {
      toast.error('Не удалось обрезать фото');
    }
  };

  const savePhoto = async () => {
    if (!token) {
      toast.error('Нужна сессия');
      return;
    }
    setProfileLoading(true);
    try {
      const res = await fetch('/api/auth/me', {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ photoUrl: photoDraft }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; user?: AuthUser };
      if (!res.ok || !data.user) throw new Error(data.error || 'Не удалось сохранить фото');
      setUser(data.user);
      toast.success('Фото профиля обновлено');
    } catch (error) {
      toast.error(String(error instanceof Error ? error.message : 'Ошибка'));
    } finally {
      setProfileLoading(false);
    }
  };

  const handlePasswordSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token) {
      toast.error('Нужна сессия');
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error('Пароли не совпадают');
      return;
    }
    if (passwordRules.some((rule) => !rule.ok)) {
      toast.error('Пароль пока не подходит под требования');
      return;
    }
    setPasswordLoading(true);
    try {
      const res = await fetch('/api/auth/me', {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; user?: AuthUser };
      if (!res.ok) throw new Error(data.error || 'Не удалось обновить пароль');
      if (data.user) setUser(data.user);
      toast.success('Пароль обновлён');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (error) {
      toast.error(String(error instanceof Error ? error.message : 'Ошибка'));
    } finally {
      setPasswordLoading(false);
    }
  };

  const loadSupportMessages = async () => {
    if (!token) return;
    setSupportLoading(true);
    try {
      const res = await fetch('/api/support/messages', { headers: { Authorization: `Bearer ${token}` } });
      const data = (await res.json().catch(() => ({}))) as { messages?: SupportMessage[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Не удалось загрузить чат');
      setSupportMessages(data.messages ?? []);
    } catch (error) {
      toast.error(String(error instanceof Error ? error.message : 'Ошибка поддержки'));
    } finally {
      setSupportLoading(false);
    }
  };

  const openSupport = () => {
    setSupportOpen(true);
    void loadSupportMessages();
  };

  const sendSupportMessage = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const message = supportDraft.trim();
    if (!message || !token) return;
    setSupportSending(true);
    try {
      const res = await fetch('/api/support/messages', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message }),
      });
      const data = (await res.json().catch(() => ({}))) as { message?: SupportMessage; error?: string };
      if (!res.ok || !data.message) throw new Error(data.error || 'Не удалось отправить сообщение');
      setSupportMessages((prev) => [...prev, data.message as SupportMessage]);
      setSupportDraft('');
      toast.success('Сообщение отправлено в поддержку');
    } catch (error) {
      toast.error(String(error instanceof Error ? error.message : 'Ошибка отправки'));
    } finally {
      setSupportSending(false);
    }
  };

  return (
    <div className="account-page">
      <WarehouseHeader />
      <section aria-label="Действия страницы" className="account-page__header">

        <div className="account-page__header-actions">
          <Link to="/app" className="account-page__primary">В склад</Link>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button type="button" className="account-page__more" aria-label="Меню аккаунта"><Ellipsis size={21} aria-hidden="true" /></button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-48 border-[#d7e3f2] bg-white text-[#263e66]">
              <DropdownMenuItem onSelect={openSupport}>Поддержка</DropdownMenuItem>
              <DropdownMenuItem asChild><Link to="/employees?from=account">Дашборд</Link></DropdownMenuItem>
              <DropdownMenuItem asChild><Link to="/employees?tab=staff&from=account">Сотрудники</Link></DropdownMenuItem>
              <DropdownMenuItem asChild><Link to="/tasks">Задачи</Link></DropdownMenuItem>
              <DropdownMenuItem asChild><Link to="/tables">Отчёты</Link></DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild><Link to="/legal/privacy">Конфиденциальность</Link></DropdownMenuItem>
              <DropdownMenuItem asChild><Link to="/legal/terms">Условия использования</Link></DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={handleLogout}>Выйти</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </section>

      <main className="account-page__layout">
        <header className="account-page__heading">
          <h1>Личный кабинет</h1>
          <p>Профиль и настройки аккаунта</p>
        </header>

        <section className="account-page__card" aria-labelledby="account-profile-name">
          <div className="account-page__identity">
            <div className="account-page__avatar">
              {photoDraft ? <img src={photoDraft} alt="" /> : <span aria-hidden="true">{initials}</span>}
            </div>
            <div className="min-w-0">
              <h2 id="account-profile-name">{displayName}</h2>
              {user?.login && user.login !== displayName ? <p>{user.login}</p> : null}
            </div>
            <label className="account-page__photo-picker">
              <Upload size={15} aria-hidden="true" />
              {photoDraft ? 'Сменить фото' : 'Добавить фото'}
              <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={handlePhotoFile} />
            </label>
          </div>
          {photoDraft !== (user?.photoUrl || '') && (
            <div className="account-page__photo-actions">
              <button type="button" onClick={savePhoto} disabled={profileLoading} className="account-page__primary">
                {profileLoading ? 'Сохраняем…' : 'Сохранить фото'}
              </button>
              <button type="button" className="account-page__quiet" disabled={profileLoading} onClick={() => setPhotoDraft(user?.photoUrl || '')}>Отмена</button>
            </div>
          )}
          <dl className="account-page__facts">
            <div><dt>Компания</dt><dd>{user?.companyName || 'Не указана'}</dd></div>
            <div><dt>Роль</dt><dd>{displayRole(user)}</dd></div>
          </dl>
        </section>

        <section className="account-page__settings" aria-labelledby="account-settings-heading">
          <h2 id="account-settings-heading">Настройки</h2>
          <div className="account-page__card account-page__settings-list">
            <details>
              <summary>Сменить пароль <ChevronDown size={18} aria-hidden="true" /></summary>
              <div className="account-page__setting-body">
                <form onSubmit={handlePasswordSubmit} className="account-page__password">
                  <label>
                    <span>Текущий пароль</span>
                    <span className="relative block">
                      <input type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className={`${editableInput} pr-12`} required />
                      <button type="button" aria-label={showPassword ? 'Скрыть пароли' : 'Показать пароли'} onClick={() => setShowPassword((value) => !value)} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500">
                        {showPassword ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
                      </button>
                    </span>
                  </label>
                  <label>
                    <span>Новый пароль</span>
                    <input type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className={editableInput} aria-describedby="account-password-rules" required />
                  </label>
                  <p id="account-password-rules" className="account-page__hint">От 8 символов: заглавная и строчная буквы, цифра и спецсимвол.</p>
                  <label>
                    <span>Повторите новый пароль</span>
                    <input type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className={editableInput} required />
                  </label>
                  <button type="submit" disabled={passwordLoading} className="account-page__primary">
                    {passwordLoading ? 'Сохраняем…' : 'Сохранить пароль'}
                  </button>
                </form>
              </div>
            </details>
            <details>
              <summary>Права доступа <ChevronDown size={18} aria-hidden="true" /></summary>
              <div className="account-page__setting-body">
                <ul className="account-page__permissions">
                  {permissions.map((permission) => <li key={permission}><CheckCircle2 size={16} aria-hidden="true" />{permission}</li>)}
                </ul>
              </div>
            </details>
            <details>
              <summary>Рабочие данные <ChevronDown size={18} aria-hidden="true" /></summary>
              <div className="account-page__setting-body">
                <dl className="account-page__facts account-page__facts--detail">
                  <div><dt>График</dt><dd>{formatSchedule(user)} · {formatWorkDays(user?.workDays)}</dd></div>
                  <div><dt>Последняя активность</dt><dd>{rating?.lastActionAt ? new Date(rating.lastActionAt).toLocaleString('ru-RU') : 'Нет данных'}</dd></div>
                  {rating && <div><dt>Работоспособность</dt><dd>{ratingScore}% · {rating.actions30d ?? 0} действий за 30 дней</dd></div>}
                </dl>
                {canEditStaffData
                  ? <Link to="/employees/tree" className="account-page__quiet">Открыть дерево сотрудников</Link>
                  : <p className="account-page__hint">Данные сотрудника меняет руководитель.</p>}
              </div>
            </details>
            <details>
              <summary>Уведомления по email <ChevronDown size={18} aria-hidden="true" /></summary>
              <div className="account-page__setting-body"><EmailConsent /></div>
            </details>
          </div>
        </section>
      </main>

      {cropSource ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 px-4 py-8 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-[2rem] border border-white/70 bg-white p-6 shadow-[0_24px_80px_rgba(15,23,42,0.28)]">
            <p className="text-[10px] font-bold uppercase tracking-[0.32em] text-slate-500">Обрезка фото</p>
            <h3 className="mt-2 text-2xl font-black tracking-[-0.04em] text-slate-950">Настройте лицо в кадре</h3>
            <p className="mt-2 text-sm leading-6 text-slate-500">Перетащите фото мышкой или пальцем, масштаб поправьте ползунком.</p>

            <div
              ref={cropFrameRef}
              className="relative mx-auto mt-5 aspect-square w-full max-w-72 touch-none select-none overflow-hidden rounded-[2rem] bg-slate-100 shadow-inner"
              onPointerDown={handleCropPointerDown}
              onPointerMove={handleCropPointerMove}
              onPointerUp={handleCropPointerUp}
              onPointerCancel={handleCropPointerUp}
            >
              <img
                src={cropSource}
                alt="Обрезка фото"
                draggable={false}
                className="absolute left-1/2 top-1/2 h-full w-full max-w-none -translate-x-1/2 -translate-y-1/2 object-cover"
                style={{
                  transform: `translate(calc(-50% + ${cropOffset.x}px), calc(-50% + ${cropOffset.y}px)) scale(${cropScale})`,
                }}
              />
              <div className="pointer-events-none absolute inset-0 rounded-[2rem] ring-2 ring-white/90" />
              <div className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-white/55" />
              <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-white/55" />
            </div>

            <label className="mt-5 block">
              <span className="mb-2 block text-[10px] font-bold uppercase tracking-[0.28em] text-slate-500">Масштаб</span>
              <input
                type="range"
                min="1"
                max="3"
                step="0.01"
                value={cropScale}
                onChange={(event) => setCropScale(Number(event.target.value))}
                className="w-full accent-slate-950"
              />
            </label>

            <div className="mt-6 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  setCropSource('');
                  setDragStart(null);
                }}
                className="min-h-11 rounded-full border border-slate-200 bg-white px-4 text-sm font-bold text-slate-700 transition hover:bg-slate-50"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={() => void applyCrop()}
                className="min-h-11 rounded-full bg-slate-950 px-4 text-sm font-bold text-white transition hover:bg-slate-800"
              >
                Применить
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {supportOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 px-4 py-8 backdrop-blur-sm">
          <div className="flex h-[min(46rem,88vh)] w-full max-w-2xl flex-col overflow-hidden rounded-[2rem] border border-white/70 bg-white shadow-[0_24px_80px_rgba(15,23,42,0.28)]">
            <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
              <div className="flex items-center gap-3">
                <span className="grid h-11 w-11 place-items-center rounded-2xl bg-blue-100 text-blue-700">
                  <Headphones className="h-6 w-6" />
                </span>
                <div>
                  <p className="text-lg font-black text-slate-950">Поддержка OpenFactory</p>
                  <p className="text-xs font-semibold text-slate-500">Ваше сообщение получит команда поддержки</p>
                </div>
              </div>
              <button type="button" onClick={() => setSupportOpen(false)} aria-label="Закрыть поддержку" className="grid h-10 w-10 place-items-center rounded-xl hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50 p-5">
              {supportLoading ? <p className="text-sm font-semibold text-slate-500">Загрузка сообщений…</p> : null}
              {!supportLoading && supportMessages.length === 0 ? (
                <div className="mx-auto mt-12 max-w-sm text-center">
                  <MessageCircle className="mx-auto h-12 w-12 text-blue-500" />
                  <p className="mt-3 text-lg font-black">Напишите первый вопрос</p>
                </div>
              ) : null}
              {supportMessages.map((item) => (
                <div key={item.id} className={`flex ${item.direction === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[82%] rounded-2xl px-4 py-3 shadow-sm ${item.direction === 'user' ? 'bg-blue-600 text-white' : 'bg-white text-slate-950'}`}>
                    <p className="whitespace-pre-wrap text-sm font-semibold leading-6">{item.message}</p>
                    <p className={`mt-1 text-[10px] font-bold ${item.direction === 'user' ? 'text-blue-100' : 'text-slate-400'}`}>
                      {item.createdAt ? new Date(item.createdAt).toLocaleString('ru-RU') : ''}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            <form onSubmit={sendSupportMessage} className="flex gap-3 border-t border-slate-200 bg-white p-4">
              <textarea
                value={supportDraft}
                onChange={(event) => setSupportDraft(event.target.value)}
                maxLength={2000}
                rows={2}
                className="min-h-12 flex-1 resize-none rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold outline-none focus:border-blue-500"
                aria-label="Сообщение в поддержку"
                placeholder="Опишите вопрос..."
              />
              <button
                type="submit"
                disabled={supportSending || !supportDraft.trim()}
                className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-blue-600 text-white shadow-lg shadow-blue-600/20 disabled:cursor-not-allowed disabled:opacity-50"
                title="Отправить"
              >
                <Send className="h-5 w-5" />
              </button>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
};

export default Account;
