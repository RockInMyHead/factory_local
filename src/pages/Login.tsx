import { localWarehouse } from '@/lib/localWarehouse';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useAuthStore } from '@/store/authStore';
import { toast } from 'sonner';
import { PageShell } from '@/components/editorial/PageShell';
import { Eye, EyeOff } from 'lucide-react';
import homeLogo from '@/assets/home-logo.jpg';
import './Login.css';

type ConsentDocRowProps = {
  title: string;
  href: string;
  name: string;
  value: 'yes' | 'no' | null;
  onChange: (v: 'yes' | 'no') => void;
};

function ConsentDocRow({ title, href, name, value, onChange }: ConsentDocRowProps) {
  return (
    <div className="login-page__consent-row">
      <div className="login-page__consent-content">
        <p className="min-w-0 flex-1 text-xs leading-snug text-slate-600">
          <Link
            to={href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-sky-700 underline decoration-sky-200 underline-offset-4 transition-colors hover:text-sky-900"
          >
            {title}
          </Link>
        </p>
        <div className="login-page__consent-choices" role="radiogroup" aria-label={title}>
          <label className="flex cursor-pointer items-center gap-1.5">
            <input
              type="radio"
              name={name}
              value="yes"
              checked={value === 'yes'}
              onChange={() => onChange('yes')}
              className="h-4 w-4 shrink-0 border-slate-300 bg-white text-sky-600 focus:ring-1 focus:ring-sky-500"
              style={{ accentColor: '#0284c7' }}
            />
            <span className="text-[11px] font-bold text-slate-900">
              Да
            </span>
          </label>
          <label className="flex cursor-pointer items-center gap-1.5">
            <input
              type="radio"
              name={name}
              value="no"
              checked={value === 'no'}
              onChange={() => onChange('no')}
              className="h-4 w-4 shrink-0 border-slate-300 bg-white text-sky-600 focus:ring-1 focus:ring-sky-500"
              style={{ accentColor: '#0284c7' }}
            />
            <span className="text-[11px] font-bold text-slate-500">
              Нет
            </span>
          </label>
        </div>
      </div>
    </div>
  );
}

const Login = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const nextParam = new URLSearchParams(location.search).get('next');
  const safeNext = nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//') ? nextParam : null;
  const from = safeNext || (location.state as { from?: { pathname: string } })?.from?.pathname || '/app';

  const hydrate = useAuthStore((s) => s.hydrate);
  const login = useAuthStore((s) => s.login);
  const user = useAuthStore((s) => s.user);
  const ready = useAuthStore((s) => s.ready);
  const error = useAuthStore((s) => s.error);
  const clearError = useAuthStore((s) => s.clearError);

  const [tab, setTab] = useState<'login' | 'register'>(new URLSearchParams(window.location.search).get('tab') === 'register' ? 'register' : 'login');

  const [loginField, setLoginField] = useState('');
  const [password, setPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);

  const [registerLogin, setRegisterLogin] = useState('');
  const [registerPassword, setRegisterPassword] = useState('');
  const [registerConfirm, setRegisterConfirm] = useState('');
  const [registerPromoCode, setRegisterPromoCode] = useState('');
  const [showRegisterPassword, setShowRegisterPassword] = useState(false);
  const [showRegisterConfirm, setShowRegisterConfirm] = useState(false);
  const [registerLoading, setRegisterLoading] = useState(false);

  /** «Да» по всем трём документам обязательно для регистрации */
  const [marketingConsent, setMarketingConsent] = useState(false);
  const [consentPd, setConsentPd] = useState<'yes' | 'no' | null>(null);
  const [consentTerms, setConsentTerms] = useState<'yes' | 'no' | null>(null);
  const [consentPrivacy, setConsentPrivacy] = useState<'yes' | 'no' | null>(null);


  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [forgotLoading, setForgotLoading] = useState(false);

  useEffect(() => {
    if (!ready) void hydrate();
  }, [hydrate, ready]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void import('./Index');
    }, 300);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (ready && user) {
      if (from.startsWith('/admin') && user.role !== 'admin') {
        navigate(user.role === 'director' ? '/employees' : '/app', { replace: true });
        return;
      }
      if (user.role === 'admin' && (from === '/app' || from === '/')) {
        navigate('/admin', { replace: true });
        return;
      }
      navigate(from, { replace: true });
    }
  }, [ready, user, navigate, from]);

  useEffect(() => {
    if (error) toast.error(error);
  }, [error]);

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    clearError();
    setLoginLoading(true);
    try {
      const result = await login(loginField.trim(), password);
      if (result === 'ok') {
        const nextUser = useAuthStore.getState().user;
        toast.success('Добро пожаловать');
        if (from.startsWith('/admin') && nextUser?.role !== 'admin') {
          toast.error('Админка платформы только для администратора. Вы вошли в склад компании.');
          navigate(nextUser?.role === 'director' ? '/employees' : '/app', { replace: true });
          return;
        }
        if (nextUser?.role === 'admin' && (from === '/app' || from === '/')) {
          navigate('/admin', { replace: true });
          return;
        }
        navigate(from, { replace: true });
      }
    } finally {
      setLoginLoading(false);
    }
  };

  const handleForgotSubmit = async (e: FormEvent) => {
    e.preventDefault();
    clearError();
    const email = loginField.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      toast.error('Укажите корректный email');
      return;
    }
    setForgotLoading(true);
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login: email }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.status === 429) {
        toast.error(data.error || 'Слишком много запросов');
        return;
      }
      if (!res.ok) {
        toast.error(data.error || 'Не удалось отправить');
        return;
      }
      toast.success('Если такой email есть в системе, мы отправили ссылку для сброса пароля');
      setShowForgotPassword(false);
    } finally {
      setForgotLoading(false);
    }
  };

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedEmail = registerLogin.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      toast.error('Укажите корректный email');
      return;
    }
    if (registerPassword !== registerConfirm) {
      toast.error('Пароли не совпадают');
      return;
    }
    if (consentPd === null || consentTerms === null || consentPrivacy === null) {
      toast.error('Укажите ответ «Да» или «Нет» по каждому документу');
      return;
    }
    if (consentPd === 'no' || consentTerms === 'no' || consentPrivacy === 'no') {
      toast.error('Без согласия со всеми документами регистрация невозможна');
      return;
    }
    setRegisterLoading(true);
    try {
      const res = await fetch('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          login: trimmedEmail,
          password: registerPassword,
          promoCode: registerPromoCode.trim() || undefined,
          marketingConsent,
          from: new URLSearchParams(window.location.search).get('from') || '',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Не удалось зарегистрировать');
      }
      toast.success('Регистрация завершена');
      const loginResult = await login(trimmedEmail, registerPassword);
      if (loginResult === 'ok') {
        navigate('/app', { replace: true });
        return;
      }
      setTab('login');
      setLoginField(trimmedEmail);
    } catch (err) {
      toast.error(String(err instanceof Error ? err.message : 'Ошибка'));
    } finally {
      setRegisterLoading(false);
    }
  };

  const inputClass =
    'w-full min-h-[48px] rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-normal text-slate-900 outline-none placeholder:text-slate-400 focus-visible:border-sky-500 focus-visible:ring-1 focus-visible:ring-sky-500';

  const labelClass =
    'mb-2 block text-[10px] font-medium uppercase tracking-[0.28em] text-slate-500 md:text-[11px]';

  if (!ready) {
    return (
      <PageShell tag="SD—AUTH" title="Загрузка..." intro="Подготавливаем сессию и проверяем доступ.">
        <span className="text-sm font-medium uppercase tracking-[0.2em] text-slate-500">Загрузка…</span>
      </PageShell>
    );
  }

  return (
    <main className={`login-page${tab === 'register' ? ' login-page--register' : ''}`}>
      <header className="login-page__header">
        <Link to="/" className="login-page__brand" aria-label="Open Factory — на главную">
          <img src={homeLogo} alt="" />
          <span>OPEN FACTORY<strong>Умный склад</strong></span>
        </Link>
        {!localWarehouse && <Link to="/" className="login-page__back">← На главную</Link>}
      </header>
      <div className="login-page__layout">
        <div className="login-page__story" aria-hidden="true" />
        <section className={`login-page__auth${tab === 'register' ? ' login-page__auth--register' : ''}`} aria-label="Вход и регистрация">
          <div className="login-page__auth-inner">
            <span className="login-page__eyebrow">ЛИЧНЫЙ КАБИНЕТ</span>
            <h2>{tab === 'register' ? 'Создать аккаунт' : showForgotPassword ? 'Восстановить пароль' : 'С возвращением'}</h2>
            <p className="login-page__auth-intro">{tab === 'register' ? 'Зарегистрируйтесь, чтобы начать работу со складом.' : showForgotPassword ? 'Отправим ссылку для смены пароля на вашу почту.' : 'Войдите в Open Factory, чтобы продолжить работу.'}</p>
            <div className="login-page__form-content">

            <div className="login-page__tabs mb-8 grid grid-cols-[0.82fr_1.18fr] overflow-hidden rounded-full border border-slate-200 bg-white/75 p-1 shadow-[0_10px_32px_rgba(15,23,42,0.05)] backdrop-blur-md">
              <button
                type="button"
                onClick={() => {
                  setTab('login');
                  setShowForgotPassword(false);
                }}
                className={`min-h-[52px] whitespace-nowrap rounded-full px-2 py-3 text-center text-[10px] font-black uppercase tracking-[0.04em] transition-colors sm:px-3 sm:text-[11px] sm:tracking-[0.12em] ${
                  tab === 'login'
                    ? 'bg-slate-950 text-white'
                    : 'bg-transparent text-slate-600 hover:text-slate-950'
                }`}
              >
                ВОЙТИ
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('register');
                  setShowForgotPassword(false);
                }}
                className={`min-h-[52px] whitespace-nowrap rounded-full px-1.5 py-3 text-center text-[9px] font-black uppercase tracking-[-0.01em] transition-colors sm:px-2 sm:text-[10px] sm:tracking-[0.04em] xl:text-[11px] ${
                  tab === 'register'
                    ? 'bg-slate-950 text-white'
                    : 'bg-transparent text-slate-600 hover:text-slate-950'
                }`}
              >
                РЕГИСТРАЦИЯ
              </button>
            </div>

            {tab === 'login' ? (
              showForgotPassword ? (
                <form onSubmit={handleForgotSubmit} className="space-y-5 rounded-[2rem] border border-white/70 bg-white/80 p-6 shadow-[0_18px_40px_rgba(15,23,42,0.06)] backdrop-blur-md">
                  <p className="text-sm leading-relaxed text-slate-600">
                    Введите email учётной записи — отправим письмо со ссылкой на страницу смены пароля.
                  </p>
                  <div>
                    <label htmlFor="forgot-email" className={labelClass}>
                      Email
                    </label>
                    <input
                      id="forgot-email"
                      type="email"
                      autoComplete="email"
                      value={loginField}
                      onChange={(e) => setLoginField(e.target.value)}
                    className={inputClass}
                      required
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={forgotLoading}
                    className="min-h-[52px] w-full rounded-full border-0 px-4 text-xs font-bold uppercase tracking-[0.2em] transition-opacity disabled:opacity-50"
                    style={{ backgroundColor: '#0f172a', color: 'white' }}
                  >
                    {forgotLoading ? 'Отправка…' : 'Отправить ссылку'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowForgotPassword(false);
                      clearError();
                    }}
                    className="w-full text-center text-[11px] font-medium uppercase tracking-[0.14em] text-sky-700 transition-colors hover:text-sky-900"
                  >
                    Назад ко входу
                  </button>
                </form>
              ) : (
                <form onSubmit={handleLogin} className="space-y-5 rounded-[2rem] border border-white/70 bg-white/80 p-6 shadow-[0_18px_40px_rgba(15,23,42,0.06)] backdrop-blur-md">
                  <div>
                    <label htmlFor="login" className={labelClass}>
                      Логин / Email
                    </label>
                    <input
                      id="login"
                      type="text"
                      autoComplete="username"
                      value={loginField}
                      onChange={(e) => setLoginField(e.target.value)}
                      placeholder="Введите логин или email"
                      className={inputClass}
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="password" className={labelClass}>
                      Пароль
                    </label>
                    <div className="relative">
                      <input
                        id="password"
                        type={showLoginPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Введите пароль"
                        className={inputClass + ' pr-12'}
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowLoginPassword((value) => !value)}
                        className="absolute right-3 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2"
                        aria-label={showLoginPassword ? 'Скрыть пароль' : 'Показать пароль'}
                        title={showLoginPassword ? 'Скрыть пароль' : 'Показать пароль'}
                      >
                        {showLoginPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    <div className="mt-2 flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          clearError();
                          setShowForgotPassword(true);
                        }}
                        className="text-[11px] font-medium uppercase tracking-[0.12em] text-sky-700 transition-colors hover:text-sky-900"
                      >
                        Забыли пароль?
                      </button>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={loginLoading}
                    className="min-h-[52px] w-full rounded-full border-0 px-4 text-xs font-bold uppercase tracking-[0.2em] transition-opacity disabled:opacity-50"
                    style={{ backgroundColor: '#0f172a', color: 'white' }}
                  >
                    {loginLoading ? 'Вход…' : 'Войти'}
                  </button>
                  {error && (
                    <p className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
                      {error}
                    </p>
                  )}
                </form>
              )
            ) : (
          <form onSubmit={handleRegister} className="login-page__register-form rounded-[2rem] border border-white/70 bg-white/80 p-6 shadow-[0_18px_40px_rgba(15,23,42,0.06)] backdrop-blur-md">
            <div className="login-page__register-email">
              <label htmlFor="reg-login" className={labelClass}>
                Email
              </label>
              <input
                id="reg-login"
                type="email"
                autoComplete="email"
            value={registerLogin}
            onChange={(e) => setRegisterLogin(e.target.value)}
                className={inputClass}
            required
          />
        </div>
            <div className="login-page__register-password">
              <label htmlFor="reg-password" className={labelClass}>
            Пароль
              </label>
              <div className="relative">
                <input
                  id="reg-password"
                  type={showRegisterPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={registerPassword}
                  onChange={(e) => setRegisterPassword(e.target.value)}
                  className={inputClass + ' pr-12'}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowRegisterPassword((value) => !value)}
                  className="absolute right-3 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2"
                  aria-label={showRegisterPassword ? 'Скрыть пароль' : 'Показать пароль'}
                  title={showRegisterPassword ? 'Скрыть пароль' : 'Показать пароль'}
                >
                  {showRegisterPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
        </div>
            <div className="login-page__register-confirm">
              <label htmlFor="reg-confirm" className={labelClass}>
                Повтор пароля
              </label>
              <div className="relative">
                <input
                  id="reg-confirm"
                  type={showRegisterConfirm ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={registerConfirm}
                  onChange={(e) => setRegisterConfirm(e.target.value)}
                  className={inputClass + ' pr-12'}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowRegisterConfirm((value) => !value)}
                  className="absolute right-3 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2"
                  aria-label={showRegisterConfirm ? 'Скрыть пароль' : 'Показать пароль'}
                  title={showRegisterConfirm ? 'Скрыть пароль' : 'Показать пароль'}
                >
                  {showRegisterConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
        </div>
            {!localWarehouse && <div className="login-page__register-promo">
              <label htmlFor="reg-promo" className={labelClass}>
                Промокод
              </label>
              <input
                id="reg-promo"
                type="text"
                autoComplete="off"
                value={registerPromoCode}
                onChange={(e) => setRegisterPromoCode(e.target.value.toUpperCase())}
                className={inputClass}
                placeholder="Если есть промокод на бесплатное использование"
              />
              <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
                Поле необязательное. Если промокод введён, он должен быть действующим.
              </p>
            </div>}

            <fieldset className="login-page__consents border-0 p-0">
              <legend className="mb-2 text-[10px] font-medium uppercase tracking-[0.16em] text-slate-500 md:text-[11px]">
                Согласие с документами
              </legend>

              <ConsentDocRow
                title="Согласие на обработку персональных данных"
                href="/legal/personal-data"
                name="consent_pd"
                value={consentPd}
                onChange={setConsentPd}
              />
              <ConsentDocRow
                title="Пользовательское соглашение"
                href="/legal/terms"
                name="consent_terms"
                value={consentTerms}
                onChange={setConsentTerms}
              />
              <ConsentDocRow
                title="Политика конфиденциальности"
                href="/legal/privacy"
                name="consent_privacy"
                value={consentPrivacy}
                onChange={setConsentPrivacy}
              />
            </fieldset>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={marketingConsent} onChange={e => setMarketingConsent(e.target.checked)} />Согласен получать письма с подсказками по настройке</label>

            <button
              type="submit"
              disabled={registerLoading}
              className="login-page__register-submit min-h-[52px] w-full rounded-full border border-slate-200 bg-white px-4 text-xs font-bold uppercase tracking-[0.2em] text-slate-900 transition-colors hover:bg-slate-50 disabled:opacity-50"
            >
              {registerLoading ? 'Регистрация…' : 'Зарегистрироваться'}
            </button>
          </form>
        )}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
};

export default Login;
