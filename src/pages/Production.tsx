import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Calculator, ClipboardList, Factory, Loader2, Plus, Route, Save, Search, Trash2, LayoutDashboard, CalendarDays, Package, ShoppingCart, FileText, RefreshCw, ArrowUpRight } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { WorkspaceShell } from '@/components/editorial/WorkspaceShell';
import { Button } from '@/components/ui/button';
import { FinishedStockReservation } from '@/components/production/FinishedStockReservation';
import { FulfillmentDecision, type Decision } from '@/components/production/FulfillmentDecision';
import { DemandSupply, type SupplyState } from '@/components/production/DemandSupply';
import {DemandSources} from '@/components/production/DemandSources';
import {OrderOutput} from '@/components/production/OrderOutput';
import {GroupProduction} from '@/components/production/GroupProduction';
import {ResourceCalendar} from '@/components/production/ResourceCalendar';
import { ExpectedReceipts } from '@/components/production/ExpectedReceipts';
import { OrderOperations, type OrderOperation } from '@/components/production/OrderOperations';
import { CapacityCalendar } from '@/components/production/CapacityCalendar';
import { CustomerOrders } from '@/components/production/CustomerOrders';
import { ProductionProcurement } from '@/components/production/ProductionProcurement';
import { useAuthStore } from '@/store/authStore';
import './Production.css';

const productionViews = [
  { id: 'overview', label: 'Обзор', icon: LayoutDashboard },
  { id: 'customers', label: 'Клиентские заказы', icon: ClipboardList },
  { id: 'sources', label: 'Источники спроса', icon: FileText },
  { id: 'demands', label: 'Потребности', icon: Calculator },
  { id: 'orders', label: 'В производстве', icon: Factory },
  { id: 'calendar', label: 'Календарь мощностей', icon: CalendarDays },
  { id: 'procurement', label: 'Закупки', icon: ShoppingCart },
  { id: 'products', label: 'Изделия и маршруты', icon: Package },
] as const;
type ProductionView = typeof productionViews[number]['id'];

type BomItem = {
  id?: number;
  componentProductId?: number | null;
  materialItemId?: string;
  materialName: string;
  quantityPerUnit: number;
  uom: string;
  scrapPercent: number;
  notes: string;
};

type RoutingOperation = {
  id?: number;
  sequenceNo: number;
  name: string;
  workCenter: string;
  resourceCode: string;
  setupMinutes: number;
  runMinutesPerUnit: number;
  queueMinutes: number;
  notes: string;
};

type ProductRouting = {
  id?: number;
  name: string;
  isPrimary: boolean;
  notes: string;
  operations: RoutingOperation[];
};

type ProductionProduct = {
  id?: number;
  skuItemId: string;
  name: string;
  article: string;
  description: string;
  uom: string;
  status: 'draft' | 'active' | 'archived';
  bomItems: BomItem[];
  routings: ProductRouting[];
  updatedAt?: string;
};

type ProductionDemand = {
  planningStartDate?:string;
  id?: number;
  parentDemandId?: number | null;
  productId: number | null;
  productName: string;
  productArticle: string;
  sourceType: 'manual' | 'ocr_order' | 'forecast' | 'stock_replenishment';
  sourceRef: string;
  customerName: string;
  title: string;
  quantity: number;
  uom: string;
  dueDate: string;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  status: 'draft' | 'confirmed' | 'planned' | 'done' | 'cancelled';
  notes: string;
  updatedAt?: string;
};

type FulfillmentPlan = {
  supply?:SupplyState;
  planToken?: string;
  decision?: Decision | null;
  decisionHistory?: Decision[];
  demand: ProductionDemand;
  product: {
    id?: number;
    name: string;
    article: string;
    uom: string;
    skuItemId: string;
  };
  inventory: {
    demandQuantity: number;
    finishedAvailable: number;
    reservedQuantity: number;
    fromStockQuantity: number;
    shortageQuantity: number;
  };
  materialRequirements: Array<{
    materialItemId: string;
    materialName: string;
    uom: string;
    quantityPerUnit: number;
    scrapPercent: number;
    requiredQuantity: number;
    availableQuantity: number;
    shortageQuantity: number;
    expectedQuantity: number;
    projectedShortageQuantity: number;
  }>;
  capacityPreview: Array<{
    workCenter: string;
    operationsCount: number;
    setupMinutes: number;
    runMinutes: number;
    queueMinutes: number;
    totalMinutes: number;
  }>;
  options: Array<{
    code: string;
    title: string;
    status: 'ok' | 'partial' | 'warning' | 'optional' | 'disabled';
    quantity: number;
    note: string;
  }>;
  recommendation: string;
};

type MrpRun = {
  materialNeedDate?:string;
  id: number;
  demandId: number;
  productId: number | null;
  demandTitle: string;
  productName: string;
  demandQuantity: number;
  shortageQuantity: number;
  dueDate: string;
  status: 'draft' | 'ready' | 'blocked';
  recommendation: string;
  createdAt: string;
  items: Array<{
    id: number;
    materialItemId: string;
    materialName: string;
    requiredQuantity: number;
    availableQuantity: number;
    expectedQuantity: number;
    projectedShortageQuantity: number;
    shortageQuantity: number;
    purchaseQuantity: number;
    uom: string;
    neededBy: string;
    action: 'consume' | 'purchase';
  }>;
};

type CrpRun = {
  id: number;
  demandId: number;
  productId: number | null;
  demandTitle: string;
  productName: string;
  productionQuantity: number;
  dueDate: string;
  planningStartDate: string;
  status: 'draft' | 'ready' | 'overloaded';
  recommendation: string;
  createdAt: string;
  items: Array<{
    id: number;
    workCenter: string;
    operationsCount: number;
    setupMinutes: number;
    runMinutes: number;
    queueMinutes: number;
    totalMinutes: number;
    availableMinutes: number;
    grossMinutes: number;
    reservedMinutes: number;
    configured: boolean;
    dailyPlan: Array<{ date: string; grossMinutes: number; reservedMinutes: number; availableMinutes: number; allocatedMinutes: number }>;
    resources?:Array<{resourceCode:string;totalMinutes:number;availableMinutes:number;overloadMinutes:number;configured:boolean}>;
    overloadMinutes: number;
    loadPercent: number;
  }>;
};

type ProductionOrder = {
  demandAllocations?:Array<{demand_id:number;title:string;quantity:number;good_quantity:number}>;
  id: number;
  demandId: number | null;
  productId: number | null;
  mrpRunId: number | null;
  crpRunId: number | null;
  demandTitle: string;
  productName: string;
  title: string;
  quantity: number;
  uom: string;
  dueDate: string;
  status: 'planned' | 'released' | 'in_progress' | 'done' | 'cancelled';
  notes: string;
  executionTracked: boolean;
  finishedSkuItemId: string;
  goodQuantity: number | null;
  scrapQuantity: number | null;
  operations: OrderOperation[];
  wmsAppliedAt: string;
  createdAt: string;
  materials: Array<{
    id: number;
    materialItemId: string;
    materialName: string;
    requiredQuantity: number;
    availableQuantity: number;
    shortageQuantity: number;
    purchaseQuantity: number;
    reservedQuantity: number;
    consumedQuantity: number;
    issuedQuantity: number;
    returnedQuantity: number;
    uom: string;
    action: 'consume' | 'purchase';
    status: 'planned' | 'reserved' | 'consumed' | 'shortage';
  }>;
};

const emptyProduct = (): ProductionProduct => ({
  skuItemId: '',
  name: '',
  article: '',
  description: '',
  uom: 'шт',
  status: 'draft',
  bomItems: [],
  routings: [{ name: 'Основной маршрут', isPrimary: true, notes: '', operations: [] }],
});

const emptyDemand = (): ProductionDemand => ({
  productId: null,
  productName: '',
  productArticle: '',
  sourceType: 'manual',
  sourceRef: '',
  planningStartDate:'',
  customerName: '',
  title: '',
  quantity: 1,
  uom: 'шт',
  dueDate: '',
  priority: 'normal',
  status: 'draft',
  notes: '',
});

const emptyBomItem = (): BomItem => ({
  componentProductId: null,
  materialItemId: '',
  materialName: '',
  quantityPerUnit: 1,
  uom: 'шт',
  scrapPercent: 0,
  notes: '',
});

const emptyOperation = (index: number): RoutingOperation => ({
  sequenceNo: (index + 1) * 10,
  name: '',
  workCenter: '',
  resourceCode: '',
  setupMinutes: 0,
  runMinutesPerUnit: 0,
  queueMinutes: 0,
  notes: '',
});

function statusLabel(status: ProductionProduct['status']) {
  if (status === 'active') return 'Активна';
  if (status === 'archived') return 'Архив';
  return 'Черновик';
}

function demandStatusLabel(status: ProductionDemand['status']) {
  if (status === 'confirmed') return 'Подтверждена';
  if (status === 'planned') return 'Запланирована';
  if (status === 'done') return 'Закрыта';
  if (status === 'cancelled') return 'Отменена';
  return 'Черновик';
}

function demandSourceLabel(source: ProductionDemand['sourceType']) {
  if (source === 'ocr_order') return 'OCR-заказ';
  if (source === 'forecast') return 'Прогноз';
  if (source === 'stock_replenishment') return 'Пополнение склада';
  return 'Ручная';
}

function priorityLabel(priority: ProductionDemand['priority']) {
  if (priority === 'urgent') return 'Срочно';
  if (priority === 'high') return 'Высокий';
  if (priority === 'low') return 'Низкий';
  return 'Обычный';
}

function productionOrderStatusLabel(status: ProductionOrder['status']) {
  if (status === 'released') return 'Выпущен';
  if (status === 'in_progress') return 'В работе';
  if (status === 'done') return 'Готов';
  if (status === 'cancelled') return 'Отменён';
  return 'Запланирован';
}

