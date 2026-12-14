import { useCallback, useEffect, useState } from 'react';
import { Clock3, History, Loader2, PackageCheck, UserRound } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuthStore } from '@/store/authStore';

type ObjectAuditEvent = {
  id: number;
  actionType: string;
  userLogin: string;
  entityName: string;
  createdAt: string;
  status: string;
};

const ACTION_LABELS: Record<string, string> = {
  add: 'Товар добавлен',
  update: 'Данные товара изменены',
  remove: 'Товар удалён',
  move: 'Товар перемещён',
  add_one: 'Количество увеличено',
  remove_one: 'Количество уменьшено',
  update_qty: 'Количество изменено',
};

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('ru-RU');
}

export function ObjectHistoryDialog({
  open,
  onOpenChange,
  objectType,
  objectId,
  objectName,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  objectType: 'item';
  objectId: string;
  objectName: string;
}) {
  const token = useAuthStore((state) => state.token);
  const [events, setEvents] = useState<ObjectAuditEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!token || !objectId) return;
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ entityId: objectId, limit: '200' });
      const response = await fetch(`/api/director/audit-events?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json().catch(() => ({})) as { events?: Array<ObjectAuditEvent & { entityType?: string }>; error?: string };
      if (!response.ok) throw new Error(data.error || 'Не удалось загрузить историю товара');
      setEvents((data.events || []).filter((event) => !event.entityType || event.entityType === objectType));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось загрузить историю товара');
    } finally {
      setLoading(false);
    }
  }, [objectId, objectType, token]);

  useEffect(() => {
    if (open) void load();
  }, [load, open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[82dvh] max-w-xl overflow-hidden rounded-3xl border border-[#d9e5f3] bg-[#f7faff] p-0 text-slate-900 shadow-[0_24px_80px_rgba(38,79,130,0.18)]">
        <DialogHeader className="border-b border-[#dce7f5] bg-white px-5 py-5 pr-12 text-left">
          <DialogTitle className="flex items-center gap-3 font-['Inter'] text-lg font-extrabold text-[#172947]">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#397fc8] text-white"><History className="h-5 w-5" /></span>
            История товара
          </DialogTitle>
          <DialogDescription className="pl-[3.25rem] text-xs text-[#657b99]">
            {objectName} · <span className="font-mono">{objectId}</span>
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[60dvh] overflow-y-auto p-4 sm:p-5">
          {loading ? (
            <div className="grid min-h-48 place-items-center"><Loader2 className="h-7 w-7 animate-spin text-[#397fc8]" /></div>
          ) : error ? (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-700">{error}</div>
          ) : events.length === 0 ? (
            <div className="grid min-h-48 place-items-center text-center">
              <div><PackageCheck className="mx-auto h-9 w-9 text-[#a7b9d0]" /><p className="mt-3 font-bold text-[#405979]">История пока пуста</p><p className="mt-1 text-xs text-[#7a8da7]">События появятся после сохранения изменений товара.</p></div>
            </div>
          ) : (
            <ol className="relative space-y-3 before:absolute before:bottom-4 before:left-[1.15rem] before:top-4 before:w-px before:bg-[#cbdced]">
              {events.map((event) => (
                <li key={event.id} className="relative flex gap-3 rounded-2xl border border-[#dce7f5] bg-white p-3 shadow-[0_7px_18px_rgba(38,79,130,0.05)]">
                  <span className="relative z-10 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#e8f2fd] text-[#397fc8] ring-4 ring-white"><Clock3 className="h-4 w-4" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-extrabold text-[#263e66]">{ACTION_LABELS[event.actionType] || event.actionType}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#6b809e]">
                      <span className="inline-flex items-center gap-1"><UserRound className="h-3 w-3" />{event.userLogin || 'system'}</span>
                      <time>{formatDate(event.createdAt)}</time>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
