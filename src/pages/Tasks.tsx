import { WarehouseHeader } from '@/components/warehouse/WarehouseHeader';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Loader2, Plus, QrCode, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { SiteFooter } from '@/components/home/SiteChrome';
import './Tasks.css';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { canUser, useAuthStore } from '@/store/authStore';
import { completeTask, createTask, fetchTasks, markTaskProblem, type WarehouseTask } from '@/lib/taskApi';
import { notifyNewWarehouseTasks } from '@/lib/taskAlerts';

type TaskQrInputs = Record<number, { sourceScan: string; destinationScan: string }>;

type Employee = {
  id: number;
  login: string;
  displayName?: string;
  fullName?: string;
  role: string;
  permissions: string[];
  createdByUserId?: number | null;
};

function formatDate(value: string) {
  if (!value) return 'Без срока';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function statusLabel(task: WarehouseTask) {
  if (task.status === 'done') return 'Выполнено';
  if (task.status === 'problem') return 'Есть проблема';
  return task.type === 'move' ? 'Нужно перенести' : 'Открыта';
}

function statusClass(task: WarehouseTask) {
  if (task.status === 'done') return 'bg-emerald-50 text-emerald-700 ring-emerald-100';
  if (task.status === 'problem') return 'bg-rose-50 text-rose-700 ring-rose-100';
  return 'bg-sky-50 text-sky-700 ring-sky-100';
}

function inputClassName(extra = '') {
  return `min-h-12 w-full rounded-2xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-950 outline-none transition placeholder:text-slate-400 focus:border-sky-400 focus:ring-4 focus:ring-sky-100 ${extra}`;
}

function taskRequiresQrConfirmation(task: WarehouseTask) {
  return task.type === 'move' && Boolean(task.payload?.requiresQrConfirmation);
}

function taskTargetLabel(task: WarehouseTask) {
  const target = task.payload?.target;
  if (!target || typeof target !== 'object' || Array.isArray(target)) return '';
  const label = (target as { label?: unknown }).label;
  return typeof label === 'string' ? label : '';
}

function displayPerson(name?: string, login?: string) {
  return name || login || '—';
}

function canActOnTask(task: WarehouseTask, userId?: number) {
  return task.status === 'open' && task.assigneeId === userId;
}

function subordinateEmployees(employees: Employee[], userId: number | undefined, isDirector: boolean) {
  if (isDirector || !userId) return employees;
  const subordinateIds = new Set<number>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const employee of employees) {
      if (subordinateIds.has(employee.id)) continue;
      const parentId = Number(employee.createdByUserId || 0);
      if (parentId === userId || subordinateIds.has(parentId)) {
        subordinateIds.add(employee.id);
        changed = true;
      }
    }
  }
  return employees.filter((employee) => subordinateIds.has(employee.id));
}