function formatDate(value?: string) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('ru-RU');
}

function numberValue(value: unknown, fallback = 0) {
  const number = Number(String(value ?? '').replace(',', '.'));
  return Number.isFinite(number) ? number : fallback;
}

export default function Production() {
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedView = searchParams.get('view');
  const view: ProductionView = productionViews.some(item => item.id === requestedView)
    ? requestedView as ProductionView : searchParams.has('customerOrder') ? 'customers' : 'overview';
  const openView = (next: ProductionView) => setSearchParams(current => {
    const params = new URLSearchParams(current);
    params.set('view', next);
    return params;
  });
  const [productTab, setProductTab] = useState('details');
  const [demandTab, setDemandTab] = useState('details');
  const [orderSearch, setOrderSearch] = useState('');
  const [activeOrdersOnly, setActiveOrdersOnly] = useState(true);
  const [expandedOrderId, setExpandedOrderId] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const viewportRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (viewportRef.current) viewportRef.current.scrollTop = 0; }, [view]);
  const token = useAuthStore((state) => state.token);
  const user = useAuthStore((state) => state.user);
  const canEditProduction = Boolean(user?.permissions?.includes('edit_production')) || user?.role === 'director' || user?.role === 'admin';
  const [products, setProducts] = useState<ProductionProduct[]>([]);
  const [demands, setDemands] = useState<ProductionDemand[]>([]);
  const [selectedId, setSelectedId] = useState<number | 'new'>('new');
  const [draft, setDraft] = useState<ProductionProduct>(() => emptyProduct());
  const [demandDraft, setDemandDraft] = useState<ProductionDemand>(() => emptyDemand());
  const [selectedDemandId, setSelectedDemandId] = useState<number | 'new'>('new');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [demandSaving, setDemandSaving] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [mrpSaving, setMrpSaving] = useState(false);
  const [crpSaving, setCrpSaving] = useState(false);
  const [crpStartDate, setCrpStartDate] = useState('');
  const [orderSaving, setOrderSaving] = useState(false);
  const [reservationRevision, setReservationRevision] = useState(0);
  const [orderStatusSavingId, setOrderStatusSavingId] = useState<number | null>(null);
  const [fulfillmentPlan, setFulfillmentPlan] = useState<FulfillmentPlan | null>(null);
  const [mrpRuns, setMrpRuns] = useState<MrpRun[]>([]);
  const [crpRuns, setCrpRuns] = useState<CrpRun[]>([]);
  const [productionOrders, setProductionOrders] = useState<ProductionOrder[]>([]);
  const [allProductionOrders, setAllProductionOrders] = useState<ProductionOrder[]>([]);
  const lastAppliedSelectionRef = useRef<number | 'new' | null>(null);

  const authHeaders = useMemo(() => ({ Authorization: `Bearer ${token}` }), [token]);

  const requestJson = useCallback(async <T,>(url: string, options: RequestInit = {}) => {
    const response = await fetch(url, {
      ...options,
      headers: {
        ...authHeaders,
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {}),
      },
    });
    const data = (await response.json().catch(() => ({}))) as T & { error?: string };
    if (!response.ok) throw new Error(data.error || 'Ошибка запроса');
    return data;
  }, [authHeaders]);

  const loadProducts = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const data = await requestJson<{ products: ProductionProduct[] }>('/api/production/products');
      setProducts(data.products || []);
      setSelectedId((current) => {
        if (current === 'new') return current;
        return data.products?.some((product) => product.id === current) ? current : 'new';
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось загрузить производство');
    } finally {
      setLoading(false);
    }
  }, [requestJson, token]);

  const loadDemands = useCallback(async () => {
    if (!token) return;
    try {
      const data = await requestJson<{ demands: ProductionDemand[] }>('/api/production/demands');
      setDemands(data.demands || []);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось загрузить потребности');
    }
  }, [requestJson, token]);

  const loadAllProductionOrders = useCallback(async () => {
    if (!token) return;
    try {
      const data = await requestJson<{ orders: ProductionOrder[] }>('/api/production/orders');
      setAllProductionOrders(data.orders || []);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось загрузить производственные заказы');
    }
  }, [requestJson, token]);

  useEffect(() => { void loadProducts(); }, [loadProducts]);
  useEffect(() => { void loadDemands(); }, [loadDemands]);
  useEffect(() => { void loadAllProductionOrders(); }, [loadAllProductionOrders]);

  useEffect(() => {
    if (lastAppliedSelectionRef.current === selectedId) return;
    lastAppliedSelectionRef.current = selectedId;
    if (selectedId === 'new') {
      setDraft(emptyProduct());
      return;
    }
    const product = products.find((row) => row.id === selectedId);
    if (product) setDraft(structuredClone(product));
  }, [products, selectedId]);

  const filteredProducts = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return products;
    return products.filter((product) => (
      product.name.toLowerCase().includes(needle) ||
      product.article.toLowerCase().includes(needle) ||
      product.description.toLowerCase().includes(needle)
    ));
  }, [products, query]);
  const activeProductionOrdersCount = useMemo(
    () => allProductionOrders.filter((order) => !['done', 'cancelled'].includes(order.status)).length,
    [allProductionOrders],
  );
  const openDemands = demands.filter(demand => !['done', 'cancelled'].includes(demand.status));
  const attentionDemands = [...openDemands].sort((a, b) =>
    Number(b.priority === 'urgent') - Number(a.priority === 'urgent') ||
    (a.dueDate || '9999').localeCompare(b.dueDate || '9999'),
  ).slice(0, 5);
  const visibleOrders = allProductionOrders.filter(order =>
    (!activeOrdersOnly || !['done', 'cancelled'].includes(order.status)) &&
    (orderSearch.trim().startsWith('#')
      ? String(order.id) === orderSearch.trim().slice(1)
      : `${order.id} ${order.title} ${order.productName}`.toLowerCase().includes(orderSearch.trim().toLowerCase())),
  );

  const primaryRouting = draft.routings[0] || { name: 'Основной маршрут', isPrimary: true, notes: '', operations: [] };

  const startNewProduct = () => {
    setProductTab('details');
    lastAppliedSelectionRef.current = 'new';
    setSelectedId('new');
    setDraft(emptyProduct());
  };

  const updateDraft = (patch: Partial<ProductionProduct>) => setDraft((current) => ({ ...current, ...patch }));
  const updateDemandDraft = (patch: Partial<ProductionDemand>) => setDemandDraft((current) => ({ ...current, ...patch }));
  const updateBomItem = (index: number, patch: Partial<BomItem>) => setDraft((current) => ({
    ...current,
    bomItems: current.bomItems.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
  }));
  const updateOperation = (index: number, patch: Partial<RoutingOperation>) => setDraft((current) => ({
    ...current,
    routings: [{
      ...primaryRouting,
      operations: primaryRouting.operations.map((operation, operationIndex) => (
        operationIndex === index ? { ...operation, ...patch } : operation
      )),
    }],
  }));

  const saveProduct = async () => {
    if (!draft.name.trim()) {
      toast.error('Название изделия обязательно');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...draft,
        bomItems: draft.bomItems.filter((item) => item.materialName.trim() || item.componentProductId),
        routings: [{
          ...primaryRouting,
          operations: primaryRouting.operations.filter((operation) => operation.name.trim()),
        }],
      };
      const url = selectedId === 'new' ? '/api/production/products' : `/api/production/products/${selectedId}`;
      const method = selectedId === 'new' ? 'POST' : 'PUT';
      const data = await requestJson<{ product: ProductionProduct }>(url, {
        method,
        body: JSON.stringify(payload),
      });
      setDraft(structuredClone(data.product));
      lastAppliedSelectionRef.current = data.product.id || 'new';
      await loadProducts();
      setSelectedId(data.product.id || 'new');
      toast.success('Производственная карточка сохранена');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось сохранить карточку');
    } finally {
      setSaving(false);
    }
  };

  const deleteProduct = async () => {
    if (selectedId === 'new') return;
    if (!window.confirm('Удалить производственную карточку вместе с BOM и маршрутом?')) return;
    setSaving(true);
    try {
      await requestJson(`/api/production/products/${selectedId}`, { method: 'DELETE' });
      setSelectedId('new');
      await loadProducts();
      toast.success('Производственная карточка удалена');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось удалить карточку');
    } finally {
      setSaving(false);
    }
  };

  const startNewDemand = () => {
    setDemandTab('details');
    setSelectedDemandId('new');
    setDemandDraft(emptyDemand());
    setFulfillmentPlan(null);
    setMrpRuns([]);
    setCrpRuns([]);
    setProductionOrders([]);
  };

  const selectDemand = (demand: ProductionDemand) => {
    setSelectedDemandId(demand.id || 'new');
    setDemandDraft(structuredClone(demand));
    setFulfillmentPlan(null);
    setMrpRuns([]);
    setCrpRuns([]);
    setProductionOrders([]);
    if (demand.id) {
      void loadMrpRuns(demand.id);
      void loadCrpRuns(demand.id);
      void loadProductionOrders(demand.id);
    }
  };

  const saveDemand = async () => {
    if (!demandDraft.title.trim()) {
      toast.error('Название потребности обязательно');
      return;
    }
    setDemandSaving(true);
    try {
      const url = selectedDemandId === 'new' ? '/api/production/demands' : `/api/production/demands/${selectedDemandId}`;
      const method = selectedDemandId === 'new' ? 'POST' : 'PUT';
      const data = await requestJson<{ demand: ProductionDemand }>(url, {
        method,
        body: JSON.stringify(demandDraft),
      });
      setDemandDraft(structuredClone(data.demand));
      setReservationRevision(current => current + 1);
      setSelectedDemandId(data.demand.id || 'new');
      setFulfillmentPlan(null);
      setMrpRuns([]);
      setCrpRuns([]);
      setProductionOrders([]);
      if (data.demand.id) {
        await loadMrpRuns(data.demand.id);
        await loadCrpRuns(data.demand.id);
        await loadProductionOrders(data.demand.id);
      }
      await loadDemands();
      toast.success('Потребность сохранена');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось сохранить потребность');
    } finally {
      setDemandSaving(false);
    }
  };

  const loadFulfillmentPlan = async () => {
    if (selectedDemandId === 'new') {
      toast.error('Сначала сохраните потребность');
      return;
    }
    setPlanning(true);
    try {
      const data = await requestJson<{ plan: FulfillmentPlan }>(`/api/production/demands/${selectedDemandId}/fulfillment-plan`);
      setFulfillmentPlan(data.plan);
      setDemandTab('planning');
      toast.success('План обеспечения рассчитан');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось рассчитать обеспечение');
    } finally {
      setPlanning(false);
    }
  };

  const expandComponents = async () => {
    if (selectedDemandId === 'new') return;
    try {
      const data = await requestJson<{ createdDemandIds: number[] }>(`/api/production/demands/${selectedDemandId}/expand-components`, { method: 'POST' });
      await loadDemands();
      toast.success(data.createdDemandIds.length ? `Создано потребностей на полуфабрикаты: ${data.createdDemandIds.length}` : 'Вложенные потребности уже учтены');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось разузловать спецификацию');
    }
  };

  const loadMrpRuns = async (demandId: number) => {
    const data = await requestJson<{ runs: MrpRun[] }>(`/api/production/demands/${demandId}/mrp-runs`);
    setMrpRuns(data.runs || []);
  };

  const loadCrpRuns = async (demandId: number) => {
    const data = await requestJson<{ runs: CrpRun[] }>(`/api/production/demands/${demandId}/crp-runs`);
    setCrpRuns(data.runs || []);
  };

  const loadProductionOrders = async (demandId: number) => {
    const data = await requestJson<{ orders: ProductionOrder[] }>(`/api/production/demands/${demandId}/production-orders`);
    setProductionOrders(data.orders || []);
  };

  const createMrpRun = async () => {
    if (selectedDemandId === 'new') {
      toast.error('Сначала сохраните потребность');
      return;
    }
    setMrpSaving(true);
    try {
      const data = await requestJson<{ run: MrpRun }>(`/api/production/demands/${selectedDemandId}/mrp-runs`, { method: 'POST' });
      setMrpRuns((current) => [data.run, ...current.filter((run) => run.id !== data.run.id)]);
      setDemandTab('planning');
      await loadDemands();
      toast.success(data.run.status === 'blocked' ? 'MRP сформирован: есть дефицит материалов' : 'MRP сформирован');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось сформировать MRP');
    } finally {
      setMrpSaving(false);
    }
  };

  const createCrpRun = async () => {
    if (selectedDemandId === 'new') {
      toast.error('Сначала сохраните потребность');
      return;
    }
    setCrpSaving(true);
    try {
      const data = await requestJson<{ run: CrpRun }>(`/api/production/demands/${selectedDemandId}/crp-runs`, { method: 'POST', body: JSON.stringify({ startDate: crpStartDate }) });
      setCrpRuns((current) => [data.run, ...current.filter((run) => run.id !== data.run.id)]);
      setDemandTab('planning');
      toast.success(data.run.status === 'overloaded' ? 'CRP сформирован: есть перегрузка' : 'CRP сформирован');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось сформировать CRP');
    } finally {
      setCrpSaving(false);
    }
  };

  const createProductionOrder = async () => {
    if (selectedDemandId === 'new') {
      toast.error('Сначала сохраните потребность');
      return;
    }
    setOrderSaving(true);
    try {
      const data = await requestJson<{ order: ProductionOrder }>(`/api/production/demands/${selectedDemandId}/production-orders`, { method: 'POST' });
      setProductionOrders((current) => [data.order, ...current.filter((order) => order.id !== data.order.id)]);
      setDemandTab('planning');
      setAllProductionOrders((current) => [data.order, ...current.filter((order) => order.id !== data.order.id)]);
      await loadDemands();
      void loadAllProductionOrders();
      setReservationRevision(current => current + 1);
      toast.success('Производственный заказ создан');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось создать производственный заказ');
    } finally {
      setOrderSaving(false);
    }
  };

  const updateProductionOrderStatus = async (order: ProductionOrder, status: ProductionOrder['status']) => {
    setOrderStatusSavingId(order.id);
    try {
      const data = await requestJson<{ order: ProductionOrder }>(`/api/production/orders/${order.id}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      setProductionOrders((current) => current.map((item) => (item.id === data.order.id ? data.order : item)));
      setAllProductionOrders((current) => current.map((item) => (item.id === data.order.id ? data.order : item)));
      if (status === 'done') { await loadDemands(); setReservationRevision(current => current + 1); }
      if (order.demandId === selectedDemandId) {
        setFulfillmentPlan(null);
        setMrpRuns([]);
        setCrpRuns([]);
      }
      toast.success('Статус производственного заказа обновлён');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось обновить статус заказа');
    } finally {
      setOrderStatusSavingId(null);
    }
  };

  const moveOrderMaterial = async (order: ProductionOrder, materialId: number, action: 'issue' | 'return', quantity: number) => {
    if (!Number.isFinite(quantity) || quantity <= 0) return;
    if (!window.confirm(action === 'issue' ? `Выдать ${quantity} единиц материала со склада?` : `Вернуть ${quantity} единиц материала на склад?`)) return;
    setOrderStatusSavingId(order.id);
    try {
      const data = await requestJson<{ order: ProductionOrder }>(`/api/production/orders/${order.id}/${action}-materials`, {
        method: 'POST', body: JSON.stringify({ items: [{ materialId, quantity }] }),
      });
      setAllProductionOrders((current) => current.map((row) => row.id === data.order.id ? data.order : row));
      setProductionOrders((current) => current.map((row) => row.id === data.order.id ? data.order : row));
      toast.success(action === 'issue' ? 'Материал выдан' : 'Материал возвращён');
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Не удалось провести движение'); }
    finally { setOrderStatusSavingId(null); }
  };

  const deleteDemand = async () => {
    if (selectedDemandId === 'new') return;
    if (!window.confirm('Удалить производственную потребность?')) return;
    setDemandSaving(true);
    try {
      await requestJson(`/api/production/demands/${selectedDemandId}`, { method: 'DELETE' });
      startNewDemand();
      await loadDemands();
      toast.success('Потребность удалена');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось удалить потребность');
    } finally {
      setDemandSaving(false);
    }
  };

  return (
    <WorkspaceShell
      tag="PRODUCTION"
      title="Производство"
      intro="Заказы, материалы и мощности в одном рабочем пространстве"
      size="full"
      workspace
    >
      <div className="production-workspace">
        <nav className="production-workspace__nav" aria-label="Разделы производства">
          <span className="production-workspace__nav-label">РАБОЧЕЕ ПРОСТРАНСТВО</span>
          {productionViews.map(({ id, label, icon: Icon }) => (
            <button type="button" key={id} onClick={() => openView(id)} aria-current={view === id ? 'page' : undefined}>
              <Icon size={18} aria-hidden="true" /><span>{label}</span>
              {id === 'orders' && <small>{activeProductionOrdersCount}</small>}
              {id === 'demands' && <small>{openDemands.length}</small>}
            </button>
          ))}
          <Link to="/documents" className="production-workspace__documents"><FileText size={18} /> Документы и OCR <ArrowUpRight size={14} /></Link>
        </nav>
        <div className="production-workspace__stage">
          <div className="production-workspace__toolbar">
            <div><span className="production-workspace__eyebrow">ПРОИЗВОДСТВО</span><h2>{productionViews.find(item => item.id === view)?.label}</h2></div>
            <div className="production-workspace__actions">
              <button type="button" disabled={refreshing} aria-label="Обновить сводку производства" onClick={async () => {
                setRefreshing(true);
                try { await Promise.all([loadProducts(), loadDemands(), loadAllProductionOrders()]); }
                finally { setRefreshing(false); }
              }}><RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} /><span>Обновить сводку</span></button>
              {canEditProduction && (view === 'products'
                ? <button type="button" className="production-workspace__primary" disabled={saving} onClick={saveProduct}><Save size={16} /> Сохранить изделие</button>
                : view === 'demands'
                  ? <button type="button" className="production-workspace__primary" disabled={demandSaving} onClick={saveDemand}><Save size={16} /> Сохранить потребность</button>
                  : <button type="button" className="production-workspace__primary" onClick={() => { startNewDemand(); openView('demands'); }}><Plus size={16} /> Потребность</button>)}
            </div>
          </div>
          <div className="production-workspace__viewport" ref={viewportRef}>
          <section className="production-panel production-overview" hidden={view !== 'overview'} aria-label="Обзор производства">
            <div className="production-overview__metrics">
              {[{ label: 'Активных заказов', value: activeProductionOrdersCount, target: 'orders' as const }, { label: 'Открытых потребностей', value: openDemands.length, target: 'demands' as const }, { label: 'Карточек изделий', value: products.length, target: 'products' as const }].map(metric => <button type="button" key={metric.target} onClick={() => openView(metric.target)}><span>{metric.label}<ArrowUpRight size={16} /></span><strong>{loading ? '—' : metric.value}</strong></button>)}
            </div>
            <div className="production-overview__grid">
              <section className="production-overview__card"><header><h3>Ближайшие потребности</h3><button type="button" onClick={() => openView('demands')}>Все →</button></header>
                <p>Срочные — в начале, остальные — по сроку.</p>
                {loading ? <p>Загружаем данные…</p> : attentionDemands.length ? attentionDemands.map(demand => <button className="production-overview__row" type="button" key={demand.id} onClick={() => { selectDemand(demand); setDemandTab('details'); openView('demands'); }}><span><strong>{demand.title}</strong><small>{demand.quantity} {demand.uom} · {priorityLabel(demand.priority)}</small></span><time>{demand.dueDate || 'Без срока'}</time></button>) : <div className="production-overview__empty">Открытых потребностей пока нет. Создайте потребность или подтвердите клиентский заказ.</div>}
              </section>
              <section className="production-overview__card"><header><h3>Заказы в работе</h3><button type="button" onClick={() => openView('orders')}>Все →</button></header>
                {allProductionOrders.filter(order => !['done', 'cancelled'].includes(order.status)).slice(0, 5).map(order => <button className="production-overview__row" type="button" key={order.id} onClick={() => { setOrderSearch(`#${order.id}`); setExpandedOrderId(order.id); setActiveOrdersOnly(true); openView('orders'); }}><span><strong>#{order.id} · {order.title}</strong><small>{productionOrderStatusLabel(order.status)}</small></span><time>{order.dueDate || 'Без срока'}</time></button>)}
                {!activeProductionOrdersCount && <div className="production-overview__empty">Нет активных производственных заказов. Подготовьте потребность, рассчитайте материалы и мощности.</div>}
              </section>
            </div>
            <div className="production-overview__flow"><span>Путь заказа</span>{([{ id: 'customers', label: 'Клиентский заказ' }, { id: 'demands', label: 'Расчёт потребности' }, { id: 'orders', label: 'Производство' }] as const).map((step, index) => <button type="button" key={step.id} onClick={() => openView(step.id)}><small>0{index + 1}</small>{step.label}<ArrowUpRight size={15} /></button>)}</div>
          </section>
      <div className="production-panel" hidden={view !== 'products'} aria-label="Изделия и маршруты">
      <div className="production-products grid gap-5 xl:grid-cols-[300px_minmax(0,1fr)]">
        <section className="rounded-[2rem] border border-white/70 bg-white/85 p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)] backdrop-blur-md">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.28em] text-slate-400">Изделия</p>
              <h2 className="mt-2 text-2xl font-black tracking-[-0.04em] text-slate-950">Карточки</h2>
            </div>
            <Button onClick={startNewProduct} className="rounded-2xl bg-blue-600 font-black text-white hover:bg-blue-700 hover:text-white">
              <Plus className="mr-2 h-4 w-4" /> Новая
            </Button>
          </div>
          <label className="mt-5 flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 focus-within:border-blue-300 focus-within:bg-white">
            <Search className="h-4 w-4 text-slate-400" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Поиск изделия…" className="min-w-0 flex-1 bg-transparent text-sm font-bold outline-none" />
          </label>
          <div className="mt-4 space-y-3">
            {loading ? (
              <div className="flex items-center justify-center rounded-3xl border border-dashed border-slate-200 p-10 text-slate-400"><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Загрузка</div>
            ) : filteredProducts.length ? filteredProducts.map((product) => (
              <button
                key={product.id}
                type="button"
                onClick={() => setSelectedId(product.id || 'new')}
                className={`w-full rounded-3xl border p-4 text-left transition ${selectedId === product.id ? 'border-blue-200 bg-blue-50 shadow-[0_16px_32px_rgba(37,99,235,0.10)]' : 'border-slate-100 bg-white hover:border-slate-200 hover:bg-slate-50'}`}
              >
                <div className="flex items-start gap-3">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-slate-100 text-blue-600"><Factory className="h-5 w-5" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-black text-slate-950">{product.name}</span>
                    <span className="mt-1 block truncate text-xs font-bold text-slate-500">{product.article || 'Артикул не задан'} · {statusLabel(product.status)}</span>
                    <span className="mt-2 block text-[11px] font-semibold text-slate-400">
                      BOM: {product.bomItems.length} · операций: {product.routings[0]?.operations.length || 0}
                    </span>
                  </span>
                </div>
              </button>
            )) : (
              <div className="rounded-3xl border border-dashed border-slate-200 p-8 text-center text-sm font-bold text-slate-400">
                Производственных карточек пока нет
              </div>
            )}
          </div>
        </section>

        <section className="rounded-[2rem] border border-white/70 bg-white/85 p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)] backdrop-blur-md md:p-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.28em] text-slate-400">
                {selectedId === 'new' ? 'Новая карточка' : `Карточка #${selectedId}`}
              </p>
              <h2 className="mt-2 text-3xl font-black tracking-[-0.05em] text-slate-950">{draft.name || 'Новое изделие'}</h2>
              <p className="mt-2 text-xs font-semibold text-slate-400">Обновлено: {formatDate(draft.updatedAt)}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {selectedId !== 'new' && (
                <Button type="button" variant="outline" onClick={deleteProduct} disabled={saving} className="rounded-2xl border-rose-100 bg-rose-50 font-black text-rose-600 hover:bg-rose-100 hover:text-rose-700">
                  <Trash2 className="mr-2 h-4 w-4" /> Удалить
                </Button>
              )}
              <Button type="button" onClick={saveProduct} disabled={saving} className="rounded-2xl bg-slate-950 font-black text-white hover:bg-slate-800 hover:text-white disabled:text-white/70">
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />} Сохранить
              </Button>
            </div>
          </div>

          <div className="production-subnav" aria-label="Разделы карточки изделия">{[['details', 'Карточка'], ['materials', 'Материалы'], ['routing', 'Операции']].map(([id, label]) => <button type="button" key={id} aria-current={productTab === id ? 'page' : undefined} onClick={() => setProductTab(id)}>{label}</button>)}</div>
          <div hidden={productTab !== 'details'} className="production-subpanel mt-7 grid gap-4 lg:grid-cols-2">
            <Field label="Название изделия"><input value={draft.name} onChange={(event) => updateDraft({ name: event.target.value })} className={inputClass} placeholder="Например: Насос Н-100" /></Field>
            <Field label="Артикул"><input value={draft.article} onChange={(event) => updateDraft({ article: event.target.value })} className={inputClass} placeholder="PROD-001" /></Field>
            <Field label="SKU готового изделия"><input value={draft.skuItemId} onChange={(event) => updateDraft({ skuItemId: event.target.value })} className={inputClass} placeholder="ID складской карточки, если есть" /></Field>
            <Field label="Единица"><input value={draft.uom} onChange={(event) => updateDraft({ uom: event.target.value })} className={inputClass} /></Field>
            <Field label="Статус"><select value={draft.status} onChange={(event) => updateDraft({ status: event.target.value as ProductionProduct['status'] })} className={inputClass}><option value="draft">Черновик</option><option value="active">Активна</option><option value="archived">Архив</option></select></Field>
            <Field label="Описание"><textarea value={draft.description} onChange={(event) => updateDraft({ description: event.target.value })} className={`${inputClass} min-h-24 resize-y`} placeholder="Краткое описание изделия" /></Field>
          </div>

          <div hidden={productTab !== 'materials'} className="production-subpanel mt-4 rounded-3xl border border-slate-100 bg-slate-50/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.24em] text-slate-400">BOM</p>
                <h3 className="mt-1 text-xl font-black text-slate-950">Спецификация материалов</h3>
              </div>
              <Button type="button" variant="outline" onClick={() => updateDraft({ bomItems: [...draft.bomItems, emptyBomItem()] })} className="rounded-2xl bg-white font-black">
                <Plus className="mr-2 h-4 w-4" /> Материал
              </Button>
            </div>
            <div className="mt-4 space-y-3">
              {draft.bomItems.map((item, index) => (
                <div key={index} className="grid gap-2 rounded-2xl border border-slate-100 bg-white p-3 lg:grid-cols-[minmax(180px,1fr)_120px_90px_110px_1fr_44px]">
                  <select value={item.componentProductId ?? ''} onChange={(event) => {
                    const componentProductId = event.target.value ? Number(event.target.value) : null;
                    const component = products.find((row) => row.id === componentProductId);
                    updateBomItem(index, { componentProductId, materialName: component?.name || '', materialItemId: component?.skuItemId || '', uom: component?.uom || 'шт' });
                  }} className={`${inputClass} lg:col-span-6`} aria-label="Тип компонента">
                    <option value="">Обычный материал</option>
                    {products.filter((product) => product.id !== draft.id && product.skuItemId).map((product) => (
                      <option key={product.id} value={product.id}>Полуфабрикат: {product.name}</option>
                    ))}
                  </select>
                  <input value={item.materialName} onChange={(event) => updateBomItem(index, { materialName: event.target.value })} disabled={Boolean(item.componentProductId)} className={inputClass} placeholder="Материал / комплектующее" />
                  <input value={item.quantityPerUnit} onChange={(event) => updateBomItem(index, { quantityPerUnit: numberValue(event.target.value, item.quantityPerUnit) })} className={inputClass} inputMode="decimal" placeholder="Кол-во" />
                  <input value={item.uom} onChange={(event) => updateBomItem(index, { uom: event.target.value })} className={inputClass} placeholder="Ед." />
                  <input value={item.scrapPercent} onChange={(event) => updateBomItem(index, { scrapPercent: numberValue(event.target.value, item.scrapPercent) })} className={inputClass} inputMode="decimal" placeholder="% брака" />
                  <input value={item.notes} onChange={(event) => updateBomItem(index, { notes: event.target.value })} className={inputClass} placeholder="Примечание" />
                  <button type="button" onClick={() => updateDraft({ bomItems: draft.bomItems.filter((_, itemIndex) => itemIndex !== index) })} className="grid h-11 w-11 place-items-center rounded-xl text-rose-500 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>
                </div>
              ))}
              {!draft.bomItems.length && <EmptyLine text="Добавьте материалы, из которых состоит изделие." />}
            </div>
          </div>

          <div hidden={productTab !== 'routing'} className="production-subpanel mt-4 rounded-3xl border border-slate-100 bg-slate-50/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.24em] text-slate-400">Routing</p>
                <h3 className="mt-1 text-xl font-black text-slate-950">Технологический маршрут</h3>
              </div>
              <Button type="button" variant="outline" onClick={() => updateDraft({ routings: [{ ...primaryRouting, operations: [...primaryRouting.operations, emptyOperation(primaryRouting.operations.length)] }] })} className="rounded-2xl bg-white font-black">
                <Route className="mr-2 h-4 w-4" /> Операция
              </Button>
            </div>
            <div className="mt-4 space-y-3">
              {primaryRouting.operations.map((operation, index) => (
                <div key={index} className="rounded-2xl border border-slate-100 bg-white p-3">
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-[90px_minmax(180px,1.5fr)_minmax(140px,1fr)_minmax(120px,0.8fr)]">
                    <Field label="№"><input value={operation.sequenceNo} onChange={(event) => updateOperation(index, { sequenceNo: numberValue(event.target.value, operation.sequenceNo) })} className={inputClass} inputMode="numeric" /></Field>
                    <Field label="Операция"><input value={operation.name} onChange={(event) => updateOperation(index, { name: event.target.value })} className={inputClass} placeholder="Например: Сборка" /></Field>
                    <Field label="Раб. центр"><input value={operation.workCenter} onChange={(event) => updateOperation(index, { workCenter: event.target.value })} className={inputClass} placeholder="Цех / линия" /></Field>
                    <Field label="Ресурс"><input value={operation.resourceCode} onChange={(event) => updateOperation(index, { resourceCode: event.target.value })} className={inputClass} placeholder="Станок / пост" /></Field>
                  </div>
                  <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-[130px_150px_130px_minmax(180px,1fr)_44px]">
                    <Field label="Наладка, мин"><input value={operation.setupMinutes} onChange={(event) => updateOperation(index, { setupMinutes: numberValue(event.target.value, operation.setupMinutes) })} className={inputClass} inputMode="decimal" placeholder="0" /></Field>
                    <Field label="Время на 1 шт, мин"><input value={operation.runMinutesPerUnit} onChange={(event) => updateOperation(index, { runMinutesPerUnit: numberValue(event.target.value, operation.runMinutesPerUnit) })} className={inputClass} inputMode="decimal" placeholder="0" /></Field>
                    <Field label="Очередь, мин"><input value={operation.queueMinutes} onChange={(event) => updateOperation(index, { queueMinutes: numberValue(event.target.value, operation.queueMinutes) })} className={inputClass} inputMode="decimal" placeholder="0" /></Field>
                    <Field label="Примечание"><input value={operation.notes} onChange={(event) => updateOperation(index, { notes: event.target.value })} className={inputClass} placeholder="Комментарий" /></Field>
                    <button type="button" aria-label="Удалить операцию" onClick={() => updateDraft({ routings: [{ ...primaryRouting, operations: primaryRouting.operations.filter((_, operationIndex) => operationIndex !== index) }] })} className="mt-6 grid h-11 w-11 place-items-center rounded-xl text-rose-500 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>
                  </div>
                </div>
              ))}
              {!primaryRouting.operations.length && <EmptyLine text="Добавьте операции маршрута: резка, сборка, покраска, контроль и т.д." />}
            </div>
          </div>
        </section>
      </div>

      </div>
      <div className="production-panel" hidden={view !== 'customers'} aria-label="Клиентские заказы">
      <CustomerOrders products={products} canEdit={canEditProduction} requestJson={requestJson} onConfirmed={loadDemands}
        onDemand={id => { void requestJson<{ demand: ProductionDemand }>(`/api/production/demands/${id}`).then(data => { selectDemand(data.demand); setDemandTab('details'); openView('demands'); }).catch(error => toast.error(error.message)); }} />
      </div>

      <div className="production-panel" hidden={view !== 'calendar'} aria-label="Календарь мощностей">
      <CapacityCalendar canEdit={canEditProduction}
        requestJson={requestJson} onChanged={() => setCrpRuns([])} />
      <ResourceCalendar canEdit={canEditProduction} requestJson={requestJson} onChanged={()=>setCrpRuns([])}/>
      </div>
      <div className="production-panel" hidden={view!=='sources'} aria-label="Источники спроса">
       <DemandSources products={products} canEdit={canEditProduction} requestJson={requestJson} onChanged={loadDemands}
        onDemand={id=>{void requestJson<{demand:ProductionDemand}>(`/api/production/demands/${id}`).then(data=>{selectDemand(data.demand);setDemandTab('details');openView('demands');}).catch(e=>toast.error(e.message));}}/>
      </div>

      <div className="production-panel" hidden={view !== 'demands'} aria-label="Потребности">
      <section id="production-demand-editor" className="mt-6 rounded-[2rem] border border-white/70 bg-white/85 p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)] backdrop-blur-md md:p-7">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.28em] text-slate-400">Production Demand</p>
            <h2 className="mt-2 text-3xl font-black tracking-[-0.05em] text-slate-950">Реестр потребностей</h2>
            <p className="mt-2 max-w-3xl text-sm font-semibold leading-6 text-slate-500">
              Выберите потребность, затем рассчитайте материалы и загрузку производства.
            </p>
          </div>
          <Button onClick={startNewDemand} className="rounded-2xl bg-blue-600 font-black text-white hover:bg-blue-700 hover:text-white">
            <Plus className="mr-2 h-4 w-4" /> Новая потребность
          </Button>
        </div>

        <div className="production-demand-grid mt-6 grid gap-5 xl:grid-cols-[minmax(240px,0.65fr)_minmax(0,1.35fr)]">
          <div className="space-y-3">
            {demands.length ? demands.map((demand) => (
              <button
                key={demand.id}
                type="button"
                onClick={() => selectDemand(demand)}
                className={`w-full rounded-3xl border p-4 text-left transition ${selectedDemandId === demand.id ? 'border-violet-200 bg-violet-50 shadow-[0_16px_32px_rgba(124,58,237,0.10)]' : 'border-slate-100 bg-white hover:border-slate-200 hover:bg-slate-50'}`}
              >
                <div className="flex items-start gap-3">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-slate-100 text-violet-600"><ClipboardList className="h-5 w-5" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-black text-slate-950">{demand.title}</span>
                    <span className="mt-1 block truncate text-xs font-bold text-slate-500">
                      {demand.productName || 'Изделие не выбрано'} · {demand.quantity} {demand.uom}
                    </span>
                    <span className="mt-2 block text-[11px] font-semibold text-slate-400">
                      {demandStatusLabel(demand.status)} · {demandSourceLabel(demand.sourceType)} · срок: {demand.dueDate || 'не задан'}
                    </span>
                  </span>
                </div>
              </button>
            )) : (
              <div className="rounded-3xl border border-dashed border-slate-200 bg-white/70 p-8 text-center text-sm font-bold text-slate-400">
                Производственных потребностей пока нет
              </div>
            )}
          </div>

          <div className="rounded-3xl border border-slate-100 bg-slate-50/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.24em] text-slate-400">
                  {selectedDemandId === 'new' ? 'Новая потребность' : `Потребность #${selectedDemandId}`}
                </p>
                <h3 className="mt-1 text-xl font-black text-slate-950">{demandDraft.title || 'Новая потребность'}</h3>
              </div>
              <div className="flex flex-wrap gap-2">
                {selectedDemandId !== 'new' && (
                  <Button type="button" variant="outline" onClick={deleteDemand} disabled={demandSaving} className="rounded-2xl border-rose-100 bg-rose-50 font-black text-rose-600 hover:bg-rose-100 hover:text-rose-700">
                    <Trash2 className="mr-2 h-4 w-4" /> Удалить
                  </Button>
                )}
                {selectedDemandId !== 'new' && (
                  <Button type="button" variant="outline" onClick={loadFulfillmentPlan} disabled={planning} className="rounded-2xl bg-white font-black text-violet-700 hover:bg-violet-50 hover:text-violet-800">
                    {planning ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Calculator className="mr-2 h-4 w-4" />} Рассчитать обеспечение
                  </Button>
                )}
                {selectedDemandId !== 'new' && (
                  <Button type="button" variant="outline" onClick={expandComponents} className="rounded-2xl bg-white font-black text-indigo-700 hover:bg-indigo-50 hover:text-indigo-800">
                    Разузловать полуфабрикаты
                  </Button>
                )}
                {selectedDemandId !== 'new' && (
                  <Button type="button" variant="outline" onClick={createMrpRun} disabled={mrpSaving} className="rounded-2xl bg-white font-black text-blue-700 hover:bg-blue-50 hover:text-blue-800">
                    {mrpSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ClipboardList className="mr-2 h-4 w-4" />} Сформировать MRP
                  </Button>
                )}
                {selectedDemandId !== 'new' && (
                  <Button type="button" variant="outline" onClick={createCrpRun} disabled={crpSaving} className="rounded-2xl bg-white font-black text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800">
                    {crpSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Route className="mr-2 h-4 w-4" />} Сформировать CRP
                  </Button>
                )}
                {selectedDemandId !== 'new' && (
                  <Button type="button" variant="outline" onClick={createProductionOrder} disabled={orderSaving} className="rounded-2xl bg-white font-black text-slate-900 hover:bg-slate-100 hover:text-slate-950">
                    {orderSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Factory className="mr-2 h-4 w-4" />} Создать заказ
                  </Button>
                )}
                <Button type="button" onClick={saveDemand} disabled={demandSaving} className="rounded-2xl bg-slate-950 font-black text-white hover:bg-slate-800 hover:text-white disabled:text-white/70">
                  {demandSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />} Сохранить
                </Button>
              </div>
            </div>

            <div className="production-subnav" aria-label="Разделы потребности">{[['details', 'Карточка'], ['planning', 'Обеспечение и расчёты'], ['stock', 'Резервы и поставки']].map(([id, label]) => <button type="button" key={id} aria-current={demandTab === id ? 'page' : undefined} onClick={() => setDemandTab(id)}>{label}</button>)}</div>
            <div hidden={demandTab !== 'details'} className="production-subpanel mt-5 grid gap-4 lg:grid-cols-2">
              <Field label="Название потребности"><input value={demandDraft.title} onChange={(event) => updateDemandDraft({ title: event.target.value })} className={inputClass} placeholder="Например: Заказ клиента на насосы" /></Field>
              <Field label="Изделие">
                <select value={demandDraft.productId ?? ''} onChange={(event) => {
                  const productId = event.target.value ? Number(event.target.value) : null;
                  const product = products.find((row) => row.id === productId);
                  updateDemandDraft({ productId, uom: product?.uom || demandDraft.uom });
                }} className={inputClass}>
                  <option value="">Не выбрано</option>
                  {products.map((product) => <option key={product.id} value={product.id}>{product.name}{product.article ? ` · ${product.article}` : ''}</option>)}
                </select>
              </Field>
              <Field label="Количество"><input value={demandDraft.quantity} onChange={(event) => updateDemandDraft({ quantity: numberValue(event.target.value, demandDraft.quantity) })} className={inputClass} inputMode="decimal" /></Field>
              <Field label="Единица"><input value={demandDraft.uom} onChange={(event) => updateDemandDraft({ uom: event.target.value })} className={inputClass} /></Field>
              <Field label="Срок"><input type="date" value={demandDraft.dueDate} onChange={(event) => updateDemandDraft({ dueDate: event.target.value })} className={inputClass} /></Field>
              <Field label="Начало производства / материалы нужны"><input type="date" value={demandDraft.planningStartDate||''} onChange={event=>updateDemandDraft({planningStartDate:event.target.value})} className={inputClass}/></Field>
              <Field label="Начало периода CRP (пусто — сегодня, Москва)"><input type="date" value={crpStartDate} onChange={(event) => setCrpStartDate(event.target.value)} className={inputClass} /></Field>
              <Field label="Клиент"><input value={demandDraft.customerName} onChange={(event) => updateDemandDraft({ customerName: event.target.value })} className={inputClass} placeholder="Клиент / заказчик" /></Field>
              <Field label="Источник">
                <select value={demandDraft.sourceType} onChange={(event) => updateDemandDraft({ sourceType: event.target.value as ProductionDemand['sourceType'] })} className={inputClass}>
                  <option value="manual">Ручная</option>
                  <option value="ocr_order">OCR-заказ</option>
                  <option value="forecast">Прогноз</option>
                  <option value="stock_replenishment">Пополнение склада</option>
                </select>
              </Field>
              <Field label="Ссылка на источник"><input value={demandDraft.sourceRef} onChange={(event) => updateDemandDraft({ sourceRef: event.target.value })} className={inputClass} placeholder="№ заказа, ID документа, комментарий" /></Field>
              <Field label="Приоритет">
                <select value={demandDraft.priority} onChange={(event) => updateDemandDraft({ priority: event.target.value as ProductionDemand['priority'] })} className={inputClass}>
                  <option value="low">{priorityLabel('low')}</option>
                  <option value="normal">{priorityLabel('normal')}</option>
                  <option value="high">{priorityLabel('high')}</option>
                  <option value="urgent">{priorityLabel('urgent')}</option>
                </select>
              </Field>
              <Field label="Статус">
                <select value={demandDraft.status} onChange={(event) => updateDemandDraft({ status: event.target.value as ProductionDemand['status'] })} className={inputClass}>
                  <option value="draft">{demandStatusLabel('draft')}</option>
                  <option value="confirmed">{demandStatusLabel('confirmed')}</option>
                  <option value="planned">{demandStatusLabel('planned')}</option>
                  <option value="done">{demandStatusLabel('done')}</option>
                  <option value="cancelled">{demandStatusLabel('cancelled')}</option>
                </select>
              </Field>
              <Field label="Примечание"><textarea value={demandDraft.notes} onChange={(event) => updateDemandDraft({ notes: event.target.value })} className={`${inputClass} min-h-24 resize-y`} placeholder="Комментарий диспетчера" /></Field>
            </div>

            <div className="production-subpanel" hidden={demandTab !== 'planning'}>
            {!fulfillmentPlan && !mrpRuns.length && !crpRuns.length && <EmptyLine text="Выберите сохранённую потребность и рассчитайте обеспечение, материалы (MRP) или мощности (CRP) с помощью действий выше." />}
            {fulfillmentPlan && (
              <div className="mt-6 rounded-3xl border border-violet-100 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-[0.24em] text-violet-400">Demand Fulfillment</p>
                    <h4 className="mt-1 text-xl font-black text-slate-950">План обеспечения</h4>
                    <p className="mt-2 text-sm font-semibold text-slate-500">{fulfillmentPlan.recommendation}</p>
                  </div>
                  <span className="rounded-2xl bg-violet-50 px-4 py-2 text-xs font-black text-violet-700">
                    {fulfillmentPlan.product.name}
                  </span>
                </div>

                <div className="mt-4 grid gap-3 md:grid-cols-4">
                  <Metric label="Потребность" value={`${fulfillmentPlan.inventory.demandQuantity} ${fulfillmentPlan.demand.uom}`} />
                  <Metric label="Готовый остаток" value={`${fulfillmentPlan.inventory.finishedAvailable} ${fulfillmentPlan.demand.uom}`} />
                  <Metric label="Резерв этой потребности" value={`${fulfillmentPlan.inventory.reservedQuantity || 0} ${fulfillmentPlan.demand.uom}`} />
                  <Metric label="Берём со склада" value={`${fulfillmentPlan.inventory.fromStockQuantity} ${fulfillmentPlan.demand.uom}`} />
                  <Metric label="Дефицит" value={`${fulfillmentPlan.inventory.shortageQuantity} ${fulfillmentPlan.demand.uom}`} tone={fulfillmentPlan.inventory.shortageQuantity > 0 ? 'warn' : 'ok'} />
                </div>

                <div className="mt-4 grid gap-3 lg:grid-cols-3">
                  {fulfillmentPlan.options.map((option) => (
                    <div key={option.code} className={`rounded-2xl border p-4 ${option.status === 'ok' ? 'border-emerald-100 bg-emerald-50' : option.status === 'warning' ? 'border-amber-100 bg-amber-50' : 'border-slate-100 bg-slate-50'}`}>
                      <p className="text-sm font-black text-slate-950">{option.title}</p>
                      <p className="mt-2 text-xs font-semibold leading-5 text-slate-600">{option.note}</p>
                    </div>
                  ))}
                </div>

                {!fulfillmentPlan.supply?.allocation&&<FulfillmentDecision key={`${fulfillmentPlan.demand.id}:${fulfillmentPlan.planToken}:${fulfillmentPlan.decision?.version || 0}`}
                  plan={fulfillmentPlan} canEdit={canEditProduction}
                  disabled={(['productId','quantity','uom','dueDate'] as const).some(key => demandDraft[key] !== fulfillmentPlan.demand[key])}
                  requestJson={requestJson} onChanged={async () => { await loadFulfillmentPlan(); setReservationRevision(value => value + 1); setMrpRuns([]); setCrpRuns([]); }} />}
                <DemandSupply key={`supply:${fulfillmentPlan.planToken}:${fulfillmentPlan.supply?.allocation?.version||0}:${fulfillmentPlan.supply?.events?.[0]?.id||0}`}
                  plan={fulfillmentPlan} canEdit={canEditProduction}
                  disabled={(['productId','quantity','uom','dueDate'] as const).some(key => demandDraft[key] !== fulfillmentPlan.demand[key])}
                  requestJson={requestJson} onChanged={async()=>{await loadFulfillmentPlan();await loadDemands();setReservationRevision(v=>v+1);setMrpRuns([]);setCrpRuns([]);}}/>
                <div className="mt-4 grid gap-4 xl:grid-cols-2">
                  <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
                    <p className="text-[10px] font-black uppercase tracking-[0.22em] text-slate-400">MRP preview</p>
                    <div className="mt-3 space-y-2">
                      {fulfillmentPlan.materialRequirements.length ? fulfillmentPlan.materialRequirements.map((item) => (
                        <div key={`${item.materialItemId}-${item.materialName}`} className="rounded-xl bg-white p-3 text-xs font-bold text-slate-600">
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-slate-950">{item.materialName}</span>
                            <span className={item.shortageQuantity > 0 ? 'text-amber-600' : 'text-emerald-600'}>
                              нужно {item.requiredQuantity} {item.uom}
                            </span>
                          </div>
                          <div className="mt-1 text-slate-500">свободно сейчас {item.availableQuantity} · ожидается к сроку {item.expectedQuantity || 0} · докупить {item.projectedShortageQuantity ?? item.shortageQuantity}</div>
                        </div>
                      )) : <EmptyLine text="BOM пока пустой — материалы не рассчитаны." />}
                    </div>
                  </div>
                  <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
                    <p className="text-[10px] font-black uppercase tracking-[0.22em] text-slate-400">CRP preview</p>
                    <div className="mt-3 space-y-2">
                      {fulfillmentPlan.capacityPreview.length ? fulfillmentPlan.capacityPreview.map((row) => (
                        <div key={row.workCenter} className="rounded-xl bg-white p-3 text-xs font-bold text-slate-600">
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-slate-950">{row.workCenter}</span>
                            <span className="text-blue-600">{row.totalMinutes} мин</span>
                          </div>
                          <div className="mt-1 text-slate-400">операций {row.operationsCount} · наладка {row.setupMinutes} · работа {row.runMinutes} · очередь {row.queueMinutes}</div>
                        </div>
                      )) : <EmptyLine text="Routing пока пустой — мощность не рассчитана." />}
                    </div>
                  </div>
                </div>
              </div>
            )}

            </div>
            <div className="production-subpanel" hidden={demandTab !== 'stock'}>
            {selectedDemandId === 'new' && <EmptyLine text="Сохраните потребность, чтобы работать с резервами и ожидаемыми поставками." />}
            {selectedDemandId !== 'new' && <FinishedStockReservation key={`${selectedDemandId}:${reservationRevision}`} demandId={selectedDemandId}
              canEdit={canEditProduction} requestJson={requestJson} onChanged={() => { setFulfillmentPlan(null); setMrpRuns([]); setCrpRuns([]); }} />}
            {selectedDemandId !== 'new' && (
              <ExpectedReceipts key={selectedDemandId} demandId={selectedDemandId}
                materials={products.find((product) => product.id === demandDraft.productId)?.bomItems || []}
                canEdit={canEditProduction}
                requestJson={requestJson} onChanged={() => { setFulfillmentPlan(null); setMrpRuns([]); }} />
            )}

            </div>
            <div className="production-subpanel" hidden={demandTab !== 'planning'}>
            {mrpRuns[0] && (
              <div className="mt-6 rounded-3xl border border-blue-100 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-[0.24em] text-blue-400">MRP run #{mrpRuns[0].id}</p>
                    <h4 className="mt-1 text-xl font-black text-slate-950">Материальный план</h4>
                    <p className="mt-2 text-sm font-semibold text-slate-500">{mrpRuns[0].recommendation}</p>
                  </div>
                  <span className={`rounded-2xl px-4 py-2 text-xs font-black ${mrpRuns[0].status === 'blocked' ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}>
                    {mrpRuns[0].status === 'blocked' ? 'Есть дефицит' : 'Готово к запуску'}
                  </span>
                </div>
                <div className="mt-4 grid gap-3 md:grid-cols-3">
                  <Metric label="Дефицит изделия" value={`${mrpRuns[0].shortageQuantity} ${demandDraft.uom}`} tone={mrpRuns[0].shortageQuantity > 0 ? 'warn' : 'ok'} />
                  <Metric label="Материалов" value={`${mrpRuns[0].items.length}`} />
                  <Metric label="Материалы нужны к" value={mrpRuns[0].materialNeedDate || mrpRuns[0].dueDate || '—'} />
                </div>
                <div className="mt-4 space-y-2">
                  {mrpRuns[0].items.length ? mrpRuns[0].items.map((item) => (
                    <div key={item.id} className="grid gap-2 rounded-2xl border border-slate-100 bg-slate-50 p-3 text-xs font-bold text-slate-600 md:grid-cols-[minmax(160px,1fr)_120px_120px_120px_120px]">
                      <span className="text-slate-950">{item.materialName}</span>
                      <span>нужно: {item.requiredQuantity} {item.uom}</span>
                      <span>свободно сейчас: {item.availableQuantity}</span>
                      <span className="text-sky-700">придёт к сроку: {item.expectedQuantity || 0}</span>
                      <span className={item.purchaseQuantity > 0 ? 'text-amber-600' : 'text-emerald-600'}>докупить: {item.purchaseQuantity}{item.shortageQuantity > 0 && item.purchaseQuantity === 0 ? ' · ждём приёмку' : ''}</span>
                    </div>
                  )) : <EmptyLine text="BOM пустой — MRP не сформировал строки материалов." />}
                </div>
              </div>
            )}

            {crpRuns[0] && (
              <div className="mt-6 rounded-3xl border border-emerald-100 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-[0.24em] text-emerald-400">CRP run #{crpRuns[0].id}</p>
                    <h4 className="mt-1 text-xl font-black text-slate-950">План мощностей</h4>
                    <p className="mt-2 text-sm font-semibold text-slate-500">{crpRuns[0].recommendation}</p>
                  </div>
                  <span className={`rounded-2xl px-4 py-2 text-xs font-black ${crpRuns[0].status === 'overloaded' ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}>
                    {crpRuns[0].status === 'overloaded' ? 'Перегрузка' : 'Мощностей хватает'}
                  </span>
                </div>
                <div className="mt-4 grid gap-3 md:grid-cols-3">
                  <Metric label="К производству" value={`${crpRuns[0].productionQuantity} ${demandDraft.uom}`} />
                  <Metric label="Раб. центров" value={`${crpRuns[0].items.length}`} />
                  <Metric label="Период CRP" value={`${crpRuns[0].planningStartDate || '—'} → ${crpRuns[0].dueDate || crpRuns[0].planningStartDate || '—'}`} />
                </div>
                <div className="mt-4 space-y-2">
                  {crpRuns[0].items.length ? crpRuns[0].items.map((item) => (
                    <div key={item.id} className="rounded-2xl border border-slate-100 bg-slate-50 p-3 text-xs font-bold text-slate-600">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-slate-950">{item.workCenter}</span>
                        {!!item.resources?.length&&<div className="w-full space-y-1">{item.resources.map(resource=><p key={resource.resourceCode} className={resource.overloadMinutes>0||!resource.configured?'text-amber-800':'text-blue-800'}>{resource.resourceCode}: нужно {resource.totalMinutes} мин · свободно {resource.availableMinutes} мин · перегрузка {resource.overloadMinutes} мин{!resource.configured?' · ресурс не настроен':''}</p>)}</div>}
                        <span className={item.overloadMinutes > 0 ? 'text-amber-600' : 'text-emerald-600'}>
                          {!item.configured ? 'Центр не настроен' : item.availableMinutes > 0 ? `загрузка ${item.loadPercent}% · ${item.totalMinutes}/${item.availableMinutes} мин` : 'Нет свободной мощности'}
                        </span>
                      </div>
                      <div className="mt-2 h-2 overflow-hidden rounded-full bg-white">
                        <div
                          className={`h-full rounded-full ${item.overloadMinutes > 0 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                          style={{ width: `${Math.min(100, item.loadPercent)}%` }}
                        />
                      </div>
                      <div className="mt-2 text-slate-400">
                        операций {item.operationsCount} · наладка {item.setupMinutes} · работа {item.runMinutes} · очередь {item.queueMinutes}
                        {item.overloadMinutes > 0 ? ` · перегрузка ${item.overloadMinutes} мин` : ''}
                      </div>
                      <div className="mt-2 text-slate-600">Всего по календарю {item.grossMinutes} мин · занято другими заказами {item.reservedMinutes} мин · свободно {item.availableMinutes} мин</div>
                      {item.dailyPlan?.length > 0 && <details className="mt-2"><summary className="cursor-pointer text-emerald-700">Загрузка по дням</summary><div className="mt-2 max-h-64 space-y-1 overflow-auto">{item.dailyPlan.map((day) => <p key={day.date}>{day.date} · мощность {day.grossMinutes} · занято {day.reservedMinutes} · этот план {day.allocatedMinutes} мин</p>)}</div></details>}
                    </div>
                  )) : <EmptyLine text="Routing пустой — CRP не сформировал строки мощностей." />}
                </div>
              </div>
            )}

            {productionOrders[0] && (
              <div className="mt-6 rounded-3xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-[0.24em] text-slate-400">Production order #{productionOrders[0].id}</p>
                    <h4 className="mt-1 text-xl font-black text-slate-950">{productionOrders[0].title}</h4>
                    <p className="mt-2 text-sm font-semibold text-slate-500">
                      Создан по MRP #{productionOrders[0].mrpRunId || '—'} и CRP #{productionOrders[0].crpRunId || '—'}
                    </p>
                  </div>
                  <span className="rounded-2xl bg-slate-950 px-4 py-2 text-xs font-black text-white">
                    {productionOrderStatusLabel(productionOrders[0].status)}
                  </span>
                </div>
                <div className="mt-4 grid gap-3 md:grid-cols-4">
                  <Metric label="Изделие" value={productionOrders[0].productName || demandDraft.productName || '—'} />
                  <Metric label="Количество" value={`${productionOrders[0].quantity} ${productionOrders[0].uom}`} />
                  <Metric label="Срок" value={productionOrders[0].dueDate || '—'} />
                  <Metric label="WMS" value={productionOrders[0].wmsAppliedAt ? 'Проведён' : productionOrderStatusLabel(productionOrders[0].status)} />
                </div>
                {productionOrders[0].materials.length > 0 && (
                  <div className="mt-4 rounded-2xl border border-slate-100 bg-slate-50 p-3">
                    <p className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">Материалы к заказу</p>
                    <div className="mt-2 space-y-2">
                      {productionOrders[0].materials.map((item) => (
                        <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-xs font-bold text-slate-600">
                          <span className="text-slate-950">{item.materialName}</span>
                          <span>{item.requiredQuantity} {item.uom}</span>
                          <span className={item.shortageQuantity > 0 ? 'text-amber-600' : 'text-emerald-600'}>
                            {item.shortageQuantity > 0 ? `дефицит ${item.shortageQuantity}` : item.consumedQuantity > 0 ? `${productionOrders[0].wmsAppliedAt ? 'списано' : 'в производстве'} ${item.consumedQuantity}` : `резерв ${item.reservedQuantity}`}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
        </div>
      </section>

      </div>
      <div className="production-panel" hidden={view !== 'orders'} aria-label="Производственные заказы">
      <GroupProduction demands={demands} canEdit={canEditProduction} requestJson={requestJson} onChanged={async()=>{await loadDemands();await loadAllProductionOrders();if(selectedDemandId!=='new')await loadProductionOrders(selectedDemandId);setFulfillmentPlan(null);}}/>
      <section className="mt-6 rounded-[2rem] border border-white/70 bg-white/85 p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)] backdrop-blur-md md:p-7">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.28em] text-slate-400">Production orders</p>
            <h2 className="mt-2 text-3xl font-black tracking-[-0.05em] text-slate-950">Производственные заказы</h2>
            <p className="mt-2 max-w-3xl text-sm font-semibold leading-6 text-slate-500">
              Здесь диспетчер видит все потребности, которые уже прошли MRP/CRP и были переданы в производство.
            </p>
          </div>
          <span className="rounded-2xl bg-slate-950 px-4 py-2 text-xs font-black text-white">
            {activeProductionOrdersCount} активных записей
          </span>
        </div>

        <div className="production-order-filters"><label><Search size={17} /><input aria-label="Поиск производственного заказа" value={orderSearch} onChange={event => setOrderSearch(event.target.value)} placeholder="Номер, название или изделие" /></label><label><input type="checkbox" checked={activeOrdersOnly} onChange={event => setActiveOrdersOnly(event.target.checked)} /> Только активные</label></div>
        <div className="mt-5 space-y-3">
          {visibleOrders.length ? visibleOrders.map((order) => (
            <details key={order.id} open={expandedOrderId === order.id} className="production-order rounded-3xl border border-slate-100 bg-slate-50/70 p-4">
              <summary onClick={event => { event.preventDefault(); setExpandedOrderId(current => current === order.id ? null : order.id); }} className="flex cursor-pointer flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-[0.24em] text-slate-400">Заказ #{order.id}</p>
                  <h3 className="mt-1 truncate text-xl font-black text-slate-950">{order.title}</h3>
                  <p className="mt-2 text-xs font-bold text-slate-500">
                    {order.quantity} {order.uom} · {order.productName || 'Изделие не выбрано'} · срок: {order.dueDate || 'не задан'}
                  </p>
                </div>
                <span className="rounded-2xl bg-white px-4 py-2 text-xs font-black text-slate-700 shadow-sm">
                  {productionOrderStatusLabel(order.status)} · {expandedOrderId === order.id ? 'Свернуть ↑' : 'Открыть ↓'}
                </span>
              </summary>
              <div className="mt-4 grid gap-3 md:grid-cols-5">
                <Metric label="Количество" value={`${order.quantity} ${order.uom}`} />
                <Metric label="Срок" value={order.dueDate || '—'} />
                <Metric label="MRP" value={order.mrpRunId ? `#${order.mrpRunId}` : '—'} />
                <Metric label="CRP" value={order.crpRunId ? `#${order.crpRunId}` : '—'} />
                <Metric label="Создан" value={formatDate(order.createdAt)} />
                <Metric label="WMS" value={order.wmsAppliedAt ? 'Проведён' : '—'} tone={order.wmsAppliedAt ? 'ok' : 'default'} />
              </div>
              {order.materials.length > 0 && (
                <div className="mt-4 rounded-2xl border border-slate-100 bg-white p-3">
                  <p className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">Материалы</p>
                  <div className="mt-2 grid gap-2 lg:grid-cols-2">
                    {order.materials.map((item) => (
                      <div key={item.id} className="rounded-xl bg-slate-50 px-3 py-2 text-xs font-bold text-slate-600">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-slate-950">{item.materialName}</span>
                          <span>{item.requiredQuantity} {item.uom}</span>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-slate-400">
                          <span>есть: {item.availableQuantity}</span>
                          <span>резерв: {item.reservedQuantity}</span>
                          {item.consumedQuantity > 0 && <span className="text-emerald-600">{order.wmsAppliedAt ? 'списано' : 'в производстве'}: {item.consumedQuantity}</span>}
                          {item.issuedQuantity > 0 && <span className="text-blue-700">выдано: {item.issuedQuantity}</span>}
                          {item.returnedQuantity > 0 && <span className="text-amber-700">возвращено: {item.returnedQuantity}</span>}
                          {item.shortageQuantity > 0 && <span className="text-amber-600">дефицит: {item.shortageQuantity}</span>}
                        </div>
                        {canEditProduction && ['released', 'in_progress'].includes(order.status) && <div className="mt-2 flex flex-wrap gap-2">
                          {item.requiredQuantity > item.issuedQuantity && <button type="button" disabled={orderStatusSavingId === order.id} onClick={() => {
                            const value = window.prompt(`Сколько выдать (доступно по заказу ${item.requiredQuantity - item.issuedQuantity} ${item.uom})?`, String(item.requiredQuantity - item.issuedQuantity));
                            if (value !== null) void moveOrderMaterial(order, item.id, 'issue', Number(value));
                          }} className="rounded-lg bg-blue-50 px-2 py-1 text-[11px] font-bold text-blue-700">Выдать</button>}
                          {item.issuedQuantity > item.returnedQuantity && <button type="button" disabled={orderStatusSavingId === order.id} onClick={() => {
                            const value = window.prompt(`Сколько вернуть (выдано ${item.issuedQuantity - item.returnedQuantity} ${item.uom})?`, String(item.issuedQuantity - item.returnedQuantity));
                            if (value !== null) void moveOrderMaterial(order, item.id, 'return', Number(value));
                          }} className="rounded-lg bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-700">Вернуть</button>}
                        </div>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <OrderOperations order={order} canEdit={canEditProduction} requestJson={requestJson} onUpdated={updated => {
                setAllProductionOrders(current => current.map(row => row.id === updated.id ? updated : row));
                setProductionOrders(current => current.map(row => row.id === updated.id ? updated : row));
              }} />
              {order.executionTracked&&order.finishedSkuItemId&&['in_progress','done'].includes(order.status)&&<OrderOutput order={order} canEdit={canEditProduction} requestJson={requestJson} onChanged={async()=>{
                await loadAllProductionOrders();if(selectedDemandId!=='new')await loadProductionOrders(selectedDemandId);await loadDemands();setReservationRevision(v=>v+1);setFulfillmentPlan(null);
              }}/>}
              {!!order.demandAllocations?.length&&<div className="mt-3 rounded-xl bg-blue-50 p-3 text-sm text-slate-950"><p className="font-bold">Распределение общей партии</p>{order.demandAllocations.map(row=><p key={row.demand_id}>{row.title}: годного {row.good_quantity} из {row.quantity}</p>)}</div>}
              {order.notes && <p className="mt-3 text-xs font-semibold text-slate-400">{order.notes}</p>}
              {canEditProduction && <div className="mt-4 flex flex-wrap gap-2">
                {order.status === 'planned' && (
                  <Button type="button" variant="outline" disabled={orderStatusSavingId === order.id} onClick={() => updateProductionOrderStatus(order, 'released')} className="rounded-2xl bg-white font-black text-blue-700 hover:bg-blue-50 hover:text-blue-800">
                    Выпустить
                  </Button>
                )}
                {order.status === 'released' && (
                  <Button type="button" variant="outline" disabled={orderStatusSavingId === order.id} onClick={() => updateProductionOrderStatus(order, 'in_progress')} className="rounded-2xl bg-white font-black text-violet-700 hover:bg-violet-50 hover:text-violet-800">
                    Начать работу
                  </Button>
                )}
                {order.status === 'in_progress' && (
                  <Button type="button" variant="outline" disabled={orderStatusSavingId === order.id || (order.executionTracked && order.operations.some(row => row.status !== 'done'))} onClick={() => updateProductionOrderStatus(order, 'done')} className="rounded-2xl bg-white font-black text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800">
                    Завершить
                  </Button>
                )}
                {!['done', 'cancelled'].includes(order.status) && (
                  <Button type="button" variant="outline" disabled={orderStatusSavingId === order.id || (order.executionTracked && order.operations.some(row => row.status !== 'pending'))} onClick={() => updateProductionOrderStatus(order, 'cancelled')} className="rounded-2xl border-rose-100 bg-rose-50 font-black text-rose-600 hover:bg-rose-100 hover:text-rose-700">
                    Отменить
                  </Button>
                )}
              </div>}
            </details>
          )) : (
            <EmptyLine text={allProductionOrders.length ? 'По выбранным фильтрам заказов нет. Измените поиск или покажите завершённые заказы.' : 'Производственных заказов пока нет. Сначала создайте потребность, сформируйте MRP/CRP и нажмите «Создать заказ».'} />
          )}
        </div>
      </section>
      </div>
      <div className="production-panel" hidden={view !== 'procurement'} aria-label="Закупки">
      <ProductionProcurement requestJson={requestJson} canEdit={canEditProduction} mrpRunId={mrpRuns[0]?.id} demandId={selectedDemandId} />
      </div>
          </div>
        </div>
      </div>
    </WorkspaceShell>
  );
}

const inputClass = 'w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-slate-800 outline-none transition focus:border-blue-300 focus:ring-4 focus:ring-blue-100';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block"><span className="mb-2 block text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">{label}</span>{children}</label>;
}

function EmptyLine({ text }: { text: string }) {
  return <div className="rounded-2xl border border-dashed border-slate-200 bg-white/70 p-6 text-center text-sm font-bold text-slate-400">{text}</div>;
}

function Metric({ label, value, tone = 'default' }: { label: string; value: string; tone?: 'default' | 'ok' | 'warn' }) {
  const toneClass = tone === 'ok' ? 'text-emerald-600' : tone === 'warn' ? 'text-amber-600' : 'text-slate-950';
  return (
    <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
      <p className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400">{label}</p>
      <p className={`mt-2 text-lg font-black ${toneClass}`}>{value}</p>
    </div>
  );
}

