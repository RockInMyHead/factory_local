import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { PageShell } from '@/components/editorial/PageShell';

const ResetPassword = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token')?.trim() ?? '';

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!token) {
      toast.error('Нет токена в ссылке');
    }
  }, [token]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    if (password !== confirm) {
      toast.error('Пароли не совпадают');
      return;
    }
    if (password.length < 6) {
      toast.error('Пароль не короче 6 символов');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword: password }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Не удалось сменить пароль');
      }
      toast.success('Пароль обновлён. Войдите с новым паролем.');
      navigate('/login', { replace: true });
    } catch (err) {
      toast.error(String(err instanceof Error ? err.message : 'Ошибка'));
    } finally {
      setLoading(false);
    }
  };

  const inputClass =
    'w-full min-h-[48px] rounded-[4px] border border-[#66473B] bg-transparent px-4 py-3 text-sm font-normal text-[#EBDCC4] outline-none placeholder:text-[#66473B] focus-visible:border-[#DC9F85] focus-visible:ring-1 focus-visible:ring-[#DC9F85]';

  const labelClass =
    "mb-2 block font-['General_Sans'] text-[10px] font-medium uppercase tracking-[0.28em] text-[#B6A596] md:text-[11px]";

  return (
    <PageShell tag="SD—RESET" title="Сброс пароля" intro="Задайте новый пароль для входа. Ссылка из письма действует 1 час." backTo="/login">
      <div className="space-y-6">
        <div>
          <div className="mb-4 flex items-center gap-3">
            <div className="h-px w-4 bg-sky-500" aria-hidden />
            <span className="text-[10px] font-medium uppercase tracking-[0.32em] text-slate-500 md:text-[11px]">
              Новый пароль
            </span>
          </div>
        </div>

        {!token ? (
          <p className="text-sm text-slate-600">
            Откройте страницу по ссылке из письма или{' '}
            <Link to="/login" className="text-sky-700 underline underline-offset-4 hover:text-sky-900">
              вернитесь ко входу
            </Link>
            .
          </p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label htmlFor="new-pw" className={labelClass}>
                Новый пароль
              </label>
              <input
                id="new-pw"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={inputClass}
                required
                minLength={6}
              />
            </div>
            <div>
              <label htmlFor="new-pw2" className={labelClass}>
                Повтор пароля
              </label>
              <input
                id="new-pw2"
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className={inputClass}
                required
                minLength={6}
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="min-h-[52px] w-full rounded-full border-0 px-4 text-xs font-bold uppercase tracking-[0.2em] transition-opacity disabled:opacity-50"
              style={{ backgroundColor: '#0f172a', color: 'white' }}
            >
              {loading ? 'Сохранение…' : 'Сохранить пароль'}
            </button>
          </form>
        )}
      </div>
    </PageShell>
  );
};

export default ResetPassword;
