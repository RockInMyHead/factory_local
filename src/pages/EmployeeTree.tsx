import { WarehouseHeader } from '@/components/warehouse/WarehouseHeader';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, GitBranch, Loader2, Minus, Plus, Save, ShieldCheck, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuthStore } from '@/store/authStore';

type TreeEmployee = {
  id: number;
  login: string;
  role: 'director' | 'employee';
  warehouseRole: string;
  createdByUserId: number | null;
  importanceRank: number;
  permissions: string[];
  isCurrentUser?: boolean;
};

type Draft = {
  createdByUserId: number | null;
  importanceRank: number;
};

const ROLE_LABELS: Record<TreeEmployee['role'], string> = {
  director: 'Пользователь с доступом директора',
  employee: 'Сотрудник',
};

function safeRank(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

const PERMISSION_LABELS: Record<string, string> = {
  view_warehouse: 'Просмотр склада',
  edit_warehouse: 'Редактирование склада',
  scanner: 'QR-сканер',
  actions: 'Раздел действий',
  receiving: 'Приемка',
  inventory: 'Инвентаризация',
  navigation: 'Маршруты',
  printer: 'Печать',
  print_constructor: 'Конструктор этикеток',
  ai_chat: 'Чат с ИИ',
  manage_employees: 'Управление сотрудниками',
};

function permissionLabels(ids: string[]) {
  return ids.map((id) => PERMISSION_LABELS[id] || id);
}

function sanitizeEmployeeTreeRows(rows: TreeEmployee[]) {
  const ids = new Set(rows.map((employee) => employee.id));
  return rows.map((employee) => {
    const creatorId = employee.createdByUserId;
    if (!creatorId || creatorId === employee.id || !ids.has(creatorId)) {
      return { ...employee, createdByUserId: null };
    }
    return employee;
  });
}

function buildTree(employees: TreeEmployee[]) {
  const byId = new Map(employees.map((employee) => [employee.id, employee]));
  const children = new Map<number, TreeEmployee[]>();
  const roots: TreeEmployee[] = [];
  const levelById = new Map<number, number>();
  const fallbackRoot =
    employees.find((employee) => !employee.createdByUserId) ||
    employees.find((employee) => employee.role === 'director') ||
    employees[0];

  for (const employee of employees) {
    const parentId = employee.createdByUserId;
    if (parentId && byId.has(parentId) && parentId !== employee.id) {
      children.set(parentId, [...(children.get(parentId) || []), employee]);
    } else if (fallbackRoot && employee.id !== fallbackRoot.id && employee.role === 'employee') {
      children.set(fallbackRoot.id, [...(children.get(fallbackRoot.id) || []), employee]);
    } else {
      roots.push(employee);
    }
  }

  const sortEmployees = (items: TreeEmployee[]) =>
    [...items].sort((a, b) => {
      if (b.importanceRank !== a.importanceRank) return b.importanceRank - a.importanceRank;
      if (a.role !== b.role) return a.role === 'director' ? -1 : 1;
      return a.login.localeCompare(b.login, 'ru');
    });

  const assignLevels = (items: TreeEmployee[], level: number, path = new Set<number>()) => {
    for (const item of items) {
      if (path.has(item.id)) continue;
      levelById.set(item.id, level);
      assignLevels(children.get(item.id) || [], level + 1, new Set(path).add(item.id));
    }
  };
  assignLevels(sortEmployees(roots), 1);

  return {
    byId,
    roots: sortEmployees(roots),
    levelById,
    childrenByParent: new Map(Array.from(children.entries()).map(([id, items]) => [id, sortEmployees(items)])),
  };
}

export default function EmployeeTree() {
  const token = useAuthStore((s) => s.token);
  const [employees, setEmployees] = useState<TreeEmployee[]>([]);
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ pointerId: number; x: number; y: number; panX: number; panY: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const authHeaders = useCallback(
    () => (token ? { Authorization: `Bearer ${token}` } : undefined),
    [token],
  );

  const loadTree = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/director/employee-tree', { headers: authHeaders() });
      const data = (await res.json().catch(() => ({}))) as { employees?: TreeEmployee[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Не удалось загрузить древо работников');
      const rows = sanitizeEmployeeTreeRows(data.employees || []);
      setEmployees(rows);
      setSelectedId((current) => current ?? rows.find((employee) => employee.isCurrentUser)?.id ?? rows[0]?.id ?? null);
      setDrafts(
        Object.fromEntries(
          rows.map((employee) => [
            employee.id,
            {
              createdByUserId: employee.createdByUserId,
              importanceRank: safeRank(employee.importanceRank),
            },
          ]),
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки дерева');
    } finally {
      setLoading(false);
    }
  }, [authHeaders, token]);

  useEffect(() => {
    void loadTree();
  }, [loadTree]);

  const tree = useMemo(() => buildTree(employees), [employees]);
  const currentEmployee = useMemo(() => employees.find((employee) => employee.isCurrentUser) || null, [employees]);
  const selectedEmployee = useMemo(
    () => employees.find((employee) => employee.id === selectedId) || tree.roots[0] || null,
    [employees, selectedId, tree.roots],
  );
  const selectedLevel = selectedEmployee ? tree.levelById.get(selectedEmployee.id) || 1 : 1;
  const currentLevel = currentEmployee ? tree.levelById.get(currentEmployee.id) || 1 : 1;
  const canManageSelectedCreator = Boolean(
    selectedEmployee &&
      currentEmployee &&
      currentLevel < selectedLevel,
  );
  const possibleParents = useMemo(
    () =>
      employees.filter((employee) => {
        if (!selectedEmployee || employee.id === selectedEmployee.id) return false;
        if (employee.role !== 'director' && employee.role !== 'employee') return false;
        return (tree.levelById.get(employee.id) || 1) < selectedLevel;
      }),
    [employees, selectedEmployee, selectedLevel, tree.levelById],
  );
  const selectedDraft = selectedEmployee ? drafts[selectedEmployee.id] : null;
  const selectedCreatorId =
    selectedEmployee && selectedDraft?.createdByUserId !== selectedEmployee.id
      ? selectedDraft?.createdByUserId || null
      : null;
  const selectedCreatorLogin = selectedCreatorId ? tree.byId.get(selectedCreatorId)?.login || 'не найден' : null;
  const selectedChildren = selectedEmployee ? tree.childrenByParent.get(selectedEmployee.id) || [] : [];
  const clampZoom = (value: number) => Math.max(0.45, Math.min(2.4, value));

  const updateDraft = (employeeId: number, patch: Partial<Draft>) => {
    setDrafts((current) => ({
      ...current,
      [employeeId]: {
        createdByUserId: current[employeeId]?.createdByUserId ?? null,
        importanceRank: current[employeeId]?.importanceRank ?? 0,
        ...patch,
      },
    }));
  };

  const saveNode = async (employee: TreeEmployee) => {
    if (!token) return;
    const draft = drafts[employee.id];
    if (!draft) return;
    setSavingId(employee.id);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/director/employees/${employee.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          createdByUserId: draft.createdByUserId,
          importanceRank: tree.levelById.get(employee.id) || 1,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Не удалось обновить иерархию');
      setSuccess(`Связка для ${employee.login} обновлена`);
      await loadTree();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка сохранения');
    } finally {
      setSavingId(null);
    }
  };

  const renderGraphNode = (employee: TreeEmployee, path = new Set<number>()) => {
    const children = tree.childrenByParent.get(employee.id) || [];
    const hasCycle = path.has(employee.id);
    const nextPath = new Set(path).add(employee.id);
    const isSelected = selectedEmployee?.id === employee.id;
    const nodeText = employee.login.length > 12 ? employee.login.slice(0, 10) + '...' : employee.login;
    const level = tree.levelById.get(employee.id) || 1;

    return (
      <div key={employee.id} className="flex shrink-0 flex-col items-center">
        <button
          type="button"
          onClick={() => setSelectedId(employee.id)}
          title={`${employee.login} · ${employee.warehouseRole}`}
          className={`relative z-10 flex min-h-12 min-w-12 max-w-[132px] select-none items-center justify-center rounded-full border px-3 text-center text-sm font-black leading-tight text-slate-950 shadow-[0_8px_18px_rgba(14,165,233,0.22)] transition ${
            isSelected
              ? 'border-sky-500 bg-sky-300 ring-4 ring-sky-100'
              : 'border-sky-300 bg-sky-200 hover:bg-sky-300'
          } ${employee.role === 'director' ? 'h-14 min-w-14' : ''}`}
        >
          <span className="max-w-[110px] truncate">{nodeText}</span>
          <span className="absolute -bottom-3 rounded-full bg-white px-2 py-0.5 text-[9px] font-black text-sky-700 shadow-sm">
            {level}
          </span>
          {employee.isCurrentUser && (
            <span className="absolute -right-2 -top-2 rounded-full bg-emerald-100 px-2 py-0.5 text-[9px] font-black uppercase text-emerald-700">
              вы
            </span>
          )}
        </button>

        {!hasCycle && children.length > 0 && (
          <div className="flex flex-col items-center">
            <div className="h-8 w-[5px] rounded-full bg-emerald-400" />
            <div className="relative flex items-start justify-center gap-9 pt-8">
              {children.length > 1 && (
                <div className="absolute left-[24px] right-[24px] top-0 h-[5px] rounded-full bg-emerald-400" />
              )}
              {children.map((child) => (
                <div key={child.id} className="relative flex flex-col items-center">
                  <div className="absolute -top-8 h-8 w-[5px] rounded-full bg-emerald-400" />
                  {renderGraphNode(child, nextPath)}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[radial-gradient(circle_at_top_left,_rgba(29,78,216,0.12),_transparent_35%),linear-gradient(180deg,#f7f9fc_0%,#edf2f8_100%)] text-slate-900">
      <div className="pointer-events-none fixed inset-0 -z-10 bg-[linear-gradient(rgba(15,23,42,0.05)_1px,transparent_1px),linear-gradient(90deg,rgba(15,23,42,0.05)_1px,transparent_1px)] bg-[size:36px_36px] [mask-image:linear-gradient(180deg,rgba(0,0,0,0.7),transparent_85%)]" />
      <WarehouseHeader />
      <section aria-label="Действия страницы" className="flex items-center gap-4 px-5 py-4 md:px-8">
        <Link
          to="/employees"
          className="rounded-full border border-slate-200 bg-white/85 px-4 py-2 text-sm font-bold text-slate-700 shadow-[0_10px_32px_rgba(15,23,42,0.05)] backdrop-blur-md transition hover:text-slate-950"
        >
          ← Назад
        </Link>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-black uppercase tracking-[0.32em] text-slate-500">Employee Tree</p>
          <h1 className="truncate text-2xl font-black tracking-[-0.04em] text-slate-950 md:text-4xl">Древо работников</h1>
        </div>
        <div className="hidden rounded-2xl bg-white/75 px-4 py-2 text-xs font-bold text-slate-600 shadow-sm md:block">
          Перетаскивайте поле мышкой, колесо меняет масштаб
        </div>
      </section>

      <main className="grid h-[calc(100vh-92px)] gap-4 px-4 pb-4 lg:grid-cols-[340px_1fr_360px]">
        <aside className="overflow-y-auto rounded-[2rem] border border-white/70 bg-white/85 p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)] backdrop-blur-md">
          <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.28em] text-slate-500">
            <Users className="h-4 w-4 text-sky-600" />
            Карточка сотрудника
          </p>
          {selectedEmployee ? (
            <div className="mt-4 space-y-4">
              <div className="rounded-[1.5rem] border border-sky-100 bg-sky-50/70 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="min-w-0 break-words text-2xl font-black tracking-[-0.04em] text-slate-950">
                    {selectedEmployee.login}
                  </h2>
                  {selectedEmployee.isCurrentUser && (
                    <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.12em] text-emerald-700 ring-1 ring-emerald-100">
                      Вы
                    </span>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap gap-2 text-[10px] font-black uppercase tracking-[0.1em]">
                  <span className="max-w-full rounded-full bg-white px-3 py-1 text-sky-700 ring-1 ring-sky-100 [overflow-wrap:anywhere]">
                    {selectedEmployee.warehouseRole}
                  </span>
                  <span className="rounded-full bg-amber-50 px-3 py-1 text-amber-700 ring-1 ring-amber-100">
                    Важность {selectedLevel}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl bg-slate-50 p-3">
                  <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Подчинённые</p>
                  <p className="mt-1 text-2xl font-black text-slate-950">{selectedChildren.length}</p>
                </div>
                <div className="rounded-2xl bg-slate-50 p-3">
                  <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Права</p>
                  <p className="mt-1 text-2xl font-black text-slate-950">{selectedEmployee.permissions.length}</p>
                </div>
              </div>

              <div className="rounded-2xl bg-slate-50 p-4">
                <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Создатель</p>
                <p className="mt-2 break-words text-sm font-bold text-slate-700">{selectedCreatorLogin ?? 'не указан'}</p>
              </div>

              <div className="rounded-2xl bg-slate-50 p-4">
                <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Права доступа</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {permissionLabels(selectedEmployee.permissions).length > 0 ? (
                    permissionLabels(selectedEmployee.permissions).map((label) => (
                      <span key={label} className="max-w-full rounded-full bg-white px-3 py-1.5 text-[10px] font-bold uppercase leading-tight tracking-[0.04em] text-slate-600 ring-1 ring-slate-100 [overflow-wrap:anywhere]">
                        {label}
                      </span>
                    ))
                  ) : (
                    <span className="rounded-full bg-white px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.04em] text-slate-500 ring-1 ring-slate-100">
                      Нет прав
                    </span>
                  )}
                </div>
              </div>

              {selectedChildren.length > 0 && (
                <div className="rounded-2xl bg-slate-50 p-4">
                  <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Прямые сотрудники</p>
                  <div className="mt-3 space-y-2">
                    {selectedChildren.map((child) => (
                      <button
                        key={child.id}
                        type="button"
                        onClick={() => setSelectedId(child.id)}
                        className="block w-full rounded-2xl bg-white px-3 py-2 text-left text-sm font-bold text-slate-700 ring-1 ring-slate-100 transition hover:text-sky-700"
                      >
                        {child.login}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="mt-4 rounded-3xl border border-dashed border-slate-200 bg-white/70 p-6 text-center text-sm font-semibold text-slate-500">
              Выберите узел на дереве
            </div>
          )}
        </aside>
        <section className="relative overflow-hidden rounded-[2rem] border border-white/70 bg-white/70 shadow-[0_18px_40px_rgba(15,23,42,0.06)] backdrop-blur-md">
          <div className="absolute left-4 top-4 z-20 flex flex-wrap items-center gap-2">
          <Link
            to="/employees"
            className="inline-flex items-center gap-2 rounded-2xl border border-white/80 bg-white px-4 py-2 text-xs font-black uppercase tracking-[0.14em] text-slate-700 shadow-[0_12px_24px_rgba(15,23,42,0.06)] transition hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" />
            К дашборду
          </Link>
          <div className="flex items-center gap-2 rounded-2xl bg-sky-50 px-4 py-2 text-xs font-black uppercase tracking-[0.14em] text-sky-700 shadow-sm">
            <GitBranch className="h-4 w-4" />
            Уровень = важность
          </div>
          <button
            type="button"
            onClick={() => setZoom((value) => clampZoom(value - 0.1))}
            className="inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-white text-slate-700 shadow-sm transition hover:bg-slate-50"
            title="Отдалить"
          >
            <Minus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setZoom((value) => clampZoom(value + 0.1))}
            className="inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-white text-slate-700 shadow-sm transition hover:bg-slate-50"
            title="Приблизить"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setPan({ x: 0, y: 0 });
              setZoom(1);
            }}
            className="inline-flex h-10 items-center justify-center rounded-2xl bg-white px-3 text-xs font-black uppercase tracking-[0.12em] text-slate-700 shadow-sm transition hover:bg-slate-50"
          >
            Сброс
          </button>
        </div>

        {(error || success) && (
          <div
            className={`absolute bottom-4 left-4 z-20 rounded-2xl border px-4 py-3 text-sm font-semibold shadow-lg ${
              error ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'
            }`}
          >
            {error || success}
          </div>
        )}

          {loading ? (
            <div className="flex h-full items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-sky-600" />
            </div>
          ) : employees.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <Users className="h-8 w-8 text-slate-400" />
              <p className="mt-3 text-sm font-semibold text-slate-500">Сотрудников пока нет</p>
            </div>
          ) : (
            <div
              className="h-full cursor-grab select-none overflow-hidden active:cursor-grabbing"
              onWheel={(e) => {
                e.preventDefault();
                setZoom((value) => clampZoom(value + (e.deltaY > 0 ? -0.08 : 0.08)));
              }}
              onPointerDown={(e) => {
                if (e.button !== 0 || (e.target as HTMLElement).closest('button,select,input,a')) return;
                e.preventDefault();
                dragRef.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                const drag = dragRef.current;
                if (!drag || drag.pointerId !== e.pointerId) return;
                setPan({ x: drag.panX + e.clientX - drag.x, y: drag.panY + e.clientY - drag.y });
              }}
              onPointerUp={(e) => {
                if (dragRef.current?.pointerId === e.pointerId) dragRef.current = null;
              }}
              onPointerCancel={() => {
                dragRef.current = null;
              }}
            >
              <div
                className="flex min-h-full min-w-full items-center justify-center p-20"
                style={{
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                  transformOrigin: 'center center',
                }}
              >
                <div className="flex min-w-max items-start justify-center gap-14">
                  {tree.roots.map((employee) => renderGraphNode(employee))}
                </div>
              </div>
            </div>
          )}
        </section>

        <aside className="overflow-y-auto rounded-[2rem] border border-white/70 bg-white/85 p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)] backdrop-blur-md">
          <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.28em] text-slate-500">
            <ShieldCheck className="h-4 w-4 text-sky-600" />
            Выбранный сотрудник
          </p>
          {selectedEmployee ? (
            <div className="mt-4 space-y-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="break-words text-2xl font-black tracking-[-0.04em] text-slate-950">{selectedEmployee.login}</h2>
                  {selectedEmployee.isCurrentUser && (
                    <span className="rounded-full bg-emerald-50 px-3 py-1 text-[10px] font-black uppercase tracking-[0.14em] text-emerald-700">
                      Вы
                    </span>
                  )}
                </div>
                <div className="mt-2 flex flex-wrap gap-2 text-[10px] font-black uppercase tracking-[0.14em]">
                  <span className="rounded-full bg-sky-50 px-3 py-1 text-sky-700">{selectedEmployee.warehouseRole}</span>
                  <span className="rounded-full bg-slate-100 px-3 py-1 text-slate-600">{ROLE_LABELS[selectedEmployee.role]}</span>
                  <span className="rounded-full bg-amber-50 px-3 py-1 text-amber-700">Важность {selectedLevel}</span>
                </div>
                <p className="mt-3 text-sm text-slate-500">
                  Создатель:{' '}
                  {drafts[selectedEmployee.id]?.createdByUserId
                    ? tree.byId.get(drafts[selectedEmployee.id].createdByUserId || 0)?.login || 'не найден'
                    : 'не указан'}
                </p>
              </div>

              <div className="rounded-3xl bg-slate-50 p-4 text-sm text-slate-600">
                Важность считается автоматически по уровню дерева: верхний сотрудник — 1, его сотрудники — 2, следующий уровень — 3.
              </div>

              <label className="block">
                <span className="mb-1 block text-[10px] font-black uppercase tracking-[0.18em] text-slate-500">
                  Куратор / кто создал
                </span>
                <select
                  value={drafts[selectedEmployee.id]?.createdByUserId ?? ''}
                  disabled={!canManageSelectedCreator}
                  onChange={(e) =>
                    updateDraft(selectedEmployee.id, {
                      createdByUserId: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                  className="w-full rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-900 outline-none focus:border-sky-500 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400"
                >
                  <option value="">Не указан</option>
                  {possibleParents
                    .filter((candidate) => candidate.id !== selectedEmployee.id)
                    .map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        {candidate.login}
                      </option>
                    ))}
                </select>
              </label>

              <button
                type="button"
                onClick={() => void saveNode(selectedEmployee)}
                disabled={savingId === selectedEmployee.id || !canManageSelectedCreator}
                className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-slate-950 px-4 text-xs font-black uppercase tracking-[0.14em] text-white shadow-[0_14px_26px_rgba(15,23,42,0.16)] transition hover:bg-slate-800 disabled:cursor-wait disabled:opacity-60"
              >
                {savingId === selectedEmployee.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                Сохранить связь
              </button>
            </div>
          ) : (
            <div className="mt-4 rounded-3xl border border-dashed border-slate-200 bg-white/70 p-6 text-center text-sm font-semibold text-slate-500">
              Выберите узел на дереве
            </div>
          )}
        </aside>
      </main>
    </div>
  );
}
