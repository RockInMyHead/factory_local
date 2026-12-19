import { localWarehouse } from '@/lib/localWarehouse';
import { WarehouseAreaQrCard } from '@/components/warehouse/WarehouseAreaQrCard';
import { parseLocationQr, resolveWarehouseLocation, type LocationTarget } from '@/lib/warehouseLocationQr';
import { BrandIcon } from '@/components/product/BrandIcon';
import WarehouseChatPanel from './WarehouseChatPanel';
import { WarehouseHeader } from '@/components/warehouse/WarehouseHeader';
import homeLogo from '@/assets/home-logo.jpg';
import { paidFeature, showUpsell } from '@/lib/product';
import { ProductExperience } from '@/components/product/ProductExperience';
import { useEffect, useMemo, useState, lazy, Suspense } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { WarehouseScene } from '@/components/warehouse/WarehouseScene';
import { Warehouse2DPlanner } from '@/components/warehouse/Warehouse2DPlanner';
import { Toolbar } from '@/components/warehouse/Toolbar';
import { InfoPanel } from '@/components/warehouse/InfoPanel';
import { HelpOverlay } from '@/components/warehouse/HelpOverlay';
import { canUser, companyHasFeature, DEFAULT_COMPANY_FEATURES, useAuthStore, type AuthUser } from '@/store/authStore';
import { getShelfLevelLoadLimitKg, useWarehouseStore } from '@/store/warehouseStore';
import { useWarehouseSync } from '@/hooks/useWarehouseSync';
import { useEmployeeActionLogger } from '@/hooks/useEmployeeActionLogger';
import {
  Clock,
  LogOut,
  Shield,
  User,
  Bot,
  Bell,
  ChevronDown,
  ScanLine,
  Menu,
  LayoutList,
  Users,
  PackageSearch,
  ShieldAlert,
  Printer,
  ClipboardPenLine,
  ClipboardCheck,
  ListTodo,
  PackageCheck,
  TriangleAlert,
  Database,
  FileText,
  Table2,
  ArrowRightLeft,
  Grid2X2,
  Sparkles,
  Warehouse,
  Wrench,
  RefreshCw,
  CheckCircle2,
  Activity,
  Plus,
  QrCode,
  Factory,
} from 'lucide-react';

const WarehouseAssessmentModal = lazy(() => import('@/components/ai/WarehouseAssessmentModal').then(m => ({ default: m.WarehouseAssessmentModal })));
const ScanQrModal = lazy(() => import('@/components/warehouse/ScanQrModal').then(m => ({ default: m.ScanQrModal })));
const WorkerInfoPanel = lazy(() => import('@/components/warehouse/WorkerInfoPanel').then(m => ({ default: m.WorkerInfoPanel })));
const PrinterConnectModal = lazy(() => import('@/components/warehouse/PrinterConnectModal').then(m => ({ default: m.PrinterConnectModal })));
const OneCCatalogModal = lazy(() => import('@/components/warehouse/OneCCatalogModal').then(m => ({ default: m.OneCCatalogModal })));
const QRActionModal = lazy(() => import('@/components/warehouse/QRActionModal').then(m => ({ default: m.QRActionModal })));
const AddItemQrDialog = lazy(() => import('@/components/warehouse/AddItemQrDialog').then(m => ({ default: m.AddItemQrDialog })));
import { ItemSearch } from '@/components/warehouse/ItemSearch';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { NoiseOverlay } from '@/components/editorial/NoiseOverlay';
import { EW } from '@/lib/editorialWarehouse';
import { completeTask, fetchTasks, markTaskProblem, type WarehouseTask } from '@/lib/taskApi';

