import { useCallback, useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Ban,
  Boxes,
  CircleCheck,
  Database,
  Eye,
  EyeOff,
  GitBranch,
  Link2,
  Loader2,
  PackageCheck,
  Pencil,
  RefreshCw,
  Scale,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuthStore } from '@/store/authStore';
import { SiteFooter, SiteHeader } from '@/components/home/SiteChrome';
import './Employees.css';

type Employee = {
  id: number;
  login: string;
  fullName?: string;
  displayName?: string;
  photoUrl?: string;
  workTimeFrom?: string;
  workTimeTo?: string;
  workDays?: string[];
  password: string;
  role: 'director' | 'employee';
  warehouseRole: string;
  permissions: string[];
  createdByUserId?: number | null;
};

type EmployeeDashboardRow = Employee & {
  metrics: {
    totalActions: number;
    activeDays: number;
    byAction: Record<string, number>;
    byTarget: Record<string, number>;
    recent: Array<{
      at: string;
      action: string;
      target: string;
      name: string;
      details: string;
    }>;
  };
  assessment: {
    score: number;
    report: string;
    strengths?: string[];
    risks?: string[];
    source: 'metrics' | 'fallback' | 'llm' | 'llm-text';
  };
};

type WarehouseDashboard = {
  generatedAt: string;
  summary: {
    quantity: number;
    itemCards: number;
    shelves: number;
    pallets: number;
    boxes: number;
    linkedToOneC: number;
    linkedCardsToOneC: number;
    actionsToday: number;
  };
  oneC: {
    status: string;
    message?: string;
    matched: number;
    discrepancies: number;
    deficit: number;
    surplus: number;
    deficitUnits: number;
    surplusUnits: number;
  };
  discrepancies: Array<{
    oneCId: string;
    name: string;
    oneCQuantity: number | null;
    warehouseQuantity: number;
    difference: number;
    relatedActions: Array<{ user: string; action: string; time: string }>;
  }>;
  risks: Array<{
    id: string;
    severity: 'critical' | 'warning' | 'ok';
    title: string;
    count: number;
    description: string;
  }>;
  recentEvents: Array<{
    id: string;
    source: string;
    actionType: string;
    entityType: string;
    entityId: string;
    entityName: string;
    oneCId: string;
    quantityDelta: number | null;
    status: string;
    userLogin: string;
    createdAt: string;
  }>;
};

const PERMISSIONS = [
  { id: 'view_warehouse', label: 'Просмотр склада', group: 'Склад' },
  { id: 'edit_warehouse', label: 'Редактирование склада', group: 'Склад' },
  { id: 'view_production', label: 'Просмотр производства', group: 'Производство' },
  { id: 'edit_production', label: 'Планирование и операции производства', group: 'Производство' },
  { id: 'scanner', label: 'QR-сканер', group: 'Операции' },
  { id: 'actions', label: 'Раздел действий', group: 'Операции' },
  { id: 'receiving', label: 'Приемка', group: 'Операции' },
  { id: 'inventory', label: 'Инвентаризация', group: 'Операции' },
  { id: 'navigation', label: 'Маршруты', group: 'Операции' },
  { id: 'printer', label: 'Печать', group: 'Инструменты' },
  { id: 'print_constructor', label: 'Конструктор этикеток', group: 'Инструменты' },
  { id: 'ai_chat', label: 'Чат с ИИ', group: 'Инструменты' },
  { id: 'manage_employees', label: 'Управление сотрудниками', group: 'Управление' },
];

const DEFAULT_PERMISSIONS = ['view_warehouse'];
const DEFAULT_WAREHOUSE_ROLE = 'Сотрудник склада';
const WAREHOUSE_ROLE_PRESETS = ['Сотрудник склада', 'Кладовщик', 'Старший смены', 'Директор склада'];
const RESERVED_EMPLOYEE_LOGINS = new Set(['admin', 'administrator', 'root']);
const WORK_DAYS = [
  { id: 'mon', label: 'Пн' },
  { id: 'tue', label: 'Вт' },
  { id: 'wed', label: 'Ср' },
  { id: 'thu', label: 'Чт' },
  { id: 'fri', label: 'Пт' },
  { id: 'sat', label: 'Сб' },
  { id: 'sun', label: 'Вс' },
];
const DEFAULT_WORK_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri'];

function isReservedEmployeeLogin(login: string) {
  return RESERVED_EMPLOYEE_LOGINS.has(login.trim().toLowerCase());
}

function visibleEmployees<T extends { login: string; role?: string }>(rows: T[] | undefined) {
  return (rows ?? []).filter((row) => row.role !== 'admin' && !isReservedEmployeeLogin(row.login));
}

function visibleStaffEmployees<T extends { login: string; role?: string }>(rows: T[] | undefined) {
  return visibleEmployees(rows).filter((row) => row.role === 'employee');
}

function currentMonth() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function permissionLabels(ids: string[]) {
  return PERMISSIONS.filter((p) => ids.includes(p.id)).map((p) => p.label);
}

function employeeName(employee: Pick<Employee, 'login' | 'fullName' | 'displayName'>) {
  return employee.displayName || employee.fullName || employee.login;
}

function workDaysLabel(days?: string[]) {
  const selected = new Set(days || []);
  return WORK_DAYS.filter((day) => selected.has(day.id)).map((day) => day.label).join(', ') || 'Дни не указаны';
}

function toggleWorkDay(days: string[], dayId: string) {
  return days.includes(dayId) ? days.filter((day) => day !== dayId) : [...days, dayId];
}

function Avatar({ employee, size = 'md' }: { employee: Pick<Employee, 'photoUrl' | 'fullName' | 'displayName' | 'login'>; size?: 'sm' | 'md' | 'lg' }) {
  const className = size === 'lg' ? 'h-16 w-16 text-lg' : size === 'sm' ? 'h-9 w-9 text-xs' : 'h-11 w-11 text-sm';
  const initial = employeeName(employee).trim()[0]?.toUpperCase() || '?';
  return employee.photoUrl ? (
    <img src={employee.photoUrl} alt="" className={`${className} shrink-0 rounded-2xl object-cover ring-1 ring-slate-200`} />
  ) : (
    <span className={`${className} flex shrink-0 items-center justify-center rounded-2xl bg-slate-950 font-black text-white ring-1 ring-slate-200`}>
      {initial}
    </span>
  );
}

function scoreTone(score: number) {
  if (score >= 80) return 'bg-emerald-50 text-emerald-700 ring-emerald-100';
  if (score >= 55) return 'bg-amber-50 text-amber-700 ring-amber-100';
  return 'bg-rose-50 text-rose-700 ring-rose-100';
}

function dashboardDate(value: string) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

const ACTION_LABELS: Record<string, string> = {
  add: 'Добавлено',
  update: 'Изменено',
  remove: 'Удалено',
  add_one: 'Добавлена единица',
  remove_one: 'Убрана единица',
  move: 'Перемещено',
  products_request: 'Запрос к 1С',
  products_response: 'Ответ 1С',
  configuration_update: 'Настройки 1С',
  state_save: 'Сохранение склада',
};

