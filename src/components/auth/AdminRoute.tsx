import { useEffect } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuthStore } from '@/store/authStore';
import { PageShell } from '@/components/editorial/PageShell';

/** Только для role === admin (панель платформы /admin). Склад — /app. */
export const AdminRoute = ({ children }: { children: React.ReactNode }) => {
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
    const timer = window.setInterval(() => {
      void validateSession();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [ready, userId, validateSession]);

  if (!ready) {
    return (
      <PageShell tag="AUTH" title="Проверка сессии" intro="Подготавливаем доступ к панели управления." backTo="/">
        <span className="text-sm font-medium uppercase tracking-[0.2em] text-slate-500">Проверка сессии...</span>
      </PageShell>
    );
  }

  if (!user || user.role !== 'admin') {
    // Не отправляем на склад молча — у платформенной админки отдельный вход.
    return <Navigate to="/admin/login" state={{ from: location }} replace />;
  }

  return <>{children}</>;
};