export default function Tasks() {
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const canManage = canUser(user, 'manage_employees');
  const [filter, setFilter] = useState<'all' | 'open' | 'problem' | 'done'>('open');
  const [search, setSearch] = useState('');
  const [tasks, setTasks] = useState<WarehouseTask[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [taskType, setTaskType] = useState<'manual' | 'move'>('manual');
  const [sourceQrId, setSourceQrId] = useState('');
  const [targetQrId, setTargetQrId] = useState('');
  const [targetLabel, setTargetLabel] = useState('');
  const [qrInputs, setQrInputs] = useState<TaskQrInputs>({});
  const seenOpenTaskIdsRef = useRef<Set<number> | null>(null);

  const openTasks = useMemo(() => tasks.filter((task) => task.status === 'open'), [tasks]);
  const visibleTasks = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('ru-RU');
    return tasks.filter(task => (filter === 'all' || task.status === filter) &&
      [task.title, task.description, task.assigneeName, task.assigneeLogin].some(value => value?.toLocaleLowerCase('ru-RU').includes(query)));
  }, [tasks, filter, search]);
  const availableAssignees = useMemo(
    () => subordinateEmployees(employees, user?.id, user?.role === 'director' || user?.role === 'admin'),
    [employees, user],
  );

  const load = async (options: { silent?: boolean; notify?: boolean } = {}) => {
    if (!token) return;
    if (!options.silent) setLoading(true);
    try {
      const [tasksResponse, employeesResponse] = await Promise.all([
        fetchTasks(token, false),
        canManage
          ? fetch('/api/director/employees', { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json())
          : Promise.resolve({ employees: [] }),
      ]);
      const nextTasks = tasksResponse.tasks;
      const openTaskIds = new Set(nextTasks.filter((task) => task.status === 'open').map((task) => task.id));
      const previousOpenTaskIds = seenOpenTaskIdsRef.current;

      if (options.notify && previousOpenTaskIds) {
        const newTasks = nextTasks.filter((task) => task.status === 'open' && !previousOpenTaskIds.has(task.id));
        if (newTasks.length > 0) {
          notifyNewWarehouseTasks(newTasks.length, newTasks[0]?.title);
        }
      }

      seenOpenTaskIdsRef.current = openTaskIds;
      setTasks(nextTasks);
      setEmployees((employeesResponse.employees || []).filter((employee: Employee) => employee.role === 'employee'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось загрузить задачи');
    } finally {
      if (!options.silent) setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load({ silent: true, notify: true }), 8_000);
    const handleRefresh = () => void load({ silent: true, notify: true });
    const handleVisible = () => {
      if (document.visibilityState === 'visible') handleRefresh();
    };

    window.addEventListener('focus', handleRefresh);
    document.addEventListener('visibilitychange', handleVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', handleRefresh);
      document.removeEventListener('visibilitychange', handleVisible);
    };
  }, [token, canManage]);

  const handleCreate = async () => {
    if (!token) return;
    setSaving(true);
    try {
      const { task } = await createTask(token, {
        title,
        description,
        assigneeId: Number(assigneeId),
        dueAt,
        type: taskType,
        sourceQrId: taskType === 'move' ? sourceQrId : undefined,
        targetQrId: taskType === 'move' ? targetQrId : undefined,
        targetLabel: taskType === 'move' ? targetLabel : undefined,
      });
      setTasks((current) => [task, ...current]);
      setTitle('');
      setDescription('');
      setAssigneeId('');
      setDueAt('');
      setTaskType('manual');
      setSourceQrId('');
      setTargetQrId('');
      setTargetLabel('');
      toast.success('Задача назначена');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось создать задачу');
    } finally {
      setSaving(false);
    }
  };

  const updateTask = (updated: WarehouseTask) => {
    setTasks((current) => current.map((task) => (task.id === updated.id ? updated : task)));
  };

  const setTaskQrInput = (taskId: number, field: 'sourceScan' | 'destinationScan', value: string) => {
    setQrInputs((current) => ({
      ...current,
      [taskId]: {
        sourceScan: current[taskId]?.sourceScan || '',
        destinationScan: current[taskId]?.destinationScan || '',
        [field]: value,
      },
    }));
  };

  const handleComplete = async (task: WarehouseTask) => {
    if (!token) return;
    const confirmation = taskRequiresQrConfirmation(task) ? qrInputs[task.id] : undefined;
    try {
      const { task: updated } = await completeTask(token, task.id, confirmation);
      updateTask(updated);
      setQrInputs((current) => {
        const { [task.id]: _done, ...rest } = current;
        return rest;
      });
      toast.success('Задача выполнена');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось закрыть задачу');
    }
  };

  const handleProblem = async (task: WarehouseTask) => {
    if (!token) return;
    const problemText = window.prompt('Что мешает выполнить задачу? Можно оставить пустым.') || '';
    try {
      const { task: updated } = await markTaskProblem(token, task.id, problemText);
      updateTask(updated);
      toast.warning('Проблема по задаче отмечена');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось отметить проблему');
    }
  };

  return (
    <div className="tasks-site">
      <WarehouseHeader />
      <main className="tasks-page">
        <div className="tasks-page__heading"><h1>Задачи склада</h1><p>Работа сотрудников и перемещения товаров под контролем.</p></div>
      <div className="space-y-6">
        <div className="rounded-3xl border border-white/70 bg-white/85 p-5 shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-slate-400">На контроле</p>
              <p className="mt-1 text-2xl font-black text-slate-950">Открытые задачи · {openTasks.length}</p>
            </div>
            <Button variant="outline" className="border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-950" onClick={() => void load()} disabled={loading}>
              {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
              Обновить
            </Button>
          </div>
        </div>

        {canManage && (
          <details className="tasks-create rounded-3xl border border-white/70 bg-white/90 p-5">
            <summary className="mb-4 flex items-center gap-2">
              <span className="text-lg font-black text-slate-950">Новая задача</span>
            </summary>
            <div className="grid gap-3 md:grid-cols-2">
              <label className="block">
                <span className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.16em] text-slate-500">Тип задачи</span>
                <select
                  value={taskType}
                  onChange={(e) => setTaskType(e.target.value === 'move' ? 'move' : 'manual')}
                  className={inputClassName()}
                >
                  <option value="manual">Обычная задача</option>
                  <option value="move">Перенос с QR-подтверждением</option>
                </select>
              </label>
              <label className="block">
                <span className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.16em] text-slate-500">Название задачи</span>
                <Input className={inputClassName()} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Например: перенести палету" />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.16em] text-slate-500">Исполнитель задачи</span>
              <select
                value={assigneeId}
                onChange={(e) => setAssigneeId(e.target.value)}
                className={inputClassName()}
              >
                <option value="">Ответственный сотрудник</option>
                {availableAssignees.map((employee) => (
                  <option key={employee.id} value={employee.id}>{employee.displayName || employee.fullName || employee.login}</option>
                ))}
              </select>
              </label>
              <label className="block">
                <span className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.16em] text-slate-500">Крайний срок</span>
                <Input className={inputClassName()} type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
              </label>
              {taskType === 'move' && (
                <div className="md:col-span-2 rounded-3xl border border-sky-100 bg-sky-50/70 p-4">
                  <div className="mb-3 flex items-start gap-3">
                    <QrCode className="mt-0.5 h-5 w-5 shrink-0 text-sky-700" />
                    <div>
                      <h3 className="text-sm font-black text-slate-950">QR-подтверждение переноса</h3>
                      <p className="mt-1 text-xs font-semibold leading-5 text-slate-600">
                        Сюда можно вставить значение QR или просто навести USB-сканер в нужное поле. Сотрудник сможет закрыть задачу только после скана этого объекта и места назначения.
                      </p>
                    </div>
                  </div>
                  <div className="grid gap-3 md:grid-cols-3">
                    <label className="block">
                      <span className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.16em] text-slate-500">QR объекта</span>
                      <Input
                        className={inputClassName('font-mono')}
                        value={sourceQrId}
                        onChange={(e) => setSourceQrId(e.target.value)}
                        placeholder="Коробка / палета / товар"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.16em] text-slate-500">QR места назначения</span>
                      <Input
                        className={inputClassName('font-mono')}
                        value={targetQrId}
                        onChange={(e) => setTargetQrId(e.target.value)}
                        placeholder="Палета / ячейка / стеллаж"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.16em] text-slate-500">Название места</span>
                      <Input
                        className={inputClassName()}
                        value={targetLabel}
                        onChange={(e) => setTargetLabel(e.target.value)}
                        placeholder="Напр. Стеллаж 2 · Палета 4"
                      />
                    </label>
                  </div>
                </div>
              )}
              <div className="md:col-span-2">
                <label className="block">
                  <span className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.16em] text-slate-500">Описание задачи</span>
                  <Textarea className={inputClassName('min-h-28 py-3 leading-6')} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Что нужно сделать, куда перенести, что проверить…" />
                </label>
              </div>
            </div>
            <Button
              className="mt-4"
              onClick={handleCreate}
              disabled={saving || !title.trim() || !assigneeId || (taskType === 'move' && (!sourceQrId.trim() || !targetQrId.trim()))}
            >
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
              Назначить
            </Button>
          </details>
        )}

        <div className="tasks-filters">
          <div role="group" aria-label="Статус задач">
            {([['open', 'Открытые'], ['problem', 'С проблемой'], ['done', 'Выполненные'], ['all', 'Все']] as const).map(([value, label]) => (
              <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}<span>{tasks.filter(task => value === 'all' || task.status === value).length}</span></button>
            ))}
          </div>
          <Input type="search" value={search} onChange={event => setSearch(event.target.value)} aria-label="Поиск задач" placeholder="Задача или исполнитель" />
        </div>
        <div className="overflow-hidden rounded-3xl border border-white/70 bg-white/90 shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
          {loading ? (
            <div className="rounded-3xl border border-white/70 bg-white/80 p-6 text-slate-500">Загружаем задачи…</div>
          ) : visibleTasks.length === 0 ? (
            <div className="rounded-3xl border border-white/70 bg-white/80 p-6 text-slate-500">{tasks.length === 0 ? "Задач пока нет." : "По выбранным условиям задач нет."}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-slate-100 bg-white">
                    <th className="px-5 py-4 text-[11px] font-black uppercase tracking-[0.12em] text-slate-500">Название</th>
                    <th className="bg-sky-50/70 px-5 py-4 text-[11px] font-black uppercase tracking-[0.12em] text-slate-500">Активность</th>
                    <th className="bg-cyan-50/80 px-5 py-4 text-[11px] font-black uppercase tracking-[0.12em] text-slate-500">Крайний срок</th>
                    <th className="px-5 py-4 text-[11px] font-black uppercase tracking-[0.12em] text-slate-500">Постановщик</th>
                    <th className="px-5 py-4 text-[11px] font-black uppercase tracking-[0.12em] text-slate-500">Исполнитель</th>
                    <th className="px-5 py-4 text-[11px] font-black uppercase tracking-[0.12em] text-slate-500">Действия</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleTasks.map((task) => (
                    <tr key={task.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/60">
                      <td className="max-w-[24rem] px-5 py-4 align-top">
                        <div className="font-black text-slate-950">{task.title}</div>
                        {task.description && <div className="mt-1 whitespace-pre-wrap text-sm leading-6 text-slate-600">{task.description}</div>}
                        {taskRequiresQrConfirmation(task) && taskTargetLabel(task) && (
                          <div className="mt-2 rounded-2xl bg-cyan-50 px-3 py-2 text-xs font-bold text-cyan-800">
                            Назначение: {taskTargetLabel(task)}
                          </div>
                        )}
                        {task.problemText && <div className="mt-2 rounded-2xl bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">Проблема: {task.problemText}</div>}
                      </td>
                      <td className="bg-sky-50/45 px-5 py-4 align-top">
                        <div className="flex flex-col gap-2">
                          <span className={`w-fit rounded-full px-3 py-1 text-[11px] font-black uppercase tracking-[0.12em] ring-1 ${statusClass(task)}`}>
                            {statusLabel(task)}
                          </span>
                          <span className="text-xs font-bold uppercase tracking-[0.12em] text-slate-400">
                            {task.type === 'move' ? 'Перенос внутри склада' : 'Обычная задача'}
                          </span>
                        </div>
                      </td>
                      <td className="bg-cyan-50/65 px-5 py-4 align-top text-sm font-bold text-slate-700">
                        <Clock className="mr-1.5 inline h-4 w-4 align-text-bottom text-cyan-700" />
                        {formatDate(task.dueAt)}
                      </td>
                      <td className="px-5 py-4 align-top text-sm font-bold text-slate-700">{displayPerson(task.createdByName, task.createdByLogin)}</td>
                      <td className="px-5 py-4 align-top text-sm font-bold text-slate-700">{displayPerson(task.assigneeName, task.assigneeLogin || 'сотрудник')}</td>
                      <td className="px-5 py-4 align-top">
                        {canActOnTask(task, user?.id) ? (
                          <div className="flex min-w-[18rem] flex-col gap-2">
                            {taskRequiresQrConfirmation(task) && (
                              <div className="grid gap-2">
                                <Input
                                  className={inputClassName('min-h-10 rounded-xl text-xs')}
                                  value={qrInputs[task.id]?.sourceScan || ''}
                                  onChange={(e) => setTaskQrInput(task.id, 'sourceScan', e.target.value)}
                                  placeholder="Скан QR коробки"
                                />
                                <Input
                                  className={inputClassName('min-h-10 rounded-xl text-xs')}
                                  value={qrInputs[task.id]?.destinationScan || ''}
                                  onChange={(e) => setTaskQrInput(task.id, 'destinationScan', e.target.value)}
                                  placeholder="Скан QR палеты / места"
                                />
                              </div>
                            )}
                            <div className="flex flex-wrap gap-2">
                              <Button
                                size="sm"
                                className="bg-emerald-600 text-white hover:bg-emerald-700"
                                onClick={() => void handleComplete(task)}
                                disabled={
                                  taskRequiresQrConfirmation(task) &&
                                  (!qrInputs[task.id]?.sourceScan.trim() || !qrInputs[task.id]?.destinationScan.trim())
                                }
                              >
                                <CheckCircle2 className="mr-2 h-4 w-4" />
                                {taskRequiresQrConfirmation(task) ? 'Подтвердить сканами' : 'Выполнено'}
                              </Button>
                            <Button size="sm" variant="outline" className="border-rose-200 bg-white text-rose-700 hover:bg-rose-50 hover:text-rose-800" onClick={() => void handleProblem(task)}>
                              <AlertTriangle className="mr-2 h-4 w-4" />
                              Сообщить о проблеме
                            </Button>
                            </div>
                          </div>
                        ) : task.status === 'open' ? (
                          <span className="text-xs font-bold uppercase tracking-[0.12em] text-slate-400">Ждём исполнителя</span>
                        ) : (
                          <span className="text-xs font-bold uppercase tracking-[0.12em] text-slate-400">Закрыта</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
      </main>
      <SiteFooter />
    </div>
  );
}
