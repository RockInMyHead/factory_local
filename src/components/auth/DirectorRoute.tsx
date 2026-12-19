import { localWarehouse } from '@/lib/localWarehouse';
import { useEffect } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { canUser, useAuthStore } from '@/store/authStore';
import { PageShell } from '@/components/editorial/PageShell';

/** Только для role === director или manage_employees (не путать с /admin платформы). */
export const DirectorRoute = ({ children }: { children: React.ReactNode }) => {
  const location = useLocation();
  const ready = useAuthStore((s) => s.ready);
  const user = useAuthStore((s) => s.user);
  const hydrate = useAuthStore((s) => s.hydrate);
  const userId = user?.id;
  const validateSession = useAuthStore((s) => s.validateSession);

  useEffect(() => {
    if (!ready) void hydrate();
  }, [hydrate, ready]);

  useEffect(() => {
    if (!ready || userId == null) return;
    void validateSession();
    const timer = window.setInterval(() => {
      void validateSession();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [ready, userId, validateSession]);

  if (!ready) {
    return (
      <PageShell tag="AUTH" title="Проверка сессии" intro="Подготавливаем доступ к панели управления." backTo="/">
        <span className="text-sm font-medium uppercase tracking-[0.2em] text-slate-500">Проверка сессии…</span>
      </PageShell>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (!localWarehouse && user.product?.blockedFeatures.includes('employees') && location.pathname.startsWith('/employees')) return <Navigate to="/app/pricing?request=plan" replace />;

  if (user.role !== 'director' && !canUser(user, 'manage_employees')) {
    return <Navigate to="/app" replace />;
  }

  return <>{children}</>;
};
