import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Shield, Warehouse } from 'lucide-react';
import { toast } from 'sonner';
import { useAuthStore } from '@/store/authStore';
import { PageShell } from '@/components/editorial/PageShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/**
 * Отдельный вход в админку платформы (не склад компании).
 * После логина пускает только role === 'admin'.
 */
export default function AdminLogin() {
  const navigate = useNavigate();
  const hydrate = useAuthStore((s) => s.hydrate);
  const login = useAuthStore((s) => s.login);
  const logout = useAuthStore((s) => s.logout);
  const ready = useAuthStore((s) => s.ready);
  const user = useAuthStore((s) => s.user);
  const error = useAuthStore((s) => s.error);
  const clearError = useAuthStore((s) => s.clearError);

  const [loginField, setLoginField] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!ready) void hydrate();
  }, [hydrate, ready]);

  useEffect(() => {
    if (!ready || !user) return;
    if (user.role === 'admin') {
      navigate('/admin', { replace: true });
    }
  }, [ready, user, navigate]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    clearError();
    setLoading(true);
    try {
      if (user && user.role !== 'admin') {
        logout();
      }
      const result = await login(loginField.trim(), password);
      if (result !== 'ok') {
        if (result === 'needs_verification') {
          toast.error('Сначала подтвердите почту через обычный вход /login');
        } else {
          toast.error(useAuthStore.getState().error || 'Неверный логин или пароль');
        }
        return;
      }
      const nextUser = useAuthStore.getState().user;
      if (nextUser?.role !== 'admin') {
        logout();
        toast.error('Этот аккаунт не является администратором платформы. Склад — /app, сотрудники — /employees.');
        return;
      }
      toast.success('Вход в админку платформы');
      navigate('/admin', { replace: true });
    } finally {
      setLoading(false);
    }
  };

  const isWrongRole = Boolean(ready && user && user.role !== 'admin');

  return (
    <PageShell
      tag="PLATFORM"
      title="Админка платформы"
      intro="Это отдельная панель управления Open-Factory: компании, пользователи, бэкапы. Не путать со складом компании."
      backTo="/"
    >
      <div className="mx-auto w-full max-w-md space-y-5">
        {isWrongRole && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            Сейчас вы вошли как <b>{user?.role === 'director' ? 'директор' : 'сотрудник'}</b>
            {user?.login ? ` (${user.login})` : ''}. Для админки платформы нужен другой аккаунт.
            <div className="mt-3 flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" className="rounded-xl" onClick={() => logout()}>
                Выйти из склада
              </Button>
              <Button type="button" size="sm" className="rounded-xl" onClick={() => navigate('/app')}>
                <Warehouse className="mr-1.5 h-4 w-4" />
                Открыть склад
              </Button>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-950 text-white">
              <Shield className="h-5 w-5" />
            </span>
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-slate-500">Platform admin</p>
              <p className="text-sm font-semibold text-slate-900">Вход администратора</p>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="admin-login">Логин</Label>
            <Input
              id="admin-login"
              autoComplete="username"
              value={loginField}
              onChange={(e) => setLoginField(e.target.value)}
              className="h-11 rounded-xl border-slate-200 bg-white text-slate-950 placeholder:text-slate-400 focus-visible:ring-sky-500"
              placeholder="admin"
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="admin-password">Пароль</Label>
            <Input
              id="admin-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-11 rounded-xl border-slate-200 bg-white text-slate-950 placeholder:text-slate-400 focus-visible:ring-sky-500"
              required
            />
          </div>

          {error && (
            <p className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
              {error}
            </p>
          )}

          <Button type="submit" disabled={loading} className="h-11 w-full rounded-xl bg-slate-950 font-bold text-white">
            {loading ? 'Вход...' : 'Войти в админку'}
          </Button>
        </form>

        <p className="text-center text-xs text-slate-500">
          Склад компании:{' '}
          <Link to="/login?next=/app" className="font-semibold text-sky-700 underline-offset-2 hover:underline">
            /login
          </Link>
          {' · '}
          сотрудники директора:{' '}
          <Link to="/employees" className="font-semibold text-sky-700 underline-offset-2 hover:underline">
            /employees
          </Link>
        </p>
      </div>
    </PageShell>
  );
}
