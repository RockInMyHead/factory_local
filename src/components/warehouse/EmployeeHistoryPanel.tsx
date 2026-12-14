import { useCallback, useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useAuthStore } from '@/store/authStore';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { Search, Filter, Clock, User, Package, Box, Palette, Loader2 } from 'lucide-react';

interface Action {
  id: number;
  user_id: number;
  user_login: string;
  action_type: string;
  target_type: string;
  target_id: string;
  target_name: string;
  details: string;
  created_at: string;
}

const ACTION_LABELS: Record<string, string> = {
  add: 'Добавил(а)',
  remove: 'Убрал(а)',
  update: 'Изменил(а)',
};

const TARGET_ICONS: Record<string, React.ReactNode> = {
  pallet: <Palette className="h-3.5 w-3.5" />,
  box: <Box className="h-3.5 w-3.5" />,
  item: <Package className="h-3.5 w-3.5" />,
  shelf: <Package className="h-3.5 w-3.5" />,
};

const TARGET_LABELS: Record<string, string> = {
  pallet: 'палету',
  box: 'коробку',
  item: 'товар',
  shelf: 'стеллаж',
};

export const EmployeeHistoryPanel = ({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (value: boolean) => void;
}) => {
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const [actions, setActions] = useState<Action[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState<string>('all');

  const loadActions = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const res = await fetch('/api/director/employee-actions?limit=200', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Не удалось загрузить историю');
      const data = await res.json() as { actions: Action[] };
      setActions(data.actions || []);
    } catch (e) {
      toast.error(String(e instanceof Error ? e.message : 'Ошибка загрузки'));
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (open) {
      loadActions();
    }
  }, [loadActions, open]);

  const filtered = actions.filter((a) => {
    if (filterType !== 'all' && a.target_type !== filterType) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        a.user_login.toLowerCase().includes(q) ||
        a.target_name.toLowerCase().includes(q) ||
        a.target_id.toLowerCase().includes(q) ||
        a.details.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const formatTime = (dateStr: string) => {
    try {
      const d = new Date(dateStr + 'Z');
      return d.toLocaleString('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return dateStr;
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[80vh] max-w-3xl flex-col border border-white/70 bg-white text-slate-900 shadow-[0_24px_80px_rgba(15,23,42,0.12)] backdrop-blur-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-slate-950">
            <Clock className="h-5 w-5 text-sky-700" />
            История действий сотрудников
          </DialogTitle>
          <DialogDescription className="text-slate-600">
            Все действия по добавлению и удалению палет, коробок и товаров на складе.
          </DialogDescription>
        </DialogHeader>

        {/* Filters */}
        <div className="flex flex-wrap gap-3 items-center">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input
              placeholder="Поиск по сотруднику, товару..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="border-slate-200 bg-white pl-8 text-slate-900"
            />
          </div>
          <div className="flex gap-1.5">
            {(['all', 'pallet', 'box', 'item'] as const).map((type) => (
              <button
                key={type}
                onClick={() => setFilterType(type)}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                  filterType === type
                    ? 'border border-sky-200 bg-sky-50 text-sky-700'
                    : 'border border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
                }`}
              >
                {type === 'all' ? 'Все' : type === 'pallet' ? 'Палеты' : type === 'box' ? 'Коробки' : 'Товары'}
              </button>
            ))}
          </div>
        </div>

        {/* Actions List */}
        <ScrollArea className="flex-1 -mx-6 px-6">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-sky-700" />
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-400">
              {actions.length === 0
                ? 'Пока нет записанных действий сотрудников'
                : 'Ничего не найдено по вашему запросу'}
            </div>
          ) : (
            <div className="space-y-1.5 py-4">
              {filtered.map((action) => (
                <div
                  key={action.id}
                  className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-3 text-sm"
                >
                  <div
                    className={`mt-0.5 rounded-full p-1.5 ${
                      action.action_type === 'add'
                      ? 'bg-emerald-100 text-emerald-700'
                      : action.action_type === 'remove'
                          ? 'bg-rose-100 text-rose-700'
                          : 'bg-amber-100 text-amber-700'
                    }`}
                  >
                    {TARGET_ICONS[action.target_type] || <Package className="h-3.5 w-3.5" />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                      <span className="font-medium text-slate-950">{action.user_login}</span>
                      <span className="text-slate-500">
                        {ACTION_LABELS[action.action_type] || action.action_type}
                      </span>
                      <span className="font-medium text-sky-700">
                        {TARGET_LABELS[action.target_type] || action.target_type}
                      </span>
                      {action.target_name && (
                        <span className="max-w-[200px] truncate text-slate-600" title={action.target_name}>
                          «{action.target_name}»
                        </span>
                      )}
                    </div>
                    {action.details && (
                      <p className="mt-0.5 truncate text-xs text-slate-500">{action.details}</p>
                    )}
                    <div className="mt-1 flex items-center gap-2">
                      <span className="text-[10px] text-slate-600">
                        {formatTime(action.created_at)}
                      </span>
                      <span className="text-[10px] text-slate-700 font-mono">
                        #{action.target_id}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </ScrollArea>

        <div className="flex items-center justify-between border-t border-slate-200 pt-3">
          <p className="text-xs text-slate-500">
            Показано: {filtered.length} из {actions.length} записей
          </p>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Закрыть
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