export default function Employees() {
  const [query, setQuery] = useSearchParams();
  const requestedTab = query.get('tab');
  const activeTab = requestedTab === 'overview' || requestedTab === 'performance' ? requestedTab : 'staff';
  const [page, setPage] = useState(1);
  const [employeeSearch, setEmployeeSearch] = useState('');
  const token = useAuthStore((s) => s.token);
  const currentUser = useAuthStore((s) => s.user);
  const [employees, setEmployees] = useState<Employee[] | null>(null);
  const [dashboard, setDashboard] = useState<EmployeeDashboardRow[] | null>(null);
  const [warehouseDashboard, setWarehouseDashboard] = useState<WarehouseDashboard | null>(null);
  const [warehouseDashboardLoading, setWarehouseDashboardLoading] = useState(false);
  const [month, setMonth] = useState(currentMonth);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [createLogin, setCreateLogin] = useState('');
  const [createFullName, setCreateFullName] = useState('');
  const [createPhotoUrl, setCreatePhotoUrl] = useState('');
  const [createWorkTimeFrom, setCreateWorkTimeFrom] = useState('09:00');
  const [createWorkTimeTo, setCreateWorkTimeTo] = useState('18:00');
  const [createWorkDays, setCreateWorkDays] = useState<string[]>(DEFAULT_WORK_DAYS);
  const [createPassword, setCreatePassword] = useState('');
  const [createWarehouseRole, setCreateWarehouseRole] = useState(DEFAULT_WAREHOUSE_ROLE);
  const [showCreatePassword, setShowCreatePassword] = useState(false);
  const [createPermissions, setCreatePermissions] = useState<string[]>(DEFAULT_PERMISSIONS);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editPassword, setEditPassword] = useState('');
  const [editFullName, setEditFullName] = useState('');
  const [editPhotoUrl, setEditPhotoUrl] = useState('');
  const [editWorkTimeFrom, setEditWorkTimeFrom] = useState('');
  const [editWorkTimeTo, setEditWorkTimeTo] = useState('');
  const [editWorkDays, setEditWorkDays] = useState<string[]>(DEFAULT_WORK_DAYS);
  const [editWarehouseRole, setEditWarehouseRole] = useState('');
  const [editPermissions, setEditPermissions] = useState<string[]>([]);
  const [roleEditingId, setRoleEditingId] = useState<number | null>(null);
  const [roleDraft, setRoleDraft] = useState('');
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<number | null>(null);

  const assignablePermissions = useMemo(() => {
    if (!currentUser || currentUser.role === 'admin' || currentUser.role === 'director') return PERMISSIONS;
    const ownPermissions = new Set(['view_warehouse', ...currentUser.permissions]);
    return PERMISSIONS.filter((permission) => ownPermissions.has(permission.id));
  }, [currentUser]);

  const groupedPermissions = useMemo(() => {
    const groups = new Map<string, typeof PERMISSIONS>();
    for (const permission of assignablePermissions) {
      groups.set(permission.group, [...(groups.get(permission.group) || []), permission]);
    }
    return Array.from(groups.entries());
  }, [assignablePermissions]);

  const authHeaders = useCallback(
    () => (token ? { Authorization: `Bearer ${token}` } : undefined),
    [token],
  );

  const employeeLookup = useMemo(() => {
    const map = new Map<number, Employee>();
    for (const employee of employees ?? []) map.set(employee.id, employee);
    for (const employee of dashboard ?? []) {
      if (!map.has(employee.id)) map.set(employee.id, employee);
    }
    return map;
  }, [dashboard, employees]);

  const selectedEmployee = useMemo(() => {
    if (selectedEmployeeId === null) return null;
    return employeeLookup.get(selectedEmployeeId) ?? null;
  }, [employeeLookup, selectedEmployeeId]);

  const selectedDashboardRow = useMemo(() => {
    if (selectedEmployeeId === null) return null;
    return (dashboard ?? []).find((employee) => employee.id === selectedEmployeeId) ?? null;
  }, [dashboard, selectedEmployeeId]);

  const selectedCreator = selectedEmployee?.createdByUserId
    ? employeeLookup.get(selectedEmployee.createdByUserId)
    : null;

  const loadEmployees = useCallback(async () => {
    if (!token) return;
    setError(null);
    try {
      const res = await fetch('/api/director/employees', { headers: authHeaders() });
      const data = (await res.json().catch(() => ({}))) as { employees?: Employee[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Не удалось загрузить сотрудников');
      setEmployees(visibleStaffEmployees(data.employees));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки сотрудников');
    }
  }, [authHeaders, token]);

  const loadDashboard = useCallback(
    async (withAi = false) => {
      if (!token) return;
      if (withAi) setAiLoading(true);
      setDashboardLoading(true);
      setError(null);
      try {
        const query = new URLSearchParams({ month });
        if (withAi) query.set('assess', '1');
        const res = await fetch(`/api/director/employee-dashboard?${query.toString()}`, {
          headers: authHeaders(),
        });
        const data = (await res.json().catch(() => ({}))) as {
          employees?: EmployeeDashboardRow[];
          error?: string;
        };
        if (!res.ok) throw new Error(data.error || 'Не удалось собрать дашборд сотрудников');
        setDashboard(visibleEmployees(data.employees));
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Ошибка дашборда сотрудников');
      } finally {
        setDashboardLoading(false);
        setAiLoading(false);
      }
    },
    [authHeaders, month, token],
  );

  const loadWarehouseDashboard = useCallback(async () => {
    if (!token) return;
    setWarehouseDashboardLoading(true);
    try {
      const res = await fetch('/api/director/warehouse-dashboard', { headers: authHeaders() });
      const data = (await res.json().catch(() => ({}))) as WarehouseDashboard & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Не удалось собрать сводку склада');
      setWarehouseDashboard(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка сводки склада');
    } finally {
      setWarehouseDashboardLoading(false);
    }
  }, [authHeaders, token]);

  useEffect(() => {
    void loadEmployees();
  }, [loadEmployees]);

  useEffect(() => {
    void loadDashboard(false);
  }, [loadDashboard]);

  useEffect(() => {
    void loadWarehouseDashboard();
  }, [loadWarehouseDashboard]);

  useEffect(() => {
    setPage(1);
  }, [activeTab, month]);

  useEffect(() => {
    setCreateLogin('');
    setCreatePassword('');
    setCreateWarehouseRole(DEFAULT_WAREHOUSE_ROLE);
  }, []);

  const resetMessages = () => {
    setError(null);
    setSuccess(null);
  };

  const togglePermission = (
    permission: string,
    setter: Dispatch<SetStateAction<string[]>>,
  ) => {
    setter((prev) => (prev.includes(permission) ? prev.filter((p) => p !== permission) : [...prev, permission]));
  };

  const handlePhotoFile = (file: File | undefined, setter: Dispatch<SetStateAction<string>>) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Можно загрузить только изображение');
      return;
    }
    if (file.size > 700_000) {
      setError('Фото слишком большое. Загрузите изображение до 700 КБ.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setter(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => setError('Не удалось прочитать фото');
    reader.readAsDataURL(file);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    resetMessages();
    if (!createLogin.trim() || !createPassword.trim()) {
      setError('Логин и пароль обязательны');
      return;
    }
    if (isReservedEmployeeLogin(createLogin)) {
      setError('Логин admin зарезервирован для админки платформы. Создайте сотрудника с другим логином.');
      return;
    }
    try {
      const res = await fetch('/api/director/employees', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          login: createLogin.trim(),
          password: createPassword,
          fullName: createFullName,
          photoUrl: createPhotoUrl,
          workTimeFrom: createWorkTimeFrom,
          workTimeTo: createWorkTimeTo,
          workDays: createWorkDays,
          warehouseRole: createWarehouseRole,
          permissions: createPermissions,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Не удалось создать сотрудника');
      setSuccess(`Сотрудник ${createLogin.trim()} создан`);
      setCreateLogin('');
      setCreateFullName('');
      setCreatePhotoUrl('');
      setCreateWorkTimeFrom('09:00');
      setCreateWorkTimeTo('18:00');
      setCreateWorkDays(DEFAULT_WORK_DAYS);
      setCreatePassword('');
      setCreateWarehouseRole(DEFAULT_WAREHOUSE_ROLE);
      setCreatePermissions(DEFAULT_PERMISSIONS);
      await loadEmployees();
      await loadDashboard(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка создания сотрудника');
    }
  };

  const startEdit = (employee: Employee) => {
    setEditingId(employee.id);
    setEditPassword('');
    setEditFullName(employee.fullName || '');
    setEditPhotoUrl(employee.photoUrl || '');
    setEditWorkTimeFrom(employee.workTimeFrom || '09:00');
    setEditWorkTimeTo(employee.workTimeTo || '18:00');
    setEditWorkDays(employee.workDays?.length ? employee.workDays : DEFAULT_WORK_DAYS);
    setEditWarehouseRole(employee.warehouseRole || DEFAULT_WAREHOUSE_ROLE);
    const assignableIds = new Set(assignablePermissions.map((permission) => permission.id));
    setEditPermissions(employee.permissions.filter((permission) => assignableIds.has(permission)));
    resetMessages();
  };

  const handleUpdate = async (employeeId: number) => {
    if (!token) return;
    resetMessages();
    try {
      const body: Record<string, unknown> = { permissions: editPermissions };
      body.warehouseRole = editWarehouseRole;
      body.fullName = editFullName;
      body.photoUrl = editPhotoUrl;
      body.workTimeFrom = editWorkTimeFrom;
      body.workTimeTo = editWorkTimeTo;
      body.workDays = editWorkDays;
      if (editPassword.trim()) body.password = editPassword;
      const res = await fetch(`/api/director/employees/${employeeId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Не удалось обновить сотрудника');
      setSuccess('Сотрудник обновлен');
      setEditingId(null);
      setEditPassword('');
      await loadEmployees();
      await loadDashboard(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка обновления сотрудника');
    }
  };

  const startRoleEdit = (employee: Employee) => {
    setRoleEditingId(employee.id);
    setRoleDraft(employee.warehouseRole || DEFAULT_WAREHOUSE_ROLE);
    resetMessages();
  };

  const handleRoleUpdate = async (employee: Employee) => {
    if (!token) return;
    resetMessages();
    try {
      const res = await fetch(`/api/director/employees/${employee.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ warehouseRole: roleDraft }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Не удалось обновить роль сотрудника');
      setSuccess('Роль сотрудника обновлена');
      setRoleEditingId(null);
      setRoleDraft('');
      await loadEmployees();
      await loadDashboard(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка обновления роли сотрудника');
    }
  };

  const handleDelete = async (employee: Employee) => {
    if (!token) return;
    if (!window.confirm(`Удалить сотрудника ${employee.login}?`)) return;
    resetMessages();
    try {
      const res = await fetch(`/api/director/employees/${employee.id}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Не удалось удалить сотрудника');
      setSuccess(`Сотрудник ${employee.login} удален`);
      await loadEmployees();
      await loadDashboard(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка удаления сотрудника');
    }
  };

  const PermissionPicker = ({
    value,
    onToggle,
  }: {
    value: string[];
    onToggle: (id: string) => void;
  }) => (
    <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(9.75rem,1fr))]">
      {groupedPermissions.map(([group, permissions]) => (
        <div key={group} className="min-w-0 rounded-3xl border border-slate-200 bg-white/70 p-3">
          <p className="mb-2 text-[10px] font-black uppercase tracking-[0.18em] text-slate-400">{group}</p>
          <div className="flex flex-wrap gap-2">
            {permissions.map((permission) => (
              <button
                key={permission.id}
                type="button"
                onClick={() => onToggle(permission.id)}
                className={`inline-flex min-h-9 max-w-full items-center justify-center rounded-full px-3 py-2 text-center text-[9px] font-bold uppercase leading-tight tracking-[0.04em] transition-colors [overflow-wrap:anywhere] ${
                  value.includes(permission.id)
                    ? 'bg-[#306fb3] text-white shadow-[0_8px_20px_rgba(15,23,42,0.15)]'
                    : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {permission.label}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );

  const search = employeeSearch.trim().toLocaleLowerCase('ru');
  const filteredEmployees = (employees ?? []).filter((employee) =>
    `${employeeName(employee)} ${employee.login} ${employee.warehouseRole ?? ''}`.toLocaleLowerCase('ru').includes(search),
  );
  const total = activeTab === 'performance' ? dashboard?.length ?? 0 : filteredEmployees.length;
  const pageSize = activeTab === 'performance' ? 4 : 8;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(page, pageCount);
  const start = (currentPage - 1) * pageSize;

  const selectTab = (tab: string) => {
    const nextQuery = new URLSearchParams(query);
    nextQuery.set('tab', tab);
    setQuery(nextQuery, { preventScrollReset: true });
  };

  return (
    <div className="employees-page">
      <SiteHeader />
      <main className="employees-page__main">
        <header className="employees-page__hero">
          <div>
            <h1>Сотрудники</h1>
            <p>Управляйте доступом к складу и следите за работой команды.</p>
          </div>
          <div className="employees-page__hero-actions">
            {query.get('from') === 'account' && <Link to="/account">Вернуться в аккаунт</Link>}
            <Link to="/employees/tree" className="employees-page__button"><GitBranch size={16} /> Структура команды</Link>
          </div>
        </header>
        <nav className="employees-page__tabs" aria-label="Разделы страницы">
          {([['staff', 'Команда'], ['overview', 'Обзор склада'], ['performance', 'Эффективность']] as const).map(([tab, label]) => (
            <button key={tab} type="button" aria-current={activeTab === tab ? 'page' : undefined} onClick={() => selectTab(tab)}>{label}</button>
          ))}
        </nav>
      <div className="employees-page__content space-y-4">
        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}
        {success && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{success}</p>}
        {activeTab === 'overview' && <>
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={() => {
              void loadWarehouseDashboard();
              void loadDashboard(false);
            }}
            disabled={warehouseDashboardLoading || dashboardLoading}
            className="inline-flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs font-black uppercase tracking-[0.14em] text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${warehouseDashboardLoading || dashboardLoading ? 'animate-spin' : ''}`} />
            Обновить
          </button>
        </div>

        <section className="overflow-hidden rounded-[2rem] border bg-white/85">
          <div className="border-b border-blue-100 px-5 py-5 sm:px-6">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.3em] text-blue-700">
                  <Activity className="h-4 w-4" />
                  Состояние склада
                </p>
                <h2 className="mt-2 text-2xl font-black tracking-[-0.04em] sm:text-3xl">Операционная сводка</h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Link to="/app" className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-2 text-[10px] font-black uppercase tracking-[0.1em] text-[#263e66] transition hover:bg-blue-100">
                  Открыть склад <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
                <Link to="/actions/inventory" className="inline-flex items-center gap-1.5 rounded-full bg-sky-400 px-3 py-2 text-[10px] font-black uppercase tracking-[0.1em] text-slate-950 transition hover:bg-sky-300">
                  Инвентаризация <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
                <p className="w-full text-right text-xs text-slate-600">
                  {warehouseDashboard ? `Обновлено ${dashboardDate(warehouseDashboard.generatedAt)}` : 'Загрузка данных…'}
                </p>
              </div>
            </div>
          </div>

          <div className="grid gap-px bg-blue-50 sm:grid-cols-2 xl:grid-cols-5">
            {[
              { label: 'Товаров, ед.', value: warehouseDashboard?.summary.quantity ?? '—', hint: `${warehouseDashboard?.summary.itemCards ?? 0} карточек`, icon: PackageCheck },
              { label: 'Стеллажи', value: warehouseDashboard?.summary.shelves ?? '—', hint: `${warehouseDashboard?.summary.pallets ?? 0} палет`, icon: Boxes },
              { label: 'Номенклатура 1С', value: warehouseDashboard?.summary.linkedToOneC ?? '—', hint: `${warehouseDashboard?.summary.linkedCardsToOneC ?? 0} физических объектов`, icon: Link2 },
              { label: 'Позиций с расхождением', value: warehouseDashboard?.oneC.discrepancies ?? '—', hint: `${warehouseDashboard?.oneC.deficitUnits ?? 0} ед. недостача · ${warehouseDashboard?.oneC.surplusUnits ?? 0} ед. излишек`, icon: AlertTriangle },
              { label: 'Действия сегодня', value: warehouseDashboard?.summary.actionsToday ?? '—', hint: 'по журналу аудита', icon: Activity },
            ].map(({ label, value, hint, icon: Icon }) => (
              <div key={label} className="min-w-0 bg-[#306fb3] px-5 py-5">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-600">{label}</p>
                  <Icon className="h-4 w-4 text-blue-700" />
                </div>
                <p className="mt-2 text-3xl font-black tracking-[-0.05em]">{value}</p>
                <p className="mt-1 truncate text-xs text-slate-600">{hint}</p>
              </div>
            ))}
          </div>

          <div className="grid gap-5 p-5 sm:p-6 xl:grid-cols-[1.15fr_0.85fr]">
            <div className="rounded-3xl border border-blue-100 bg-[#f5f8fd] p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-600">Контроль остатков</p>
                  <h3 className="mt-1 text-xl font-black">Сверка с 1С</h3>
                </div>
                <span className={`rounded-full px-3 py-1.5 text-[10px] font-black uppercase tracking-[0.1em] ${
                  warehouseDashboard?.oneC.status === 'ok'
                    ? 'bg-emerald-400/15 text-emerald-800'
                    : 'bg-amber-400/15 text-amber-900'
                }`}>
                  {warehouseDashboard?.oneC.status === 'ok' ? '1С подключена' : warehouseDashboard?.oneC.message || '1С недоступна'}
                </span>
              </div>

              {(warehouseDashboard?.discrepancies.length ?? 0) > 0 ? (
                <div className="mt-4 space-y-2">
                  {warehouseDashboard!.discrepancies.slice(0, 6).map((row) => (
                    <div key={row.oneCId} className="grid gap-3 rounded-2xl bg-white px-4 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-[#263e66]">{row.name}</p>
                        <p className="mt-1 font-mono text-[11px] text-slate-600">{row.oneCId}</p>
                      </div>
                      <div className="flex items-center gap-3 text-xs">
                        <span className="text-slate-600">1С <b className="text-[#263e66]">{row.oneCQuantity ?? '—'}</b></span>
                        <span className="text-slate-600">Факт <b className="text-[#263e66]">{row.warehouseQuantity}</b></span>
                        <span className={`rounded-full px-2.5 py-1 font-black ${row.difference < 0 ? 'bg-rose-400/15 text-rose-700' : 'bg-amber-400/15 text-amber-900'}`}>
                          {row.difference < 0 ? `Недостача ${Math.abs(row.difference)}` : `Излишек ${row.difference}`}
                        </span>
                      </div>
                    </div>
                  ))}
                  <Link
                    to="/app?chat=1"
                    className="mt-3 inline-flex items-center gap-2 rounded-full border border-blue-100 bg-white px-4 py-2.5 text-[10px] font-black uppercase tracking-[0.12em] text-blue-700 transition hover:bg-blue-50"
                  >
                    Разобрать причины с ИИ
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              ) : (
                <div className="mt-4 flex items-center gap-3 rounded-2xl bg-emerald-400/10 px-4 py-4 text-sm text-emerald-800">
                  <CircleCheck className="h-5 w-5 shrink-0" />
                  {warehouseDashboard?.oneC.status === 'ok'
                    ? 'По проверенным позициям расхождений не найдено.'
                    : 'Для сверки заполните oneCId товаров и проверьте подключение к 1С.'}
                </div>
              )}
            </div>

            <div className="rounded-3xl border border-blue-100 bg-[#f5f8fd] p-4 sm:p-5">
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-600">Требует внимания</p>
              <div className="mt-4 space-y-2">
                {(warehouseDashboard?.risks ?? []).filter((risk) => risk.severity !== 'ok').map((risk) => (
                  <div key={risk.id} className="flex items-start gap-3 rounded-2xl bg-white px-4 py-3">
                    {risk.id === 'missing_weight' ? <Scale className="mt-0.5 h-4 w-4 shrink-0 text-amber-800" /> : <AlertTriangle className={`mt-0.5 h-4 w-4 shrink-0 ${risk.severity === 'critical' ? 'text-rose-700' : 'text-amber-800'}`} />}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-3">
                        <p className="text-sm font-bold">{risk.title}</p>
                        <span className="text-lg font-black">{risk.count}</span>
                      </div>
                      <p className="mt-1 text-xs leading-5 text-slate-600">{risk.description}</p>
                    </div>
                  </div>
                ))}
                {warehouseDashboard && warehouseDashboard.risks.every((risk) => risk.severity === 'ok') && (
                  <div className="flex items-center gap-3 rounded-2xl bg-emerald-400/10 px-4 py-4 text-sm text-emerald-800">
                    <CircleCheck className="h-5 w-5" />
                    Критичных проблем не найдено.
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        <section className="grid gap-5 xl:grid-cols-[0.9fr_1.1fr]">
          <div className="rounded-[2rem] border border-white/70 bg-white/85 p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)] backdrop-blur-md sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.28em] text-slate-500">
                  <Database className="h-4 w-4 text-sky-600" />
                  Журнал аудита
                </p>
                <h2 className="mt-2 text-xl font-black tracking-[-0.03em] text-slate-950">Последние события</h2>
              </div>
              <span className="rounded-full bg-slate-100 px-3 py-1.5 text-[10px] font-black uppercase tracking-[0.1em] text-slate-500">
                Склад + 1С
              </span>
            </div>
            <div className="mt-4 space-y-2">
              {(warehouseDashboard?.recentEvents ?? []).slice(0, 8).map((event) => (
                <div key={event.id} className="flex gap-3 rounded-2xl border border-slate-100 bg-slate-50/80 px-3 py-3">
                  <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${
                    event.status === 'error' ? 'bg-rose-500' : event.source === '1c' ? 'bg-violet-500' : 'bg-sky-500'
                  }`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="truncate text-sm font-bold text-slate-950">
                        {ACTION_LABELS[event.actionType] || event.actionType}
                        {event.entityName ? ` · ${event.entityName}` : ''}
                      </p>
                      <span className="text-[10px] text-slate-400">{dashboardDate(event.createdAt)}</span>
                    </div>
                    <p className="mt-1 truncate text-xs text-slate-500">
                      {event.userLogin} · {event.source === '1c' ? '1С' : 'Склад'}
                      {event.quantityDelta ? ` · ${event.quantityDelta > 0 ? '+' : ''}${event.quantityDelta} ед.` : ''}
                    </p>
                  </div>
                </div>
              ))}
              {warehouseDashboard?.recentEvents.length === 0 && (
                <p className="rounded-2xl bg-slate-50 px-4 py-5 text-sm text-slate-500">Событий пока нет.</p>
              )}
            </div>
            <Link
              to="/audit"
              className="mt-4 inline-flex items-center gap-2 rounded-full bg-[#306fb3] px-4 py-2.5 text-[10px] font-black uppercase tracking-[0.12em] text-white transition hover:bg-[#255b97]"
            >
              Открыть полный журнал
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
            <Link
              to="/movements"
              className="ml-2 mt-4 inline-flex items-center gap-2 rounded-full bg-sky-500 px-4 py-2.5 text-[10px] font-black uppercase tracking-[0.12em] text-white transition hover:bg-sky-600"
            >
              Движение товаров
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="rounded-[2rem] border border-white/70 bg-white/85 p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)] backdrop-blur-md sm:p-6">
            <p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.28em] text-slate-500">
              <Users className="h-4 w-4 text-sky-600" />
              Команда
            </p>
            <h2 className="mt-2 text-xl font-black tracking-[-0.03em] text-slate-950">Активность за {month}</h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {(dashboard ?? []).slice(0, 6).map((employee) => (
                <button
                  key={employee.id}
                  type="button"
                  onClick={() => { setSelectedEmployeeId(employee.id); selectTab('performance'); }}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 bg-slate-50/80 px-4 py-3 text-left transition hover:border-sky-200 hover:bg-sky-50"
                >
                  <Avatar employee={employee} size="sm" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-black text-slate-950">{employeeName(employee)}</p>
                    <p className="mt-1 truncate text-xs text-slate-500">{employee.login} · {employee.metrics.totalActions} действий · {employee.metrics.activeDays} дней</p>
                  </div>
                  <span className={`rounded-xl px-2.5 py-1 text-sm font-black ring-1 ${scoreTone(employee.assessment.score)}`}>
                    {employee.assessment.score}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </section>

        </>}
        {activeTab === 'staff' && <>
        <details className="employees-page__create">
          <summary><Users size={16} /> Добавить сотрудника</summary>
          <form onSubmit={handleCreate} className="space-y-4" autoComplete="off">
            <input className="hidden" name="username" autoComplete="username" tabIndex={-1} aria-hidden="true" />
            <input className="hidden" name="password" type="password" autoComplete="current-password" tabIndex={-1} aria-hidden="true" />
            <div className="grid gap-4 md:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.15em] text-slate-500">
                  Логин
                </span>
                <input
                  value={createLogin}
                  onChange={(e) => setCreateLogin(e.target.value)}
                  name="new-employee-login"
                  autoComplete="off"
                  className="w-full rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-sky-500"
                  placeholder="email или логин"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.15em] text-slate-500">
                  Пароль
                </span>
                <div className="relative">
                  <input
                    value={createPassword}
                    onChange={(e) => setCreatePassword(e.target.value)}
                    type={showCreatePassword ? 'text' : 'password'}
                    name="new-employee-passphrase"
                    autoComplete="new-password"
                    className="w-full rounded-2xl border border-slate-200 bg-white py-2 pl-3 pr-11 text-sm text-slate-900 outline-none focus:border-sky-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCreatePassword((value) => !value)}
                    className="absolute right-2 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
                    aria-label={showCreatePassword ? 'Скрыть пароль' : 'Показать пароль'}
                    title={showCreatePassword ? 'Скрыть пароль' : 'Показать пароль'}
                  >
                    {showCreatePassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </label>
            </div>
            <div className="grid gap-4 md:grid-cols-[1fr_13rem]">
              <label className="block">
                <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.15em] text-slate-500">ФИО</span>
                <input
                  value={createFullName}
                  onChange={(e) => setCreateFullName(e.target.value)}
                  className="w-full rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-sky-500"
                  placeholder="Иванов Иван Иванович"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.15em] text-slate-500">Фото</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => handlePhotoFile(e.target.files?.[0], setCreatePhotoUrl)}
                  className="w-full rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 file:mr-2 file:rounded-full file:border-0 file:bg-slate-100 file:px-3 file:py-1 file:text-xs file:font-bold file:text-slate-700"
                />
              </label>
            </div>
            <div className="grid gap-4 lg:grid-cols-[1fr_1fr_2fr]">
              <label className="block">
                <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.15em] text-slate-500">Начало смены</span>
                <input type="time" value={createWorkTimeFrom} onChange={(e) => setCreateWorkTimeFrom(e.target.value)} className="w-full rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-900 outline-none focus:border-sky-500" />
              </label>
              <label className="block">
                <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.15em] text-slate-500">Конец смены</span>
                <input type="time" value={createWorkTimeTo} onChange={(e) => setCreateWorkTimeTo(e.target.value)} className="w-full rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-900 outline-none focus:border-sky-500" />
              </label>
              <div>
                <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.15em] text-slate-500">Дни работы</span>
                <div className="flex flex-wrap gap-2">
                  {WORK_DAYS.map((day) => (
                    <button key={day.id} type="button" onClick={() => setCreateWorkDays((current) => toggleWorkDay(current, day.id))} className={`rounded-full px-3 py-2 text-[10px] font-black uppercase tracking-[0.08em] ${createWorkDays.includes(day.id) ? 'bg-[#306fb3] text-white' : 'border border-slate-200 bg-white text-slate-600'}`}>
                      {day.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <label className="block">
              <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.15em] text-slate-500">
                Роль на складе
              </span>
              <input
                value={createWarehouseRole}
                onChange={(e) => setCreateWarehouseRole(e.target.value)}
                list="warehouse-role-presets"
                className="w-full rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-sky-500"
                placeholder="Например: кладовщик, старший смены"
              />
              <datalist id="warehouse-role-presets">
                {WAREHOUSE_ROLE_PRESETS.map((role) => (
                  <option key={role} value={role} />
                ))}
              </datalist>
            </label>

            <PermissionPicker
              value={createPermissions}
              onToggle={(id) => togglePermission(id, setCreatePermissions)}
            />

            <button
              type="submit"
              className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#306fb3] px-5 text-xs font-bold uppercase tracking-[0.15em] text-white transition hover:bg-[#255b97]"
            >
              Создать сотрудника
            </button>
          </form>

        </details>
        </>}
        {activeTab === 'performance' && (
        <section className="rounded-[2rem] border border-white/70 bg-white/85 p-6 shadow-[0_18px_40px_rgba(15,23,42,0.06)] backdrop-blur-md">
          <div className="mb-5 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
            <div>
              <p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.32em] text-slate-500">
                <BarChart3 className="h-4 w-4 text-sky-600" />
                Оценка за месяц
              </p>
              <h2 className="mt-2 text-2xl font-black tracking-[-0.04em] text-slate-950">Эффективность сотрудников</h2>
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                type="month"
                value={month}
                onChange={(e) => setMonth(e.target.value || currentMonth())}
                className="h-11 rounded-2xl border border-slate-200 bg-white px-3 text-sm font-bold text-slate-900 outline-none focus:border-sky-500"
              />
              <button
                type="button"
                onClick={() => loadDashboard(false)}
                className="inline-flex h-11 items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 text-xs font-bold uppercase tracking-[0.12em] text-slate-700"
              >
                <RefreshCw className={`h-4 w-4 ${dashboardLoading && !aiLoading ? 'animate-spin' : ''}`} />
                Обновить
              </button>
              <button
                type="button"
                onClick={() => loadDashboard(true)}
                className="inline-flex h-11 items-center gap-2 rounded-2xl bg-[#306fb3] px-4 text-xs font-bold uppercase tracking-[0.12em] text-white"
              >
                {aiLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                Подготовить отчёт с ИИ
              </button>
            </div>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            {selectedEmployee && (
              <article className="rounded-[1.5rem] border border-sky-100 bg-sky-50/70 p-5 ring-1 ring-sky-100 xl:col-span-2">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="flex min-w-0 gap-4">
                    <Avatar employee={selectedEmployee} size="lg" />
                    <div className="min-w-0">
                    <p className="text-[10px] font-black uppercase tracking-[0.28em] text-sky-700">Карточка сотрудника</p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <h3 className="min-w-0 break-words text-2xl font-black tracking-[-0.04em] text-slate-950">
                        {employeeName(selectedEmployee)}
                      </h3>
                      {currentUser?.id === selectedEmployee.id && (
                        <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.12em] text-emerald-700 ring-1 ring-emerald-100">
                          Вы
                        </span>
                      )}
                      <span className="max-w-full rounded-full bg-white px-3 py-1 text-[10px] font-black uppercase leading-tight tracking-[0.08em] text-sky-700 ring-1 ring-sky-100 [overflow-wrap:anywhere]">
                        {selectedEmployee.warehouseRole || DEFAULT_WAREHOUSE_ROLE}
                      </span>
                    </div>
                    <p className="mt-2 text-sm text-slate-600">
                      Логин: {selectedEmployee.login} · Руководитель: {selectedCreator ? employeeName(selectedCreator) : 'не указан'}
                    </p>
                    <p className="mt-1 text-sm font-semibold text-slate-600">
                      График: {selectedEmployee.workTimeFrom || '—'}–{selectedEmployee.workTimeTo || '—'} · {workDaysLabel(selectedEmployee.workDays)}
                    </p>
                    </div>
                  </div>
                  <div className={`shrink-0 rounded-2xl px-4 py-2 text-xl font-black ring-1 ${scoreTone(selectedDashboardRow?.assessment.score ?? 0)}`}>
                    {selectedDashboardRow?.assessment.score ?? 0}/100
                  </div>
                </div>

                {editingId === selectedEmployee.id && (
                  <div className="mt-5 rounded-[1.25rem] border border-white/80 bg-white/85 p-4">
                    <p className="mb-3 text-[10px] font-black uppercase tracking-[0.18em] text-slate-500">Редактирование профиля</p>
                    <div className="grid gap-3 lg:grid-cols-2">
                      <input value={editFullName} onChange={(e) => setEditFullName(e.target.value)} placeholder="ФИО" className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-sky-500" />
                      <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => handlePhotoFile(e.target.files?.[0], setEditPhotoUrl)} className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700" />
                      <input type="time" value={editWorkTimeFrom} onChange={(e) => setEditWorkTimeFrom(e.target.value)} className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-900 outline-none focus:border-sky-500" />
                      <input type="time" value={editWorkTimeTo} onChange={(e) => setEditWorkTimeTo(e.target.value)} className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-900 outline-none focus:border-sky-500" />
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {WORK_DAYS.map((day) => (
                        <button key={day.id} type="button" onClick={() => setEditWorkDays((current) => toggleWorkDay(current, day.id))} className={`rounded-full px-3 py-2 text-[10px] font-black uppercase tracking-[0.08em] ${editWorkDays.includes(day.id) ? 'bg-[#306fb3] text-white' : 'border border-slate-200 bg-white text-slate-600'}`}>{day.label}</button>
                      ))}
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {editPhotoUrl && <button type="button" onClick={() => setEditPhotoUrl('')} className="rounded-full border border-slate-200 bg-white px-3 py-2 text-[10px] font-black uppercase tracking-[0.12em] text-slate-600">Убрать фото</button>}
                      <button type="button" onClick={() => handleUpdate(selectedEmployee.id)} className="rounded-full bg-[#306fb3] px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] text-white">Сохранить</button>
                      <button type="button" onClick={() => setEditingId(null)} className="rounded-full border border-slate-200 bg-white px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] text-slate-700">Отмена</button>
                    </div>
                  </div>
                )}

                <div className="mt-5 grid gap-3 md:grid-cols-4">
                  <div className="rounded-2xl bg-white/80 p-3">
                    <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Действия</p>
                    <p className="mt-1 text-2xl font-black text-slate-950">{selectedDashboardRow?.metrics.totalActions ?? 0}</p>
                  </div>
                  <div className="rounded-2xl bg-white/80 p-3">
                    <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Активные дни</p>
                    <p className="mt-1 text-2xl font-black text-slate-950">{selectedDashboardRow?.metrics.activeDays ?? 0}</p>
                  </div>
                  <div className="rounded-2xl bg-white/80 p-3">
                    <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Источник</p>
                    <p className="mt-1 break-words text-sm font-black text-slate-950">{selectedDashboardRow?.assessment.source ?? 'metrics'}</p>
                  </div>
                  <div className="rounded-2xl bg-white/80 p-3">
                    <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Права</p>
                    <p className="mt-1 text-2xl font-black text-slate-950">{selectedEmployee.permissions.length}</p>
                  </div>
                </div>

                {selectedDashboardRow?.assessment.report && (
                  <p className="mt-4 rounded-2xl bg-white/80 px-4 py-3 text-sm leading-6 text-slate-700">
                    {selectedDashboardRow.assessment.report}
                  </p>
                )}

                <div className="mt-4 flex flex-wrap gap-2">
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

                <div className="mt-5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => startEdit(selectedEmployee)}
                    className="inline-flex min-h-10 items-center gap-2 rounded-full bg-[#306fb3] px-4 text-[10px] font-black uppercase tracking-[0.12em] text-white"
                  >
                    <Pencil className="h-4 w-4" />
                    Изменить
                  </button>
                  <button
                    type="button"
                    disabled
                    title="Блокировка появится после добавления статуса пользователя на сервере"
                    className="inline-flex min-h-10 cursor-not-allowed items-center gap-2 rounded-full border border-slate-200 bg-white/70 px-4 text-[10px] font-black uppercase tracking-[0.12em] text-slate-400"
                  >
                    <Ban className="h-4 w-4" />
                    Заблокировать
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(selectedEmployee)}
                    className="inline-flex min-h-10 items-center gap-2 rounded-full border border-rose-200 bg-rose-50 px-4 text-[10px] font-black uppercase tracking-[0.12em] text-rose-700"
                  >
                    <Trash2 className="h-4 w-4" />
                    Удалить
                  </button>
                </div>
              </article>
            )}
            {(dashboard ?? []).slice(start, start + pageSize).map((employee) => (
              <article
                key={employee.id}
                onClick={() => setSelectedEmployeeId(employee.id)}
                className={`min-w-0 cursor-pointer rounded-[1.5rem] border bg-white p-4 transition ${
                  selectedEmployeeId === employee.id
                    ? 'border-sky-300 ring-2 ring-sky-100'
                    : 'border-slate-200 hover:border-sky-200'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 gap-3">
                    <Avatar employee={employee} size="sm" />
                    <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="min-w-0 max-w-full break-words text-lg font-black leading-tight text-slate-950">{employeeName(employee)}</p>
                      {roleEditingId === employee.id ? (
                        <div className="flex max-w-full flex-wrap items-center gap-1.5">
                          <input
                            value={roleDraft}
                            onChange={(e) => setRoleDraft(e.target.value)}
                            list="warehouse-role-presets"
                            className="h-8 w-44 max-w-full rounded-full border border-sky-200 bg-white px-3 text-[11px] font-bold text-slate-900 outline-none focus:border-sky-500"
                            autoFocus
                          />
                          <button
                            type="button"
                            onClick={() => handleRoleUpdate(employee)}
                            className="h-8 rounded-full bg-[#306fb3] px-3 text-[10px] font-black uppercase tracking-[0.08em] text-white"
                          >
                            OK
                          </button>
                          <button
                            type="button"
                            onClick={() => setRoleEditingId(null)}
                            className="h-8 rounded-full border border-slate-200 bg-white px-3 text-[10px] font-black uppercase tracking-[0.08em] text-slate-600"
                          >
                            Отмена
                          </button>
                        </div>
                      ) : (
                        <span className="max-w-full rounded-full bg-sky-50 px-2.5 py-1 text-[10px] font-black uppercase leading-tight tracking-[0.08em] text-sky-700 ring-1 ring-sky-100 [overflow-wrap:anywhere]">
                          {employee.warehouseRole || DEFAULT_WAREHOUSE_ROLE}
                        </span>
                      )}
                      {roleEditingId !== employee.id && (
                        <button
                          type="button"
                          onClick={() => startRoleEdit(employee)}
                          className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.08em] text-slate-500 transition hover:border-sky-200 hover:text-sky-700"
                        >
                          Изм.
                        </button>
                      )}
                      {currentUser?.id === employee.id && (
                        <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.12em] text-emerald-700 ring-1 ring-emerald-100">
                          Вы
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {employee.login} · {employee.workTimeFrom || '—'}–{employee.workTimeTo || '—'} · {workDaysLabel(employee.workDays)}
                    </p>
                    </div>
                  </div>
                  <div className={`shrink-0 rounded-2xl px-4 py-2 text-xl font-black ring-1 ${scoreTone(employee.assessment.score)}`}>
                    {employee.assessment.score}
                  </div>
                </div>

                <div className="mt-4 grid gap-2 sm:grid-cols-3">
                  <div className="min-w-0 rounded-2xl bg-slate-50 p-3">
                    <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Действия</p>
                    <p className="mt-1 text-2xl font-black text-slate-950">{employee.metrics.totalActions}</p>
                  </div>
                  <div className="min-w-0 rounded-2xl bg-slate-50 p-3">
                    <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Дни</p>
                    <p className="mt-1 text-2xl font-black text-slate-950">{employee.metrics.activeDays}</p>
                  </div>
                  <div className="min-w-0 rounded-2xl bg-slate-50 p-3">
                    <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Источник</p>
                    <p className="mt-1 break-words text-sm font-black text-slate-950">{employee.assessment.source}</p>
                  </div>
                </div>

                {employee.assessment.report && (
                  <p className="mt-4 rounded-2xl bg-sky-50 px-4 py-3 text-sm leading-6 text-slate-700">
                    {employee.assessment.report}
                  </p>
                )}

                <div className="mt-4 flex flex-wrap gap-2">
                  {permissionLabels(employee.permissions).map((label) => (
                    <span key={label} className="max-w-full rounded-full bg-slate-100 px-3 py-1.5 text-[10px] font-bold uppercase leading-tight tracking-[0.04em] text-slate-600 [overflow-wrap:anywhere]">
                      {label}
                    </span>
                  ))}
                </div>
              </article>
            ))}
            {dashboard?.length === 0 && (
              <div className="rounded-[1.5rem] border border-dashed border-slate-200 bg-slate-50 p-6 text-sm text-slate-500">
                Сотрудников пока нет.
              </div>
            )}
          </div>
        </section>

        )}
        {activeTab === 'staff' && (
        <section className="employees-page__team overflow-hidden">
          <div className="employees-page__list-heading">
            <h2><ShieldCheck size={18} /> Команда <span>{employees?.length ?? '—'}</span></h2>
            <input type="search" aria-label="Поиск сотрудников" placeholder="Имя, логин или роль" value={employeeSearch} onChange={(event) => { setEmployeeSearch(event.target.value); setPage(1); }} />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left text-sm">
              <thead className="bg-slate-50">
                <tr>
                  {['ID', 'Сотрудник', 'График', 'Роль на складе', 'Права', 'Действия'].map((h) => (
                    <th key={h} className="px-4 py-4 text-[10px] font-black uppercase tracking-[0.18em] text-slate-500">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {employees === null && (
                  <tr>
                    <td className="px-4 py-5 text-slate-500" colSpan={6}>Загрузка...</td>
                  </tr>
                )}
                {employees?.length === 0 && (
                  <tr>
                    <td className="px-4 py-5 text-slate-500" colSpan={6}>Сотрудников пока нет.</td>
                  </tr>
                )}
                {Boolean(employees?.length) && filteredEmployees.length === 0 && (
                  <tr><td className="px-4 py-5 text-slate-500" colSpan={6}>По вашему запросу сотрудники не найдены.</td></tr>
                )}
                {employees && filteredEmployees.slice(start, start + pageSize).map((employee) => (
                  <tr
                    key={employee.id}
                    onClick={() => setSelectedEmployeeId(employee.id)}
                    className={`cursor-pointer border-t border-slate-100 align-top transition ${
                      selectedEmployeeId === employee.id ? 'bg-sky-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="px-4 py-4 tabular-nums text-slate-700">{employee.id}</td>
                    <td className="px-4 py-4">
                      {editingId === employee.id ? (
                        <div className="grid min-w-[16rem] gap-2">
                          <input value={editFullName} onChange={(e) => setEditFullName(e.target.value)} placeholder="ФИО" className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-sky-500" />
                          <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => handlePhotoFile(e.target.files?.[0], setEditPhotoUrl)} className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-[10px] text-slate-700" />
                          {editPhotoUrl && <button type="button" onClick={() => setEditPhotoUrl('')} className="w-fit rounded-full border border-slate-200 bg-white px-3 py-1 text-[10px] font-bold uppercase text-slate-600">Убрать фото</button>}
                        </div>
                      ) : (
                        <div className="flex min-w-[14rem] items-center gap-3">
                          <Avatar employee={employee} size="sm" />
                          <div className="min-w-0">
                            <span className="block max-w-[14rem] break-words font-black text-slate-950">{employeeName(employee)}</span>
                            <span className="block max-w-[14rem] break-words text-xs text-slate-500">{employee.login}</span>
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-4">
                      {editingId === employee.id ? (
                        <div className="grid min-w-[15rem] gap-2">
                          <div className="flex gap-2">
                            <input type="time" value={editWorkTimeFrom} onChange={(e) => setEditWorkTimeFrom(e.target.value)} className="w-28 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-900 outline-none focus:border-sky-500" />
                            <input type="time" value={editWorkTimeTo} onChange={(e) => setEditWorkTimeTo(e.target.value)} className="w-28 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-900 outline-none focus:border-sky-500" />
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {WORK_DAYS.map((day) => (
                              <button key={day.id} type="button" onClick={() => setEditWorkDays((current) => toggleWorkDay(current, day.id))} className={`rounded-full px-2 py-1 text-[9px] font-black uppercase ${editWorkDays.includes(day.id) ? 'bg-[#306fb3] text-white' : 'border border-slate-200 bg-white text-slate-600'}`}>{day.label}</button>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs font-bold text-slate-600">{employee.workTimeFrom || '—'}–{employee.workTimeTo || '—'}<br />{workDaysLabel(employee.workDays)}</span>
                      )}
                    </td>
                    <td className="px-4 py-4">
                      {editingId === employee.id ? (
                        <input
                          value={editWarehouseRole}
                          onChange={(e) => setEditWarehouseRole(e.target.value)}
                          list="warehouse-role-presets"
                          className="w-44 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-sky-500"
                        />
                      ) : (
                        <span className="inline-flex max-w-[12rem] rounded-full bg-sky-50 px-3 py-1.5 text-[10px] font-bold uppercase leading-tight tracking-[0.04em] text-sky-700 ring-1 ring-sky-100 [overflow-wrap:anywhere]">
                          {employee.warehouseRole || DEFAULT_WAREHOUSE_ROLE}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-4">
                      {editingId === employee.id ? (
                        <PermissionPicker
                          value={editPermissions}
                          onToggle={(id) => togglePermission(id, setEditPermissions)}
                        />
                      ) : (
                        <div className="flex max-w-[22rem] flex-wrap gap-1.5">
                          {permissionLabels(employee.permissions).length > 0 ? (
                            permissionLabels(employee.permissions).map((label) => (
                              <span
                                key={label}
                                className="max-w-full rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold uppercase leading-tight tracking-[0.04em] text-slate-600 [overflow-wrap:anywhere]"
                              >
                                {label}
                              </span>
                            ))
                          ) : (
                            <span className="text-slate-500">Нет прав</span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-4">
                      {editingId === employee.id ? (
                        <div className="flex flex-col gap-2">
                          <input
                            value={editPassword}
                            onChange={(e) => setEditPassword(e.target.value)}
                            type="password"
                            placeholder="Новый пароль"
                            className="w-44 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-sky-500"
                          />
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => handleUpdate(employee.id)}
                              className="rounded-full bg-[#306fb3] px-3 py-2 text-[10px] font-bold uppercase tracking-[0.12em] text-white"
                            >
                              Сохранить
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="rounded-full border border-slate-200 bg-white px-3 py-2 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-700"
                            >
                              Отмена
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => startEdit(employee)}
                            className="rounded-full border border-slate-200 bg-white px-3 py-2 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-700"
                          >
                            Права
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(employee)}
                            className="rounded-full border border-rose-200 bg-rose-50 px-3 py-2 text-[10px] font-bold uppercase tracking-[0.12em] text-rose-700"
                          >
                            Удалить
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        )}
        {activeTab !== 'overview' && pageCount > 1 && (
          <nav className="employees-page__pagination" aria-label="Страницы списка">
            <button type="button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Назад</button>
            <span aria-live="polite">{start + 1}–{Math.min(start + pageSize, total)} из {total}</span>
            <button type="button" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}>Далее</button>
          </nav>
        )}
      </div>
      </main>
      <SiteFooter />
    </div>
  );
}
