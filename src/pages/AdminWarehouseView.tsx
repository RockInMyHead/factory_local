import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Building2, Eye } from 'lucide-react';
import { WarehouseScene } from '@/components/warehouse/WarehouseScene';
import { InfoPanel } from '@/components/warehouse/InfoPanel';
import { QRActionModal } from '@/components/warehouse/QRActionModal';
import { useAuthStore } from '@/store/authStore';
import { type WarehouseSnapshot, useWarehouseStore } from '@/store/warehouseStore';

type AdminWarehouseResponse = {
  company?: {
    id: number;
    name: string;
    profile: string;
    manager: string;
  };
  state?: WarehouseSnapshot | null;
  error?: string;
};

export default function AdminWarehouseView() {
  const { companyId } = useParams();
  const navigate = useNavigate();
  const token = useAuthStore((s) => s.token);
  const applyServerSnapshot = useWarehouseStore((s) => s.applyServerSnapshot);
  const resetWarehouse = useWarehouseStore((s) => s.resetWarehouse);
  const [company, setCompany] = useState<AdminWarehouseResponse['company'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');

    (async () => {
      try {
        const res = await fetch(`/api/admin/companies/${companyId}/warehouse-state`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = (await res.json().catch(() => ({}))) as AdminWarehouseResponse;
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (cancelled) return;
        setCompany(data.company ?? null);
        applyServerSnapshot(data.state ?? {
          shelves: [],
          pallets: [],
          boxes: [],
          items: [],
          layerAddTargetByPallet: {},
          nextId: 1,
        });
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Не удалось открыть склад');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      resetWarehouse();
    };
  }, [applyServerSnapshot, companyId, resetWarehouse, token]);

  return (
    <div className="flex h-screen overflow-hidden bg-[radial-gradient(circle_at_top_left,_rgba(29,78,216,0.12),_transparent_35%),linear-gradient(180deg,#f7f9fc_0%,#edf2f8_100%)] p-3 text-slate-900 sm:p-4">
      <div className="flex min-h-0 w-full flex-col gap-3">
        <header className="relative z-20 rounded-3xl border border-white/80 bg-white/90 p-4 shadow-[0_16px_50px_rgba(15,23,42,0.07)] backdrop-blur-md">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <button
                type="button"
                onClick={() => navigate('/admin')}
                className="inline-flex min-h-10 items-center gap-2 rounded-full border border-slate-200 bg-white px-4 text-sm font-bold text-slate-700 transition hover:bg-slate-50"
              >
                <ArrowLeft className="h-4 w-4" />
                Назад в админку
              </button>
              <div className="mt-3 flex min-w-0 items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-slate-950 text-white">
                  <Building2 className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-[0.22em] text-slate-500">Просмотр склада компании</p>
                  <h1 className="truncate text-2xl font-black tracking-[-0.03em] text-slate-950">
                    {company?.name || `Компания ${companyId}`}
                  </h1>
                  <p className="mt-1 text-sm text-slate-500">
                    {company?.profile || 'Профиль не указан'}{company?.manager ? ` · Менеджер: ${company.manager}` : ''}
                  </p>
                </div>
              </div>
            </div>
            <div className="inline-flex items-center gap-2 rounded-full border border-sky-100 bg-sky-50 px-4 py-2 text-xs font-bold text-sky-800">
              <Eye className="h-4 w-4" />
              Режим просмотра
            </div>
          </div>
          {error && <p className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}
        </header>

        <main className="relative min-h-0 flex-1 overflow-hidden rounded-3xl border border-white/80 bg-white/70 shadow-[0_16px_50px_rgba(15,23,42,0.07)]">
          {loading ? (
            <div className="flex h-full items-center justify-center text-sm font-bold text-slate-500">
              Загрузка склада...
            </div>
          ) : (
            <>
              <WarehouseScene />
              <div className="pointer-events-auto absolute right-4 top-4 z-20 hidden w-[min(27rem,calc(100%-2rem))] lg:block">
                <InfoPanel />
              </div>
              <QRActionModal />
              <div className="pointer-events-none absolute bottom-4 left-1/2 z-20 -translate-x-1/2 rounded-2xl border border-white/80 bg-white/90 px-4 py-2 text-center text-xs font-bold text-slate-500 shadow">
                Просмотр из админки: изменения здесь не сохраняются в склад компании
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