function formatTaskDue(value: string) {
  if (!value) return 'Без срока';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function taskPayloadString(task: WarehouseTask, key: string) {
  const value = task.payload?.[key];
  return typeof value === 'string' ? value : '';
}

function getUserInitial(user: AuthUser | null | undefined) {
  const name = user?.displayName || user?.fullName || user?.login || '';
  return name.trim().charAt(0).toUpperCase() || 'П';
}

function AccountAvatar({ user, className = 'warehouse-shell-avatar' }: { user: AuthUser | null | undefined; className?: string }) {
  const photoUrl = user?.photoUrl || '';
  return (
    <span className={`${className} overflow-hidden`}>
      {photoUrl ? (
        <img src={photoUrl} alt={user?.displayName || user?.login || 'Профиль'} className="h-full w-full object-cover" />
      ) : (
        getUserInitial(user)
      )}
    </span>
  );
}

function taskTargetLabel(task: WarehouseTask) {
  const target = task.payload?.target;
  if (!target || typeof target !== 'object' || Array.isArray(target)) return '';
  const label = (target as { label?: unknown }).label;
  const qrId = (target as { qrId?: unknown }).qrId;
  return typeof label === 'string' && label.trim()
    ? label
    : typeof qrId === 'string'
      ? qrId
      : '';
}

function taskObjectName(task: WarehouseTask) {
  const objectName = taskPayloadString(task, 'objectName');
  const sourceQrId = taskPayloadString(task, 'sourceQrId');
  return objectName || sourceQrId || task.title.replace(/^Перенести коробку:\s*/i, '').replace(/^Переместить:\s*/i, '');
}

function taskTargetPayload(task: WarehouseTask) {
  const target = task.payload?.target;
  return target && typeof target === 'object' && !Array.isArray(target)
    ? target as { palletId?: unknown; shelfId?: unknown; shelfLevel?: unknown; shelfSlot?: unknown; qrId?: unknown; label?: unknown }
    : null;
}

function EmployeeTaskRail({ token }: { token: string | null }) {
  const navigate = useNavigate();
  const boxes = useWarehouseStore((s) => s.boxes);
  const pallets = useWarehouseStore((s) => s.pallets);
  const shelves = useWarehouseStore((s) => s.shelves);
  const selectItem = useWarehouseStore((s) => s.selectItem);
  const highlightItem = useWarehouseStore((s) => s.highlightItem);
  const [tasks, setTasks] = useState<WarehouseTask[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<number | null>(null);
  const [qrInputs, setQrInputs] = useState<Record<number, { sourceScan: string; destinationScan: string }>>({});
  const [problemOpen, setProblemOpen] = useState(false);
  const [problemText, setProblemText] = useState('');
  const openTasks = useMemo(() => tasks.filter((task) => task.status === 'open').slice(0, 5), [tasks]);
  const selectedTask = useMemo(
    () => openTasks.find((task) => task.id === selectedTaskId) || null,
    [openTasks, selectedTaskId],
  );

  const loadTasks = async () => {
    if (!token) return;
    setLoading(true);
    try {
      const { tasks: nextTasks } = await fetchTasks(token, true);
      setTasks(nextTasks);
      setSelectedTaskId((current) => {
        if (current && nextTasks.some((task) => task.id === current && task.status === 'open')) return current;
        return nextTasks.find((task) => task.status === 'open')?.id ?? null;
      });
    } catch {
      setTasks([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTasks();
    if (!token) return;
    const timer = window.setInterval(() => void loadTasks(), 15_000);
    return () => window.clearInterval(timer);
  }, [token]);

  useEffect(() => {
    setProblemOpen(false);
    setProblemText('');
  }, [selectedTaskId]);

  const updateTask = (updated: WarehouseTask) => {
    setTasks((current) => current.map((task) => (task.id === updated.id ? updated : task)));
    if (updated.status !== 'open') setSelectedTaskId(null);
  };

  const selectedQr = selectedTask ? qrInputs[selectedTask.id] || { sourceScan: '', destinationScan: '' } : { sourceScan: '', destinationScan: '' };
  const needsQr = selectedTask?.type === 'move' && Boolean(selectedTask.payload?.requiresQrConfirmation);
  const selectedObjectName = selectedTask ? taskObjectName(selectedTask) : '';
  const selectedSourceQr = selectedTask ? taskPayloadString(selectedTask, 'sourceQrId') || selectedObjectName : '';
  const selectedTargetLabel = selectedTask ? taskTargetLabel(selectedTask) : '';
  const canComplete = Boolean(selectedTask && (!needsQr || (selectedQr.sourceScan.trim() && selectedQr.destinationScan.trim())));

  const findTaskSource = (task: WarehouseTask) => {
    const objectId = taskPayloadString(task, 'objectId');
    const objectName = taskObjectName(task);
    const sourceQrId = taskPayloadString(task, 'sourceQrId');
    const box = boxes.find((candidate) =>
      candidate.id === objectId ||
      candidate.name === objectName ||
      candidate.name === sourceQrId ||
      candidate.oneCId === sourceQrId
    );
    if (box) return { id: box.id, type: 'box' as const };
    return null;
  };

  const findTaskTarget = (task: WarehouseTask) => {
    const target = taskTargetPayload(task);
    const palletId = typeof target?.palletId === 'string' ? target.palletId : '';
    const shelfId = typeof target?.shelfId === 'string' ? target.shelfId : '';
    const qrId = typeof target?.qrId === 'string' ? target.qrId : '';
    const label = typeof target?.label === 'string' ? target.label : '';
    const level = Number(target?.shelfLevel);
    const slot = Number(target?.shelfSlot);
    const pallet = pallets.find((candidate) => candidate.id === palletId || candidate.name === qrId || label.includes(candidate.name));
    if (pallet) return { id: pallet.id, type: 'pallet' as const };
    const shelf = shelves.find((candidate) => candidate.id === shelfId || candidate.name === qrId || label.includes(candidate.name));
    if (shelf && Number.isFinite(level) && Number.isFinite(slot)) return { id: `shelf-slot:${shelf.id}:${level}:${slot}`, type: 'shelfSlot' as const };
    if (shelf && Number.isFinite(level)) return { id: `shelf-level:${shelf.id}:${level}`, type: 'shelfLevel' as const };
    if (shelf) return { id: shelf.id, type: 'shelf' as const };
    return null;
  };

  const showSelectedTaskOnMap = () => {
    if (!selectedTask) return;
    const source = findTaskSource(selectedTask);
    const target = findTaskTarget(selectedTask);
    if (source) selectItem(source.id, source.type);
    if (target) highlightItem(target.id, target.type);
    if (!source && target) selectItem(target.id, target.type);
  };

  const setQrValue = (field: 'sourceScan' | 'destinationScan', value: string) => {
    if (!selectedTask) return;
    setQrInputs((current) => ({
      ...current,
      [selectedTask.id]: {
        sourceScan: current[selectedTask.id]?.sourceScan || '',
        destinationScan: current[selectedTask.id]?.destinationScan || '',
        [field]: value,
      },
    }));
  };

  const completeSelectedTask = async () => {
    if (!token || !selectedTask || !canComplete) return;
    try {
      const { task } = await completeTask(token, selectedTask.id, needsQr ? selectedQr : undefined);
      updateTask(task);
      setQrInputs((current) => {
        const { [selectedTask.id]: _done, ...rest } = current;
        return rest;
      });
    } catch {
      // Карточка задач не должна ломать карту склада; полная ошибка доступна на странице задач.
    }
  };

  const markSelectedTaskProblem = async () => {
    if (!token || !selectedTask) return;
    try {
      const { task } = await markTaskProblem(token, selectedTask.id, problemText);
      updateTask(task);
      setProblemOpen(false);
      setProblemText('');
    } catch {
      // Не блокируем рабочее место сотрудника.
    }
  };

  return (
    <>
      {selectedTask && (
        <section className="employee-task-detail" aria-label="Поставленная задача">
          <div className="employee-task-detail-head">
            <span>{selectedTask.type === 'move' ? 'Перенос' : 'Задача'}</span>
            <button type="button" onClick={() => setSelectedTaskId(null)} aria-label="Закрыть задачу">×</button>
          </div>
          <h2>{selectedTask.title}</h2>
          {selectedTask.type === 'move' ? (
            <div className="employee-task-steps" aria-label="Инструкция по задаче">
              <div>
                <span>1</span>
                <p><strong>Возьмите</strong><b>{selectedObjectName || 'указанный объект'}</b></p>
                {selectedSourceQr && <em>QR: {selectedSourceQr}</em>}
              </div>
              <div>
                <span>2</span>
                <p><strong>Отнесите в</strong><b>{selectedTargetLabel || 'указанное место на складе'}</b></p>
              </div>
              <div>
                <span>3</span>
                <p><strong>Закройте задачу</strong><b>{needsQr ? 'Отсканируйте QR коробки и QR места' : 'Нажмите «Выполнено»'}</b></p>
              </div>
            </div>
          ) : (
            selectedTask.description && <p>{selectedTask.description}</p>
          )}
          {selectedTask.type === 'move' && (
            <button type="button" className="employee-task-map-button" onClick={showSelectedTaskOnMap}>
              <PackageSearch className="h-4 w-4" />
              Показать коробку и место на карте
            </button>
          )}
          <div className="employee-task-due"><Clock className="h-3.5 w-3.5" />{formatTaskDue(selectedTask.dueAt)}</div>
          {needsQr && (
            <div className="employee-task-qr">
              <input
                value={selectedQr.sourceScan}
                onChange={(event) => setQrValue('sourceScan', event.target.value)}
                placeholder="Скан QR коробки"
              />
              <input
                value={selectedQr.destinationScan}
                onChange={(event) => setQrValue('destinationScan', event.target.value)}
                placeholder="Скан QR места"
              />
            </div>
          )}
          <div className="employee-task-detail-actions">
            <button type="button" className="primary" disabled={!canComplete} onClick={() => void completeSelectedTask()}>
              <CheckCircle2 className="h-4 w-4" />
              Выполнено
            </button>
            <button type="button" onClick={() => setProblemOpen(true)}>
              <BrandIcon name="alert" size={18} />
              Проблема
            </button>
          </div>
          {problemOpen && (
            <div className="employee-task-problem" role="dialog" aria-label="Проблема по задаче">
              <strong>Что мешает выполнить задачу?</strong>
              <p>Можно оставить пустым.</p>
              <textarea
                value={problemText}
                onChange={(event) => setProblemText(event.target.value)}
                placeholder="Например: нет доступа к палете, QR не читается, коробка не найдена…"
                autoFocus
              />
              <div>
                <button type="button" onClick={() => { setProblemOpen(false); setProblemText(''); }}>Отмена</button>
                <button type="button" className="primary" onClick={() => void markSelectedTaskProblem()}>Отправить</button>
              </div>
            </div>
          )}
        </section>
      )}
      <aside className="employee-workspace-tasks">
        <div className="employee-task-head">
          <div>
            <p>Рабочие задачи</p>
            <strong>{openTasks.length} активных</strong>
          </div>
          <button type="button" onClick={() => void loadTasks()} aria-label="Обновить задачи" title="Обновить задачи">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
        <div className="employee-task-list">
          {loading && openTasks.length === 0 ? (
            <div className="employee-task-empty">Загружаем задачи…</div>
          ) : openTasks.length === 0 ? (
            <div className="employee-task-empty">Открытых задач нет</div>
          ) : (
            openTasks.map((task) => (
              <button
                key={task.id}
                type="button"
                className={`employee-task-card ${selectedTask?.id === task.id ? 'active' : ''}`}
                onClick={() => setSelectedTaskId(task.id)}
              >
                <span>{task.type === 'move' ? 'Перенос' : 'Задача'}</span>
                <strong>{task.title}</strong>
                {task.description && <small>{task.description}</small>}
                <em><Clock className="h-3.5 w-3.5" />{formatTaskDue(task.dueAt)}</em>
              </button>
            ))
          )}
        </div>
        <button type="button" className="employee-task-open-all" onClick={() => navigate('/tasks')}>
          Все задачи
          <ChevronDown className="h-3.5 w-3.5 -rotate-90" />
        </button>
      </aside>
    </>
  );
}

const DEMO_USER: AuthUser = { id: 0, login: 'demo', role: 'director', companyId: null, companyName: 'Демо-склад Open Factory', companyFeatures: { ...DEFAULT_COMPANY_FEATURES, oneCIntegration: false }, permissions: ['view_warehouse', 'edit_warehouse'] };

const Index = ({ demoMode = false }: { demoMode?: boolean }) => {
  const navigate = useNavigate();
  const authToken = useAuthStore((s) => s.token);
  const authUser = useAuthStore((s) => s.user);
  const token = demoMode ? null : authToken;
  const user = demoMode ? DEMO_USER : authUser;
  const logout = useAuthStore((s) => s.logout);
  const resetWarehouse = useWarehouseStore((s) => s.resetWarehouse);
  const selectedTool = useWarehouseStore((s) => s.selectedTool);
  const setTool = useWarehouseStore((s) => s.setTool);
  const setMobileInfoPanelOpen = useWarehouseStore((s) => s.setMobileInfoPanelOpen);
  const userLocationPickMode = useWarehouseStore((s) => s.userLocationPickMode);
  const zoneDrawFirstCorner = useWarehouseStore((s) => s.zoneDrawFirstCorner);
  const shelves = useWarehouseStore((s) => s.shelves);
  const pallets = useWarehouseStore((s) => s.pallets);
  const items = useWarehouseStore((s) => s.items);
  const boxes = useWarehouseStore((s) => s.boxes);
  const rooms = useWarehouseStore((s) => s.rooms);
  const activeRoomId = useWarehouseStore((s) => s.activeRoomId);
  const activeFloorIndex = useWarehouseStore((s) => s.activeFloorIndex);
  const setActiveWarehouseRoom = useWarehouseStore((s) => s.setActiveWarehouseRoom);
  const setActiveFloorIndex = useWarehouseStore((s) => s.setActiveFloorIndex);
  const selectedItemId = useWarehouseStore((s) => s.selectedItemId);
  const selectedShelfId = useWarehouseStore((s) => s.selectedShelfId);
  const selectedObjectType = useWarehouseStore((s) => s.selectedObjectType);
  const highlightedItemId = useWarehouseStore((s) => s.highlightedItemId);
  const highlightedObjectType = useWarehouseStore((s) => s.highlightedObjectType);
  const selectItem = useWarehouseStore((s) => s.selectItem);
  const [chatOpen, setChatOpen] = useState(false);
  const [assessmentOpen, setAssessmentOpen] = useState(false);
  const [createWarehouseOpen, setCreateWarehouseOpen] = useState(false);
  const [newWarehouseName, setNewWarehouseName] = useState('');
  const [scanOpen, setScanOpen] = useState(false);
  const [headerParams, setHeaderParams] = useSearchParams();
  useEffect(() => { if (headerParams.get('chat') === '1') { setChatOpen(true); const next = new URLSearchParams(headerParams); next.delete('chat'); setHeaderParams(next, { replace: true }); } }, [headerParams, setHeaderParams]);
  useEffect(() => {
    if (headerParams.get('view') === '2d') {
      setWarehouseViewMode('2d');
      setHeaderParams(params => { params.delete('view'); return params; }, { replace: true });
    }
  }, [headerParams, setHeaderParams]);
  const [printerOpen, setPrinterOpen] = useState(false);
  useEffect(() => {const open=()=>setPrinterOpen(true);window.addEventListener('product-printer-settings',open);return()=>window.removeEventListener('product-printer-settings',open);}, []);
  const [oneCCatalogOpen, setOneCCatalogOpen] = useState(false);
  const [warehouseViewMode, setWarehouseViewMode] = useState<'3d' | '2d'>('3d');
  useEffect(() => {
    if (headerParams.get('onec') !== '1') return;
    setOneCCatalogOpen(true);
    const next = new URLSearchParams(headerParams);
    next.delete('onec');
    setHeaderParams(next, { replace: true });
  }, [headerParams, setHeaderParams]);
  useEffect(() => {
    const openCatalog = () => setOneCCatalogOpen(true);
    window.addEventListener('product-onec-catalog', openCatalog);
    return () => window.removeEventListener('product-onec-catalog', openCatalog);
  }, []);

  const isDesktop = localWarehouse || ['localhost','127.0.0.1'].includes(window.location.hostname);

  const [areaTarget, setAreaTarget] = useState<LocationTarget | null>(null);
  const warehouseLoad = useWarehouseSync(token);
  const locationCode = headerParams.get('locationQr');
  useEffect(() => {
    if (!locationCode || !user || demoMode || warehouseLoad === 'loading') return;
    const code = parseLocationQr(locationCode);
    const state = useWarehouseStore.getState();
    if (!code) toast.error('Ссылка QR-кода повреждена');
    else if (code.companyId !== user.companyId) toast.error('QR-код относится к другому складу');
    else if (warehouseLoad === 'error') toast.error('Не удалось загрузить склад');
    else if (!resolveWarehouseLocation(code.target, state)) toast.error('Место не найдено. Возможно, план склада изменился.');
    else if (code.target.kind === 'zone') {
      setAreaTarget(null);
      state.setTool('select');
      state.selectItem(code.target.id, 'zone', true);
    } else {
      state.selectItem(null);
      setAreaTarget(code.target);
    }
    setHeaderParams(params => {
      params.delete('locationQr');
      return params;
    }, { replace: true });
  }, [demoMode, locationCode, setHeaderParams, user, warehouseLoad]);
  const area = areaTarget ? resolveWarehouseLocation(areaTarget, useWarehouseStore.getState()) : null;

  // GPS/location is intentionally disabled: the product no longer asks the browser
  // for a phone location and the "Где я" entry is hidden from the header.
  // useGeolocation();
  useEmployeeActionLogger();
  const openTaskCount = 0; // Legacy demo controls; live notifications belong to WarehouseHeader.

  const handleLogout = () => {
    if (demoMode) {
      resetWarehouse();
      return navigate('/', { replace: true });
    }
    resetWarehouse();
    logout();
    navigate('/login', { replace: true });
  };

  const hasPaidPlan = !demoMode && Boolean(user?.product?.plan);
  const isDirector = user?.role === 'director';
  const isAdmin = user?.role === 'admin';
  const isEmployee = user?.role === 'employee';
  const desktopInfoPanelVisible = warehouseViewMode === '3d' && !isEmployee && Boolean(selectedShelfId || selectedItemId);
  const desktopInfoPanelWide = Boolean(selectedShelfId || selectedObjectType === 'pallet');
  const showAdmin = isAdmin;
  const canEditWarehouse = canUser(user, 'edit_warehouse');
  const canManageEmployees = canUser(user, 'manage_employees') || !!user?.product?.blockedFeatures.includes('employees');
  const canViewProduction = canUser(user, 'view_production');
  const featureScanner = companyHasFeature(user, 'scanner');
  const featureAiChat = companyHasFeature(user, 'aiChat');
  const featureAiAssessment = companyHasFeature(user, 'aiAssessment');
  const featureOneC = companyHasFeature(user, 'oneCIntegration');
  useEffect(() => {
    if ((isEmployee || !canEditWarehouse) && warehouseViewMode === '2d') setWarehouseViewMode('3d');
  }, [canEditWarehouse, isEmployee, warehouseViewMode]);
  const highlightedObject = highlightedItemId
    ? highlightedObjectType === 'box'
      ? boxes.find((box) => box.id === highlightedItemId)
      : items.find((item) => item.id === highlightedItemId)
    : null;
  const shelfOverloadAlerts = useMemo(() => {
    const palletById = new Map(pallets.map((pallet) => [pallet.id, pallet]));
    const boxById = new Map(boxes.map((box) => [box.id, box]));

    return shelves.flatMap((shelf) => {
      const loadByLevel = Array.from({ length: shelf.beamTiers }, () => 0);
      const shelfPallets = pallets.filter((pallet) => pallet.shelfId === shelf.id);
      const shelfPalletIds = new Set(shelfPallets.map((pallet) => pallet.id));
      const shelfBoxes = boxes.filter((box) => box.shelfId === shelf.id);
      const shelfBoxIds = new Set(shelfBoxes.map((box) => box.id));

      shelfPallets.forEach((pallet) => {
        const level = Math.max(0, Math.min(shelf.beamTiers - 1, pallet.shelfLevel));
        loadByLevel[level] += Math.max(0, Number(pallet.weightKg) || 0);
      });

      items
        .filter(
          (item) =>
            item.shelfId === shelf.id ||
            (item.palletId && shelfPalletIds.has(item.palletId)) ||
            (item.boxId && shelfBoxIds.has(item.boxId)),
        )
        .forEach((item) => {
          let level = item.shelfLevel ?? 0;
          if (item.palletId) {
            level = palletById.get(item.palletId)?.shelfLevel ?? level;
          } else if (item.boxId) {
            const box = boxById.get(item.boxId);
            const parentPallet = box?.parentPalletId ? palletById.get(box.parentPalletId) : null;
            level = parentPallet?.shelfLevel ?? box?.shelfLevel ?? level;
          }

          const safeLevel = Math.max(0, Math.min(shelf.beamTiers - 1, level));
          loadByLevel[safeLevel] += Math.max(0, Number(item.weightKg) || 0);
        });

      return loadByLevel
        .map((loadKg, level) => ({
          shelfId: shelf.id,
          shelfName: shelf.name,
          level,
          loadKg: Math.round(loadKg),
          limitKg: getShelfLevelLoadLimitKg(shelf, level),
        }))
        .filter((alert) => alert.loadKg > alert.limitKg);
    });
  }, [boxes, items, pallets, shelves]);

  const displayUserName = user?.displayName || user?.fullName || user?.login || 'Пользователь';
  const activeRoom = rooms.find((room) => room.id === activeRoomId) ?? rooms[0] ?? null;
  const warehouseTitle = activeRoom?.name || user?.companyName || (demoMode ? 'Демо-склад' : 'Склад');
  const taskBadge = openTaskCount > 0 ? Math.min(openTaskCount, 99) : null;
  const navButtonClass = (active = false) =>
    [
      'warehouse-shell-nav-button',
      active ? 'active' : '',
    ].join(' ');
  const topActionClass =
    'warehouse-shell-action-button';

  const paidWarehouseActions = !localWarehouse && hasPaidPlan && !isAdmin ? (
    <>
      <DropdownMenuItem className={EW.dropdownItem} onClick={() => navigate('/app/import')}>Импорт товаров</DropdownMenuItem>
      {featureOneC ? (
        <DropdownMenuItem className={EW.dropdownItem} onClick={() => setOneCCatalogOpen(true)}>
          Номенклатура 1С
        </DropdownMenuItem>
      ) : (
        <DropdownMenuItem className={EW.dropdownItem} onClick={() => showUpsell('oneCIntegration')}>
          Подключить 1С
        </DropdownMenuItem>
      )}
      {canEditWarehouse && (
        <DropdownMenuItem className={EW.dropdownItem} onClick={() => window.dispatchEvent(new Event('product-rename-warehouse'))}>
          Переименовать склад
        </DropdownMenuItem>
      )}
    </>
  ) : null;

  return (
    <div className={EW.shell} data-warehouse-view={warehouseViewMode}>
      {!demoMode && <ProductExperience hasPaidPlan={hasPaidPlan} viewMode={warehouseViewMode} hideStatusBar={isDesktop} />}
      <div className="pointer-events-none fixed inset-0 z-[1]">
        <NoiseOverlay />
      </div>

      {!demoMode && <div className="absolute inset-x-0 top-0 z-40">
        <WarehouseHeader
          viewMode={warehouseViewMode}
          onToggleView={() => setWarehouseViewMode(warehouseViewMode === '2d' ? '3d' : '2d')}
          onCreateWarehouse={() => { setNewWarehouseName(`Склад ${rooms.length + 1}`); setCreateWarehouseOpen(true); }}
          onEmployees={() => { if (!paidFeature('employees')) navigate('/employees'); }}
          extraMenu={<>
            <DropdownMenuItem onSelect={() => setPrinterOpen(true)}><BrandIcon name="printer" />Принтер</DropdownMenuItem>
            {!localWarehouse && featureOneC && <DropdownMenuItem onSelect={() => setOneCCatalogOpen(true)}>Номенклатура 1С</DropdownMenuItem>}
            {featureAiAssessment && !isEmployee && <DropdownMenuItem onSelect={() => setAssessmentOpen(true)}><BrandIcon name="analytics" />Оценка склада</DropdownMenuItem>}
          </>}
        />
      </div>}
      {demoMode && <div className={`${warehouseViewMode === '2d' ? 'hidden' : ''} warehouse-shell-overlay pointer-events-none absolute left-0 right-0 top-0 z-30`}>
        <div className="warehouse-shell-header warehouse-shell-header-inner pointer-events-auto flex w-full min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
          <div className="flex w-full min-w-0 items-center justify-between gap-2 sm:w-auto sm:justify-start">
            {user && (
              <div className="flex w-full min-w-0 items-center gap-2 sm:hidden">
                <div className="shrink-0">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button type="button" className={EW.menuTrigger} aria-label="Меню">
                        <Menu className="h-5 w-5" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className={EW.dropdown}>
                  <DropdownMenuLabel className={EW.dropdownLabel}>
                    <AccountAvatar user={user} className="h-7 w-7 shrink-0 overflow-hidden rounded-lg bg-blue-600 text-[0.7rem] font-black text-white" />
                    {user.displayName || user.fullName || user.login} ({isAdmin ? 'администратор' : isDirector ? 'директор' : 'сотрудник'})
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator className="bg-slate-200" />
                  <DropdownMenuItem
                    onClick={() => setMobileInfoPanelOpen(true)}
                    className={EW.dropdownItem}
                  >
                    <LayoutList className="mr-2 h-4 w-4" />
                    Панель склада
                  </DropdownMenuItem>
                  {paidWarehouseActions}
                  {featureScanner && (
                    <DropdownMenuItem onClick={() => setScanOpen(true)} className={EW.dropdownItem}>
                      <ScanLine className="mr-2 h-4 w-4" />
                      Сканировать QR
                    </DropdownMenuItem>
                  )}
                  {demoMode && (
                    <DropdownMenuItem onClick={() => navigate('/demo/scan-analysis')} className={EW.dropdownItem}>
                      <QrCode className="mr-2 h-4 w-4" />
                      Авто-анализ QR
                    </DropdownMenuItem>
                  )}
                  {!demoMode && <DropdownMenuItem onClick={() => navigate('/actions')} className={EW.dropdownItem}>
                    <ListTodo className="mr-2 h-4 w-4" />
                    Действия
                  </DropdownMenuItem>}
                  {!demoMode && <DropdownMenuItem onClick={() => navigate('/tasks')} className={EW.dropdownItem}>
                    <ListTodo className="mr-2 h-4 w-4" />
                    Задачи склада{openTaskCount > 0 ? ` (${openTaskCount})` : ''}
                  </DropdownMenuItem>}
                  <DropdownMenuItem onClick={() => setPrinterOpen(true)} className={EW.dropdownItem}>
                    <Printer className="mr-2 h-4 w-4" />
                    Подключить принтер
                  </DropdownMenuItem>
                  {!isEmployee && (
                    <DropdownMenuItem onClick={() => navigate(demoMode ? '/demo/tables' : '/warehouse-tables')} className={EW.dropdownItem}>
                      <Table2 className="mr-2 h-4 w-4" />
                      Таблицы склада
                    </DropdownMenuItem>
                  )}
                  {!demoMode && (
                    <DropdownMenuItem onClick={() => navigate('/documents')} className={EW.dropdownItem}>
                      <FileText className="mr-2 h-4 w-4" />
                      Документы
                    </DropdownMenuItem>
                  )}
                  {!demoMode && canViewProduction && (
                    <DropdownMenuItem onClick={() => navigate('/production')} className={EW.dropdownItem}>
                      <Factory className="mr-2 h-4 w-4" />
                      Производство
                    </DropdownMenuItem>
                  )}
                  {!demoMode && canManageEmployees && (
                    <DropdownMenuItem onClick={() => navigate('/movements')} className={EW.dropdownItem}>
                      <ArrowRightLeft className="mr-2 h-4 w-4" />
                      Движение товаров
                    </DropdownMenuItem>
                  )}
                  {featureOneC && (
                    <DropdownMenuItem onClick={() => setOneCCatalogOpen(true)} className={EW.dropdownItem}>
                      <Database className="mr-2 h-4 w-4" />
                      Номенклатура 1С
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onClick={() => navigate(demoMode ? '/demo/constructor' : '/constructor')} className={EW.dropdownItem}>
                    <ClipboardPenLine className="mr-2 h-4 w-4" />
                    Конструктор
                  </DropdownMenuItem>
                  {canEditWarehouse && !isEmployee && (
                    <DropdownMenuItem onClick={() => setWarehouseViewMode(warehouseViewMode === '2d' ? '3d' : '2d')} className={EW.dropdownItem}>
                      <Grid2X2 className="mr-2 h-4 w-4" />
                      {warehouseViewMode === '2d' ? '3D план' : '2D план'}
                    </DropdownMenuItem>
                  )}
                  {!demoMode && <DropdownMenuItem
                    onClick={() => navigate('/account')}
                    className={EW.dropdownItem}
                  >
                    <User className="mr-2 h-4 w-4" />
                    Личный кабинет
                  </DropdownMenuItem>}
                  {!demoMode && canManageEmployees && (
                    <DropdownMenuItem
                      onClick={() => !paidFeature('employees') && navigate('/employees')}
                      className={EW.dropdownItem}
                    >
                      <Users className="mr-2 h-4 w-4" />
                      Сотрудники
                    </DropdownMenuItem>
                  )}
                  {showAdmin && (
                    <>
                      <DropdownMenuItem
                        onClick={() => navigate('/admin')}
                        className={EW.dropdownItem}
                      >
                        <Users className="mr-2 h-4 w-4" />
                        Админ
                      </DropdownMenuItem>
                    </>
                  )}
                  {featureAiChat && (
                    <DropdownMenuItem onClick={() => demoMode ? navigate('/demo/chat') : setChatOpen(true)} className={EW.dropdownItem}>
                      <Bot className="mr-2 h-4 w-4" />
                      Чат с ИИ
                    </DropdownMenuItem>
                  )}
                  {featureAiAssessment && !isEmployee && (
                    <DropdownMenuItem onClick={() => setAssessmentOpen(true)} className={EW.dropdownItem}>
                      <ShieldAlert className="mr-2 h-4 w-4" />
                      Оценка склада
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator className="bg-slate-200" />
                  <DropdownMenuItem onClick={handleLogout} className={EW.dropdownDestructive}>
                    <LogOut className="mr-2 h-4 w-4" />
                    Выйти
                  </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                </div>
                <div className="min-w-0 flex-1">
                  <ItemSearch />
                </div>
              </div>
            )}
          </div>

          {user && (
            <div className="hidden min-w-0 sm:block sm:flex-1">
              <WarehouseHeader>
                <Link
                  to="/"
                  className="warehouse-shell-brand"
                  aria-label="Умный склад — на главную"
                >
                  <img src={homeLogo} alt="" width={28} height={28} className="h-7 w-7 shrink-0 rounded-lg object-contain" />
                  <span className="hidden whitespace-nowrap lg:inline">
                    Умный склад
                  </span>
                </Link>

                <div className="warehouse-shell-divider" />

                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button type="button" className="warehouse-shell-crumb hidden lg:flex" title={warehouseTitle}>
                      <Warehouse className="h-4 w-4" />
                      <span>Склады</span>
                      <span>/</span>
                      <strong>{warehouseTitle}</strong>
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className={EW.dropdown}>
                    {rooms.map((room) => (
                      <DropdownMenuItem
                        key={room.id}
                        onClick={() => setActiveWarehouseRoom(room.id)}
                        className={EW.dropdownItem}
                      >
                        <Warehouse className="mr-2 h-4 w-4" />
                        <span className="min-w-0 flex-1 truncate">{room.name}</span>
                        {room.id === activeRoomId ? <CheckCircle2 className="ml-2 h-4 w-4 text-emerald-600" /> : null}
                      </DropdownMenuItem>
                    ))}
                    {activeRoom && activeRoom.floors > 1 ? (
                      <>
                        <DropdownMenuSeparator className="bg-slate-200" />
                        <DropdownMenuLabel className={EW.dropdownLabel}>Этажи</DropdownMenuLabel>
                        {Array.from({ length: activeRoom.floors }, (_, index) => (
                          <DropdownMenuItem
                            key={index}
                            onClick={() => setActiveFloorIndex(index)}
                            className={EW.dropdownItem}
                          >
                            Этаж {index + 1}
                            {index === activeFloorIndex ? <CheckCircle2 className="ml-auto h-4 w-4 text-emerald-600" /> : null}
                          </DropdownMenuItem>
                        ))}
                      </>
                    ) : null}
                    {canEditWarehouse && <>
                      <DropdownMenuSeparator className="bg-slate-200" />
                      <DropdownMenuItem className={EW.dropdownItem} onClick={() => {
                        setNewWarehouseName(`Склад ${rooms.length + 1}`);
                        setCreateWarehouseOpen(true);
                      }}>
                        <Plus className="mr-2 h-4 w-4" />
                        Создать склад
                      </DropdownMenuItem>
                      <DropdownMenuItem className={EW.dropdownItem} onClick={()=>window.dispatchEvent(new Event("product-rename-warehouse"))}>Переименовать склад</DropdownMenuItem>
                    </>}
                  </DropdownMenuContent>
                </DropdownMenu>

                <div className="min-w-[13rem] flex-1">
                  <ItemSearch />
                </div>

                <div className="header-nav-actions hidden shrink-0 items-center gap-1 md:flex">
                  {canEditWarehouse && !isEmployee && (
                    <button
                      type="button"
                      className={navButtonClass(false)}
                      onClick={() => setWarehouseViewMode(warehouseViewMode === '2d' ? '3d' : '2d')}
                    >
                      {warehouseViewMode === '2d' ? <PackageSearch className="h-4 w-4" /> : <Grid2X2 className="h-4 w-4" />}
                      {warehouseViewMode === '2d' ? '3D план' : '2D план'}
                    </button>
                  )}
                  {featureScanner && (
                    <button type="button" className={navButtonClass(false)} onClick={() => setScanOpen(true)}>
                      <ScanLine className="h-4 w-4" />
                      <span className="hidden xl:inline">Сканировать</span>
                    </button>
                  )}
                  {demoMode && (
                    <button type="button" className={navButtonClass(false)} onClick={() => navigate('/demo/scan-analysis')}>
                      <QrCode className="h-4 w-4" />
                      <span className="hidden xl:inline">Авто-анализ QR</span>
                    </button>
                  )}
                  {!demoMode && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button type="button" className={navButtonClass(false)}>
                          <ListTodo className="h-4 w-4" />
                          <span className="hidden xl:inline">Действия</span>
                          <ChevronDown className="hidden h-3.5 w-3.5 xl:block" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className={EW.dropdown}>
                        <DropdownMenuItem onClick={() => navigate('/actions/receiving')} className={EW.dropdownItem}>
                          <PackageCheck className="mr-2 h-4 w-4" />
                          Приёмка
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => navigate('/actions/inventory')} className={EW.dropdownItem}>
                          <ClipboardCheck className="mr-2 h-4 w-4" />
                          Инвентаризация
                        </DropdownMenuItem>
                        {featureScanner && (
                          <DropdownMenuItem onClick={() => setScanOpen(true)} className={EW.dropdownItem}>
                            <ScanLine className="mr-2 h-4 w-4" />
                            Сканировать
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>

                {!demoMode && (
                  <button
                    type="button"
                    className="warehouse-shell-icon-button relative"
                    onClick={() => navigate('/tasks')}
                    aria-label="Уведомления"
                  >
                    <Bell className="h-4 w-4" />
                    {taskBadge && (
                      <span className="absolute -right-0.5 -top-0.5 flex h-[1.05rem] min-w-[1.05rem] items-center justify-center rounded-full bg-red-500 px-1 text-[0.58rem] font-black text-white ring-2 ring-white">
                        {taskBadge}
                      </span>
                    )}
                  </button>
                )}

                {!demoMode && canManageEmployees && (
                  <button type="button" className={`${topActionClass} hidden 2xl:inline-flex`} onClick={() => !paidFeature('employees') && navigate('/employees')}>
                    <Users className="h-4 w-4" />
                    Сотрудники
                  </button>
                )}

                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button type="button" className={topActionClass}>
                      Ещё
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className={EW.dropdown}>
                    <DropdownMenuItem onClick={() => navigate(demoMode ? '/demo/constructor' : '/constructor')} className={EW.dropdownItem}>
                      <Wrench className="mr-2 h-4 w-4" />
                      Конструктор
                    </DropdownMenuItem>
                    {!demoMode && !isEmployee && (
                      <DropdownMenuItem onClick={() => navigate('/tasks')} className={EW.dropdownItem}>
                        <ListTodo className="mr-2 h-4 w-4" />
                        Задачи{openTaskCount > 0 ? ` (${openTaskCount})` : ''}
                      </DropdownMenuItem>
                    )}
                    {featureAiChat && (
                      <DropdownMenuItem onClick={() => demoMode ? navigate('/demo/chat') : setChatOpen(true)} className={EW.dropdownItem}>
                        <Sparkles className="mr-2 h-4 w-4" />
                        Чат
                      </DropdownMenuItem>
                    )}
                    {demoMode && (
                      <DropdownMenuItem onClick={() => navigate('/demo/scan-analysis')} className={EW.dropdownItem}>
                        <QrCode className="mr-2 h-4 w-4" />
                        Авто-анализ QR
                      </DropdownMenuItem>
                    )}
                    {!demoMode && (
                      <DropdownMenuItem onClick={() => navigate('/monitoring')} className={EW.dropdownItem}>
                        <Activity className="mr-2 h-4 w-4" />
                        Мониторинг сотрудников
                      </DropdownMenuItem>
                    )}
                    {!demoMode && canViewProduction && (
                      <DropdownMenuItem onClick={() => navigate('/production')} className={EW.dropdownItem}>
                        <Factory className="mr-2 h-4 w-4" />
                        Производство
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator className="bg-slate-200" />
                    <DropdownMenuItem onClick={() => setPrinterOpen(true)} className={EW.dropdownItem}>
                      <Printer className="mr-2 h-4 w-4" />
                      Принтер
                    </DropdownMenuItem>
                    {paidWarehouseActions}
                    {!localWarehouse && !demoMode && !paidWarehouseActions && !featureOneC && (
                      <DropdownMenuItem className={EW.dropdownItem} onClick={() => navigate('/app/pricing?request=1c')}>
                        Подключить 1С
                      </DropdownMenuItem>
                    )}
                    {featureOneC && !paidWarehouseActions && (
                      <DropdownMenuItem onClick={() => setOneCCatalogOpen(true)} className={EW.dropdownItem}>
                        <Database className="mr-2 h-4 w-4" />
                        Номенклатура 1С
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>

                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button type="button" className="warehouse-shell-profile">
                      <AccountAvatar user={user} />
                      <span className="hidden max-w-[7rem] truncate 2xl:block">{displayUserName}</span>
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className={EW.dropdown}>
                    <DropdownMenuLabel className={EW.dropdownLabel}>
                      <AccountAvatar user={user} className="h-7 w-7 shrink-0 overflow-hidden rounded-lg bg-blue-600 text-[0.7rem] font-black text-white" />
                      {displayUserName} ({isAdmin ? 'администратор' : isDirector ? 'директор' : 'сотрудник'})
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator className="bg-slate-200" />
                    {!demoMode && (
                      <DropdownMenuItem onClick={() => navigate('/account')} className={EW.dropdownItem}>
                        <User className="mr-2 h-4 w-4" />
                        Кабинет и настройки
                      </DropdownMenuItem>
                    )}
                    {!localWarehouse && !demoMode && !authUser?.product?.plan && <DropdownMenuItem className={EW.dropdownItem} onClick={()=>navigate("/app/pricing")}>Тариф</DropdownMenuItem>}
                    {!isEmployee && (
                      <DropdownMenuItem onClick={() => navigate(demoMode ? '/demo/tables' : '/warehouse-tables')} className={EW.dropdownItem}>
                        <Table2 className="mr-2 h-4 w-4" />
                        Таблицы склада
                      </DropdownMenuItem>
                    )}
                    {!demoMode && (
                      <DropdownMenuItem onClick={() => navigate('/documents')} className={EW.dropdownItem}>
                        <FileText className="mr-2 h-4 w-4" />
                        Документы
                      </DropdownMenuItem>
                    )}
                    {!demoMode && canViewProduction && (
                      <DropdownMenuItem onClick={() => navigate('/production')} className={EW.dropdownItem}>
                        <Factory className="mr-2 h-4 w-4" />
                        Производство
                      </DropdownMenuItem>
                    )}
                    {!demoMode && canManageEmployees && (
                      <DropdownMenuItem onClick={() => navigate('/movements')} className={EW.dropdownItem}>
                        <ArrowRightLeft className="mr-2 h-4 w-4" />
                        Движение товаров
                      </DropdownMenuItem>
                    )}
                    {featureAiAssessment && !isEmployee && (
                      <DropdownMenuItem onClick={() => setAssessmentOpen(true)} className={EW.dropdownItem}>
                        <ShieldAlert className="mr-2 h-4 w-4" />
                        Оценка склада
                      </DropdownMenuItem>
                    )}
                    {showAdmin && (
                      <DropdownMenuItem onClick={() => navigate('/admin')} className={EW.dropdownItem}>
                        <Users className="mr-2 h-4 w-4" />
                        Админ
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator className="bg-slate-200" />
                    <DropdownMenuItem onClick={handleLogout} className={EW.dropdownDestructive}>
                      <LogOut className="mr-2 h-4 w-4" />
                      Выйти
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </WarehouseHeader>
            </div>
          )}
        </div>
      </div>}

      {warehouseViewMode === '3d' && (
        <>
          {!isEmployee && <Toolbar />}
          <InfoPanel inline={!isEmployee} readOnly={isEmployee} />
          {!isEmployee && <HelpOverlay showOnboarding={!hasPaidPlan} />}
          {isEmployee && <EmployeeTaskRail token={token} />}
        </>
      )}
      {featureAiChat && (
        <button type="button"
          onClick={() => demoMode ? navigate('/demo/chat') : setChatOpen((open) => !open)}
          aria-label="Открыть чат с ИИ"
          title="Чат с ИИ"
          data-panel-offset={desktopInfoPanelVisible ? (desktopInfoPanelWide ? 'wide' : 'regular') : 'none'}
          className={`absolute bottom-32 right-3 z-20 flex h-10 w-10 items-center justify-center rounded-xl border border-[#ccdaed] bg-white text-[#397fc8] shadow-[0_8px_24px_rgba(38,79,130,0.14)] will-change-transform transition-[right,opacity,transform,box-shadow,background-color] duration-700 hover:-translate-y-1 hover:bg-[#e7f0fc] hover:shadow-[0_12px_28px_rgba(38,79,130,0.2)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#397fc8] sm:bottom-20 ${desktopInfoPanelVisible ? `max-sm:pointer-events-none max-sm:scale-75 max-sm:opacity-0 ${desktopInfoPanelWide ? 'sm:right-[calc(min(32rem,calc(100vw-2rem))+1.5rem)]' : 'sm:right-[calc(min(24rem,calc(100vw-2rem))+1.5rem)]'}` : 'sm:right-4'}`}
          style={{ transitionTimingFunction: 'cubic-bezier(.22, 1, .36, 1)' }}
        >
          <BrandIcon name="ai-agent" size={23} />
        </button>
      )}
      {featureAiChat && !demoMode && <WarehouseChatPanel open={chatOpen} onClose={() => setChatOpen(false)} />}
      {shelfOverloadAlerts.length > 0 && (
        <div className="pointer-events-none fixed left-3 top-3 z-[42] flex w-[min(92vw,22rem)] flex-col gap-2 sm:left-4 sm:top-4">
          {shelfOverloadAlerts.map((alert) => (
            <div
              key={`${alert.shelfId}-${alert.level}`}
              className="pointer-events-auto rounded-2xl border border-red-300 bg-red-600 px-3.5 py-2.5 font-['Inter'] text-white shadow-[0_18px_48px_rgba(220,38,38,0.35)] ring-4 ring-red-500/15"
            >
              <div className="flex items-start gap-3">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/15">
                  <TriangleAlert className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-[9px] font-black uppercase tracking-[0.16em] text-red-100">Перевес стеллажа</div>
                  <div className="mt-0.5 text-xs font-black leading-snug">
                    {alert.shelfName}, полка {alert.level + 1}
                  </div>
                  <div className="mt-0.5 text-[11px] font-bold text-red-50">
                    Нагрузка {alert.loadKg} / {alert.limitKg} кг
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      <Suspense fallback={null}>
        <Dialog open={createWarehouseOpen} onOpenChange={setCreateWarehouseOpen}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Новый склад</DialogTitle>
              <DialogDescription>Создайте отдельный склад для размещения объектов и зон.</DialogDescription>
            </DialogHeader>
            <form className="space-y-4" onSubmit={event => {
              event.preventDefault();
              if (!canEditWarehouse || !newWarehouseName.trim()) return;
              useWarehouseStore.getState().addWarehouseRoom(newWarehouseName);
              setCreateWarehouseOpen(false);
              toast.success('Склад создан');
            }}>
              <div className="space-y-2">
                <label htmlFor="new-warehouse-name" className="text-sm font-medium">Название склада</label>
                <Input id="new-warehouse-name" autoFocus maxLength={120} value={newWarehouseName} onChange={event => setNewWarehouseName(event.target.value)} />
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setCreateWarehouseOpen(false)}>Отмена</Button>
                <Button type="submit" disabled={!newWarehouseName.trim() || !canEditWarehouse}>Создать</Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
        <AddItemQrDialog />
        <QRActionModal />
        {area && <WarehouseAreaQrCard card={area.card} onClose={() => setAreaTarget(null)} />}
        {featureAiAssessment && !isEmployee && <WarehouseAssessmentModal open={assessmentOpen} onOpenChange={setAssessmentOpen} />}
        {featureScanner && <ScanQrModal open={scanOpen} onOpenChange={setScanOpen} />}
        <PrinterConnectModal open={printerOpen} onOpenChange={setPrinterOpen} />
        {featureOneC && (
          <OneCCatalogModal
            open={oneCCatalogOpen}
            onOpenChange={setOneCCatalogOpen}
            onOpenPrinter={() => {
              setOneCCatalogOpen(false);
              setPrinterOpen(true);
            }}
          />
        )}
        <WorkerInfoPanel />
      </Suspense>

      {user && warehouseViewMode === '3d' && selectedTool === 'zone' && !userLocationPickMode && (
        <div className={`${EW.hint} bottom-[9.25rem] sm:bottom-28`}>
          {zoneDrawFirstCorner ? (
            <>
              Потяните курсор до нужного размера и сделайте <span className={EW.hintAccent}>второй клик</span>
            </>
          ) : (
            <>
              Зажмите и протяните по полу
            </>
          )}
        </div>
      )}

      {user && warehouseViewMode === '3d' && highlightedObject && !selectedItemId && (
        <div className="pointer-events-none fixed bottom-[9.25rem] left-1/2 z-[16] w-[min(92vw,24rem)] -translate-x-1/2 sm:bottom-28">
          <button
            type="button"
            onClick={() => selectItem(highlightedObject.id, highlightedObjectType ?? 'item')}
            className="pointer-events-auto flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-white/70 bg-slate-950 px-3 py-2 font-['Inter'] text-xs font-bold text-white shadow-[0_18px_40px_rgba(15,23,42,0.18)] backdrop-blur-md hover:bg-slate-800"
          >
            <PackageSearch className="h-4 w-4" />
            {highlightedObjectType === 'box' ? 'Информация о коробке' : 'Информация о товаре'}
            <span className="max-w-28 truncate font-mono text-white/70">{highlightedObject.name}</span>
          </button>
        </div>
      )}

      <div style={!demoMode && warehouseViewMode === '2d' ? { top: 'max(54px, var(--product-status-end, 0px))' } : undefined} className={`warehouse-scene-container absolute inset-0 z-0 ${isEmployee && warehouseViewMode === '3d' ? 'employee-workspace-scene' : ''}`}>
        {warehouseViewMode === '2d' ? (
          <Warehouse2DPlanner
            onOpen3D={() => setWarehouseViewMode('3d')}
            headerActions={paidWarehouseActions && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" className="plan-icon-button" aria-label="Действия склада" title="Действия склада">
                    <Menu size={17} />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className={EW.dropdown}>{paidWarehouseActions}</DropdownMenuContent>
              </DropdownMenu>
            )}
          />
        ) : (
          <WarehouseScene />
        )}
      </div>
    </div>
  );
};

export default Index;
