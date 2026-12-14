import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuthStore } from '@/store/authStore';
import Maintenance from '@/pages/Maintenance';

type Status = { enabled: boolean; bypassed: boolean };

export function MaintenanceGate({ children }: { children: ReactNode }) {
  const token = useAuthStore((s) => s.token);
  const location = useLocation();
  const [status, setStatus] = useState<Status | null>(null);
  const check = useCallback(async () => {
    try {
      const response = await fetch('/api/maintenance', { cache: 'no-store', headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (response.ok) setStatus(await response.json() as Status);
    } catch { /* Keep the last confirmed state during transient network errors. */ }
  }, [token]);

  useEffect(() => {
    void check();
    const interval = window.setInterval(() => void check(), 15000);
    const onFocus = () => void check();
    window.addEventListener('focus', onFocus);
    return () => { window.clearInterval(interval); window.removeEventListener('focus', onFocus); };
  }, [check]);

  const accessible = ['/login', '/admin/login', '/reset-password', '/cookies', '/legal/'];
  const isAccessPage = accessible.some((path) => location.pathname === path || (path.endsWith('/') && location.pathname.startsWith(path)));
  if (status?.enabled && !status.bypassed && !isAccessPage) return <Maintenance onRetry={check} />;
  return <>{children}</>;
}
