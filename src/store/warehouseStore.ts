import { activeTiers, resizeTiers, tierActive } from './shelfLevels';
import { create } from 'zustand';
import { snapWarehouseDrag, warehouseObstacles } from '@/components/warehouse/dragSnap';
import { footprintsOverlap } from '@/components/warehouse/wallCollision';
import { getNextBoxNumber, numberCopiedBoxes, captureObject, pasteObject, type ObjectClipboard } from './warehouseClipboard';
import { materializeWarehouseCopies, planBoxMoveToPallet, planWarehouseCopies, type WarehouseCopyPlan, type WarehouseCopyRequest } from './warehouseCopyPlacement';

let objectClipboard: ObjectClipboard | null = null;
let clipboardPasteCount = 0;
const stockQuantity=(value:unknown)=>{const n=Number(value??1);return Number.isFinite(n)?Math.round(Math.max(0,n)*1000)/1000:0;};
import { nonOverlappingZoneParts, replaceZoneArea, resolveZoneConflict, type ZoneConflict } from '@/components/warehouse/zoneOverlap';
import { endpoints as planWallEndpoints, wallSolids } from '@/components/warehouse/plannerGeometry';

// --- Real-world dimensions (meters, 1 unit = 1 m) ---

/** Длина одной балки (полки) по оси ряда палет */
export const BEAM_LENGTH_M = 3.5;
/** Симметричные поля по краям: 200 + 3100 + 200 = 3500 мм (~400 мм «свободы» в сумме) */
export const BEAM_SIDE_MARGIN_M = 0.2;
/** Рабочая зона под 4 палеты */
export const USABLE_BEAM_M = BEAM_LENGTH_M - 2 * BEAM_SIDE_MARGIN_M; // 3.1 m

export const MAX_PALLETS_PER_LEVEL = 4;
/** Ширина одной ячейки под палету вдоль балки (4 × 0.775 ≈ 3.1 м под типовую укладку «800 мм вдоль балки») */
export const PALLET_SLOT_X = USABLE_BEAM_M / MAX_PALLETS_PER_LEVEL;
export const SHELF_SLOT_STEP_M = 1;
/** Габарит 1200 мм перпендикулярно ряду (глубина стеллажа по проходу) */
export const PALLET_DEPTH_M = 1.2;
export const PALLET_H = 0.145;
export const MIN_PALLET_SIZE_M = 0.3;
export const MAX_PALLET_WIDTH_M = 12;
export const MAX_PALLET_DEPTH_M = 2.4;
export const MIN_PALLET_HEIGHT_M = 0.08;
export const MAX_PALLET_HEIGHT_M = 0.5;
export const DEFAULT_PALLET_DECK_COUNT = 3;
export const MIN_PALLET_DECK_COUNT = 1;
export const MAX_PALLET_DECK_COUNT = 8;

/** Legacy EUR для подписей; в ряду визуально используем PALLET_SLOT_X × PALLET_DEPTH_M */
export const PALLET_W = PALLET_SLOT_X;
export const PALLET_D = PALLET_DEPTH_M;

export const MIN_SHELF_LENGTH_M = 0.6;
export const MAX_SHELF_LENGTH_M = 12;
export const MIN_SHELF_DEPTH_M = 0.2;
export const MAX_SHELF_DEPTH_M = 2.4;
export const MIN_SHELF_TOTAL_HEIGHT_M = 0.8;
export const MAX_SHELF_TOTAL_HEIGHT_M = 12;

export const MAX_ITEMS_PER_LAYER = 12;
/** Слои на палете: индексы 0 … MAX_LAYERS_PER_PALLET - 1 (всего 15 слоёв) */
export const MAX_LAYERS_PER_PALLET = 15;
export const MAX_BOXES_PER_PALLET = MAX_ITEMS_PER_LAYER * MAX_LAYERS_PER_PALLET;
export const ITEM_H = 0.25;

// --- Типы стеллажей по грузоподъёмности на уровень (класс балки) ---

export type RackType = 'r1300' | 'r1550' | 'r1850' | 'r2200';

export const RACK_SPECS: Record<
  RackType,
  { label: string; maxLoadKg: number; postColor: string; beamAccent: string }
> = {
  r1300: { label: '1300 кг/ур.', maxLoadKg: 1300, postColor: '#64748b', beamAccent: '#475569' },
  r1550: { label: '1550 кг/ур.', maxLoadKg: 1550, postColor: '#0d9488', beamAccent: '#0f766e' },
  r1850: { label: '1850 кг/ур.', maxLoadKg: 1850, postColor: '#ca8a04', beamAccent: '#a16207' },
  r2200: { label: '2200 кг/ур.', maxLoadKg: 2200, postColor: '#dc2626', beamAccent: '#b91c1c' },
};

export const RACK_TYPE_ORDER: RackType[] = ['r1300', 'r1550', 'r1850', 'r2200'];

// --- Interfaces ---

export interface Pallet {
  labelId?: string;
  id: string;
  name: string;
  oneCId?: string;
  shelfId: string | null;
  roomId?: string;
  floorIndex?: number;
  shelfLevel: number;
  position: number;
  groundPosition?: [number, number] | null;
  floorZoneId?: string | null;
  condition?: 'normal' | 'damaged';
  sizeW?: number;
  sizeD?: number;
  sizeH?: number;
  deckCount?: number;
  weightKg?: number;
  rotation?: number;
}

export function normalizePalletName(name: unknown, index: number) {
  const raw = typeof name === 'string' ? name.trim() : '';
  const palletPrefix = '\u041f\u0430\u043b\u0435\u0442\u0430';
  const fallbackNumber = raw.match(/(\d+)\s*$/)?.[1] ?? String(index + 1);
  if (!raw) return `${palletPrefix} ${fallbackNumber}`;
  if (raw.startsWith(palletPrefix)) return raw;
  if (
    raw.includes('�') ||
    raw.includes('?') ||
    (raw.includes('Р') && (raw.includes('°') || raw.includes('»') || raw.includes('џ') || raw.includes(' ')))
  ) {
    return `${palletPrefix} ${fallbackNumber}`;
  }
  return raw;
}

export interface Box {
  id: string;
  name: string;
  oneCId?: string;
  shelfId: string | null;
  roomId?: string;
  floorIndex?: number;
  shelfLevel: number;
  position: number;
  groundPosition?: [number, number] | null;
  sizeW: number;
  sizeD: number;
  sizeH: number;
  color: string;
  condition?: 'normal' | 'damaged';
  rotation?: number;
  /** Если коробка стоит на палете */
  parentPalletId: string | null;
}

export type WarehouseItemKind = 'product' | 'coil';

export interface WarehouseItem {
  pendingPlacement?: [number, number] | null;
  batchNumber?: string;
  hiddenForSales?: boolean;
  id: string;
  name: string;
  description: string;
  color: string;
  kind?: WarehouseItemKind;
  coilStackId?: string | null;
  /** Габариты в метрах */
  sizeW: number;
  sizeD: number;
  sizeH: number;
  weightKg: number;
  oneCId?: string;
  /** Может лежать на палете, в коробке, прямо на стеллаже или на полу */
  palletId: string | null;
  boxId: string | null;
  shelfId?: string | null;
  shelfLevel?: number;
  shelfSlot?: number;
  roomId?: string;
  floorIndex?: number;
  groundPosition?: [number, number] | null;
  floorZoneId?: string | null;
  layer: number;
  position: number;
  rotation?: number;
  quantity?: number;
  createdAt?: string;
}

type ShelfLevelRemoval =
  | { status: 'removed' | 'invalid' }
  | { status: 'occupied'; pallets: number; boxes: number; items: number };

export interface Shelf {
  labelId?: string;
  locationLabelId?: string;
  id: string;
  name: string;
  oneCId?: string;
  roomId?: string;
  floorIndex?: number;
  position: [number, number, number];
  rotation: number;
  /** Сколько горизонтальных ярусов (балок), на которые можно ставить палеты — индексы 0 … beamTiers-1 */
  beamTiers: number;
  removedLevels?: number[];
  removedTierHistory?: Array<{ level: number; height: number; limit: number; columns: number | null; rows: number | null }>;
  /** Высота между ярусами, м */
  levelHeight: number;
  /** Индивидуальная высота каждого яруса, м. Если нет - используется levelHeight. */
  levelHeights?: number[];
  /** Индивидуальная грузоподъёмность каждого яруса, кг. Если нет - используется rackType. */
  levelLoadLimitsKg?: number[];
  rackType: RackType;
  /** Длина стеллажа/балки по оси ряда палет, м */
  width: number;
  /** Глубина стеллажа по проходу, м */
  depth: number;
  slotColumns?: number;
  slotRows?: number;
  slotColumnsByLevel?: Array<number | null>;
  slotRowsByLevel?: Array<number | null>;
}

/** Зона пола (прямоугольник в плоскости XZ), м */
export type FloorZoneKind = 'storage' | 'packing' | 'loading' | 'receiving' | 'free' | 'freeStorage' | 'universal';

export interface FloorZone {
  id: string;
  name?: string;
  oneCId?: string;
  kind: FloorZoneKind;
  roomId?: string;
  floorIndex?: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  points?: [number, number][];
  parts?: FloorZonePart[];
}

export interface FloorZonePart {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  points?: [number, number][];
}

export type WarehouseObjectType = 'item' | 'box' | 'pallet' | 'shelf' | 'shelfLevel' | 'shelfSlot' | 'zone' | 'sceneObject';
export type RotatableWarehouseObjectType = Exclude<WarehouseObjectType, 'zone' | 'shelfLevel' | 'shelfSlot'>;

export interface WarehouseFloorPlan {
  width: number;
  depth: number;
  centerX: number;
  centerZ: number;
}

export type WarehouseSceneObjectKind =
  | 'floor'
  | 'wall'
  | 'curb'
  | 'stairs'
  | 'tree'
  | 'entrance'
  | 'exit'
  | 'gate'
  | 'door'
  | 'window'
  | 'column'
  | 'fence'
  | 'barrier'
  | 'ramp'
  | 'elevator'
  | 'office'
  | 'checkpoint'
  | 'fire_extinguisher'
  | 'charging_station'
  | 'sign';

export interface WarehouseRoom {
  id: string;
  name: string;
  floors: number;
  floorPlan?: WarehouseFloorPlan;
}

export interface WarehouseSceneObject {
  id: string;
  kind: WarehouseSceneObjectKind;
  name: string;
  oneCId?: string;
  sizeW?: number;
  sizeD?: number;
  sizeH?: number;
  roomId: string;
  floorIndex: number;
  position: [number, number, number];
  rotation: number;
  scale: [number, number, number];
}

export type Warehouse2DPlanElementKind =
  | 'window'
  | 'door'
  | 'technicalExit'
  | 'opening'
  | 'column'
  | 'beam'
  | 'stairs'
  | 'balcony'
  | 'floorOpening'
  | 'wall'
  | 'shelf'
  | 'zone'
  | 'pallet'
  | 'box'
  | 'item'
  | 'coil'
  | 'sceneObject';

export const WAREHOUSE_2D_PLAN_ELEMENT_KINDS: Warehouse2DPlanElementKind[] = [
  'window', 'door', 'technicalExit', 'opening', 'column', 'beam', 'stairs', 'balcony', 'floorOpening',
  'wall',
  'shelf',
  'zone',
  'pallet',
  'box',
  'item',
  'coil',
  'sceneObject',
];

export interface Warehouse2DPlanElement {
  id: string;
  kind: Warehouse2DPlanElementKind;
  label: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  rotation: number;
  zoneKind?: FloorZoneKind;
  sceneObjectKind?: WarehouseSceneObjectKind;
  wallGroupId?: string;
  height?: number;
  sillHeight?: number;
  hostWallId?: string;
  /** Distance from the wall's first endpoint, in metres. */
  wallOffset?: number;
  /** Attached flush to the positive or negative face of the host wall. */
  attachmentSide?: number;
  flipped?: boolean;
}

export interface Warehouse2DPlan {
  roomId: string;
  floorIndex: number;
  width: number;
  depth: number;
  elements: Warehouse2DPlanElement[];
  updatedAt: string;
  uwbSurvey?: {
    version: 1;
    mode?: 'xz' | 'xyz';
    tagId: number;
    centerX: number;
    centerZ: number;
    tagHeight: number;
    anchors: { id: number; x: number; z: number; height: number }[];
  };
}

// Ignore malformed survey metadata without losing the underlying drawing.
function normalizeUwbSurvey(raw: Warehouse2DPlan['uwbSurvey']): Warehouse2DPlan['uwbSurvey'] {
  const coordinate = (n: number) => Number.isFinite(n) && Math.abs(n) <= 10000;
  const height = (n: number) => Number.isFinite(n) && n >= 0 && n <= 100;
  if (!raw || raw.version !== 1 || !Number.isInteger(raw.tagId) || raw.tagId < 0 || raw.tagId > 255 ||
      (raw.mode !== undefined && raw.mode !== 'xz' && raw.mode !== 'xyz') ||
      !coordinate(raw.centerX) || !coordinate(raw.centerZ) || !height(raw.tagHeight) ||
      !Array.isArray(raw.anchors) || raw.anchors.length > 45) return;
  const ids = new Set<number>();
  const anchors: typeof raw.anchors = [];
  for (const a of raw.anchors) {
    if (!a || !Number.isInteger(a.id) || a.id < 0 || a.id > 44 || ids.has(a.id) ||
        !coordinate(a.x) || !coordinate(a.z) || (!height(a.height) && !(raw.mode === 'xyz' && a.height === null))) return;
    ids.add(a.id);
    anchors.push({ id: a.id, x: a.x, z: a.z, height: a.height });
  }
  return { version: 1, ...(raw.mode ? {mode:raw.mode} : {}), tagId: raw.tagId, centerX: raw.centerX, centerZ: raw.centerZ, tagHeight: raw.tagHeight, anchors };
}

function surveyForPlanEdit(plans: Record<string, Warehouse2DPlan>, plan: Warehouse2DPlan, roomId: string, floorIndex: number) {
  // The editor rebuilds only the drawing fields on save and on 3D conversion.
  // Never pick a survey from the active room or from a copied floor.
  const existing = plans[`${roomId}:${floorIndex}`];
  const previous = existing?.roomId === roomId && existing.floorIndex === floorIndex ? existing.uwbSurvey : undefined;
  if (!plan.uwbSurvey || plan.roomId !== roomId || plan.floorIndex !== floorIndex ||
      Object.values(plans).some(other => other !== existing && other.uwbSurvey === plan.uwbSurvey)) return previous;
  return normalizeUwbSurvey(plan.uwbSurvey) ?? previous;
}

export const DEFAULT_WALL_SIZE = { sizeW: 3.4, sizeD: 0.22, sizeH: 2.1 };
export const MIN_SCENE_OBJECT_SIZE_M = 0.001;

export const SCENE_OBJECT_LABELS: Record<WarehouseSceneObjectKind, string> = {
  floor: 'Пол',
  wall: 'Стена',
  curb: 'Бордюр',
  stairs: 'Лестница',
  tree: 'Дерево',
  entrance: 'Вход',
  exit: 'Выход',
  gate: 'Ворота',
  door: 'Дверь',
  window: 'Окно',
  column: 'Колонна',
  fence: 'Ограждение',
  barrier: 'Шлагбаум',
  ramp: 'Пандус',
  elevator: 'Лифт',
  office: 'Офис',
  checkpoint: 'КПП',
  fire_extinguisher: 'Огнетушитель',
  charging_station: 'Зарядка',
  sign: 'Знак',
};

export const SCENE_OBJECT_KINDS: WarehouseSceneObjectKind[] = [
  'floor',
  'wall',
  'curb',
  'stairs',
  'tree',
  'entrance',
  'exit',
  'gate',
  'door',
  'window',
  'column',
  'fence',
  'barrier',
  'ramp',
  'elevator',
  'office',
  'checkpoint',
  'fire_extinguisher',
  'charging_station',
  'sign',
];

export const DEFAULT_SCENE_OBJECT_SIZES: Record<WarehouseSceneObjectKind, { sizeW: number; sizeD: number; sizeH: number }> = {
  floor: { sizeW: 10, sizeD: 10, sizeH: 0.04 },
  wall: DEFAULT_WALL_SIZE,
  curb: { sizeW: 2.8, sizeD: 0.34, sizeH: 0.4 },
  stairs: { sizeW: 1.7, sizeD: 1.7, sizeH: 1.1 },
  tree: { sizeW: 1.1, sizeD: 1.1, sizeH: 2 },
  entrance: { sizeW: 1.6, sizeD: 0.22, sizeH: 2.45 },
  exit: { sizeW: 1.6, sizeD: 0.22, sizeH: 2.45 },
  gate: { sizeW: 2.25, sizeD: 0.2, sizeH: 2.25 },
  door: { sizeW: 1.15, sizeD: 0.2, sizeH: 2.15 },
  window: { sizeW: 1.6, sizeD: 0.12, sizeH: 1.65 },
  column: { sizeW: 0.7, sizeD: 0.7, sizeH: 2.2 },
  fence: { sizeW: 2.4, sizeD: 0.12, sizeH: 1.25 },
  barrier: { sizeW: 2.5, sizeD: 0.25, sizeH: 1 },
  ramp: { sizeW: 2, sizeD: 1.65, sizeH: 0.55 },
  elevator: { sizeW: 1.45, sizeD: 1.2, sizeH: 2.3 },
  office: { sizeW: 2.1, sizeD: 1.55, sizeH: 2 },
  checkpoint: { sizeW: 1.6, sizeD: 1.4, sizeH: 1.8 },
  fire_extinguisher: { sizeW: 0.4, sizeD: 0.4, sizeH: 1.05 },
  charging_station: { sizeW: 0.7, sizeD: 0.45, sizeH: 1.3 },
  sign: { sizeW: 0.8, sizeD: 0.12, sizeH: 1.45 },
};

export function getDefaultSceneObjectSize(kind: WarehouseSceneObjectKind) {
  return DEFAULT_SCENE_OBJECT_SIZES[kind] ?? { sizeW: 1.1, sizeD: 0.9, sizeH: 1 };
}

export function normalizeSceneObjectSize(
  kind: WarehouseSceneObjectKind,
  size: Partial<Pick<WarehouseSceneObject, 'sizeW' | 'sizeD' | 'sizeH'>>,
) {
  const fallback = getDefaultSceneObjectSize(kind);
  return {
    sizeW: Math.max(MIN_SCENE_OBJECT_SIZE_M, Number(size.sizeW) || fallback.sizeW),
    sizeD: Math.max(MIN_SCENE_OBJECT_SIZE_M, Number(size.sizeD) || fallback.sizeD),
    sizeH: Math.max(MIN_SCENE_OBJECT_SIZE_M, Number(size.sizeH) || fallback.sizeH),
  };
}

export const FLOOR_ZONE_LABELS: Record<FloorZoneKind, string> = {
  storage: 'Хранение',
  packing: 'Упаковка',
  loading: 'Отгрузка',
  receiving: 'Приёмка',
  free: 'Проход',
  freeStorage: 'Свободное хранение',
  universal: 'Универсальная зона',
};

export function isFloorZoneKind(kind: string): kind is FloorZoneKind {
  return Object.prototype.hasOwnProperty.call(FLOOR_ZONE_LABELS, kind);
}

export function getFloorZoneLabel(kind: string) {
  return isFloorZoneKind(kind) ? FLOOR_ZONE_LABELS[kind] : 'Зона';
}

export function isStorageFloorZone(kind: string) {
  return kind === 'storage' || kind === 'freeStorage' || kind === 'universal';
}

/** Полупрозрачная заливка зон на полу (Three.js) */
export const FLOOR_ZONE_COLORS: Record<FloorZoneKind, string> = {
  storage: '#3b82f6',
  packing: '#eab308',
  loading: '#f97316',
  receiving: '#fb923c',
  free: '#22c55e',
  freeStorage: '#8b5cf6',
  universal: '#0891b2',
};

export interface WarehouseSnapshot {
  shelves: Shelf[];
  pallets: Pallet[];
  boxes: Box[];
  items: WarehouseItem[];
  layerAddTargetByPallet: Record<string, number>;
  nextId: number;
  pendingItemDims?: { sizeW: number; sizeD: number; sizeH: number } | null;
  floorZones?: FloorZone[];
  floorPlan?: WarehouseFloorPlan | null;
  rooms?: WarehouseRoom[];
  activeRoomId?: string | null;
  activeFloorIndex?: number | null;
  sceneObjects?: WarehouseSceneObject[];
  warehouse2DPlans?: Record<string, Warehouse2DPlan>;
  gpsHome?: [number, number] | null;
  clientSavedAt?: number;
  revision?: number;
  productionStockVersion?:number;
}

export type Tool =
  | 'select'
  | 'move'
  | 'rotate'
  | 'zoneResize'
  | 'shelf'
  | 'pallet'
  | 'box'
  | 'item'
  | 'coil'
  | 'delete'
  | 'zone'
  | 'sceneObject';

export interface WarehouseState {
  copySelectedObject: () => boolean;
  copyPreview: WarehouseCopyPlan | null;
  moveBoxToFloor: (boxId: string, position: [number, number]) => boolean;
  moveBoxToPallet: (boxId: string, palletId: string, saveUndo?: boolean) => boolean;
  startCopyPreview: (request: WarehouseCopyRequest) => boolean;
  cancelCopyPreview: () => void;
  moveCopyGhost: (index: number, position: [number, number]) => boolean;
  confirmCopyPreview: () => 'placed' | 'stale' | 'capacity';
  deleteSelectedObject: () => boolean;
  pasteCopiedObject: (destination?: [number, number], disableSnap?: boolean) => boolean;
  shelves: Shelf[];
  pallets: Pallet[];
  boxes: Box[];
  items: WarehouseItem[];
  /** Следующие добавления на палету/коробку идут на указанный слой */
  layerAddTargetByPallet: Record<string, number>;
  selectedTool: Tool;
  objectRotationDragging: boolean;
  setObjectRotationDragging: (dragging: boolean) => void;
  selectedShelfId: string | null;
  selectedItemId: string | null;
  selectedObjectType: WarehouseObjectType | null;
  itemInfoOpen: boolean;
  highlightedItemId: string | null;
  highlightedObjectType: WarehouseObjectType | null;
  /** Мобильная нижняя панель «Панель склада» (drawer) — только UI, не в снимке БД */
  mobileInfoPanelOpen: boolean;
  setMobileInfoPanelOpen: (open: boolean) => void;
  /** Габариты для следующего добавления (клик по палете, быстрое заполнение) */
  pendingItemDims: { sizeW: number; sizeD: number; sizeH: number };
  setPendingItemDims: (dims: Partial<{ sizeW: number; sizeD: number; sizeH: number }>) => void;
  /** Подогнать ширину/глубину под «футпринт» ячейки при N коробках на слое */
  fitPendingDimsToLayerFootprint: (boxesOnLayer: number) => void;
  /** Скопировать габариты существующего товара в пресет */
  applyPendingItemTemplateFromItem: (itemId: string) => void;
  /** Пресет по умолчанию (ячейка «4 коробки на слой», высота 250 мм) */
  resetPendingItemDims: () => void;
  /** Диалог ввода названия при клике по палете (режим «Товар») */
  addItemTargetPalletId: string | null;
  openAddItemDialog: (palletId: string) => void;
  closeAddItemDialog: () => void;

  addShelf: (position: [number, number, number]) => boolean;
  updateShelfFields: (id: string, fields: Partial<Pick<Shelf, 'name' | 'oneCId'>>) => void;
  setShelfPosition: (id: string, position: [number, number], saveUndo?: boolean) => boolean;
  setGroundObjectPosition: (kind: 'pallet' | 'box' | 'item', id: string, position: [number, number], saveUndo?: boolean) => boolean;
  removeShelf: (id: string) => void;
  restoreShelfLevel: (id: string, level?: number) => void;
  removeShelfLevel: (id: string, level: number, preserveAddress?: boolean) => ShelfLevelRemoval;
  setShelfBeamTiers: (id: string, beamTiers: number) => void;
  setShelfLevelHeight: (id: string, levelHeightM: number) => void;
  setShelfTierHeight: (id: string, tierIndex: number, levelHeightM: number) => void;
  setShelfTierLoadLimit: (id: string, tierIndex: number, loadKg: number) => void;
  setShelfWidth: (id: string, widthM: number) => void;
  setShelfDepth: (id: string, depthM: number) => void;
  setShelfSlotGrid: (id: string, columns?: number | null, rows?: number | null) => void;
  setShelfLevelSlotGrid: (id: string, level: number, columns?: number | null, rows?: number | null) => void;
  setShelfTotalHeight: (id: string, totalHeightM: number) => void;
  setShelfRackType: (id: string, rackType: RackType) => void;
  addPallet: (shelfId: string, level: number, preferredSlot?: number) => void;
  addGroundPallet: (position: [number, number]) => string | null;
  updatePalletFields: (id: string, fields: Partial<Pick<Pallet, 'name' | 'oneCId' | 'weightKg' | 'deckCount'>>) => void;
  removePallet: (id: string) => void;
  setPalletSize: (id: string, dims: Partial<Pick<Pallet, 'sizeW' | 'sizeD' | 'sizeH'>>) => void;
  setPalletCondition: (id: string, condition: 'normal' | 'damaged') => void;
  setBoxCondition: (id: string, condition: 'normal' | 'damaged') => void;
  updateBoxFields: (
    id: string,
    fields: Partial<Pick<Box, 'name' | 'oneCId' | 'sizeW' | 'sizeD' | 'sizeH' | 'color'>>,
  ) => void;
  addBox: (shelfId: string, level: number, parentPalletId?: string) => string | null;
  addBoxToPallet: (palletId: string) => string | null;
  addGroundBox: (position: [number, number]) => string | null;
  duplicateBoxWithContents: (id: string) => string | null;
  addGroundItem: (position: [number, number], kind?: WarehouseItemKind) => string | null;
  convertTechnicalGroundBoxToItem: (boxId: string) => string | null;
  removeBox: (id: string) => void;
  unpackBox: (id: string, targetId?: string) => boolean;
  placePendingItemOnFloor: (id: string) => boolean;
  addItem: (
    targetId: string, // palletId OR boxId
    name: string,
    color: string,
    description?: string,
    dimsOverride?: Partial<Pick<WarehouseItem, 'sizeW' | 'sizeD' | 'sizeH'>>,
    isBox?: boolean,
    weightKg?: number,
    oneCId?: string,
    quantity?: number,
    batchNumber?: string,
  ) => string | null;
  updateItemFields: (
    id: string,
    fields: Partial<Pick<WarehouseItem, 'name' | 'description' | 'sizeW' | 'sizeD' | 'sizeH' | 'weightKg' | 'oneCId' | 'quantity' | 'batchNumber' | 'hiddenForSales'>>,
  ) => void;
  /** Следующий свободный слой (max+1): следующие товары ставятся туда, пока слой не заполнен */
  prepareNextLayerOnPallet: (palletId: string) => void;
  clearLayerAddTargetOnPallet: (palletId: string) => void;
  quickFillPallet: (palletId: string, count: number) => void;
  removeItem: (id: string) => void;
  moveItemToPallet: (itemId: string, targetPalletId: string) => boolean;
  moveItemToBox: (itemId: string, targetBoxId: string) => boolean;
  moveItemToShelf: (itemId: string, targetShelfId: string, targetShelfLevel?: number, targetShelfSlot?: number) => boolean;
  moveBoxToShelf: (boxId: string, targetShelfId: string, targetShelfLevel?: number, targetShelfSlot?: number) => boolean;
  movePalletToShelf: (palletId: string, targetShelfId: string, targetShelfLevel?: number, targetShelfSlot?: number) => boolean;
  moveItemToFloorZone: (itemId: string, targetZoneId: string) => boolean;
  movePalletToFloorZone: (palletId: string, targetZoneId: string) => boolean;
  moveSelectedObjectToPosition: (
    position: [number, number],
    allowDetachToFloor?: boolean,
  ) => 'ok' | 'no-selection' | 'not-ground' | 'not-storage-zone' | 'drag-shelf';
  moveSelectedObjectToShelfSlot: (
    targetShelfId: string,
    level: number,
    shelfSlot: number,
  ) => 'ok' | 'no-selection' | 'not-supported' | 'not-found' | 'occupied' | 'no-space' | 'too-tall';
  setTool: (tool: Tool) => void;
  selectShelf: (id: string | null) => void;
  selectItem: (id: string | null, type?: WarehouseObjectType, openInfo?: boolean) => void;
  highlightItem: (id: string | null, type?: WarehouseObjectType) => void;
  rotateShelf: (id: string) => void;
  rotateObject: (id: string, type: RotatableWarehouseObjectType) => void;
  setObjectRotation: (id: string, type: RotatableWarehouseObjectType, rotation: number, saveUndo?: boolean) => void;
  /** Режим: следующий клик по полу задаёт позицию «где я» для маршрута */
  userLocationPickMode: boolean;
  setUserLocationPickMode: (v: boolean) => void;
  /** Позиция на полу (x, z), м — откуда строить маршрут */
  navigationUserPosition: [number, number] | null;
  /** Проекция товара на пол (x, z) */
  navigationTargetPosition: [number, number] | null;
  setNavigationUserPosition: (pos: [number, number] | null) => void;
  setNavigationTargetFromItem: (itemId: string | null, type?: WarehouseObjectType) => void;
  clearNavigationRoute: () => void;
  /** GPS: Привязка центра склада [0,0] к реальным координатам [lat, lng] */
  gpsHome: [number, number] | null;
  setGpsHome: (lat: number, lng: number | null) => void;
  /** Текущие сырые координаты GPS */
  gpsCurrent: { lat: number; lng: number; accuracy: number } | null;
  setGpsCurrent: (lat: number, lng: number, accuracy: number) => void;
  floorZones: FloorZone[];
  floorPlan: WarehouseFloorPlan;
  rooms: WarehouseRoom[];
  activeRoomId: string;
  activeFloorIndex: number;
  sceneObjects: WarehouseSceneObject[];
  warehouse2DPlans: Record<string, Warehouse2DPlan>;
  selectedSceneObjectKind: WarehouseSceneObjectKind;
  setSelectedSceneObjectKind: (kind: WarehouseSceneObjectKind) => void;
  saveWarehouse2DPlan: (plan: Warehouse2DPlan) => void;
  promoteLegacyWallsTo2DPlan: (roomId: string, floorIndex: number) => Warehouse2DPlan | null;
  convertWarehouse2DPlanTo3D: (plan: Warehouse2DPlan, options?: { recordUndo?: boolean }) => { created: number; roomId: string } | null;
  addWarehouseRoom: (name?: string) => void;
  addWarehouseIsland: (
    direction: 'top' | 'topRight' | 'right' | 'bottomRight' | 'bottom' | 'bottomLeft' | 'left' | 'topLeft',
    size: { width: number; depth: number },
  ) => string | null;
  removeWarehouseRoom: (id: string) => boolean;
  updateWarehouseRoom: (id: string, fields: Partial<Pick<WarehouseRoom, 'name' | 'floors' | 'floorPlan'>>) => void;
  setActiveWarehouseRoom: (id: string) => void;
  setActiveFloorIndex: (floorIndex: number) => void;
  addSceneObject: (position: [number, number]) => string | null;
  resizeSceneWall: (id: string, fields: Pick<WarehouseSceneObject, 'position' | 'sizeW' | 'sizeD' | 'sizeH'>, saveUndo: boolean) => void;
  setSceneObjectPosition: (id: string, position: [number, number], saveUndo?: boolean) => boolean;
  updateSceneObjectFields: (
    id: string,
    fields: Partial<Pick<WarehouseSceneObject, 'name' | 'oneCId' | 'sizeW' | 'sizeD' | 'sizeH'>>,
  ) => void;
  removeSceneObject: (id: string) => void;
  expandFloor: (direction: 'left' | 'right' | 'top' | 'bottom') => void;
  shrinkFloor: (direction: 'left' | 'right' | 'top' | 'bottom') => boolean;
  selectedZoneKind: FloorZoneKind;
  setSelectedZoneKind: (k: FloorZoneKind) => void;
  zoneDrawFirstCorner: [number, number] | null;
  zoneDrawCurrentPoint: [number, number] | null;
  setZoneDrawFirstCorner: (corner: [number, number] | null) => void;
  setZoneDrawCurrentPoint: (point: [number, number] | null) => void;
  addFloorZoneFromCorners: (a: [number, number], b: [number, number]) => void;
  addFloorZonePolygon: (points: [number, number][]) => void;
  resizeFloorZone: (id: string, bounds: Partial<Pick<FloorZone, 'minX' | 'maxX' | 'minZ' | 'maxZ' | 'points' | 'parts'>>, saveUndo?: boolean) => void;
  updateFloorZoneFields: (id: string, fields: Partial<Pick<FloorZone, 'name' | 'oneCId' | 'kind'>>) => void;
  removeFloorZone: (id: string) => void;
  resolveFloorZoneOverlap: (conflict: ZoneConflict, winnerId: string) => void;
  undoLastChange: () => boolean;
  redoLastChange: () => boolean;
  applyServerSnapshot: (snap: WarehouseSnapshot) => void;
  resetWarehouse: () => void;
}

let nextId = 1;
const genId = () => `obj_${nextId++}`;
function copyIdGenerator(state: WarehouseState) {
  const groups = [state.shelves, state.pallets, state.boxes, state.items, state.floorZones, state.sceneObjects];
  for (const group of groups) {
    for (const row of group) {
      const match = /^obj_(\d+)$/.exec(row.id);
      if (match) {
        const number = Number(match[1]);
        if (Number.isSafeInteger(number) && number < Number.MAX_SAFE_INTEGER) nextId = Math.max(nextId, number + 1);
      }
    }
  }
  return genId;
}

/** Следующий номер id для сохранения в БД (совпадает с внутренним счётчиком после genId) */
export function getNextIdCounterForPersistence(): number {
  return nextId;
}

export function setNextIdCounter(n: number): void {
  nextId = Math.max(1, Math.floor(n));
}

export function buildWarehouseSnapshotFromState(state: {
  shelves: Shelf[];
  pallets: Pallet[];
  boxes: Box[];
  items: WarehouseItem[];
  layerAddTargetByPallet: Record<string, number>;
  pendingItemDims: { sizeW: number; sizeD: number; sizeH: number };
  floorZones: FloorZone[];
  floorPlan: WarehouseFloorPlan;
  rooms: WarehouseRoom[];
  activeRoomId: string;
  activeFloorIndex: number;
  sceneObjects: WarehouseSceneObject[];
  warehouse2DPlans: Record<string, Warehouse2DPlan>;
  gpsHome: [number, number] | null;
}): WarehouseSnapshot {
  return {
    shelves: state.shelves,
    pallets: state.pallets,
    boxes: state.boxes,
    items: state.items,
    layerAddTargetByPallet: state.layerAddTargetByPallet,
    nextId: getNextIdCounterForPersistence(),
    pendingItemDims: state.pendingItemDims,
    floorZones: state.floorZones,
    floorPlan: state.floorPlan,
    rooms: state.rooms,
    activeRoomId: state.activeRoomId,
    activeFloorIndex: state.activeFloorIndex,
    sceneObjects: state.sceneObjects,
    warehouse2DPlans: state.warehouse2DPlans,
    gpsHome: state.gpsHome,
  };
}

const UNDO_STACK_LIMIT = 20;
const undoStack: WarehouseSnapshot[] = [];
const redoStack: WarehouseSnapshot[] = [];

function cloneSnapshot(snapshot: WarehouseSnapshot): WarehouseSnapshot {
  return JSON.parse(JSON.stringify(snapshot)) as WarehouseSnapshot;
}

function pushWarehouseUndoSnapshot(state: WarehouseState): void {
  undoStack.push(
    cloneSnapshot(
      buildWarehouseSnapshotFromState({
        shelves: state.shelves,
        pallets: state.pallets,
        boxes: state.boxes,
        items: state.items,
        layerAddTargetByPallet: state.layerAddTargetByPallet,
        pendingItemDims: state.pendingItemDims,
        floorZones: state.floorZones,
        floorPlan: state.floorPlan,
        rooms: state.rooms,
        activeRoomId: state.activeRoomId,
        activeFloorIndex: state.activeFloorIndex,
        sceneObjects: state.sceneObjects,
        warehouse2DPlans: state.warehouse2DPlans,
        gpsHome: state.gpsHome,
      }),
    ),
  );
  if (undoStack.length > UNDO_STACK_LIMIT) undoStack.shift();
  redoStack.length = 0;
}

const ITEM_COLORS = ['#3b82f6', '#ef4444', '#22c55e', '#f59e0b', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316'];

function findSlot(existing: WarehouseItem[]): { layer: number; position: number } | null {
  const maxLayer = existing.length > 0 ? Math.max(...existing.map((i) => i.layer)) : 0;
  const inTop = existing.filter((i) => i.layer === maxLayer);

  if (inTop.length < MAX_ITEMS_PER_LAYER) {
    return { layer: maxLayer, position: inTop.length };
  }

  const next = maxLayer + 1;
  if (next >= MAX_LAYERS_PER_PALLET) return null;
  return { layer: next, position: 0 };
}

function nextBoxPosition(existing: WarehouseItem[]) {
  const last = existing.reduce((result, item) => item.layer > result.layer
    || (item.layer === result.layer && item.position > result.position)
    ? item : result, { layer: 0, position: -1 });
  return { layer: last.layer, position: last.position + 1 };
}

export function getBoxAvailableUnits(
  box: Pick<Box, 'sizeW' | 'sizeD' | 'sizeH'>,
  existing: WarehouseItem[],
  dims: Pick<WarehouseItem, 'sizeW' | 'sizeD' | 'sizeH'>,
): number {
  const keys = ['sizeW', 'sizeD', 'sizeH'] as const;
  if (keys.some(key => !Number.isFinite(box[key]) || !Number.isFinite(dims[key]) ||
    dims[key] < MIN_ITEM_DIM_M || dims[key] > box[key])) return 0;
  const occupied = existing.reduce((sum, item) =>
    sum + item.sizeW * item.sizeD * item.sizeH * Math.max(0, item.quantity ?? 1), 0);
  const free = box.sizeW * box.sizeD * box.sizeH * 0.9 - occupied;
  return Math.max(0, Math.floor(free / (dims.sizeW * dims.sizeD * dims.sizeH) + 1e-9));
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const ONE_C_ID_PLACEHOLDER_RE = /^ID\s+из\s+1[СC]$/iu;
export const DEFAULT_FLOOR_PLAN: WarehouseFloorPlan = { width: 40, depth: 40, centerX: 0, centerZ: 0 };
const DEFAULT_ROOM: WarehouseRoom = { id: 'room_main', name: 'Склад 1', floors: 1, floorPlan: DEFAULT_FLOOR_PLAN };
const FLOOR_EXPAND_STEP_M = 10;
const WAREHOUSE_ISLAND_GAP_M = 8;
const scopePatch = (state: Pick<WarehouseState, 'activeRoomId' | 'activeFloorIndex'>) => ({
  roomId: state.activeRoomId || DEFAULT_ROOM.id,
  floorIndex: Math.max(0, Math.floor(Number(state.activeFloorIndex) || 0)),
});
function floorPlacementBlocked(
  state: WarehouseState,
  movingId: string,
  center: [number, number],
  width: number,
  depth: number,
  rotation = 0,
  scope = scopePatch(state),
  ignoredIds: ReadonlySet<string> = new Set(),
) {
  const footprint = { center, width, depth, rotation };
  return warehouseObstacles({ movingId, raw: center, ...footprint, ...scope,
    shelves: state.shelves, sceneObjects: state.sceneObjects, pallets: state.pallets, boxes: state.boxes, items: state.items,
  }).some((peer) => !ignoredIds.has(peer.id) && footprintsOverlap(footprint, peer, 0));
}
const MIN_FLOOR_SIZE_M = 1;
const MAX_FLOOR_SIZE_M = 160;

/** 2D wall is the source of truth; its 3D solids are only renderable parts. */
function linkedPlanWall(state: Pick<WarehouseState, 'warehouse2DPlans' | 'sceneObjects'>, id: string) {
  const object = state.sceneObjects.find(row => row.id === id);
  if (!object?.id.startsWith('plan2d:') || object.kind !== 'wall') return null;
  const key = `${object.roomId}:${object.floorIndex}`;
  const plan = state.warehouse2DPlans[key];
  const prefix = `plan2d:${key}:`;
  const wall = plan?.elements.filter(row => row.kind === 'wall' && id.startsWith(`${prefix}${row.id}:`)).sort((a, b) => b.id.length - a.id.length)[0];
  return wall && plan ? { object, key, plan, prefix, wall } : null;
}

function changeLinkedPlanWall(state: Pick<WarehouseState, 'warehouse2DPlans' | 'sceneObjects'>, id: string, changes: Partial<Warehouse2DPlanElement>) {
  const link = linkedPlanWall(state, id);
  if (!link) return null;
  const { object, key, plan, prefix, wall } = link;
  const nextWall = { ...wall, ...changes };
  const [oldStart] = planWallEndpoints(wall);
  const [start] = planWallEndpoints(nextWall);
  const angleDelta = nextWall.rotation - wall.rotation;
  const cos = Math.cos(angleDelta), sin = Math.sin(angleDelta);
  const moveAttached = (x: number, z: number): [number, number] => {
    const localX = x - oldStart[0], localZ = z - oldStart[1];
    return [start[0] + localX * cos - localZ * sin, start[1] + localX * sin + localZ * cos];
  };
  const attached = plan.elements.filter(row => row.hostWallId === wall.id);
  const elements = plan.elements.map(row => {
    if (row.id === wall.id) return nextWall;
    if (row.hostWallId !== wall.id) return row;
    const [x, z] = moveAttached(row.x, row.z);
    return { ...row, x, z, rotation: row.rotation + angleDelta };
  });
  const solids = wallSolids(nextWall, elements).map((part, index): WarehouseSceneObject => ({
    ...object,
    id: `${prefix}${wall.id}:${index}`,
    name: nextWall.label,
    sizeW: part.width,
    sizeD: nextWall.depth,
    sizeH: part.height,
    position: [start[0] + Math.cos(nextWall.rotation) * part.offset, object.floorIndex * 3.2 + part.bottom,
      start[1] + Math.sin(nextWall.rotation) * part.offset],
    rotation: -nextWall.rotation,
  }));
  const groupPrefix = `${prefix}${wall.id}:`;
  const attachedPrefixes = attached.map(row => `${prefix}${row.id}:`);
  return {
    warehouse2DPlans: { ...state.warehouse2DPlans, [key]: { ...plan, elements, updatedAt: new Date().toISOString() } },
    sceneObjects: [...state.sceneObjects.filter(row => !row.id.startsWith(groupPrefix)).map(row => {
      if (!attachedPrefixes.some(attachedPrefix => row.id.startsWith(attachedPrefix))) return row;
      const [x, z] = moveAttached(row.position[0], row.position[2]);
      return { ...row, position: [x, row.position[1], z] as [number, number, number], rotation: row.rotation - angleDelta };
    }), ...solids],
  };
}
export const DEFAULT_COIL_OUTER_DIAMETER_M = 0.9;
export const DEFAULT_COIL_LENGTH_M = 1.2;

function getPlanElementFootprintPoints(element: Warehouse2DPlanElement): [number, number][] {
  if (element.kind === 'wall') return planWallEndpoints(element);
  const x = Number(element.x);
  const z = Number(element.z);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return [];
  const width = Math.max(0.1, Number(element.width) || 1);
  const depth = Math.max(0.1, Number(element.depth) || 1);
  const rotation = Number(element.rotation) || 0;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return [
    [-width / 2, -depth / 2],
    [width / 2, -depth / 2],
    [width / 2, depth / 2],
    [-width / 2, depth / 2],
  ].map(([localX, localZ]) => [
    x + localX * cos - localZ * sin,
    z + localX * sin + localZ * cos,
  ] as [number, number]);
}

function getPlanFootprintFloorPlan(plan: Warehouse2DPlan, fallback: WarehouseFloorPlan): WarehouseFloorPlan {
  const points = Array.isArray(plan.elements) ? plan.elements.flatMap(getPlanElementFootprintPoints) : [];
  if (!points.length) {
    return normalizeFloorPlan({
      width: plan.width,
      depth: plan.depth,
      centerX: fallback.centerX,
      centerZ: fallback.centerZ,
    });
  }
  const xs = points.map(([x]) => x);
  const zs = points.map(([, z]) => z);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);
  const padding = 0.5;
  return normalizeFloorPlan({
    width: Math.max(Number(plan.width) || 0, maxX - minX + padding * 2),
    depth: Math.max(Number(plan.depth) || 0, maxZ - minZ + padding * 2),
    centerX: (minX + maxX) / 2,
    centerZ: (minZ + maxZ) / 2,
  });
}

function normalizeFloorPlan(raw: unknown): WarehouseFloorPlan {
  const plan = raw && typeof raw === 'object' ? (raw as Partial<WarehouseFloorPlan>) : {};
  return {
    width: clamp(Number(plan.width) || DEFAULT_FLOOR_PLAN.width, MIN_FLOOR_SIZE_M, MAX_FLOOR_SIZE_M),
    depth: clamp(Number(plan.depth) || DEFAULT_FLOOR_PLAN.depth, MIN_FLOOR_SIZE_M, MAX_FLOOR_SIZE_M),
    centerX: Number.isFinite(Number(plan.centerX)) ? Number(plan.centerX) : DEFAULT_FLOOR_PLAN.centerX,
    centerZ: Number.isFinite(Number(plan.centerZ)) ? Number(plan.centerZ) : DEFAULT_FLOOR_PLAN.centerZ,
  };
}

// --- Layout helpers (used by mesh + размеры пресета) ---

function normalizeShelfSlotAxis(value: unknown): number | null {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? clamp(n, 1, 24) : null;
}

export function getAutoShelfSlotColumnCount(shelf: Pick<Shelf, 'width'>): number {
  return Math.max(1, Math.floor(Math.max(0, Number(shelf.width) || 0) / SHELF_SLOT_STEP_M));
}

export function getAutoShelfSlotRowCount(shelf: Pick<Shelf, 'depth'>): number {
  return Math.max(1, Math.floor(Math.max(0, Number(shelf.depth) || 0) / SHELF_SLOT_STEP_M));
}

export function getShelfSlotColumnCount(shelf: Pick<Shelf, 'width'> & Partial<Pick<Shelf, 'slotColumns'>>): number {
  return normalizeShelfSlotAxis(shelf.slotColumns) ?? getAutoShelfSlotColumnCount(shelf);
}

export function getShelfSlotRowCount(shelf: Pick<Shelf, 'depth'> & Partial<Pick<Shelf, 'slotRows'>>): number {
  return normalizeShelfSlotAxis(shelf.slotRows) ?? getAutoShelfSlotRowCount(shelf);
}

export function getShelfLevelSlotColumnCount(
  shelf: Pick<Shelf, 'width'> & Partial<Pick<Shelf, 'slotColumns' | 'slotColumnsByLevel'>>,
  level: number,
): number {
  const index = Math.max(0, Math.floor(Number(level) || 0));
  return normalizeShelfSlotAxis(shelf.slotColumnsByLevel?.[index]) ?? getShelfSlotColumnCount(shelf);
}

export function getShelfLevelSlotRowCount(
  shelf: Pick<Shelf, 'depth'> & Partial<Pick<Shelf, 'slotRows' | 'slotRowsByLevel'>>,
  level: number,
): number {
  const index = Math.max(0, Math.floor(Number(level) || 0));
  return normalizeShelfSlotAxis(shelf.slotRowsByLevel?.[index]) ?? getShelfSlotRowCount(shelf);
}

export function getShelfSlotCount(
  shelf: Pick<Shelf, 'width'> & Partial<Pick<Shelf, 'depth' | 'slotColumns' | 'slotRows'>>,
): number {
  const columns = getShelfSlotColumnCount(shelf);
  const rows = shelf.depth === undefined ? 1 : getShelfSlotRowCount(shelf as Pick<Shelf, 'depth'> & Partial<Pick<Shelf, 'slotRows'>>);
  return columns * rows;
}

export function getShelfLevelSlotCount(
  shelf: Pick<Shelf, 'width'> & Partial<Pick<Shelf, 'depth' | 'slotColumns' | 'slotRows' | 'slotColumnsByLevel' | 'slotRowsByLevel'>>,
  level: number,
): number {
  const columns = getShelfLevelSlotColumnCount(shelf, level);
  const rows = shelf.depth === undefined
    ? 1
    : getShelfLevelSlotRowCount(shelf as Pick<Shelf, 'depth'> & Partial<Pick<Shelf, 'slotRows' | 'slotRowsByLevel'>>, level);
  return columns * rows;
}

export function isShelfSlotInBounds(
  shelf: Pick<Shelf, 'width'> & Partial<Pick<Shelf, 'beamTiers' | 'removedLevels' | 'depth' | 'slotColumns' | 'slotRows' | 'slotColumnsByLevel' | 'slotRowsByLevel'>>,
  level: number,
  slot: number,
): boolean {
  return (shelf.beamTiers === undefined || tierActive({ ...shelf, beamTiers: shelf.beamTiers }, level)) && slot >= 0 && slot < getShelfLevelSlotCount(shelf, level);
}

export function getShelfSlotGridPosition(
  shelf: Pick<Shelf, 'width'> & Pick<Shelf, 'depth'> & Partial<Pick<Shelf, 'slotColumns' | 'slotRows'>>,
  slotIndex: number,
): { column: number; row: number; columns: number; rows: number } {
  const columns = getShelfSlotColumnCount(shelf);
  const rows = getShelfSlotRowCount(shelf);
  const normalized = Math.max(0, Math.min(columns * rows - 1, Math.floor(Number(slotIndex) || 0)));
  return {
    column: normalized % columns,
    row: Math.floor(normalized / columns),
    columns,
    rows,
  };
}

export function getShelfLevelSlotGridPosition(
  shelf: Pick<Shelf, 'width' | 'depth'> & Partial<Pick<Shelf, 'slotColumns' | 'slotRows' | 'slotColumnsByLevel' | 'slotRowsByLevel'>>,
  level: number,
  slotIndex: number,
): { column: number; row: number; columns: number; rows: number } {
  const columns = getShelfLevelSlotColumnCount(shelf, level);
  const rows = getShelfLevelSlotRowCount(shelf, level);
  const normalized = Math.max(0, Math.min(columns * rows - 1, Math.floor(Number(slotIndex) || 0)));
  return {
    column: normalized % columns,
    row: Math.floor(normalized / columns),
    columns,
    rows,
  };
}

export function getShelfPalletSlotX(
  shelf: Pick<Shelf, 'width'> & Partial<Pick<Shelf, 'depth' | 'slotColumns' | 'slotRows'>>,
  slotIndex: number,
): number {
  const columns = getShelfSlotColumnCount(shelf);
  const column = shelf.depth === undefined
    ? Math.max(0, Math.min(columns - 1, Math.floor(Number(slotIndex) || 0)))
    : getShelfSlotGridPosition(shelf as Pick<Shelf, 'width' | 'depth'> & Partial<Pick<Shelf, 'slotColumns' | 'slotRows'>>, slotIndex).column;
  const usable = Math.max(SHELF_SLOT_STEP_M, Number(shelf.width) || SHELF_SLOT_STEP_M);
  const slotW = usable / columns;
  return -usable / 2 + slotW * column + slotW / 2;
}

export function getShelfLevelPalletSlotX(
  shelf: Pick<Shelf, 'width'> & Partial<Pick<Shelf, 'depth' | 'slotColumns' | 'slotRows' | 'slotColumnsByLevel' | 'slotRowsByLevel'>>,
  level: number,
  slotIndex: number,
): number {
  const columns = getShelfLevelSlotColumnCount(shelf, level);
  const column = shelf.depth === undefined
    ? Math.max(0, Math.min(columns - 1, Math.floor(Number(slotIndex) || 0)))
    : getShelfLevelSlotGridPosition(shelf as Pick<Shelf, 'width' | 'depth'> & Partial<Pick<Shelf, 'slotColumns' | 'slotRows' | 'slotColumnsByLevel' | 'slotRowsByLevel'>>, level, slotIndex).column;
  const usable = Math.max(SHELF_SLOT_STEP_M, Number(shelf.width) || SHELF_SLOT_STEP_M);
  const slotW = usable / columns;
  return -usable / 2 + slotW * column + slotW / 2;
}

export function getShelfPalletSlotZ(
  shelf: Pick<Shelf, 'width' | 'depth'> & Partial<Pick<Shelf, 'slotColumns' | 'slotRows'>>,
  slotIndex: number,
): number {
  const { row, rows } = getShelfSlotGridPosition(shelf, slotIndex);
  const usable = Math.max(SHELF_SLOT_STEP_M, Number(shelf.depth) || SHELF_SLOT_STEP_M);
  const slotD = usable / rows;
  return -usable / 2 + slotD * row + slotD / 2;
}

export function getShelfLevelPalletSlotZ(
  shelf: Pick<Shelf, 'width' | 'depth'> & Partial<Pick<Shelf, 'slotColumns' | 'slotRows' | 'slotColumnsByLevel' | 'slotRowsByLevel'>>,
  level: number,
  slotIndex: number,
): number {
  const { row, rows } = getShelfLevelSlotGridPosition(shelf, level, slotIndex);
  const usable = Math.max(SHELF_SLOT_STEP_M, Number(shelf.depth) || SHELF_SLOT_STEP_M);
  const slotD = usable / rows;
  return -usable / 2 + slotD * row + slotD / 2;
}

export function buildShelfItemTargetId(shelfId: string, level: number, slot: number): string {
  return `shelf:${encodeURIComponent(shelfId)}:${Math.max(0, Math.floor(Number(level) || 0))}:${Math.max(0, Math.floor(Number(slot) || 0))}`;
}

export function parseShelfItemTargetId(targetId: string): { shelfId: string; level: number; slot: number } | null {
  const match = /^shelf:([^:]+):(\d+):(\d+)$/.exec(String(targetId || ''));
  if (!match) return null;
  return {
    shelfId: decodeURIComponent(match[1]),
    level: Math.max(0, Math.floor(Number(match[2]) || 0)),
    slot: Math.max(0, Math.floor(Number(match[3]) || 0)),
  };
}

export function getShelfPalletSlotWidth(shelf: Pick<Shelf, 'width'> & Partial<Pick<Shelf, 'slotColumns'>>): number {
  const slotCount = getShelfSlotColumnCount(shelf);
  const usable = Math.max(SHELF_SLOT_STEP_M, Number(shelf.width) || SHELF_SLOT_STEP_M);
  return usable / slotCount;
}

export function getShelfPalletSlotDepth(shelf: Pick<Shelf, 'depth'> & Partial<Pick<Shelf, 'slotRows'>>): number {
  const slotCount = getShelfSlotRowCount(shelf);
  const usable = Math.max(SHELF_SLOT_STEP_M, Number(shelf.depth) || SHELF_SLOT_STEP_M);
  return usable / slotCount;
}

export function getShelfLevelPalletSlotWidth(
  shelf: Pick<Shelf, 'width'> & Partial<Pick<Shelf, 'slotColumns' | 'slotColumnsByLevel'>>,
  level: number,
): number {
  const slotCount = getShelfLevelSlotColumnCount(shelf, level);
  const usable = Math.max(SHELF_SLOT_STEP_M, Number(shelf.width) || SHELF_SLOT_STEP_M);
  return usable / slotCount;
}

export function getShelfLevelPalletSlotDepth(
  shelf: Pick<Shelf, 'depth'> & Partial<Pick<Shelf, 'slotRows' | 'slotRowsByLevel'>>,
  level: number,
): number {
  const slotCount = getShelfLevelSlotRowCount(shelf, level);
  const usable = Math.max(SHELF_SLOT_STEP_M, Number(shelf.depth) || SHELF_SLOT_STEP_M);
  return usable / slotCount;
}

export function getPalletRenderSize(
  pallet: Pick<Pallet, 'sizeW' | 'sizeD' | 'sizeH'> | null | undefined,
  shelf?: Pick<Shelf, 'depth'> & Partial<Pick<Shelf, 'slotRows'>>,
  slotWidth = PALLET_SLOT_X,
  slotDepth?: number,
) {
  const shelfDepth = slotDepth ?? (shelf ? getShelfPalletSlotDepth(shelf) : PALLET_DEPTH_M);
  return {
    sizeW: clamp(Number(pallet?.sizeW) || slotWidth, MIN_PALLET_SIZE_M, MAX_PALLET_WIDTH_M),
    sizeD: clamp(Number(pallet?.sizeD) || PALLET_DEPTH_M, MIN_PALLET_SIZE_M, Math.min(MAX_PALLET_DEPTH_M, shelfDepth * 0.94)),
    sizeH: clamp(Number(pallet?.sizeH) || PALLET_H, MIN_PALLET_HEIGHT_M, MAX_PALLET_HEIGHT_M),
  };
}

export function normalizeShelfLevelHeights(shelf: Pick<Shelf, 'beamTiers' | 'levelHeight' | 'levelHeights'>): number[] {
  const tiers = clamp(Math.floor(Number(shelf.beamTiers) || 1), 1, 14);
  const fallback = clamp(Number(shelf.levelHeight) || 1.8, 0.55, 3.5);
  return Array.from({ length: tiers }, (_, index) => clamp(Number(shelf.levelHeights?.[index]) || fallback, 0.55, 3.5));
}

export function normalizeShelfLevelLoads(shelf: Pick<Shelf, 'beamTiers' | 'rackType' | 'levelLoadLimitsKg'>): number[] {
  const tiers = clamp(Math.floor(Number(shelf.beamTiers) || 1), 1, 14);
  const fallback = RACK_SPECS[shelf.rackType]?.maxLoadKg ?? RACK_SPECS.r1300.maxLoadKg;
  return Array.from({ length: tiers }, (_, index) =>
    clamp(Math.round(Number(shelf.levelLoadLimitsKg?.[index]) || fallback), 100, 10000),
  );
}

export function getShelfLevelLoadLimitKg(
  shelf: Pick<Shelf, 'beamTiers' | 'rackType' | 'levelLoadLimitsKg'>,
  level: number,
): number {
  const loads = normalizeShelfLevelLoads(shelf);
  return loads[Math.max(0, Math.min(Math.floor(level), loads.length - 1))] ?? RACK_SPECS[shelf.rackType]?.maxLoadKg ?? 1300;
}

export function getShelfLevelHeight(shelf: Pick<Shelf, 'beamTiers' | 'levelHeight' | 'levelHeights'>, level: number): number {
  const heights = normalizeShelfLevelHeights(shelf);
  return heights[Math.max(0, Math.min(Math.floor(level), heights.length - 1))] ?? clamp(Number(shelf.levelHeight) || 1.8, 0.55, 3.5);
}

export function getShelfLevelY(shelf: Pick<Shelf, 'beamTiers' | 'levelHeight' | 'levelHeights'>, level: number): number {
  const heights = normalizeShelfLevelHeights(shelf);
  const n = Math.max(0, Math.min(Math.floor(level), heights.length - 1));
  return heights.slice(0, n).reduce((sum, h) => sum + h, 0);
}

export function getShelfTotalHeight(shelf: Pick<Shelf, 'beamTiers' | 'levelHeight' | 'levelHeights'>): number {
  return normalizeShelfLevelHeights(shelf).reduce((sum, h) => sum + h, 0);
}

function normalizeStackName(value: string): string {
  return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function getRoomFloorPlan(room: WarehouseRoom | undefined, fallback: WarehouseFloorPlan = DEFAULT_FLOOR_PLAN): WarehouseFloorPlan {
  return normalizeFloorPlan(room?.floorPlan ?? fallback);
}

function getWarehouseIslandName(index: number) {
  return `Склад ${index + 1}`;
}

function getIslandCenter(
  origin: WarehouseFloorPlan,
  size: Pick<WarehouseFloorPlan, 'width' | 'depth'>,
  direction: 'top' | 'topRight' | 'right' | 'bottomRight' | 'bottom' | 'bottomLeft' | 'left' | 'topLeft',
) {
  const dx = direction.includes('Right') || direction === 'right'
    ? origin.width / 2 + size.width / 2 + WAREHOUSE_ISLAND_GAP_M
    : direction.includes('Left') || direction === 'left'
      ? -(origin.width / 2 + size.width / 2 + WAREHOUSE_ISLAND_GAP_M)
      : 0;
  const dz = direction.includes('top') || direction === 'top'
    ? origin.depth / 2 + size.depth / 2 + WAREHOUSE_ISLAND_GAP_M
    : direction.includes('bottom') || direction === 'bottom'
      ? -(origin.depth / 2 + size.depth / 2 + WAREHOUSE_ISLAND_GAP_M)
      : 0;
  return { centerX: origin.centerX + dx, centerZ: origin.centerZ + dz };
}

function getFloorZonePoints(zone: FloorZone): [number, number][] {
  if (Array.isArray(zone.points) && zone.points.length >= 3) {
    const points = zone.points
      .map((point) => [Number(point[0]), Number(point[1])] as [number, number])
      .filter(([x, z]) => Number.isFinite(x) && Number.isFinite(z));
    if (points.length >= 3) return points;
  }
  return [
    [zone.minX, zone.minZ],
    [zone.maxX, zone.minZ],
    [zone.maxX, zone.maxZ],
    [zone.minX, zone.maxZ],
  ];
}

function getFloorZoneParts(zone: FloorZone): FloorZonePart[] {
  const rawParts = Array.isArray(zone.parts) ? zone.parts : [];
  const parts = rawParts
    .map((part): FloorZonePart | null => {
      const minX = Number(part.minX);
      const maxX = Number(part.maxX);
      const minZ = Number(part.minZ);
      const maxZ = Number(part.maxZ);
      const points =
        Array.isArray(part.points) && part.points.length >= 3
          ? part.points
              .map((point) => [Number(point[0]), Number(point[1])] as [number, number])
              .filter(([x, z]) => Number.isFinite(x) && Number.isFinite(z))
          : undefined;
      if (![minX, maxX, minZ, maxZ].every((n) => Number.isFinite(n))) return null;
      return {
        minX: Math.min(minX, maxX),
        maxX: Math.max(minX, maxX),
        minZ: Math.min(minZ, maxZ),
        maxZ: Math.max(minZ, maxZ),
        points: points && points.length >= 3 ? points : undefined,
      };
    })
    .filter((part): part is FloorZonePart => Boolean(part));
  if (parts.length) return parts;
  return [{
    minX: zone.minX,
    maxX: zone.maxX,
    minZ: zone.minZ,
    maxZ: zone.maxZ,
    points: Array.isArray(zone.points) && zone.points.length >= 3 ? getFloorZonePoints(zone) : undefined,
  }];
}

function getFloorZoneBoundsFromParts(parts: FloorZonePart[]) {
  return {
    minX: Math.min(...parts.map((part) => part.minX)),
    maxX: Math.max(...parts.map((part) => part.maxX)),
    minZ: Math.min(...parts.map((part) => part.minZ)),
    maxZ: Math.max(...parts.map((part) => part.maxZ)),
  };
}

function isAxisAlignedFloorZonePart(part: FloorZonePart) {
  if (!Array.isArray(part.points) || part.points.length === 0) return true;
  const uniqueX = new Set(part.points.map(([x]) => Number(x).toFixed(6)));
  const uniqueZ = new Set(part.points.map(([, z]) => Number(z).toFixed(6)));
  return uniqueX.size <= 2 && uniqueZ.size <= 2;
}

function getNonOverlappingFloorZoneParts(parts: FloorZonePart[]): FloorZonePart[] {
  if (parts.length <= 1 || !parts.every(isAxisAlignedFloorZonePart)) return parts;
  const xs = Array.from(new Set(parts.flatMap((part) => [part.minX, part.maxX]))).sort((a, b) => a - b);
  const zs = Array.from(new Set(parts.flatMap((part) => [part.minZ, part.maxZ]))).sort((a, b) => a - b);
  const cells: FloorZonePart[] = [];
  for (let xi = 0; xi < xs.length - 1; xi += 1) {
    for (let zi = 0; zi < zs.length - 1; zi += 1) {
      const minX = xs[xi];
      const maxX = xs[xi + 1];
      const minZ = zs[zi];
      const maxZ = zs[zi + 1];
      if (maxX - minX < 0.001 || maxZ - minZ < 0.001) continue;
      const cx = (minX + maxX) / 2;
      const cz = (minZ + maxZ) / 2;
      const inside = parts.some((part) =>
        cx >= part.minX - 0.001 &&
        cx <= part.maxX + 0.001 &&
        cz >= part.minZ - 0.001 &&
        cz <= part.maxZ + 0.001,
      );
      if (inside) cells.push({ minX, maxX, minZ, maxZ });
    }
  }
  return cells.length ? cells : parts;
}

function floorZoneScopeKey(zone: FloorZone) {
  return `${zone.roomId ?? DEFAULT_ROOM.id}:${Math.max(0, Math.floor(Number(zone.floorIndex) || 0))}`;
}

function floorZonesOverlap(a: FloorZone, b: FloorZone) {
  const margin = 0.001;
  return getFloorZoneParts(a).some((partA) =>
    getFloorZoneParts(b).some((partB) =>
      partA.minX <= partB.maxX + margin &&
      partA.maxX + margin >= partB.minX &&
      partA.minZ <= partB.maxZ + margin &&
      partA.maxZ + margin >= partB.minZ,
    ),
  );
}

function mergeMatchingFloorZones(zones: FloorZone[], targetId: string): FloorZone[] {
  const target = zones.find((zone) => zone.id === targetId);
  if (!target) return zones;

  const mergeIds = new Set<string>([target.id]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const candidate of zones) {
      if (mergeIds.has(candidate.id)) continue;
      if (candidate.kind !== target.kind) continue;
      if (floorZoneScopeKey(candidate) !== floorZoneScopeKey(target)) continue;
      const touchesMergedZone = zones.some((zone) => mergeIds.has(zone.id) && floorZonesOverlap(zone, candidate));
      if (touchesMergedZone) {
        mergeIds.add(candidate.id);
        expanded = true;
      }
    }
  }

  if (mergeIds.size <= 1) return zones;

  const mergedZones = zones.filter((zone) => mergeIds.has(zone.id));
  const parts = nonOverlappingZoneParts(mergedZones.flatMap((zone) => getFloorZoneParts(zone)));
  const bounds = getFloorZoneBoundsFromParts(parts);
  const merged: FloorZone = {
    ...target,
    ...bounds,
    name: target.name || mergedZones.find((zone) => zone.name)?.name,
    oneCId: target.oneCId || mergedZones.find((zone) => zone.oneCId)?.oneCId,
    points: undefined,
    parts,
  };

  return [...zones.filter((zone) => !mergeIds.has(zone.id)), merged];
}

export function isPointInsideFloorZone(zone: FloorZone, x: number, z: number): boolean {
  if (x < zone.minX || x > zone.maxX || z < zone.minZ || z > zone.maxZ) return false;
  return getFloorZoneParts(zone).some((part) => isPointInsideFloorZonePart(part, x, z));
}

function isPointInsideFloorZonePart(part: FloorZonePart, x: number, z: number): boolean {
  if (x < part.minX || x > part.maxX || z < part.minZ || z > part.maxZ) return false;
  const points =
    Array.isArray(part.points) && part.points.length >= 3
      ? part.points
      : [
          [part.minX, part.minZ],
          [part.maxX, part.minZ],
          [part.maxX, part.maxZ],
          [part.minX, part.maxZ],
        ] as [number, number][];
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, zi] = points[i];
    const [xj, zj] = points[j];
    const onSegment =
      Math.abs((z - zi) * (xj - xi) - (x - xi) * (zj - zi)) < 1e-9 &&
      x >= Math.min(xi, xj) - 1e-9 &&
      x <= Math.max(xi, xj) + 1e-9 &&
      z >= Math.min(zi, zj) - 1e-9 &&
      z <= Math.max(zi, zj) + 1e-9;
    if (onSegment) return true;
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function isGroundPositionInsideZone(position: [number, number] | null | undefined, zone: FloorZone): boolean {
  return Boolean(position && isPointInsideFloorZone(zone, position[0], position[1]));
}

function isItemInsideFloorZone(
  item: WarehouseItem,
  zone: FloorZone,
  shelves: Shelf[],
  activeRoomId: string,
  activeFloorIndex: number,
): boolean {
  if (item.shelfId) {
    const shelf = shelves.find((s) => s.id === item.shelfId);
    return Boolean(
      shelf &&
        (shelf.roomId ?? activeRoomId) === (zone.roomId ?? activeRoomId) &&
        (shelf.floorIndex ?? activeFloorIndex) === (zone.floorIndex ?? activeFloorIndex) &&
        isPointInsideFloorZone(zone, shelf.position[0], shelf.position[2]),
    );
  }

  if (item.groundPosition) {
    return (
      (item.roomId ?? activeRoomId) === (zone.roomId ?? activeRoomId) &&
      (item.floorIndex ?? activeFloorIndex) === (zone.floorIndex ?? activeFloorIndex) &&
      isGroundPositionInsideZone(item.groundPosition, zone)
    );
  }

  return false;
}

function isItemOnFloorInsideZone(
  item: WarehouseItem,
  zone: FloorZone,
  activeRoomId: string,
  activeFloorIndex: number,
): boolean {
  return Boolean(
    !item.palletId &&
      !item.boxId &&
      !item.shelfId &&
      item.groundPosition &&
      (item.roomId ?? activeRoomId) === (zone.roomId ?? activeRoomId) &&
      (item.floorIndex ?? activeFloorIndex) === (zone.floorIndex ?? activeFloorIndex) &&
      isGroundPositionInsideZone(item.groundPosition, zone),
  );
}

function countFloorZoneOccupants(
  zone: FloorZone,
  items: WarehouseItem[],
  boxes: Box[],
  pallets: Pallet[],
  exclude?: { itemId?: string; palletId?: string },
): number {
  const zoneItems = items.filter(
    (item) =>
      item.id !== exclude?.itemId &&
      !item.palletId &&
      !item.boxId &&
      !item.shelfId &&
      isGroundPositionInsideZone(item.groundPosition, zone),
  );
  const zoneBoxes = boxes.filter((box) => !box.parentPalletId && !box.shelfId && isGroundPositionInsideZone(box.groundPosition, zone));
  const zonePallets = pallets.filter(
    (pallet) => pallet.id !== exclude?.palletId && !pallet.shelfId && isGroundPositionInsideZone(pallet.groundPosition, zone),
  );
  return zoneItems.length + zoneBoxes.length + zonePallets.length;
}

function nextFloorPositionInZone(
  zone: FloorZone,
  occupiedCount: number,
): [number, number] {
  const gridSize = Math.max(4, Math.ceil(Math.sqrt(occupiedCount + 1)) + 4);
  const cellW = (zone.maxX - zone.minX) / Math.max(1, gridSize + 1);
  const cellD = (zone.maxZ - zone.minZ) / Math.max(1, gridSize + 1);
  const maxAttempts = gridSize * gridSize;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const index = (occupiedCount + attempt) % maxAttempts;
    const col = index % gridSize;
    const row = Math.floor(index / gridSize);
    const x = Math.min(zone.maxX - 0.15, zone.minX + cellW * (col + 1));
    const z = Math.min(zone.maxZ - 0.15, zone.minZ + cellD * (row + 1));
    if (isPointInsideFloorZone(zone, x, z)) return [x, z];
  }
  const points = getFloorZonePoints(zone);
  return [
    points.reduce((sum, point) => sum + point[0], 0) / points.length,
    points.reduce((sum, point) => sum + point[1], 0) / points.length,
  ];
}

export function getGridLayout(count: number): [cols: number, rows: number] {
  if (count <= 0) return [0, 0];
  if (count === 1) return [1, 1];
  if (count === 2) return [2, 1];
  if (count <= 4) return [2, 2];
  if (count <= 6) return [3, 2];
  if (count <= 9) return [3, 3];
  return [4, 3];
}

export const GRID_PAD = 0.02;

export function getItemGridPos(
  index: number,
  totalInLayer: number,
  palletWidth = PALLET_SLOT_X,
  palletDepth = PALLET_DEPTH_M,
) {
  const [cols, rows] = getGridLayout(totalInLayer);
  if (cols === 0) return { x: 0, z: 0, w: 0, d: 0 };

  const cellW = (palletWidth - GRID_PAD * (cols + 1)) / cols;
  const cellD = (palletDepth - GRID_PAD * (rows + 1)) / rows;

  const col = index % cols;
  const row = Math.floor(index / cols);

  const x = -palletWidth / 2 + GRID_PAD + col * (cellW + GRID_PAD) + cellW / 2;
  const z = -palletDepth / 2 + GRID_PAD + row * (cellD + GRID_PAD) + cellD / 2;

  return { x, z, w: cellW, d: cellD };
}

export const MIN_ITEM_DIM_M = 0.005;
const MAX_ITEM_H_M = 2.2;
const SHELF_BEAM_H_M = 0.06;
const PALLET_BEAM_GAP_M = 0.004;
const ITEM_LAYER_GAP_M = 0.005;

export function clampItemDims(p: { sizeW: number; sizeD: number; sizeH: number }): {
  sizeW: number;
  sizeD: number;
  sizeH: number;
} {
  const maxW = Math.max(MIN_ITEM_DIM_M, PALLET_SLOT_X - GRID_PAD);
  const maxD = Math.max(MIN_ITEM_DIM_M, PALLET_DEPTH_M - GRID_PAD);
  return {
    sizeW: clamp(p.sizeW, MIN_ITEM_DIM_M, maxW),
    sizeD: clamp(p.sizeD, MIN_ITEM_DIM_M, maxD),
    sizeH: clamp(p.sizeH, MIN_ITEM_DIM_M, MAX_ITEM_H_M),
  };
}

function getDefaultCoilDims(): { sizeW: number; sizeD: number; sizeH: number } {
  return clampCoilDims({
    sizeW: DEFAULT_COIL_OUTER_DIAMETER_M,
    sizeD: DEFAULT_COIL_LENGTH_M,
    sizeH: DEFAULT_COIL_OUTER_DIAMETER_M,
  });
}

function clampCoilDims(p: { sizeW: number; sizeD: number; sizeH: number }): {
  sizeW: number;
  sizeD: number;
  sizeH: number;
} {
  return {
    sizeW: clamp(p.sizeW, 0.25, 4),
    sizeD: clamp(p.sizeD, 0.2, 5),
    sizeH: clamp(p.sizeH, 0.25, 4),
  };
}

function getStorageZoneAtPosition(
  zones: FloorZone[],
  position: [number, number],
): FloorZone | null {
  const [x, z] = position;
  return (
    zones.find(
      (zone) =>
        isStorageFloorZone(zone.kind) &&
        isPointInsideFloorZone(zone, x, z),
    ) ?? null
  );
}

export function getActiveStorageZoneAtPosition(
  { floorZones, activeRoomId, activeFloorIndex }: Pick<WarehouseState, 'floorZones' | 'activeRoomId' | 'activeFloorIndex'>,
  position: [number, number],
) {
  return getStorageZoneAtPosition(
    floorZones.filter((zone) =>
      (zone.roomId ?? activeRoomId) === activeRoomId && (zone.floorIndex ?? 0) === activeFloorIndex),
    position,
  );
}

function getNextCoilStackSlot(existing: WarehouseItem[]): { layer: number; position: number } {
  const rowCounts = new Map<number, number>();
  existing.forEach((item) => {
    rowCounts.set(item.layer, Math.max(rowCounts.get(item.layer) ?? 0, item.position + 1));
  });

  for (let layer = 1; layer < MAX_LAYERS_PER_PALLET; layer++) {
    const below = rowCounts.get(layer - 1) ?? 0;
    if (below < 2) break;
    const current = rowCounts.get(layer) ?? 0;
    const capacity = below - 1;
    if (current < capacity) return { layer, position: current };
  }

  return { layer: 0, position: rowCounts.get(0) ?? 0 };
}

function layoutCoilStack(items: WarehouseItem[], stackId: string): WarehouseItem[] {
  const stackItems = items
    .filter((item) => item.kind === 'coil' && item.coilStackId === stackId)
    .sort((a, b) => a.layer - b.layer || a.position - b.position || a.id.localeCompare(b.id));
  if (stackItems.length === 0) return items;

  const bottom = stackItems.filter((item) => item.layer === 0 && item.groundPosition);
  const anchor: [number, number] =
    bottom.length > 0
      ? [
          bottom.reduce((sum, item) => sum + (item.groundPosition?.[0] ?? 0), 0) / bottom.length,
          bottom.reduce((sum, item) => sum + (item.groundPosition?.[1] ?? 0), 0) / bottom.length,
        ]
      : stackItems[0].groundPosition ?? [0, 0];
  const maxDiameter = Math.max(
    DEFAULT_COIL_OUTER_DIAMETER_M,
    ...stackItems.map((item) => Math.max(item.sizeW, item.sizeH)),
  );
  const spacing = maxDiameter * 0.94;
  const countsByLayer = new Map<number, number>();
  stackItems.forEach((item) => {
    countsByLayer.set(item.layer, (countsByLayer.get(item.layer) ?? 0) + 1);
  });

  const bottomCount = countsByLayer.get(0) ?? 1;
  const offsets = new Map<string, [number, number]>();
  stackItems.forEach((item) => {
    const xOffset = (item.position - (bottomCount - 1) / 2 + item.layer * 0.5) * spacing;
    offsets.set(item.id, [anchor[0] + xOffset, anchor[1]]);
  });

  return items.map((item) => {
    const pos = offsets.get(item.id);
    return pos ? { ...item, groundPosition: pos } : item;
  });
}

function canFitItemUnderUpperBeam(
  pallet: Pallet,
  shelf: Shelf,
  existing: WarehouseItem[],
  slot: { layer: number; position: number },
  newItemHeight: number,
): boolean {
  const above = activeTiers(shelf).find(i => i > pallet.shelfLevel);
  if (above === undefined) return true;

  const byLayer = new Map<number, number>();
  existing.forEach((i) => {
    byLayer.set(i.layer, Math.max(byLayer.get(i.layer) ?? 0, i.sizeH));
  });
  byLayer.set(slot.layer, Math.max(byLayer.get(slot.layer) ?? 0, newItemHeight));

  const sortedLayers = Array.from(byLayer.keys()).sort((a, b) => a - b);
  const stackedItemsHeight = sortedLayers.reduce((sum, layer, idx) => {
    const h = byLayer.get(layer) ?? 0;
    return sum + h + (idx < sortedLayers.length - 1 ? ITEM_LAYER_GAP_M : 0);
  }, 0);

  const palletHeight = getPalletRenderSize(
    pallet,
    shelf,
    getShelfLevelPalletSlotWidth(shelf, pallet.shelfLevel),
    getShelfLevelPalletSlotDepth(shelf, pallet.shelfLevel),
  ).sizeH;
  const maxAllowedHeight = getShelfLevelY(shelf, above) - getShelfLevelY(shelf, pallet.shelfLevel) - SHELF_BEAM_H_M - PALLET_BEAM_GAP_M - palletHeight;
  return stackedItemsHeight <= maxAllowedHeight + 1e-6;
}

/** Стартовый пресет: ячейка как при 4 коробках на слое */
export function getDefaultPendingItemDims(): { sizeW: number; sizeD: number; sizeH: number } {
  const { w, d } = getItemGridPos(0, 4, PALLET_SLOT_X, PALLET_DEPTH_M);
  return clampItemDims({ sizeW: w, sizeD: d, sizeH: ITEM_H });
}

/**
 * Проекция центра товара на пол (x, z в мировых координатах) — для маршрута на карте.
 * Дублирует раскладку из ShelfMesh.
 */
export function getItemWorldXZ(
  item: WarehouseItem,
  shelves: Shelf[],
  pallets: Pallet[],
  items: WarehouseItem[],
): [number, number] | null {
  if (!item.palletId && !item.boxId && item.groundPosition) return item.groundPosition;

  if (!item.palletId && !item.boxId && item.shelfId) {
    const shelf = shelves.find((s) => s.id === item.shelfId);
    if (!shelf) return null;
    const itemLevel = item.shelfLevel ?? 0;
    const localX = getShelfLevelPalletSlotX(shelf, itemLevel, item.shelfSlot ?? 0);
    const localZ = getShelfLevelPalletSlotZ(shelf, itemLevel, item.shelfSlot ?? 0);
    const c = Math.cos(shelf.rotation);
    const s = Math.sin(shelf.rotation);
    return [
      shelf.position[0] + localX * c + localZ * s,
      shelf.position[2] - localX * s + localZ * c,
    ];
  }

  const pallet = pallets.find((p) => p.id === item.palletId);
  if (pallet && !pallet.shelfId && pallet.groundPosition) return pallet.groundPosition;
  const shelf = pallet ? shelves.find((s) => s.id === pallet.shelfId) : undefined;
  if (!pallet || !shelf) return null;

  const level = pallet.shelfLevel;

  const levelPallets = pallets
    .filter((p) => p.shelfId === shelf.id && p.shelfLevel === level)
    .sort((a, b) => a.position - b.position);
  const idx = levelPallets.findIndex((p) => p.id === pallet.id);
  if (idx < 0) return null;

  const px = getShelfLevelPalletSlotX(shelf, level, pallet.position);
  const pz = getShelfLevelPalletSlotZ(shelf, level, pallet.position);

  const palletItems = items.filter((i) => i.palletId === pallet.id);
  const sortedLayers = [...new Set(palletItems.map((i) => i.layer))].sort((a, b) => a - b);
  const layerBottomY = new Map<number, number>();
  const palletSize = getPalletRenderSize(
    pallet,
    shelf,
    getShelfLevelPalletSlotWidth(shelf, level),
    getShelfLevelPalletSlotDepth(shelf, level),
  );
  let deckTop = palletSize.sizeH;
  for (const L of sortedLayers) {
    layerBottomY.set(L, deckTop);
    const heights = palletItems.filter((i) => i.layer === L).map((i) => i.sizeH);
    const maxH = heights.length > 0 ? Math.max(...heights) : MIN_ITEM_DIM_M;
    deckTop += maxH + 0.005;
  }
  const layerItems = palletItems.filter((i) => i.layer === item.layer).sort((a, b) => a.position - b.position);
  const gi = layerItems.findIndex((it) => it.id === item.id);
  if (gi < 0) return null;
  const { x: lx, z: lz } = getItemGridPos(gi, layerItems.length, palletSize.sizeW, palletSize.sizeD);

  const localX = px + lx;
  const localZ = pz + lz;

  const c = Math.cos(shelf.rotation);
  const s = Math.sin(shelf.rotation);
  const rotX = localX * c + localZ * s;
  const rotZ = -localX * s + localZ * c;

  return [shelf.position[0] + rotX, shelf.position[2] + rotZ];
}

export function getBoxWorldXZ(box: Box, shelves: Shelf[], pallets: Pallet[]): [number, number] | null {
  const parentPallet = box.parentPalletId ? pallets.find((p) => p.id === box.parentPalletId) : undefined;
  if (parentPallet && !parentPallet.shelfId) return parentPallet.groundPosition ?? null;
  if (!parentPallet && !box.shelfId && box.groundPosition) return box.groundPosition;
  const shelf = shelves.find((s) => s.id === (parentPallet?.shelfId ?? box.shelfId));
  if (!shelf) return null;
  const level = parentPallet ? parentPallet.shelfLevel : box.shelfLevel;
  const localX = parentPallet
    ? getShelfLevelPalletSlotX(shelf, level, parentPallet.position)
    : getShelfLevelPalletSlotX(shelf, level, box.position);
  const localZ = parentPallet
    ? getShelfLevelPalletSlotZ(shelf, level, parentPallet.position)
    : getShelfLevelPalletSlotZ(shelf, level, box.position);
  const c = Math.cos(shelf.rotation);
  const s = Math.sin(shelf.rotation);
  const rotX = localX * c + localZ * s;
  const rotZ = -localX * s + localZ * c;

  return [shelf.position[0] + rotX, shelf.position[2] + rotZ];
}

export const useWarehouseStore = create<WarehouseState>((set, get) => ({
  copyPreview: null,
  moveBoxToFloor: (boxId, position) => {
    const state = get();
    const box = state.boxes.find(row => row.id === boxId);
    const pallet = state.pallets.find(row => row.id === box?.parentPalletId);
    if (!box || !pallet || !position.every(Number.isFinite)) return false;
    const shelf = state.shelves.find(row => row.id === pallet.shelfId);
    const scope = {
      roomId: shelf?.roomId ?? pallet.roomId ?? box.roomId ?? state.activeRoomId,
      floorIndex: shelf?.floorIndex ?? pallet.floorIndex ?? box.floorIndex ?? 0,
    };
    if (scope.roomId !== state.activeRoomId || scope.floorIndex !== state.activeFloorIndex) return false;
    const floor = state.floorPlan;
    const rotation = (shelf?.rotation ?? 0) + (pallet.rotation ?? 0) + (box.rotation ?? 0);
    const c = Math.abs(Math.cos(rotation)), s = Math.abs(Math.sin(rotation));
    const halfWidth = (box.sizeW*c + box.sizeD*s)/2;
    const halfDepth = (box.sizeW*s + box.sizeD*c)/2;
    if (Math.abs(position[0]-floor.centerX)+halfWidth > floor.width/2 ||
        Math.abs(position[1]-floor.centerZ)+halfDepth > floor.depth/2 ||
        floorPlacementBlocked(state,box.id,position,box.sizeW,box.sizeD,rotation,scope)) return false;
    pushWarehouseUndoSnapshot(state);
    set({
      boxes: state.boxes.map(row => row.id === box.id ? {...row,...scope,rotation,groundPosition:position,
        parentPalletId:null,shelfId:null,shelfLevel:0,position:0} : row),
      items: state.items.map(item => item.boxId === box.id ? {...item,...scope,palletId:null,shelfId:null,
        shelfLevel:0,shelfSlot:0,groundPosition:null,floorZoneId:null} : item),
    });
    return true;
  },
  moveBoxToPallet: (boxId, palletId, saveUndo = true) => {
    const state = get();
    const placement = planBoxMoveToPallet(state, boxId, palletId);
    if (!placement) return false;
    if (saveUndo) pushWarehouseUndoSnapshot(state);
    set({
      boxes: state.boxes.map(box => box.id === boxId ? { ...box, ...placement } : box),
      items: state.items.map(item => item.boxId === boxId ? {
        ...item, roomId: placement.roomId, floorIndex: placement.floorIndex, shelfId: null,
        shelfLevel: 0, shelfSlot: 0, palletId: null, groundPosition: null, floorZoneId: null,
      } : item),
    });
    return true;
  },
  startCopyPreview: request => {
    const state = get();
    if (state.objectRotationDragging) return false;
    const copyPreview = planWarehouseCopies(state, request);
    if (!copyPreview) return false;
    set({ copyPreview, selectedTool: 'select', mobileInfoPanelOpen: false });
    return true;
  },
  cancelCopyPreview: () => set({ copyPreview: null }),
  moveCopyGhost: (index, position) => {
    const state = get();
    const preview = state.copyPreview;
    if (!preview || preview.destinations[index]?.kind !== 'floor') return false;
    const floorPositions = preview.destinations.flatMap((slot, i) =>
      slot.kind === 'floor' ? [i === index ? position : slot.center] : []);
    const updated = planWarehouseCopies(state, {...preview.request, floorPositions});
    if (!updated || floorPositions.some((point, i) => {
      const slot = updated.destinations[i];
      return slot?.kind !== 'floor' || slot.center[0] !== point[0] || slot.center[1] !== point[1];
    })) return false;
    set({copyPreview:updated});
    return true;
  },
  confirmCopyPreview: () => {
    const state = get();
    const preview = state.copyPreview;
    if (!preview || state.objectRotationDragging) return 'stale';
    const updated = planWarehouseCopies(state, preview.request);
    if (!updated || JSON.stringify(updated) !== JSON.stringify(preview)) {
      set({ copyPreview: updated });
      return 'stale';
    }
    if (preview.destinations.length !== preview.request.count) return 'capacity';
    const copies = materializeWarehouseCopies(preview, copyIdGenerator(state));
    numberCopiedBoxes(copies.boxes, state.boxes);
    pushWarehouseUndoSnapshot(state);
    set({
      shelves: [...state.shelves, ...copies.shelves],
      pallets: [...state.pallets, ...copies.pallets],
      boxes: [...state.boxes, ...copies.boxes],
      items: [...state.items, ...copies.items],
      copyPreview: null,
    });
    return 'placed';
  },
  shelves: [],
  pallets: [],
  boxes: [],
  items: [],
  layerAddTargetByPallet: {},
  selectedTool: 'select',
  objectRotationDragging: false,
  setObjectRotationDragging: (dragging) => set({ objectRotationDragging: dragging }),
  selectedShelfId: null,
  selectedItemId: null,
  selectedObjectType: null,
  itemInfoOpen: false,
  highlightedItemId: null,
  highlightedObjectType: null,
  mobileInfoPanelOpen: false,
  addItemTargetPalletId: null,
  pendingItemDims: getDefaultPendingItemDims(),
  userLocationPickMode: false,
  navigationUserPosition: null,
  navigationTargetPosition: null,
  floorZones: [],
  floorPlan: DEFAULT_FLOOR_PLAN,
  rooms: [DEFAULT_ROOM],
  activeRoomId: DEFAULT_ROOM.id,
  activeFloorIndex: 0,
  sceneObjects: [],
  warehouse2DPlans: {},
  selectedSceneObjectKind: 'wall',
  selectedZoneKind: 'free',
  zoneDrawFirstCorner: null,
  zoneDrawCurrentPoint: null,
  gpsHome: null,
  gpsCurrent: null,

  setMobileInfoPanelOpen: (open) => set({ mobileInfoPanelOpen: open }),

  setGpsHome: (lat, lng) =>
    set({ gpsHome: lat !== null && lng !== null ? [lat, lng] : null }),

  setGpsCurrent: (lat, lng, accuracy) =>
    set({ gpsCurrent: { lat, lng, accuracy } }),

  openAddItemDialog: (palletId) => {
    set({ addItemTargetPalletId: palletId, selectedItemId: null, selectedObjectType: null, itemInfoOpen: false });
  },

  closeAddItemDialog: () => set({ addItemTargetPalletId: null }),

  setPendingItemDims: (dims) =>
    set((state) => ({
      pendingItemDims: clampItemDims({ ...state.pendingItemDims, ...dims }),
    })),

  fitPendingDimsToLayerFootprint: (boxesOnLayer) =>
    set((state) => {
      const n = clamp(Math.floor(boxesOnLayer), 1, MAX_ITEMS_PER_LAYER);
      const { w, d } = getItemGridPos(0, n, PALLET_SLOT_X, PALLET_DEPTH_M);
      return {
        pendingItemDims: clampItemDims({
          ...state.pendingItemDims,
          sizeW: w,
          sizeD: d,
        }),
      };
    }),

  applyPendingItemTemplateFromItem: (itemId) =>
    set((state) => {
      const it = state.items.find((i) => i.id === itemId);
      if (!it) return state;
      return {
        pendingItemDims: clampItemDims({
          sizeW: it.sizeW,
          sizeD: it.sizeD,
          sizeH: it.sizeH,
        }),
      };
    }),

  resetPendingItemDims: () => set({ pendingItemDims: getDefaultPendingItemDims() }),

  setSelectedSceneObjectKind: (kind) => set({ selectedSceneObjectKind: kind }),

  saveWarehouse2DPlan: (plan) =>
    set((state) => {
      const roomId = plan.roomId || state.activeRoomId || DEFAULT_ROOM.id;
      const floorIndex = Math.max(0, Math.floor(Number(plan.floorIndex) || 0));
      const uwbSurvey = surveyForPlanEdit(state.warehouse2DPlans, plan, roomId, floorIndex);
      const safePlan: Warehouse2DPlan = {
        roomId,
        floorIndex,
        ...(uwbSurvey && { uwbSurvey }),
        width: clamp(Number(plan.width) || DEFAULT_FLOOR_PLAN.width, MIN_FLOOR_SIZE_M, MAX_FLOOR_SIZE_M),
        depth: clamp(Number(plan.depth) || DEFAULT_FLOOR_PLAN.depth, MIN_FLOOR_SIZE_M, MAX_FLOOR_SIZE_M),
        elements: Array.isArray(plan.elements)
          ? plan.elements
              .filter((element) => element && typeof element.id === 'string' && WAREHOUSE_2D_PLAN_ELEMENT_KINDS.includes(element.kind))
              .map((element) => ({
                id: element.id,
                kind: element.kind,
                label: String(element.label || 'Объект').slice(0, 80),
                x: Number(element.x) || 0,
                z: Number(element.z) || 0,
                width: Math.max(0.1, Number(element.width) || 1),
                depth: Math.max(0.03, Number(element.depth) || 1),
                rotation: Number(element.rotation) || 0,
                zoneKind: element.zoneKind && isFloorZoneKind(element.zoneKind) ? element.zoneKind : undefined,
                sceneObjectKind: element.sceneObjectKind && SCENE_OBJECT_KINDS.includes(element.sceneObjectKind) ? element.sceneObjectKind : undefined,
                wallGroupId: typeof element.wallGroupId === 'string' ? element.wallGroupId : undefined,
                height: Number.isFinite(element.height) ? clamp(element.height, 0.1, 30) : undefined,
                sillHeight: Number.isFinite(element.sillHeight) ? Math.max(0, element.sillHeight) : undefined,
                hostWallId: typeof element.hostWallId === 'string' ? element.hostWallId : undefined,
                wallOffset: Number.isFinite(element.wallOffset) ? element.wallOffset : undefined,
                flipped: Boolean(element.flipped),
                attachmentSide: element.attachmentSide === -1 || element.attachmentSide === 1 ? element.attachmentSide : undefined,
              }))
          : [],
        updatedAt: new Date().toISOString(),
      };
      return {
        warehouse2DPlans: {
          ...state.warehouse2DPlans,
          [`${roomId}:${floorIndex}`]: safePlan,
        },
      };
    }),

  promoteLegacyWallsTo2DPlan: (roomId, floorIndex) => {
    let promoted: Warehouse2DPlan | null = null;
    set((state) => {
      const legacy = state.sceneObjects.filter(row =>
        row.kind === 'wall' && row.roomId === roomId && row.floorIndex === floorIndex && !row.id.startsWith('plan2d:'));
      if (!legacy.length) return state;
      const key = `${roomId}:${floorIndex}`;
      const room = state.rooms.find(row => row.id === roomId) ?? DEFAULT_ROOM;
      const floor = getRoomFloorPlan(room, state.floorPlan);
      const previous = state.warehouse2DPlans[key] ?? {
        roomId, floorIndex, width: floor.width, depth: floor.depth, elements: [], updatedAt: new Date().toISOString(),
      };
      const elements = [...previous.elements];
      const ids = new Set(elements.map(row => row.id));
      const nextSceneObjects = state.sceneObjects.filter(row => !legacy.includes(row));
      for (const object of legacy) {
        const size = normalizeSceneObjectSize('wall', object);
        const elementId = ids.has(object.id) ? `legacy_${object.id}` : object.id;
        ids.add(elementId);
        const wall: Warehouse2DPlanElement = {
          id: elementId, kind: 'wall', label: object.name || 'Стена',
          x: object.position[0], z: object.position[2],
          width: size.sizeW * Math.max(0.1, object.scale?.[0] ?? 1),
          depth: size.sizeD * Math.max(0.1, object.scale?.[2] ?? 1),
          height: size.sizeH * Math.max(0.1, object.scale?.[1] ?? 1),
          rotation: -object.rotation,
        };
        elements.push(wall);
        nextSceneObjects.push({ ...object, id: `plan2d:${key}:${elementId}:0`,
          sizeW: wall.width, sizeD: wall.depth, sizeH: wall.height, scale: [1, 1, 1] });
      }
      promoted = { ...previous, elements, updatedAt: new Date().toISOString() };
      return {
        warehouse2DPlans: { ...state.warehouse2DPlans, [key]: promoted },
        sceneObjects: nextSceneObjects,
      };
    });
    return promoted;
  },

  convertWarehouse2DPlanTo3D: (plan, options) => {
    if (!plan || !Array.isArray(plan.elements)) return null;
    const roomId = plan.roomId || get().activeRoomId || DEFAULT_ROOM.id;
    let result: { created: number; roomId: string } | null = null;
    set((state) => {
      const room = state.rooms.find((candidate) => candidate.id === roomId) ?? state.rooms[0] ?? DEFAULT_ROOM;
      const floorIndex = clamp(Math.max(0, Math.floor(Number(plan.floorIndex) || 0)), 0, Math.max(0, room.floors - 1));
      const { uwbSurvey: _survey, ...drawing } = plan;
      const uwbSurvey = surveyForPlanEdit(state.warehouse2DPlans, plan, room.id, floorIndex);
      const floorPlan = getPlanFootprintFloorPlan(plan, getRoomFloorPlan(room, state.floorPlan));
      const scoped = { roomId: room.id, floorIndex };
      const baseY = floorIndex * 3.2;
      let shelfNumber = state.shelves.length;
      let palletNumber = state.pallets.length;
      let boxNumber = getNextBoxNumber(state.boxes) - 1;
      let itemNumber = state.items.length;
      let zoneNumber = state.floorZones.length;
      const nextShelves: Shelf[] = [...state.shelves];
      const nextPallets: Pallet[] = [...state.pallets];
      const nextBoxes: Box[] = [...state.boxes];
      const nextItems: WarehouseItem[] = [...state.items];
      const nextZones: FloorZone[] = [...state.floorZones];
      const planObjectPrefix = `plan2d:${room.id}:${floorIndex}:`;
      // Rebuild only objects produced by this plan, retaining manually placed objects.
      const nextSceneObjects: WarehouseSceneObject[] = state.sceneObjects.filter(o => !o.id.startsWith(planObjectPrefix));
      let created = 0;
      nextSceneObjects.push({
        id: `${planObjectPrefix}floor`,
        kind: 'floor',
        name: 'Пол 2D-плана',
        oneCId: '',
        sizeW: floorPlan.width,
        sizeD: floorPlan.depth,
        sizeH: 0.04,
        ...scoped,
        position: [floorPlan.centerX, baseY, floorPlan.centerZ],
        rotation: 0,
        scale: [1, 1, 1],
      });
      created += 1;

      for (const element of plan.elements) {
        const x = Number(element.x);
        const z = Number(element.z);
        if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
        const width = Math.max(0.1, Number(element.width) || 1);
        const depth = Math.max(0.03, Number(element.depth) || 1);
        const rotation = Number(element.rotation) || 0;

        const addPlanSolid = (suffix: string, px: number, pz: number, w: number, d: number, h: number, bottom = 0, angle = rotation) => {
          nextSceneObjects.push({ id: `${planObjectPrefix}${element.id}:${suffix}`, kind: 'wall', name: element.label,
            sizeW: w, sizeD: d, sizeH: h, ...scoped, position: [px, baseY + bottom, pz], rotation: -angle, scale: [1, 1, 1] });
          created++;
        };
        if (element.kind === 'wall') {
          const [start] = planWallEndpoints(element);
          wallSolids(element, plan.elements).forEach((part, index) => addPlanSolid(String(index), start[0] + Math.cos(rotation) * part.offset,
            start[1] + Math.sin(rotation) * part.offset, part.width, depth, part.height, part.bottom));
          continue;
        }
        if (element.kind === 'window' || element.kind === 'door' || element.kind === 'technicalExit') {
          const h = element.height ?? (element.kind === 'window' ? 1.5 : element.kind === 'technicalExit' ? 3.2 : 2.1), sill = element.sillHeight ?? 0;
          const at = (offset: number) => [x + Math.cos(rotation) * offset, z + Math.sin(rotation) * offset] as const;
          for (const side of [-1, 1]) {
            const [px, pz] = at(side * (width / 2 - 0.025)); addPlanSolid(`frame-${side}`, px, pz, 0.05, depth, h, sill);
          }
          addPlanSolid('frame-top', x, z, width, depth, 0.05, sill + h - 0.05);
          if (element.kind === 'window') {
            addPlanSolid('frame-bottom', x, z, width, depth, 0.05, sill);
            addPlanSolid('mullion', x, z, 0.035, depth * 0.6, h, sill);
          } else if (element.kind === 'door') {
            const angle = rotation + (element.flipped ? Math.PI / 2 : -Math.PI / 2);
            const [hingeX, hingeZ] = at(-width / 2);
            addPlanSolid('door-leaf', hingeX + Math.cos(angle) * width / 2, hingeZ + Math.sin(angle) * width / 2, width, 0.04, h - 0.05, 0, angle);
          } else {
            addPlanSolid('gate-panel', x, z, Math.max(0.1, width - 0.12), 0.04, h - 0.12);
          }
          continue;
        }
        if (element.kind === 'opening' || element.kind === 'floorOpening') continue;
        if (element.kind === 'column' || element.kind === 'beam' || element.kind === 'balcony') {
          const h = element.height ?? (element.kind === 'column' ? 2.7 : 0.2);
          addPlanSolid('body', x, z, width, depth, h, element.kind === 'beam' ? Math.max(0, 2.7 - h) : 0);
          if (element.kind === 'balcony') {
            const normalX = -Math.sin(rotation), normalZ = Math.cos(rotation);
            addPlanSolid('railing', x + normalX * depth / 2, z + normalZ * depth / 2, width, 0.06, 1, h);
          }
          continue;
        }
        if (element.kind === 'stairs') {
          const h = element.height ?? 2.7;
          for (let i = 0; i < 12; i++) {
            const local = -depth / 2 + (i + 0.5) * depth / 12;
            addPlanSolid(`step-${i}`, x - Math.sin(rotation) * local, z + Math.cos(rotation) * local, width, depth / 12, h * (i + 1) / 12);
          }
          continue;
        }

        if (element.kind === 'shelf') {
          shelfNumber += 1;
          nextShelves.push({
            id: genId(),
            name: `Стеллаж ${shelfNumber}`,
            ...scoped,
            position: [x, baseY, z],
            rotation,
            beamTiers: 4,
            levelHeight: 1.8,
            levelHeights: [1.8, 1.8, 1.8, 1.8],
            rackType: 'r1300',
            levelLoadLimitsKg: [1300, 1300, 1300, 1300],
            width: clamp(width, MIN_SHELF_LENGTH_M, MAX_SHELF_LENGTH_M),
            depth: clamp(depth, MIN_SHELF_DEPTH_M, MAX_SHELF_DEPTH_M),
          });
          created += 1;
          continue;
        }

        if (element.kind === 'zone') {
          const cos = Math.cos(rotation);
          const sin = Math.sin(rotation);
          const corners = [
            [-width / 2, -depth / 2],
            [width / 2, -depth / 2],
            [width / 2, depth / 2],
            [-width / 2, depth / 2],
          ] as const;
          const points = corners.map(([localX, localZ]) => [
            x + localX * cos + localZ * sin,
            z - localX * sin + localZ * cos,
          ] as [number, number]);
          const xs = points.map(([pointX]) => pointX);
          const zs = points.map(([, pointZ]) => pointZ);
          zoneNumber += 1;
          nextZones.push({
            id: genId(),
            name: element.label || `${FLOOR_ZONE_LABELS[element.zoneKind || 'storage']} ${zoneNumber}`,
            kind: element.zoneKind || 'storage',
            ...scoped,
            minX: Math.min(...xs),
            maxX: Math.max(...xs),
            minZ: Math.min(...zs),
            maxZ: Math.max(...zs),
            points,
          });
          created += 1;
          continue;
        }

        if (element.kind === 'pallet') {
          palletNumber += 1;
          nextPallets.push({
            id: genId(),
            name: `Палета ${palletNumber}`,
            ...scoped,
            shelfId: null,
            shelfLevel: 0,
            position: 0,
            groundPosition: [x, z],
            floorZoneId: null,
            condition: 'normal',
            sizeW: width,
            sizeD: depth,
            sizeH: PALLET_H,
            deckCount: DEFAULT_PALLET_DECK_COUNT,
            weightKg: 10,
            rotation,
          });
          created += 1;
          continue;
        }

        if (element.kind === 'box') {
          boxNumber += 1;
          nextBoxes.push({
            id: genId(),
            name: `Коробка ${boxNumber}`,
            ...scoped,
            shelfId: null,
            shelfLevel: 0,
            position: 0,
            groundPosition: [x, z],
            sizeW: Math.max(MIN_ITEM_DIM_M, width),
            sizeD: Math.max(MIN_ITEM_DIM_M, depth),
            sizeH: 0.4,
            color: '#d97706',
            condition: 'normal',
            rotation,
            parentPalletId: null,
          });
          created += 1;
          continue;
        }

        if (element.kind === 'item' || element.kind === 'coil') {
          itemNumber += 1;
          const isCoil = element.kind === 'coil';
          const dims = isCoil ? getDefaultCoilDims() : clampItemDims({ sizeW: width, sizeD: depth, sizeH: ITEM_H });
          const id = genId();
          nextItems.push({
            id,
            name: isCoil ? `Бублик ${itemNumber}` : `Товар ${itemNumber}`,
            ...scoped,
            description: isCoil ? 'Бублик из 2D-плана' : 'Товар из 2D-плана',
            color: isCoil ? '#64748b' : ITEM_COLORS[itemNumber % ITEM_COLORS.length],
            kind: isCoil ? 'coil' : 'product',
            coilStackId: isCoil ? id : null,
            sizeW: dims.sizeW,
            sizeD: dims.sizeD,
            sizeH: dims.sizeH,
            weightKg: 0,
            palletId: null,
            boxId: null,
            shelfId: null,
            shelfLevel: 0,
            shelfSlot: 0,
            groundPosition: [x, z],
            floorZoneId: null,
            layer: 0,
            position: 0,
            rotation,
            quantity: 1,
            createdAt: new Date().toISOString(),
          });
          created += 1;
          continue;
        }

        const sceneObjectKind = element.sceneObjectKind || 'wall';
        nextSceneObjects.push({
          id: genId(),
          kind: sceneObjectKind,
          name: element.label || SCENE_OBJECT_LABELS[sceneObjectKind],
          oneCId: '',
          ...normalizeSceneObjectSize(sceneObjectKind, {
            sizeW: width,
            sizeD: depth,
            sizeH: getDefaultSceneObjectSize(sceneObjectKind).sizeH,
          }),
          ...scoped,
          position: [x, baseY, z],
          rotation,
          scale: [1, 1, 1],
        });
        created += 1;
      }

      if (options?.recordUndo !== false) pushWarehouseUndoSnapshot(state);
      result = { created, roomId: room.id };
      return {
        shelves: nextShelves,
        pallets: nextPallets,
        boxes: nextBoxes,
        items: nextItems,
        floorZones: nextZones,
        sceneObjects: nextSceneObjects,
        floorPlan,
        rooms: state.rooms.map((candidate) => (candidate.id === room.id ? { ...candidate, floorPlan } : candidate)),
        activeRoomId: room.id,
        activeFloorIndex: floorIndex,
        selectedTool: 'select',
        selectedShelfId: null,
        selectedItemId: null,
        selectedObjectType: null,
        highlightedItemId: null,
        highlightedObjectType: null,
        warehouse2DPlans: {
          ...state.warehouse2DPlans,
          [`${room.id}:${floorIndex}`]: {
            ...drawing,
            ...(uwbSurvey && { uwbSurvey }),
            roomId: room.id,
            floorIndex,
            width: floorPlan.width,
            depth: floorPlan.depth,
            updatedAt: new Date().toISOString(),
          },
        },
      };
    });
    return result;
  },

  addWarehouseRoom: (name) =>
    set((state) => {
      const id = genId();
      const current = normalizeFloorPlan(state.floorPlan);
      const size = { width: current.width, depth: current.depth };
      const center = getIslandCenter(current, size, 'right');
      const floorPlan = normalizeFloorPlan({ ...size, ...center });
      const room = { id, name: name?.trim().slice(0, 120) || getWarehouseIslandName(state.rooms.length), floors: 1, floorPlan };
      pushWarehouseUndoSnapshot(state);
      return { rooms: [...state.rooms, room], activeRoomId: id, activeFloorIndex: 0, floorPlan,
        selectedShelfId: null, selectedItemId: null, selectedObjectType: null, highlightedItemId: null, highlightedObjectType: null };
    }),

  addWarehouseIsland: (direction, size) => {
    let createdId: string | null = null;
    set((state) => {
      const id = genId();
      const activeRoom = state.rooms.find((room) => room.id === state.activeRoomId) ?? state.rooms[0] ?? DEFAULT_ROOM;
      const origin = getRoomFloorPlan(activeRoom, state.floorPlan);
      const safeSize = {
        width: clamp(Number(size.width) || DEFAULT_FLOOR_PLAN.width, MIN_FLOOR_SIZE_M, MAX_FLOOR_SIZE_M),
        depth: clamp(Number(size.depth) || DEFAULT_FLOOR_PLAN.depth, MIN_FLOOR_SIZE_M, MAX_FLOOR_SIZE_M),
      };
      const center = getIslandCenter(origin, safeSize, direction);
      const floorPlan = normalizeFloorPlan({ ...safeSize, ...center });
      const room: WarehouseRoom = {
        id,
        name: getWarehouseIslandName(state.rooms.length),
        floors: 1,
        floorPlan,
      };
      pushWarehouseUndoSnapshot(state);
      createdId = id;
      return {
        rooms: [...state.rooms, room],
        activeRoomId: id,
        activeFloorIndex: 0,
        floorPlan,
        selectedShelfId: null,
        selectedItemId: null,
        selectedObjectType: null,
        highlightedItemId: null,
        highlightedObjectType: null,
      };
    });
    return createdId;
  },

  removeWarehouseRoom: (id) => {
    let removed = false;
    set((state) => {
      if (state.rooms.length <= 1 || !state.rooms.some((room) => room.id === id)) return state;
      const nextRooms = state.rooms.filter((room) => room.id !== id);
      const nextActiveRoom = state.activeRoomId === id
        ? nextRooms[0]
        : nextRooms.find((room) => room.id === state.activeRoomId) ?? nextRooms[0];
      const removedShelfIds = new Set(state.shelves.filter((shelf) => (shelf.roomId ?? DEFAULT_ROOM.id) === id).map((shelf) => shelf.id));
      const removedPalletIds = new Set(
        state.pallets
          .filter((pallet) => (pallet.roomId ?? DEFAULT_ROOM.id) === id || (pallet.shelfId && removedShelfIds.has(pallet.shelfId)))
          .map((pallet) => pallet.id),
      );
      const removedBoxIds = new Set(
        state.boxes
          .filter(
            (box) =>
              (box.roomId ?? DEFAULT_ROOM.id) === id ||
              (box.shelfId && removedShelfIds.has(box.shelfId)) ||
              (box.parentPalletId && removedPalletIds.has(box.parentPalletId)),
          )
          .map((box) => box.id),
      );
      pushWarehouseUndoSnapshot(state);
      removed = true;
      return {
        rooms: nextRooms,
        activeRoomId: nextActiveRoom.id,
        activeFloorIndex: clamp(state.activeRoomId === id ? 0 : state.activeFloorIndex, 0, nextActiveRoom.floors - 1),
        floorPlan: getRoomFloorPlan(nextActiveRoom, state.floorPlan),
        shelves: state.shelves.filter((shelf) => !removedShelfIds.has(shelf.id)),
        pallets: state.pallets.filter((pallet) => !removedPalletIds.has(pallet.id)),
        boxes: state.boxes.filter((box) => !removedBoxIds.has(box.id)),
        items: state.items.filter(
          (item) =>
            (item.roomId ?? DEFAULT_ROOM.id) !== id &&
            (!item.shelfId || !removedShelfIds.has(item.shelfId)) &&
            (!item.palletId || !removedPalletIds.has(item.palletId)) &&
            (!item.boxId || !removedBoxIds.has(item.boxId)),
        ),
        floorZones: state.floorZones.filter((zone) => (zone.roomId ?? DEFAULT_ROOM.id) !== id),
        sceneObjects: state.sceneObjects.filter((object) => object.roomId !== id),
        selectedShelfId: null,
        selectedItemId: null,
        selectedObjectType: null,
        highlightedItemId: null,
        highlightedObjectType: null,
      };
    });
    return removed;
  },

  updateWarehouseRoom: (id, fields) =>
    set((state) => {
      const rooms = state.rooms.map((room) => {
        if (room.id !== id) return room;
        const nextFloorPlan = fields.floorPlan !== undefined ? normalizeFloorPlan(fields.floorPlan) : getRoomFloorPlan(room, state.floorPlan);
        return {
          ...room,
          name: fields.name !== undefined ? String(fields.name).slice(0, 80) : room.name,
          floors: fields.floors !== undefined ? clamp(Math.floor(Number(fields.floors) || 1), 1, 12) : room.floors,
          floorPlan: nextFloorPlan,
        };
      });
      const active = rooms.find((room) => room.id === state.activeRoomId) ?? rooms[0] ?? DEFAULT_ROOM;
      return {
        rooms,
        activeRoomId: active.id,
        activeFloorIndex: clamp(state.activeFloorIndex, 0, active.floors - 1),
        floorPlan: getRoomFloorPlan(active, state.floorPlan),
      };
    }),

  setActiveWarehouseRoom: (id) =>
    set((state) => {
      const room = state.rooms.find((r) => r.id === id);
      if (!room) return state;
      return {
        activeRoomId: room.id,
        activeFloorIndex: clamp(state.activeFloorIndex, 0, room.floors - 1),
        floorPlan: getRoomFloorPlan(room, state.floorPlan),
        selectedShelfId: null,
        selectedItemId: null,
        selectedObjectType: null,
        highlightedItemId: null,
        highlightedObjectType: null,
      };
    }),

  setActiveFloorIndex: (floorIndex) =>
    set((state) => {
      const room = state.rooms.find((r) => r.id === state.activeRoomId) ?? state.rooms[0] ?? DEFAULT_ROOM;
      return { activeFloorIndex: clamp(Math.floor(Number(floorIndex) || 0), 0, room.floors - 1) };
    }),

  addSceneObject: (position) => {
    const id = genId();
    let created = false;
    set((state) => {
      if (!['wall', 'door', 'window', 'entrance', 'exit', 'gate'].includes(state.selectedSceneObjectKind)) {
        const size = getDefaultSceneObjectSize(state.selectedSceneObjectKind);
        if (floorPlacementBlocked(state, id, position, size.sizeW, size.sizeD)) return state;
      }
      pushWarehouseUndoSnapshot(state);
      created = true;
      if (state.selectedSceneObjectKind === 'wall') {
        const { roomId, floorIndex } = scopePatch(state);
        const key = `${roomId}:${floorIndex}`;
        const existing = state.warehouse2DPlans[key];
        const size = getDefaultSceneObjectSize('wall');
        const wall: Warehouse2DPlanElement = {
          id, kind: 'wall', label: SCENE_OBJECT_LABELS.wall,
          x: position[0], z: position[1], width: size.sizeW,
          depth: size.sizeD, height: size.sizeH, rotation: 0,
        };
        const room = state.rooms.find(row => row.id === roomId) ?? DEFAULT_ROOM;
        const floor = getRoomFloorPlan(room, state.floorPlan);
        const plan: Warehouse2DPlan = existing ?? {
          roomId, floorIndex, width: floor.width, depth: floor.depth,
          elements: [], updatedAt: new Date().toISOString(),
        };
        const sceneId = `plan2d:${key}:${id}:0`;
        return {
          warehouse2DPlans: {
            ...state.warehouse2DPlans,
            [key]: { ...plan, elements: [...plan.elements, wall], updatedAt: new Date().toISOString() },
          },
          sceneObjects: [...state.sceneObjects, {
            id: sceneId, kind: 'wall', name: wall.label, oneCId: '',
            ...size, roomId, floorIndex,
            position: [position[0], floorIndex * 3.2, position[1]],
            rotation: 0, scale: [1, 1, 1],
          }],
        };
      }
      return {
        sceneObjects: [
          ...state.sceneObjects,
          {
            id,
            kind: state.selectedSceneObjectKind,
            name: SCENE_OBJECT_LABELS[state.selectedSceneObjectKind],
            oneCId: '',
            ...getDefaultSceneObjectSize(state.selectedSceneObjectKind),
            ...scopePatch(state),
            position: [position[0], state.activeFloorIndex * 3.2, position[1]],
            rotation: 0,
            scale: [1, 1, 1],
          },
        ],
      };
    });
    if (!created) return null;
    const state = get();
    return state.selectedSceneObjectKind === 'wall'
      ? `plan2d:${state.activeRoomId || DEFAULT_ROOM.id}:${state.activeFloorIndex}:${id}:0`
      : id;
  },

  removeSceneObject: (id) =>
    set((state) => {
      const object = state.sceneObjects.find(row => row.id === id);
      if (!object) return state;
      if (id.startsWith('plan2d:')) {
        const key = `${object.roomId}:${object.floorIndex}`;
        const plan = state.warehouse2DPlans[key];
        const prefix = `plan2d:${key}:`;
        const element = plan?.elements.filter(row => id.startsWith(`${prefix}${row.id}:`)).sort((a, b) => b.id.length - a.id.length)[0];
        if (!plan || !element) return state;
        const removedIds = new Set(plan.elements.filter(row => row.id === element.id || row.hostWallId === element.id).map(row => row.id));
        pushWarehouseUndoSnapshot(state);
        return {
          warehouse2DPlans: { ...state.warehouse2DPlans, [key]: { ...plan, elements: plan.elements.filter(row => !removedIds.has(row.id)), updatedAt: new Date().toISOString() } },
          sceneObjects: state.sceneObjects.filter(row => ![...removedIds].some(elementId => row.id.startsWith(`${prefix}${elementId}:`))),
          selectedItemId: null, selectedObjectType: null, itemInfoOpen: false,
          highlightedItemId: null, highlightedObjectType: null,
        };
      }
      pushWarehouseUndoSnapshot(state);
      return { sceneObjects: state.sceneObjects.filter((object) => object.id !== id) };
    }),

  setSceneObjectPosition: (id, position, saveUndo = false) => {
    let ok = false;
    set((state) => {
      const object = state.sceneObjects.find((row) => row.id === id);
      if (!object || !Number.isFinite(position[0]) || !Number.isFinite(position[1])) return state;
      if (Math.hypot(object.position[0] - position[0], object.position[2] - position[1]) < 1e-6) return state;
      if (!['wall', 'door', 'window', 'entrance', 'exit', 'gate'].includes(object.kind)) {
        const size = normalizeSceneObjectSize(object.kind, object);
        if (floorPlacementBlocked(state, id, position, size.sizeW, size.sizeD, object.rotation,
          { roomId: object.roomId ?? state.activeRoomId, floorIndex: object.floorIndex ?? state.activeFloorIndex })) return state;
      }
      if (object.id.startsWith('plan2d:')) {
        const link = linkedPlanWall(state, id);
        if (!link) return state;
        const patch = changeLinkedPlanWall(state, id, { x: link.wall.x + position[0] - object.position[0], z: link.wall.z + position[1] - object.position[2] });
        if (!patch) return state;
        if (saveUndo) pushWarehouseUndoSnapshot(state);
        ok = true;
        return patch;
      }
      if (saveUndo) pushWarehouseUndoSnapshot(state);
      ok = true;
      return {
        sceneObjects: state.sceneObjects.map((row) =>
          row.id === id
            ? {
                ...row,
                ...scopePatch(state),
                position: [position[0], row.position[1] ?? state.activeFloorIndex * 3.2, position[1]],
              }
            : row,
        ),
      };
    });
    return ok;
  },

  resizeSceneWall: (id, fields, saveUndo) => set((state) => {
    const wall = state.sceneObjects.find(row => row.id === id);
    if (!wall || wall.kind !== 'wall' || fields.position.some(value => !Number.isFinite(value))) return state;
    if (id.startsWith('plan2d:')) {
      const link = linkedPlanWall(state, id);
      if (!link) return state;
      const next = normalizeSceneObjectSize('wall', fields);
      const old = normalizeSceneObjectSize('wall', wall);
      const patch = changeLinkedPlanWall(state, id, {
        x: link.wall.x + fields.position[0] - wall.position[0],
        z: link.wall.z + fields.position[2] - wall.position[2],
        width: Math.max(0.1, link.wall.width + next.sizeW - old.sizeW),
        depth: Math.max(0.03, link.wall.depth + next.sizeD - old.sizeD),
        height: Math.max(0.1, (link.wall.height ?? 2.7) + next.sizeH - old.sizeH),
      });
      if (patch && saveUndo) pushWarehouseUndoSnapshot(state);
      return patch ?? state;
    }
    const size = normalizeSceneObjectSize('wall', fields);
    const beforeSize = normalizeSceneObjectSize('wall', wall);
    const before = { center: [wall.position[0], wall.position[2]] as [number, number], width: beforeSize.sizeW, depth: beforeSize.sizeD, rotation: wall.rotation };
    const after = { center: [fields.position[0], fields.position[2]] as [number, number], width: size.sizeW, depth: size.sizeD, rotation: wall.rotation };
    const obstacles = warehouseObstacles({ movingId: id, raw: after.center, ...after, roomId: wall.roomId, floorIndex: wall.floorIndex, shelves: state.shelves, sceneObjects: state.sceneObjects, pallets: state.pallets, boxes: state.boxes, items: state.items });
    // Wall faces may meet exactly; only actual penetration is rejected.
    if (obstacles.some(peer => footprintsOverlap(after, peer, 0) && !footprintsOverlap(before, peer, 0))) return state;
    if (saveUndo) pushWarehouseUndoSnapshot(state);
    return { sceneObjects: state.sceneObjects.map(row => row.id === id ? { ...row, ...fields, ...normalizeSceneObjectSize('wall', fields) } : row) };
  }),
  updateSceneObjectFields: (id, fields) =>
    set((state) => {
      if (id.startsWith('plan2d:')) {
        const link = linkedPlanWall(state, id);
        if (!link) return state;
        const old = normalizeSceneObjectSize('wall', link.object);
        const patch = changeLinkedPlanWall(state, id, {
          label: fields.name ?? link.wall.label,
          width: fields.sizeW === undefined ? link.wall.width : Math.max(0.1, link.wall.width + fields.sizeW - old.sizeW),
          depth: fields.sizeD === undefined ? link.wall.depth : Math.max(0.03, link.wall.depth + fields.sizeD - old.sizeD),
          height: fields.sizeH === undefined ? link.wall.height : Math.max(0.1, (link.wall.height ?? 2.7) + fields.sizeH - old.sizeH),
        });
        if (patch) pushWarehouseUndoSnapshot(state);
        return patch ?? state;
      }
      return {
      sceneObjects: state.sceneObjects.map((object) => {
        if (object.id !== id) return object;
        const next = { ...object, ...fields };
        const size = normalizeSceneObjectSize(next.kind, next);
        const changed =
          (fields.name !== undefined && fields.name !== object.name) ||
          (fields.oneCId !== undefined && fields.oneCId !== object.oneCId) ||
          (fields.sizeW !== undefined && size.sizeW !== normalizeSceneObjectSize(object.kind, object).sizeW) ||
          (fields.sizeD !== undefined && size.sizeD !== normalizeSceneObjectSize(object.kind, object).sizeD) ||
          (fields.sizeH !== undefined && size.sizeH !== normalizeSceneObjectSize(object.kind, object).sizeH);
        if (changed) pushWarehouseUndoSnapshot(state);
        return {
          ...next,
          ...size,
        };
      }),
      };
    }),

  expandFloor: (direction) =>
    set((state) => {
      const current = normalizeFloorPlan(state.floorPlan);
      if ((direction === 'left' || direction === 'right') && current.width >= MAX_FLOOR_SIZE_M) return state;
      if ((direction === 'top' || direction === 'bottom') && current.depth >= MAX_FLOOR_SIZE_M) return state;
      const stepX = direction === 'left' || direction === 'right' ? FLOOR_EXPAND_STEP_M : 0;
      const stepZ = direction === 'top' || direction === 'bottom' ? FLOOR_EXPAND_STEP_M : 0;
      pushWarehouseUndoSnapshot(state);
      const floorPlan = {
        width: clamp(current.width + stepX, MIN_FLOOR_SIZE_M, MAX_FLOOR_SIZE_M),
        depth: clamp(current.depth + stepZ, MIN_FLOOR_SIZE_M, MAX_FLOOR_SIZE_M),
        centerX:
          current.centerX +
          (direction === 'right' ? FLOOR_EXPAND_STEP_M / 2 : direction === 'left' ? -FLOOR_EXPAND_STEP_M / 2 : 0),
        centerZ:
          current.centerZ +
          (direction === 'top' ? FLOOR_EXPAND_STEP_M / 2 : direction === 'bottom' ? -FLOOR_EXPAND_STEP_M / 2 : 0),
      };
      return {
        floorPlan,
        rooms: state.rooms.map((room) => (room.id === state.activeRoomId ? { ...room, floorPlan } : room)),
      };
    }),

  shrinkFloor: (direction) => {
    let changed = false;
    set((state) => {
      const current = normalizeFloorPlan(state.floorPlan);
      if ((direction === 'left' || direction === 'right') && current.width <= MIN_FLOOR_SIZE_M) return state;
      if ((direction === 'top' || direction === 'bottom') && current.depth <= MIN_FLOOR_SIZE_M) return state;
      const stepX = direction === 'left' || direction === 'right' ? FLOOR_EXPAND_STEP_M : 0;
      const stepZ = direction === 'top' || direction === 'bottom' ? FLOOR_EXPAND_STEP_M : 0;
      const nextWidth = clamp(current.width - stepX, MIN_FLOOR_SIZE_M, MAX_FLOOR_SIZE_M);
      const nextDepth = clamp(current.depth - stepZ, MIN_FLOOR_SIZE_M, MAX_FLOOR_SIZE_M);
      if (nextWidth === current.width && nextDepth === current.depth) return state;
      changed = true;
      pushWarehouseUndoSnapshot(state);
      const floorPlan = {
        width: nextWidth,
        depth: nextDepth,
        centerX:
          current.centerX +
          (direction === 'right' ? -FLOOR_EXPAND_STEP_M / 2 : direction === 'left' ? FLOOR_EXPAND_STEP_M / 2 : 0),
        centerZ:
          current.centerZ +
          (direction === 'top' ? -FLOOR_EXPAND_STEP_M / 2 : direction === 'bottom' ? FLOOR_EXPAND_STEP_M / 2 : 0),
      };
      return {
        floorPlan,
        rooms: state.rooms.map((room) => (room.id === state.activeRoomId ? { ...room, floorPlan } : room)),
      };
    });
    return changed;
  },

  deleteSelectedObject: () => {
    const state = get();
    const id = state.selectedItemId ?? state.selectedShelfId;
    const type = state.selectedItemId ? state.selectedObjectType : 'shelf';
    if (!id || !type) return false;
    const actions = {
      shelf: { rows: state.shelves, remove: state.removeShelf },
      pallet: { rows: state.pallets, remove: state.removePallet },
      box: { rows: state.boxes, remove: state.removeBox },
      item: { rows: state.items, remove: state.removeItem },
      zone: { rows: state.floorZones, remove: state.removeFloorZone },
      sceneObject: { rows: state.sceneObjects, remove: state.removeSceneObject },
    };
    if (!(type in actions)) return false;
    const action = actions[type as keyof typeof actions];
    if (!action.rows.some(row => row.id === id)) return false;
    action.remove(id);
    if (type === 'sceneObject' && get().sceneObjects.some(row => row.id === id)) return false;
    set({ selectedItemId: null, selectedShelfId: null, selectedObjectType: null, itemInfoOpen: false, highlightedItemId: null, highlightedObjectType: null });
    return true;
  },
  copySelectedObject: () => {
    const state = get();
    const id = state.selectedItemId ?? state.selectedShelfId;
    const type = state.selectedItemId ? state.selectedObjectType : 'shelf';
    if (!id || !type) return false;
    const captured = captureObject(state, type, id);
    if (!captured) return false;
    objectClipboard = captured;
    clipboardPasteCount = 0;
    return true;
  },
  pasteCopiedObject: (destination, disableSnap = false) => {
    if (!objectClipboard) return false;
    const clipboard = objectClipboard;
    let pasted = false;
    set((state) => {
      const extent = Math.max(clipboard.shelves[0]?.width ?? clipboard.sceneObjects[0]?.sizeW ?? clipboard.pallets[0]?.sizeW ?? clipboard.boxes[0]?.sizeW ?? clipboard.items[0]?.sizeW ?? 1, 1) + 0.5;
      const root = clipboard.shelves[0] ?? clipboard.sceneObjects[0] ?? clipboard.pallets.find(row => row.id === clipboard.rootId) ?? clipboard.boxes.find(row => row.id === clipboard.rootId) ?? clipboard.items.find(row => row.id === clipboard.rootId);
      const width = root && 'width' in root ? root.width : root && 'sizeW' in root ? root.sizeW ?? 1 : 1;
      const depth = root && 'depth' in root ? root.depth : root && 'sizeD' in root ? root.sizeD ?? 1 : 1;
      const snapped = destination ? snapWarehouseDrag({ movingId: '__clipboard__', raw: destination, width, depth, rotation: root?.rotation ?? 0, ...scopePatch(state), shelves: state.shelves, sceneObjects: state.sceneObjects, pallets: state.pallets, boxes: state.boxes, items: state.items, disableSnap }).position : undefined;
      if (snapped && warehouseObstacles({ movingId: '__clipboard__', raw: snapped, width, depth, rotation: root?.rotation ?? 0, ...scopePatch(state), shelves: state.shelves, sceneObjects: state.sceneObjects, pallets: state.pallets, boxes: state.boxes, items: state.items }).some(peer => footprintsOverlap({ center: snapped, width, depth, rotation: root?.rotation ?? 0 }, peer))) return state;
      const copy = pasteObject(clipboard, scopePatch(state), extent * (++clipboardPasteCount),
        copyIdGenerator(state), snapped);
      numberCopiedBoxes(copy.boxes, state.boxes);
      pasted = true;
      pushWarehouseUndoSnapshot(state);
      return {
        shelves: [...state.shelves, ...copy.shelves], pallets: [...state.pallets, ...copy.pallets],
        boxes: [...state.boxes, ...copy.boxes], items: [...state.items, ...copy.items],
        sceneObjects: [...state.sceneObjects, ...copy.sceneObjects],
        selectedShelfId: clipboard.type === 'shelf' ? copy.rootId : null,
        selectedItemId: clipboard.type === 'shelf' ? null : copy.rootId,
        selectedObjectType: clipboard.type === 'shelf' ? null : clipboard.type,
        selectedTool: 'move' as const,
        itemInfoOpen: false,
      };
    });
    return pasted;
  },
  addShelf: (position) => {
    let created = false;
    set((state) => {
      if (floorPlacementBlocked(state, '__new_shelf__', [position[0], position[2]], BEAM_LENGTH_M, PALLET_DEPTH_M)) return state;

      pushWarehouseUndoSnapshot(state);
      created = true;
      return {
        shelves: [
          ...state.shelves,
          {
            id: genId(),
            name: `Стеллаж ${state.shelves.length + 1}`,
            ...scopePatch(state),
            position,
            rotation: 0,
            beamTiers: 4,
            levelHeight: 1.8,
            levelHeights: [1.8, 1.8, 1.8, 1.8],
            rackType: 'r1300',
            levelLoadLimitsKg: [1300, 1300, 1300, 1300],
            width: BEAM_LENGTH_M,
            depth: PALLET_DEPTH_M,
          },
        ],
      };
    });
    return created;
  },

  removeShelf: (id) =>
    set((state) => {
      if (!state.shelves.some((s) => s.id === id)) return state;
      pushWarehouseUndoSnapshot(state);
      const palletIds = new Set(state.pallets.filter((p) => p.shelfId === id).map((p) => p.id));
      const boxIds = new Set(state.boxes.filter((b) => b.shelfId === id).map((b) => b.id));
      const layerAddTargetByPallet = { ...state.layerAddTargetByPallet };
      palletIds.forEach((pid) => {
        delete layerAddTargetByPallet[pid];
      });
      return {
        shelves: state.shelves.filter((s) => s.id !== id),
        pallets: state.pallets.filter((p) => p.shelfId !== id),
        boxes: state.boxes.filter((b) => b.shelfId !== id),
        items: state.items.filter((i) => {
          if (i.palletId && palletIds.has(i.palletId)) return false;
          if (i.boxId && boxIds.has(i.boxId)) return false;
          if (!i.palletId && !i.boxId && i.shelfId === id) return false;
          return true;
        }),
        layerAddTargetByPallet,
        selectedShelfId: state.selectedShelfId === id ? null : state.selectedShelfId,
        selectedItemId: null,
        selectedObjectType: null,
      };
    }),

  restoreShelfLevel: (id, address) => set(state => {
    const shelf = state.shelves.find(row => row.id === id);
    if (address !== undefined) {
      const level = address;
      if (!shelf?.removedLevels?.includes(level)) return state;
      pushWarehouseUndoSnapshot(state);
      return { shelves: state.shelves.map(row => row.id === id
        ? { ...row, removedLevels: row.removedLevels?.filter(index => index !== level) } : row) };
    }
    const tier = shelf?.removedTierHistory?.at(-1);
    if (!shelf || !tier || shelf.beamTiers >= 14) return state;
    const level = Math.min(tier.level, shelf.beamTiers);
    const insert = <T,>(rows: T[], value: T) => [...rows.slice(0,level), value, ...rows.slice(level)];
    const slots = (rows?: (number | null)[]) => Array.from({length: shelf.beamTiers}, (_, i) => rows?.[i] ?? null);
    const shift = <T extends { shelfId?: string | null; shelfLevel?: number }>(row: T) =>
      row.shelfId === id && (row.shelfLevel ?? 0) >= level ? {...row, shelfLevel: (row.shelfLevel ?? 0) + 1} : row;
    pushWarehouseUndoSnapshot(state);
    return {
      shelves: state.shelves.map(row => row.id !== id ? row : {
        ...shelf, beamTiers: shelf.beamTiers + 1,
        removedTierHistory: shelf.removedTierHistory?.slice(0,-1),
        levelHeights: insert(normalizeShelfLevelHeights(shelf), tier.height),
        levelLoadLimitsKg: insert(normalizeShelfLevelLoads(shelf), tier.limit),
        slotColumnsByLevel: insert(slots(shelf.slotColumnsByLevel), tier.columns),
        slotRowsByLevel: insert(slots(shelf.slotRowsByLevel), tier.rows),
      }),
      pallets: state.pallets.map(shift), boxes: state.boxes.map(shift), items: state.items.map(shift),
    };
  }),
  removeShelfLevel: (id, level, preserveAddress = false) => {
    let result: ShelfLevelRemoval = { status: 'invalid' };
    set((state) => {
      const shelf = state.shelves.find((row) => row.id === id);
      if (!shelf || activeTiers(shelf).length <= 1 || !tierActive(shelf, level)) return state;

      const isOnLevel = (row: { shelfId?: string | null; shelfLevel?: number }) =>
        row.shelfId === id && (row.shelfLevel ?? 0) === level;
      const palletIds = new Set(state.pallets.filter(isOnLevel).map((row) => row.id));
      const boxIds = new Set(state.boxes.filter((row) =>
        row.parentPalletId ? palletIds.has(row.parentPalletId) : isOnLevel(row),
      ).map((row) => row.id));
      const itemIds = new Set(state.items.filter((row) =>
        (row.boxId && boxIds.has(row.boxId)) ||
        (row.palletId && palletIds.has(row.palletId)) ||
        (!row.boxId && !row.palletId && isOnLevel(row)),
      ).map((row) => row.id));

      if (palletIds.size || boxIds.size || itemIds.size) {
        result = { status: 'occupied', pallets: palletIds.size, boxes: boxIds.size, items: itemIds.size };
        return state;
      }
      pushWarehouseUndoSnapshot(state);
      result = { status: 'removed' };
      // Printed addresses must stay stable. A new layout can still compact and restore tiers.
      if (preserveAddress || shelf.locationLabelId || shelf.removedLevels?.length) {
        const affected = (key: string | null) => key === `shelf-level:${id}:${level}` || key?.startsWith(`shelf-slot:${id}:${level}:`);
        const target = state.addItemTargetPalletId && parseShelfItemTargetId(state.addItemTargetPalletId);
        return {
          shelves: state.shelves.map(row => row.id === id ? {
            ...row, removedLevels: [...(row.removedLevels ?? []), level].sort((a,b) => a-b),
          } : row),
          ...(affected(state.selectedItemId) && { selectedItemId: null, selectedObjectType: null, itemInfoOpen: false }),
          ...(affected(state.highlightedItemId) && { highlightedItemId: null, highlightedObjectType: null }),
          ...(target && target.shelfId === id && target.level === level && { addItemTargetPalletId: null }),
        };
      }
      const withoutLevel = <T,>(rows: T[]) => rows.filter((_, index) => index !== level);
      const shiftLevel = <T extends { shelfId?: string | null; shelfLevel?: number },>(row: T): T => {
        const index = row.shelfLevel ?? 0;
        return row.shelfId === id && index > level ? { ...row, shelfLevel: index - 1 } : row;
      };
      const removed = (objectId: string | null) =>
        objectId !== null && (palletIds.has(objectId) || boxIds.has(objectId) || itemIds.has(objectId));
      const affectedQr = (objectId: string | null) => {
        if (!objectId) return false;
        for (const prefix of [`shelf-level:${id}:`, `shelf-slot:${id}:`]) {
          if (objectId.startsWith(prefix)) return Number(objectId.slice(prefix.length).split(':')[0]) >= level;
        }
        return false;
      };
      const selectionRemoved = removed(state.selectedItemId) || affectedQr(state.selectedItemId);
      const highlightRemoved = removed(state.highlightedItemId) || affectedQr(state.highlightedItemId);
      const addTarget = state.addItemTargetPalletId;
      const shelfTarget = addTarget && parseShelfItemTargetId(addTarget);
      const addTargetRemoved = removed(addTarget) ||
        (shelfTarget && shelfTarget.shelfId === id && shelfTarget.level >= level);
      const layerAddTargetByPallet = { ...state.layerAddTargetByPallet };
      palletIds.forEach((palletId) => delete layerAddTargetByPallet[palletId]);


      return {
        shelves: state.shelves.map((row) => row.id === id ? {
          ...shelf,
          removedTierHistory: [...(shelf.removedTierHistory ?? []), {
            level, height: normalizeShelfLevelHeights(shelf)[level], limit: normalizeShelfLevelLoads(shelf)[level],
            columns: shelf.slotColumnsByLevel?.[level] ?? null, rows: shelf.slotRowsByLevel?.[level] ?? null,
          }].slice(-14),
          beamTiers: shelf.beamTiers - 1,
          levelHeights: withoutLevel(normalizeShelfLevelHeights(shelf)),
          levelLoadLimitsKg: withoutLevel(normalizeShelfLevelLoads(shelf)),
          slotColumnsByLevel: shelf.slotColumnsByLevel && withoutLevel(shelf.slotColumnsByLevel),
          slotRowsByLevel: shelf.slotRowsByLevel && withoutLevel(shelf.slotRowsByLevel),
        } : row),
        pallets: state.pallets.filter((row) => !palletIds.has(row.id)).map(shiftLevel),
        boxes: state.boxes.filter((row) => !boxIds.has(row.id)).map(shiftLevel),
        items: state.items.filter((row) => !itemIds.has(row.id)).map(shiftLevel),
        layerAddTargetByPallet,
        selectedItemId: selectionRemoved ? null : state.selectedItemId,
        selectedObjectType: selectionRemoved ? null : state.selectedObjectType,
        itemInfoOpen: selectionRemoved ? false : state.itemInfoOpen,
        highlightedItemId: highlightRemoved ? null : state.highlightedItemId,
        highlightedObjectType: highlightRemoved ? null : state.highlightedObjectType,
        addItemTargetPalletId: addTargetRemoved ? null : addTarget,
      };
    });
    return result;
  },

  updateShelfFields: (id, fields) =>
    set((state) => ({
      shelves: state.shelves.map((s) => (s.id === id ? { ...s, ...fields } : s)),
    })),

  setShelfPosition: (id, position, saveUndo = false) => {
    let moved = false;
    set((state) => {
      const shelf = state.shelves.find((row) => row.id === id);
      if (!shelf || !Number.isFinite(position[0]) || !Number.isFinite(position[1])) return state;
      if (Math.hypot(shelf.position[0] - position[0], shelf.position[2] - position[1]) < 1e-6) return state;
      if (floorPlacementBlocked(state, id, position, shelf.width, shelf.depth, shelf.rotation,
        { roomId: shelf.roomId ?? state.activeRoomId, floorIndex: shelf.floorIndex ?? state.activeFloorIndex })) return state;
      if (saveUndo) pushWarehouseUndoSnapshot(state);
      moved = true;
      return {
        shelves: state.shelves.map((row) =>
          row.id === id
            ? {
                ...row,
                ...scopePatch(state),
                position: [position[0], row.position[1], position[1]] as [number, number, number],
              }
            : row,
        ),
      };
    });
    return moved;
  },

  setGroundObjectPosition: (kind, id, position, saveUndo = false) => {
    let moved = false;
    set((state) => {
      if (!Number.isFinite(position[0]) || !Number.isFinite(position[1])) return state;
      const current = kind === 'pallet' ? state.pallets.find((row) => row.id === id)
        : kind === 'box' ? state.boxes.find((row) => row.id === id)
          : state.items.find((row) => row.id === id);
      if (!current?.groundPosition || Math.hypot(current.groundPosition[0] - position[0], current.groundPosition[1] - position[1]) < 1e-6) return state;
      const size = kind === 'pallet'
        ? { width: (current as Pallet).sizeW ?? PALLET_SLOT_X, depth: (current as Pallet).sizeD ?? PALLET_DEPTH_M }
        : { width: (current as Box | WarehouseItem).sizeW, depth: (current as Box | WarehouseItem).sizeD };
      const movedItem = kind === 'item' ? current as WarehouseItem : null;
      const stackIds = movedItem?.kind === 'coil' && movedItem.coilStackId
        ? new Set(state.items.filter((item) => item.coilStackId === movedItem.coilStackId).map((item) => item.id)) : new Set<string>();
      if (floorPlacementBlocked(state, id, position, size.width, size.depth, current.rotation ?? 0,
        { roomId: current.roomId ?? state.activeRoomId, floorIndex: current.floorIndex ?? state.activeFloorIndex }, stackIds)) return state;
      if (saveUndo) pushWarehouseUndoSnapshot(state);
      moved = true;
      const zone = getActiveStorageZoneAtPosition(state, position);
      if (kind === 'pallet') return {
        pallets: state.pallets.map((row) => row.id === id ? { ...row, groundPosition: position, floorZoneId: zone?.id ?? null } : row),
      };
      if (kind === 'box') return {
        boxes: state.boxes.map((row) => row.id === id ? { ...row, groundPosition: position } : row),
      };
      const item = current as WarehouseItem;
      const dx = position[0] - item.groundPosition![0];
      const dz = position[1] - item.groundPosition![1];
      const items = state.items.map((row) => {
        if (row.id === id) return { ...row, groundPosition: position, floorZoneId: zone?.id ?? null };
        if (item.kind === 'coil' && item.coilStackId && row.coilStackId === item.coilStackId && row.groundPosition) {
          return { ...row, groundPosition: [row.groundPosition[0] + dx, row.groundPosition[1] + dz] as [number, number], floorZoneId: zone?.id ?? null };
        }
        return row;
      });
      return { items };
    });
    return moved;
  },

  setShelfBeamTiers: (id, beamTiers) =>
    set((state) => {
      const shelf = state.shelves.find(row => row.id === id);
      if (!shelf || !Number.isInteger(beamTiers) || beamTiers < 1 || beamTiers > 14 || beamTiers === activeTiers(shelf).length) return state;
      const next = resizeTiers(shelf, beamTiers);
      const blocked = (row: { shelfId?: string | null; shelfLevel?: number }) =>
        row.shelfId === id && !tierActive(next, row.shelfLevel ?? 0);
      if (state.pallets.some(blocked) || state.boxes.some(blocked) || state.items.some(blocked)) return state;
      pushWarehouseUndoSnapshot(state);
      next.levelHeights = normalizeShelfLevelHeights(next);
      next.levelLoadLimitsKg = normalizeShelfLevelLoads(next);
      return { shelves: state.shelves.map(row => row.id === id ? next : row) };
    }),

  setShelfLevelHeight: (id, levelHeightM) =>
    set((state) => ({
      shelves: state.shelves.map((s) =>
        s.id === id
          ? {
              ...s,
              levelHeight: clamp(levelHeightM, 0.55, 3.5),
              levelHeights: Array.from({ length: s.beamTiers }, () => clamp(levelHeightM, 0.55, 3.5)),
            }
          : s,
      ),
    })),

  setShelfTierHeight: (id, tierIndex, levelHeightM) =>
    set((state) => ({
      shelves: state.shelves.map((s) => {
        if (s.id !== id) return s;
        const levelHeights = normalizeShelfLevelHeights(s);
        const index = Math.max(0, Math.min(Math.floor(tierIndex), levelHeights.length - 1));
        levelHeights[index] = clamp(levelHeightM, 0.55, 3.5);
        return {
          ...s,
          levelHeights,
          levelHeight: levelHeights.reduce((sum, h) => sum + h, 0) / Math.max(1, levelHeights.length),
        };
      }),
    })),

  setShelfTierLoadLimit: (id, tierIndex, loadKg) =>
    set((state) => ({
      shelves: state.shelves.map((s) => {
        if (s.id !== id) return s;
        const levelLoadLimitsKg = normalizeShelfLevelLoads(s);
        const index = Math.max(0, Math.min(Math.floor(tierIndex), levelLoadLimitsKg.length - 1));
        levelLoadLimitsKg[index] = clamp(Math.round(Number(loadKg) || RACK_SPECS[s.rackType].maxLoadKg), 100, 10000);
        return { ...s, levelLoadLimitsKg };
      }),
    })),

  setShelfWidth: (id, widthM) =>
    set((state) => {
      const nextWidth = clamp(widthM, MIN_SHELF_LENGTH_M, MAX_SHELF_LENGTH_M);
      const shelf = state.shelves.find((s) => s.id === id);
      if (!shelf) return state;
      if (floorPlacementBlocked(state, id, [shelf.position[0], shelf.position[2]], nextWidth, shelf.depth, shelf.rotation,
        { roomId: shelf.roomId ?? state.activeRoomId, floorIndex: shelf.floorIndex ?? state.activeFloorIndex })) return state;
      const nextShelf = { ...shelf, width: nextWidth };
      const removedPalletIds = new Set(
        state.pallets.filter((p) => p.shelfId === id && !isShelfSlotInBounds(nextShelf, p.shelfLevel, p.position)).map((p) => p.id),
      );
      const removedBoxIds = new Set(
        state.boxes
          .filter((b) => b.shelfId === id && !b.parentPalletId && !isShelfSlotInBounds(nextShelf, b.shelfLevel, b.position))
          .map((b) => b.id),
      );
      const layerAddTargetByPallet = { ...state.layerAddTargetByPallet };
      removedPalletIds.forEach((pid) => {
        delete layerAddTargetByPallet[pid];
      });
      return {
        shelves: state.shelves.map((s) => (s.id === id ? { ...s, width: nextWidth } : s)),
        pallets: state.pallets.filter((p) => !removedPalletIds.has(p.id)),
        boxes: state.boxes.filter((b) => !removedBoxIds.has(b.id) && (!b.parentPalletId || !removedPalletIds.has(b.parentPalletId))),
        items: state.items.filter((i) => {
          if (i.palletId && removedPalletIds.has(i.palletId)) return false;
          if (i.boxId && removedBoxIds.has(i.boxId)) return false;
          if (!i.palletId && !i.boxId && i.shelfId === id && !isShelfSlotInBounds(nextShelf, i.shelfLevel ?? 0, i.shelfSlot ?? 0)) return false;
          return true;
        }),
        layerAddTargetByPallet,
        selectedItemId: null,
        selectedObjectType: null,
      };
    }),

  setShelfDepth: (id, depthM) =>
    set((state) => {
      const nextDepth = clamp(depthM, MIN_SHELF_DEPTH_M, MAX_SHELF_DEPTH_M);
      const shelf = state.shelves.find((s) => s.id === id);
      if (!shelf) return state;
      if (floorPlacementBlocked(state, id, [shelf.position[0], shelf.position[2]], shelf.width, nextDepth, shelf.rotation,
        { roomId: shelf.roomId ?? state.activeRoomId, floorIndex: shelf.floorIndex ?? state.activeFloorIndex })) return state;
      const nextShelf = { ...shelf, depth: nextDepth };
      const removedPalletIds = new Set(
        state.pallets.filter((p) => p.shelfId === id && !isShelfSlotInBounds(nextShelf, p.shelfLevel, p.position)).map((p) => p.id),
      );
      const removedBoxIds = new Set(
        state.boxes
          .filter((b) => b.shelfId === id && !b.parentPalletId && !isShelfSlotInBounds(nextShelf, b.shelfLevel, b.position))
          .map((b) => b.id),
      );
      const layerAddTargetByPallet = { ...state.layerAddTargetByPallet };
      removedPalletIds.forEach((pid) => {
        delete layerAddTargetByPallet[pid];
      });
      return {
        shelves: state.shelves.map((s) => (s.id === id ? { ...s, depth: nextDepth } : s)),
        pallets: state.pallets.filter((p) => !removedPalletIds.has(p.id)),
        boxes: state.boxes.filter((b) => !removedBoxIds.has(b.id) && (!b.parentPalletId || !removedPalletIds.has(b.parentPalletId))),
        items: state.items.filter((i) => {
          if (i.palletId && removedPalletIds.has(i.palletId)) return false;
          if (i.boxId && removedBoxIds.has(i.boxId)) return false;
          if (!i.palletId && !i.boxId && i.shelfId === id && !isShelfSlotInBounds(nextShelf, i.shelfLevel ?? 0, i.shelfSlot ?? 0)) return false;
          return true;
        }),
        layerAddTargetByPallet,
        selectedItemId: null,
        selectedObjectType: null,
      };
    }),

  setShelfSlotGrid: (id, columns, rows) =>
    set((state) => {
      const shelf = state.shelves.find((s) => s.id === id);
      if (!shelf) return state;
      const nextColumns = columns === null ? undefined : normalizeShelfSlotAxis(columns) ?? undefined;
      const nextRows = rows === null ? undefined : normalizeShelfSlotAxis(rows) ?? undefined;
      const nextShelf = { ...shelf, slotColumns: nextColumns, slotRows: nextRows };
      const removedPalletIds = new Set(
        state.pallets.filter((p) => p.shelfId === id && !isShelfSlotInBounds(nextShelf, p.shelfLevel, p.position)).map((p) => p.id),
      );
      const removedBoxIds = new Set(
        state.boxes
          .filter((b) => b.shelfId === id && !b.parentPalletId && !isShelfSlotInBounds(nextShelf, b.shelfLevel, b.position))
          .map((b) => b.id),
      );
      const layerAddTargetByPallet = { ...state.layerAddTargetByPallet };
      removedPalletIds.forEach((pid) => {
        delete layerAddTargetByPallet[pid];
      });
      return {
        shelves: state.shelves.map((s) =>
          s.id === id
            ? { ...s, slotColumns: nextColumns, slotRows: nextRows }
            : s,
        ),
        pallets: state.pallets.filter((p) => !removedPalletIds.has(p.id)),
        boxes: state.boxes.filter((b) => !removedBoxIds.has(b.id) && (!b.parentPalletId || !removedPalletIds.has(b.parentPalletId))),
        items: state.items.filter((i) => {
          if (i.palletId && removedPalletIds.has(i.palletId)) return false;
          if (i.boxId && removedBoxIds.has(i.boxId)) return false;
          if (!i.palletId && !i.boxId && i.shelfId === id && !isShelfSlotInBounds(nextShelf, i.shelfLevel ?? 0, i.shelfSlot ?? 0)) return false;
          return true;
        }),
        layerAddTargetByPallet,
        selectedItemId: null,
        selectedObjectType: null,
      };
    }),

  setShelfLevelSlotGrid: (id, level, columns, rows) =>
    set((state) => {
      const shelf = state.shelves.find((s) => s.id === id);
      if (!shelf) return state;
      const safeLevel = Math.max(0, Math.min(shelf.beamTiers - 1, Math.floor(Number(level) || 0)));
      const slotColumnsByLevel = Array.from({ length: shelf.beamTiers }, (_, index) =>
        normalizeShelfSlotAxis(shelf.slotColumnsByLevel?.[index]),
      );
      const slotRowsByLevel = Array.from({ length: shelf.beamTiers }, (_, index) =>
        normalizeShelfSlotAxis(shelf.slotRowsByLevel?.[index]),
      );
      slotColumnsByLevel[safeLevel] = columns === null ? null : normalizeShelfSlotAxis(columns);
      slotRowsByLevel[safeLevel] = rows === null ? null : normalizeShelfSlotAxis(rows);
      const nextShelf = { ...shelf, slotColumnsByLevel, slotRowsByLevel };
      const removedPalletIds = new Set(
        state.pallets.filter((p) => p.shelfId === id && !isShelfSlotInBounds(nextShelf, p.shelfLevel, p.position)).map((p) => p.id),
      );
      const removedBoxIds = new Set(
        state.boxes
          .filter((b) => b.shelfId === id && !b.parentPalletId && !isShelfSlotInBounds(nextShelf, b.shelfLevel, b.position))
          .map((b) => b.id),
      );
      const layerAddTargetByPallet = { ...state.layerAddTargetByPallet };
      removedPalletIds.forEach((pid) => {
        delete layerAddTargetByPallet[pid];
      });
      return {
        shelves: state.shelves.map((s) =>
          s.id === id
            ? { ...s, slotColumnsByLevel, slotRowsByLevel }
            : s,
        ),
        pallets: state.pallets.filter((p) => !removedPalletIds.has(p.id)),
        boxes: state.boxes.filter((b) => !removedBoxIds.has(b.id) && (!b.parentPalletId || !removedPalletIds.has(b.parentPalletId))),
        items: state.items.filter((i) => {
          if (i.palletId && removedPalletIds.has(i.palletId)) return false;
          if (i.boxId && removedBoxIds.has(i.boxId)) return false;
          if (!i.palletId && !i.boxId && i.shelfId === id && !isShelfSlotInBounds(nextShelf, i.shelfLevel ?? 0, i.shelfSlot ?? 0)) return false;
          return true;
        }),
        layerAddTargetByPallet,
        selectedItemId: null,
        selectedObjectType: null,
      };
    }),

  setShelfTotalHeight: (id, totalHeightM) =>
    set((state) => ({
      shelves: state.shelves.map((s) => {
        if (s.id !== id) return s;
        const total = clamp(totalHeightM, MIN_SHELF_TOTAL_HEIGHT_M, MAX_SHELF_TOTAL_HEIGHT_M);
        const perLevel = clamp(total / Math.max(1, s.beamTiers), 0.55, 3.5);
        return { ...s, levelHeight: perLevel, levelHeights: Array.from({ length: s.beamTiers }, () => perLevel) };
      }),
    })),

  setShelfRackType: (id, rackType) =>
    set((state) => ({
      shelves: state.shelves.map((s) =>
        s.id === id
          ? {
              ...s,
              rackType,
              levelLoadLimitsKg: Array.from({ length: s.beamTiers }, () => RACK_SPECS[rackType].maxLoadKg),
            }
          : s,
      ),
    })),

  setPalletCondition: (id, condition) =>
    set((state) => ({
      pallets: state.pallets.map((p) => (p.id === id ? { ...p, condition } : p)),
    })),

  setBoxCondition: (id, condition) =>
    set((state) => ({
      boxes: state.boxes.map((b) => (b.id === id ? { ...b, condition } : b)),
    })),

  updateBoxFields: (id, fields) =>
    set((state) => ({
      boxes: state.boxes.map((b) => {
        if (b.id !== id) return b;
        return {
          ...b,
          ...fields,
          sizeW: fields.sizeW !== undefined ? clamp(Number(fields.sizeW) || b.sizeW, MIN_ITEM_DIM_M, 2.5) : b.sizeW,
          sizeD: fields.sizeD !== undefined ? clamp(Number(fields.sizeD) || b.sizeD, MIN_ITEM_DIM_M, 2.5) : b.sizeD,
          sizeH: fields.sizeH !== undefined ? clamp(Number(fields.sizeH) || b.sizeH, MIN_ITEM_DIM_M, 2.5) : b.sizeH,
        };
      }),
    })),

  addPallet: (shelfId, level, preferredSlot) =>
    set((state) => {
      const shelf = state.shelves.find((s) => s.id === shelfId);
      if (!shelf || !tierActive(shelf, level)) return state;

      const onLevel = state.pallets.filter((p) => p.shelfId === shelfId && p.shelfLevel === level);
      const slotCount = getShelfLevelSlotCount(shelf, level);
      const occupiedSlots = new Set<number>();
      onLevel.forEach((pallet) => occupiedSlots.add(pallet.position));
      state.boxes
        .filter((box) => box.shelfId === shelfId && box.shelfLevel === level && !box.parentPalletId)
        .forEach((box) => occupiedSlots.add(box.position));
      state.items
        .filter((item) => !item.palletId && !item.boxId && item.shelfId === shelfId && (item.shelfLevel ?? 0) === level)
        .forEach((item) => occupiedSlots.add(item.shelfSlot ?? 0));
      const requestedSlot = preferredSlot === undefined ? undefined : Math.floor(Number(preferredSlot));
      const position =
        requestedSlot !== undefined && requestedSlot >= 0 && requestedSlot < slotCount
          ? occupiedSlots.has(requestedSlot)
            ? undefined
            : requestedSlot
          : Array.from({ length: slotCount }, (_, index) => index).find((slot) => !occupiedSlots.has(slot));
      if (position === undefined) return state;
      const slotWidth = getShelfLevelPalletSlotWidth(shelf, level);
      const slotDepth = getShelfLevelPalletSlotDepth(shelf, level);
      return {
        pallets: [
          ...state.pallets,
          {
            id: genId(),
            name: `Палета ${state.pallets.length + 1}`,
            roomId: shelf.roomId ?? state.activeRoomId,
            floorIndex: shelf.floorIndex ?? state.activeFloorIndex,
            shelfId,
            shelfLevel: level,
            position,
            condition: 'normal',
            sizeW: slotWidth,
            sizeD: Math.min(PALLET_DEPTH_M, slotDepth * 0.94),
            sizeH: PALLET_H,
            deckCount: DEFAULT_PALLET_DECK_COUNT,
            weightKg: 10,
            rotation: 0,
          },
        ],
      };
    }),

  addGroundPallet: (position) => {
    let createdId: string | null = null;
    set((state) => {
      const [x, z] = position;
      const zone = getActiveStorageZoneAtPosition(state, position);
      if (!zone) return state;
      if (floorPlacementBlocked(state, '__new_pallet__', position, PALLET_SLOT_X, PALLET_DEPTH_M)) return state;

      pushWarehouseUndoSnapshot(state);
      const id = genId();
      createdId = id;
      return {
        pallets: [
          ...state.pallets,
          {
            id,
            name: `Палета ${state.pallets.length + 1}`,
            ...scopePatch(state),
            shelfId: null,
            shelfLevel: 0,
            position: 0,
            groundPosition: [x, z],
            floorZoneId: zone.id,
            condition: 'normal',
            sizeW: PALLET_SLOT_X,
            sizeD: PALLET_DEPTH_M,
            sizeH: PALLET_H,
            deckCount: DEFAULT_PALLET_DECK_COUNT,
            weightKg: 10,
            rotation: 0,
          },
        ],
        selectedItemId: id,
        selectedObjectType: 'pallet',
        itemInfoOpen: false,
        highlightedItemId: id,
        highlightedObjectType: 'pallet',
      };
    });
    return createdId;
  },

  updatePalletFields: (id, fields) =>
    set((state) => ({
      pallets: state.pallets.map((p) => {
        if (p.id !== id) return p;
        const next = { ...p, ...fields };
        if (fields.weightKg !== undefined) {
          const weightKg = Number(fields.weightKg);
          next.weightKg = Number.isFinite(weightKg) ? Math.max(0, weightKg) : 10;
        }
        if (fields.deckCount !== undefined) {
          const deckCount = Math.round(Number(fields.deckCount));
          next.deckCount = Number.isFinite(deckCount)
            ? clamp(deckCount, MIN_PALLET_DECK_COUNT, MAX_PALLET_DECK_COUNT)
            : DEFAULT_PALLET_DECK_COUNT;
        }
        return next;
      }),
    })),

  removePallet: (id) =>
    set((state) => {
      if (!state.pallets.some((p) => p.id === id)) return state;
      pushWarehouseUndoSnapshot(state);
      const { [id]: _, ...restTargets } = state.layerAddTargetByPallet;
      const boxIdsOnPallet = new Set(state.boxes.filter(b => b.parentPalletId === id).map(b => b.id));
      return {
        pallets: state.pallets.filter((p) => p.id !== id),
        boxes: state.boxes.filter((b) => b.parentPalletId !== id),
        items: state.items.filter((i) => i.palletId !== id && (!i.boxId || !boxIdsOnPallet.has(i.boxId))),
        layerAddTargetByPallet: restTargets,
        selectedItemId: null,
        selectedObjectType: null,
      };
    }),

  setPalletSize: (id, dims) =>
    set((state) => ({
      pallets: state.pallets.map((p) => {
        if (p.id !== id) return p;
        const shelf = state.shelves.find((s) => s.id === p.shelfId);
        const slotWidth = shelf ? getShelfLevelPalletSlotWidth(shelf, p.shelfLevel) : PALLET_SLOT_X;
        const slotDepth = shelf ? getShelfLevelPalletSlotDepth(shelf, p.shelfLevel) : undefined;
        const current = getPalletRenderSize(p, shelf, slotWidth, slotDepth);
        const next = getPalletRenderSize({ ...current, ...dims }, shelf, slotWidth, slotDepth);
        return { ...p, sizeW: next.sizeW, sizeD: next.sizeD, sizeH: next.sizeH };
      }),
    })),

  addBox: (shelfId, level, parentPalletId) => {
    if (parentPalletId) {
      const pallet = get().pallets.find(row => row.id === parentPalletId);
      return pallet?.shelfId === shelfId && pallet.shelfLevel === level
        ? get().addBoxToPallet(parentPalletId) : null;
    }
    let createdId: string | null = null;
    set((state) => {
      const shelf = state.shelves.find((s) => s.id === shelfId);
      if (!shelf || !tierActive(shelf, level)) return state;

      const onLevel = state.boxes.filter((b) => b.shelfId === shelfId && b.shelfLevel === level);
      const id = genId();
      createdId = id;
      pushWarehouseUndoSnapshot(state);
      return {
        boxes: [
          ...state.boxes,
          {
            id,
            name: `Коробка ${getNextBoxNumber(state.boxes)}`,
            roomId: shelf.roomId ?? state.activeRoomId,
            floorIndex: shelf.floorIndex ?? state.activeFloorIndex,
            shelfId,
            shelfLevel: level,
            position: onLevel.length,
            sizeW: 0.5,
            sizeD: 0.5,
            sizeH: 0.4,
            color: '#d97706',
            condition: 'normal',
            rotation: 0,
            parentPalletId: null,
          }
        ]
      };
    });
    return createdId;
  },

  addBoxToPallet: (palletId) => {
    let createdId: string | null = null;
    set((state) => {
      const pallet = state.pallets.find((p) => p.id === palletId);
      if (!pallet) return state;
      const shelf = pallet.shelfId ? state.shelves.find((s) => s.id === pallet.shelfId) : null;
      const onPallet = state.boxes.filter((b) => b.parentPalletId === pallet.id);
      if (onPallet.length >= MAX_BOXES_PER_PALLET) return state;
      const position = onPallet.reduce((last, box) => Math.max(last, box.position), -1) + 1;
      const id = genId();
      createdId = id;
      pushWarehouseUndoSnapshot(state);
      return {
        boxes: [
          ...state.boxes,
          {
            id,
            name: `Коробка ${getNextBoxNumber(state.boxes)}`,
            roomId: pallet.roomId ?? shelf?.roomId ?? state.activeRoomId,
            floorIndex: pallet.floorIndex ?? shelf?.floorIndex ?? state.activeFloorIndex,
            shelfId: pallet.shelfId || null,
            shelfLevel: pallet.shelfLevel ?? 0,
            position,
            groundPosition: null,
            sizeW: 0.5,
            sizeD: 0.5,
            sizeH: 0.4,
            color: '#d97706',
            condition: 'normal',
            rotation: 0,
            parentPalletId: pallet.id,
          },
        ],
      };
    });
    return createdId;
  },

  addGroundBox: (position) => {
    let createdId: string | null = null;
    set((state) => {
      const [x, z] = position;
      const zone = getActiveStorageZoneAtPosition(state, position);
      if (!zone) return state;
      if (floorPlacementBlocked(state, '__new_box__', position, 0.5, 0.5)) return state;
      const id = genId();
      createdId = id;
      pushWarehouseUndoSnapshot(state);
      return {
        boxes: [
          ...state.boxes,
          {
            id,
            name: `Коробка ${getNextBoxNumber(state.boxes)}`,
            ...scopePatch(state),
            shelfId: null,
            shelfLevel: 0,
            position: 0,
            groundPosition: [x, z],
            sizeW: 0.5,
            sizeD: 0.5,
            sizeH: 0.4,
            color: '#d97706',
            condition: 'normal',
            rotation: 0,
            parentPalletId: null,
          },
        ],
      };
    });
    return createdId;
  },

  duplicateBoxWithContents: (id) => {
    let createdId: string | null = null;
    set(state => {
      const clipboard = captureObject(state, 'box', id);
      const box = clipboard?.boxes[0];
      if (!clipboard || !box) return state;
      const parent = box.parentPalletId ? state.pallets.find(row => row.id === box.parentPalletId) : undefined;
      const shelf = state.shelves.find(row => row.id === (parent?.shelfId ?? box.shelfId));
      const scope = {
        roomId: parent?.roomId ?? shelf?.roomId ?? box.roomId ?? state.activeRoomId,
        floorIndex: parent?.floorIndex ?? shelf?.floorIndex ?? box.floorIndex ?? state.activeFloorIndex,
      };
      let position = 0;
      let ground: [number, number] | null = null;
      const angle = box.rotation || 0;
      const width = Math.abs(Math.cos(angle))*box.sizeW + Math.abs(Math.sin(angle))*box.sizeD;
      const depth = Math.abs(Math.sin(angle))*box.sizeW + Math.abs(Math.cos(angle))*box.sizeD;
      if (parent) {
        const peers = state.boxes.filter(row => row.parentPalletId === parent.id);
        if (peers.length >= MAX_BOXES_PER_PALLET) return state;
        const level = parent.shelfLevel;
        const size = getPalletRenderSize(parent, shelf,
          shelf ? getShelfLevelPalletSlotWidth(shelf, level) : undefined,
          shelf ? getShelfLevelPalletSlotDepth(shelf, level) : undefined);
        if (width > size.sizeW || depth > size.sizeD) return state;
        if (shelf && level < shelf.beamTiers - 1) {
          const heights: number[] = [];
          [...peers.sort((a,b) => a.position - b.position), box].forEach((row, index) => {
            const layer = Math.floor(index / MAX_ITEMS_PER_LAYER);
            heights[layer] = Math.max(heights[layer] ?? 0, row.sizeH);
          });
          if (size.sizeH + heights.reduce((total, height) => total + height + 0.016, 0) > getShelfLevelHeight(shelf, level)) return state;
        }
        position = peers.reduce((last,row) => Math.max(last,row.position), -1) + 1;
      } else if (shelf) {
        const level = box.shelfLevel;
        if (width > getShelfLevelPalletSlotWidth(shelf, level) || depth > getShelfLevelPalletSlotDepth(shelf, level) ||
          (level < shelf.beamTiers - 1 && box.sizeH > getShelfLevelHeight(shelf, level))) return state;
        const occupied = new Set([
          ...state.pallets.filter(row => row.shelfId === shelf.id && row.shelfLevel === level).map(row => row.position),
          ...state.boxes.filter(row => !row.parentPalletId && row.shelfId === shelf.id && row.shelfLevel === level).map(row => row.position),
          ...state.items.filter(row => !row.palletId && !row.boxId && row.shelfId === shelf.id && (row.shelfLevel ?? 0) === level).map(row => row.shelfSlot ?? 0),
        ]);
        position = Array.from({length: getShelfLevelSlotCount(shelf, level)}, (_, index) => index)
          .find(slot => !occupied.has(slot)) ?? -1;
        if (position < 0) return state;
      } else {
        if (!box.groundPosition) return state;
        const [x, z] = box.groundPosition;
        const step = Math.hypot(box.sizeW, box.sizeD) + 0.1;
        const zones = state.floorZones.filter(zone => (zone.roomId ?? state.activeRoomId) === scope.roomId &&
          (zone.floorIndex ?? 0) === scope.floorIndex);
        const offsets: [number, number][] = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]];
        ground = offsets.map(([dx,dz]): [number, number] => [x+step*dx,z+step*dz]).find(point =>
          getStorageZoneAtPosition(zones, point) &&
          !floorPlacementBlocked(state, '__new_box__', point, box.sizeW, box.sizeD, box.rotation, scope)) ?? null;
        if (!ground) return state;
      }
      const copy = pasteObject(clipboard, scope, 0, copyIdGenerator(state), ground ?? undefined);
      numberCopiedBoxes(copy.boxes, state.boxes);
      const inserted = {
        ...copy.boxes[0], parentPalletId: parent?.id ?? null, shelfId: shelf?.id ?? null,
        shelfLevel: parent?.shelfLevel ?? (shelf ? box.shelfLevel : 0), position, groundPosition: ground,
      };
      pushWarehouseUndoSnapshot(state);
      createdId = inserted.id;
      return {
        boxes: [...state.boxes, inserted], items: [...state.items, ...copy.items],
        selectedShelfId: null, selectedItemId: inserted.id, selectedObjectType: 'box',
        highlightedItemId: inserted.id, highlightedObjectType: 'box', itemInfoOpen: true,
      };
    });
    return createdId;
  },

  addGroundItem: (position, kind = 'product') => {
    let createdId: string | null = null;
    set((state) => {
      const [x, z] = position;
      const zone = getActiveStorageZoneAtPosition(state, position);
      if (!zone) return state;
      const isCoil = kind === 'coil';
      const dims = isCoil ? getDefaultCoilDims() : clampItemDims(state.pendingItemDims);
      if (!isCoil && floorPlacementBlocked(state, '__new_item__', position, dims.sizeW, dims.sizeD)) return state;
      const id = genId();
      createdId = id;
      pushWarehouseUndoSnapshot(state);
      const nearbyCoils = state.items.filter((item) => {
        if (item.kind !== 'coil' || !item.coilStackId || !item.groundPosition) return false;
        return isGroundPositionInsideZone(item.groundPosition, zone);
      });
      const stackId = isCoil
        ? nearbyCoils[0]?.coilStackId ?? id
        : null;
      const existingStackBottom = isCoil && stackId
        ? state.items.filter((item) => item.kind === 'coil' && item.coilStackId === stackId && item.layer === 0 && item.groundPosition)
        : [];
      const stackAnchor: [number, number] | null =
        existingStackBottom.length > 0
          ? [
              existingStackBottom.reduce((sum, item) => sum + (item.groundPosition?.[0] ?? 0), 0) / existingStackBottom.length,
              existingStackBottom.reduce((sum, item) => sum + (item.groundPosition?.[1] ?? 0), 0) / existingStackBottom.length,
            ]
          : null;
      const slot = isCoil ? getNextCoilStackSlot(state.items.filter((item) => item.coilStackId === stackId)) : { layer: 0, position: 0 };
      const nextItems: WarehouseItem[] = [
        ...state.items,
        {
          id,
          name: '',
          ...scopePatch(state),
          description: isCoil
            ? 'Бублик из накатанного металла: верхний ряд кладется в промежутки между нижними бубликами.'
            : '',
          color: isCoil ? '#94a3b8' : ITEM_COLORS[state.items.length % ITEM_COLORS.length],
          kind,
          coilStackId: stackId,
          sizeW: dims.sizeW,
          sizeD: dims.sizeD,
          sizeH: dims.sizeH,
          weightKg: 0,
          rotation: 0,
          quantity: 1,
          createdAt: new Date().toISOString(),
          palletId: null,
          boxId: null,
          groundPosition: stackAnchor ?? [x, z],
          layer: slot.layer,
          position: slot.position,
        },
      ];
      const items = isCoil && stackId ? layoutCoilStack(nextItems, stackId) : nextItems;
      return {
        items,
        selectedItemId: id,
        selectedObjectType: 'item',
        itemInfoOpen: true,
        highlightedItemId: id,
        highlightedObjectType: 'item',
      };
    });
    return createdId;
  },

  convertTechnicalGroundBoxToItem: (boxId) => {
    let itemId: string | null = null;
    set((state) => {
      const box = state.boxes.find((b) => b.id === boxId);
      if (!box?.groundPosition) return state;
      const existing = state.items.find((i) => i.boxId === boxId);
      if (existing) {
        itemId = existing.id;
        pushWarehouseUndoSnapshot(state);
        return {
          boxes: state.boxes.filter((b) => b.id !== boxId),
          items: state.items.map((i) =>
            i.id === existing.id
              ? {
                  ...i,
                  boxId: null,
                  palletId: null,
                  roomId: box.roomId ?? state.activeRoomId,
                  floorIndex: box.floorIndex ?? state.activeFloorIndex,
                  groundPosition: box.groundPosition,
                  layer: 0,
                  position: 0,
                }
              : i,
          ),
          addItemTargetPalletId: null,
          selectedItemId: existing.id,
          selectedObjectType: 'item',
          itemInfoOpen: true,
          highlightedItemId: existing.id,
          highlightedObjectType: 'item',
        };
      }

      const id = genId();
      itemId = id;
      const dims = clampItemDims(state.pendingItemDims);
      pushWarehouseUndoSnapshot(state);
      return {
        boxes: state.boxes.filter((b) => b.id !== boxId),
        items: [
          ...state.items,
          {
            id,
            name: '',
            roomId: box.roomId ?? state.activeRoomId,
            floorIndex: box.floorIndex ?? state.activeFloorIndex,
            description: '',
            color: ITEM_COLORS[state.items.length % ITEM_COLORS.length],
            kind: 'product',
            coilStackId: null,
            sizeW: dims.sizeW,
            sizeD: dims.sizeD,
            sizeH: dims.sizeH,
            weightKg: 0,
            rotation: 0,
            quantity: 1,
            createdAt: new Date().toISOString(),
            palletId: null,
            boxId: null,
            groundPosition: box.groundPosition,
            layer: 0,
            position: 0,
          },
        ],
        addItemTargetPalletId: null,
        selectedItemId: id,
        selectedObjectType: 'item',
        itemInfoOpen: true,
        highlightedItemId: id,
        highlightedObjectType: 'item',
      };
    });
    return itemId;
  },

  placePendingItemOnFloor: id => {
    const state = get();
    const item = state.items.find(row => row.id === id);
    if (!item?.pendingPlacement || item.boxId || item.palletId || item.shelfId || item.groundPosition) return false;
    const scope = { roomId: item.roomId ?? state.activeRoomId, floorIndex: item.floorIndex ?? 0 };
    if (scope.roomId !== state.activeRoomId || scope.floorIndex !== state.activeFloorIndex) return false;
    const [x,z] = item.pendingPlacement;
    const step = Math.hypot(item.sizeW,item.sizeD) + .1;
    const radius = Math.hypot(item.sizeW,item.sizeD) / 2;
    const floor = state.floorPlan;
    for (let ring = 0; ring <= 12; ring++) {
      for (let dx = -ring; dx <= ring; dx++) for (let dz = -ring; dz <= ring; dz++) {
        if (Math.max(Math.abs(dx),Math.abs(dz)) !== ring) continue;
        const position: [number,number] = [x+dx*step,z+dz*step];
        if (Math.abs(position[0]-floor.centerX)+radius > floor.width/2 ||
            Math.abs(position[1]-floor.centerZ)+radius > floor.depth/2 ||
            floorPlacementBlocked(state,id,position,item.sizeW,item.sizeD,item.rotation,scope)) continue;
        pushWarehouseUndoSnapshot(state);
        set({items:state.items.map(row => row.id === id ? {...row,groundPosition:position,pendingPlacement:null,layer:0,position:0} : row)});
        return true;
      }
    }
    return false;
  },

  removeBox: (id) =>
    set((state) => {
      if (!state.boxes.some((b) => b.id === id)) return state;
      pushWarehouseUndoSnapshot(state);
      return {
        boxes: state.boxes.filter((b) => b.id !== id),
        items: state.items.filter((i) => i.boxId !== id),
        selectedItemId: null,
        selectedObjectType: null,
        highlightedItemId: null,
        highlightedObjectType: null,
      };
    }),

  unpackBox: (id, targetId) => {
    let unpacked = false;
    set(state => {
      const box = state.boxes.find(row => row.id === id);
      const target = targetId ? state.boxes.find(row => row.id === targetId) : undefined;
      if (!box || targetId === id || (targetId && !target)) return state;
      const anchor = getBoxWorldXZ(box, state.shelves, state.pallets)
        ?? [state.floorPlan.centerX, state.floorPlan.centerZ] as [number, number];
      const siblings = target ? state.items.filter(row => row.boxId === target.id) : [];
      const changes = new Map<string, WarehouseItem>();
      for (const item of state.items.filter(row => row.boxId === id)) {
        const slot = target ? findSlot(siblings) : { layer: 0, position: 0 };
        if (!slot) return state;
        const parent = target ?? box;
        const next: WarehouseItem = {
          ...item,
          ...slot,
          boxId: target?.id ?? null,
          pendingPlacement: target ? null : anchor,
          coilStackId: null,
          palletId: null,
          shelfId: null,
          shelfLevel: 0,
          shelfSlot: 0,
          groundPosition: null,
          floorZoneId: null,
          roomId: parent.roomId ?? state.activeRoomId,
          floorIndex: parent.floorIndex ?? state.activeFloorIndex,
        };
        siblings.push(next);
        changes.set(item.id, next);
      }
      pushWarehouseUndoSnapshot(state);
      unpacked = true;
      return {
        boxes: state.boxes.filter(row => row.id !== id),
        items: state.items.map(row => changes.get(row.id) ?? row),
        addItemTargetPalletId: null,
        selectedItemId: null,
        selectedObjectType: null,
        itemInfoOpen: false,
        highlightedItemId: null,
        highlightedObjectType: null,
      };
    });
    return unpacked;
  },

  prepareNextLayerOnPallet: (palletId) =>
    set((state) => {
      const existing = state.items.filter((i) => i.palletId === palletId);
      const maxL = existing.length > 0 ? Math.max(...existing.map((i) => i.layer)) : -1;
      const nextL = maxL + 1;
      if (nextL >= MAX_LAYERS_PER_PALLET) return state;
      return {
        layerAddTargetByPallet: { ...state.layerAddTargetByPallet, [palletId]: nextL },
      };
    }),

  clearLayerAddTargetOnPallet: (palletId) =>
    set((state) => {
      const { [palletId]: _, ...rest } = state.layerAddTargetByPallet;
      return { layerAddTargetByPallet: rest };
    }),

  addItem: (targetId, name, color, description = '', dimsOverride, isBox = false, weightKg = 0, oneCId = '', quantity = 1, batchNumber = '') => {
    let newId: string | null = null;
    set((state) => {
      const shelfTarget = !isBox ? parseShelfItemTargetId(targetId) : null;
      const target = shelfTarget
        ? state.shelves.find((s) => s.id === shelfTarget.shelfId)
        : isBox
          ? state.boxes.find(b => b.id === targetId)
          : state.pallets.find((p) => p.id === targetId);
      if (!target) return state;
      const shelf = shelfTarget
        ? target as Shelf
        : 'shelfId' in target && target.shelfId
          ? state.shelves.find((s) => s.id === target.shelfId)
          : undefined;
      // Floor pallets have no shelf; a dangling shelf reference is still invalid.
      const floorPallet = !isBox && !shelfTarget && !(target as Pallet).shelfId &&
        (target as Pallet).groundPosition?.every(Number.isFinite);
      if (!isBox && !shelf && !floorPallet) return state;
      if (
        shelfTarget &&
        (shelfTarget.level >= (target as Shelf).beamTiers ||
          !isShelfSlotInBounds(target as Shelf, shelfTarget.level, shelfTarget.slot))
      ) return state;

      const existing = state.items.filter((i) => shelfTarget
        ? !i.palletId && !i.boxId && i.shelfId === shelfTarget.shelfId && (i.shelfLevel ?? 0) === shelfTarget.level && (i.shelfSlot ?? 0) === shelfTarget.slot
        : isBox ? i.boxId === targetId : i.palletId === targetId);
      const forced = state.layerAddTargetByPallet[targetId];
      let nextTargets = { ...state.layerAddTargetByPallet };

      let slot: { layer: number; position: number } | null = isBox ? nextBoxPosition(existing) : null;

      if (!isBox && forced !== undefined) {
        if (forced >= 0 && forced < MAX_LAYERS_PER_PALLET) {
          const onForced = existing.filter((i) => i.layer === forced);
          if (onForced.length < MAX_ITEMS_PER_LAYER) {
            slot = { layer: forced, position: onForced.length };
          } else {
            const { [targetId]: __, ...rest } = nextTargets;
            nextTargets = rest;
            slot = findSlot(existing);
          }
        } else {
          const { [targetId]: __, ...rest } = nextTargets;
          nextTargets = rest;
          slot = findSlot(existing);
        }
      }

      if (!slot) {
        slot = findSlot(existing);
      }

      if (!slot) return state;

      const requestedDims = {
        ...state.pendingItemDims,
        ...dimsOverride,
      };
      const dims = isBox ? requestedDims : clampItemDims(requestedDims);

      const units = Math.max(1, Math.floor(Number(quantity) || 1));
      if (isBox && (!Number.isSafeInteger(quantity) || quantity < 1 ||
        getBoxAvailableUnits(target as Box, existing, dims) < units)) return state;

      // Simple fit check updated for box/pallet
      if (!isBox && !shelfTarget) {
        const pallet = target as Pallet;
        if (shelf && !canFitItemUnderUpperBeam(pallet, shelf, existing, slot, dims.sizeH)) {
           const { [targetId]: __, ...rest } = nextTargets;
           return { layerAddTargetByPallet: rest };
        }
      }
      if (shelfTarget && shelf && slot.layer * (dims.sizeH + ITEM_LAYER_GAP_M) + dims.sizeH > Math.max(MIN_ITEM_DIM_M, getShelfLevelHeight(shelf, shelfTarget.level) - SHELF_BEAM_H_M)) {
        return state;
      }

      const id = genId();
      newId = id;
      const targetRoomId = shelfTarget
        ? (target as Shelf).roomId
        : target.roomId;
      const targetFloorIndex = shelfTarget
        ? (target as Shelf).floorIndex
        : target.floorIndex;

      return {
        layerAddTargetByPallet: nextTargets,
        items: [
          ...state.items,
          {
            id,
            name,
            roomId: target.roomId ?? state.activeRoomId,
            floorIndex: target.floorIndex ?? state.activeFloorIndex,
            description: description ?? '',
            color: color || ITEM_COLORS[state.items.length % ITEM_COLORS.length],
            kind: 'product',
            coilStackId: null,
            sizeW: dims.sizeW,
            sizeD: dims.sizeD,
            sizeH: dims.sizeH,
            weightKg: Number.isFinite(Number(weightKg)) ? Math.max(0, Number(weightKg)) : 0,
            oneCId: oneCId || '',
            rotation: 0,
            quantity: units,
            batchNumber: batchNumber.trim().slice(0,120),
            createdAt: new Date().toISOString(),
            palletId: isBox || shelfTarget ? null : targetId,
            boxId: isBox ? targetId : null,
            shelfId: shelfTarget ? shelfTarget.shelfId : null,
            shelfLevel: shelfTarget ? shelfTarget.level : 0,
            shelfSlot: shelfTarget ? shelfTarget.slot : 0,
            groundPosition: null,
            layer: slot.layer,
            position: slot.position,
          },
        ],
      };
    });
    return newId;
  },

  updateItemFields: (id, fields) =>
    set((state) => {
      const updated = state.items.map((i) => {
        if (i.id !== id) return i;
        let merged = { ...i, ...fields };
        if (
          fields.sizeW !== undefined ||
          fields.sizeD !== undefined ||
          fields.sizeH !== undefined
        ) {
          const c = i.kind === 'coil' ? clampCoilDims({
            sizeW: merged.sizeW,
            sizeD: merged.sizeD,
            sizeH: merged.sizeH,
          }) : clampItemDims({
            sizeW: merged.sizeW,
            sizeD: merged.sizeD,
            sizeH: merged.sizeH,
          });
          merged = { ...merged, sizeW: c.sizeW, sizeD: c.sizeD, sizeH: c.sizeH };
        }
        if (fields.weightKg !== undefined) {
          const w = Number(merged.weightKg);
          merged = { ...merged, weightKg: Number.isFinite(w) ? Math.max(0, w) : 0 };
        }
        if (fields.quantity !== undefined) {
          const quantity = Number(merged.quantity);
          merged = { ...merged, quantity: Number.isFinite(quantity) ? Math.round(Math.max(0,quantity)*1000)/1000 : 0 };
        }
        return merged;
      });
      const changed = updated.find((item) => item.id === id);
      if (changed?.kind === 'coil' && changed.coilStackId) {
        return { items: layoutCoilStack(updated, changed.coilStackId) };
      }
      return { items: updated };
    }),

  quickFillPallet: (palletId, count) =>
    set((state) => {
      const pallet = state.pallets.find((p) => p.id === palletId);
      if (!pallet) return state;
      const shelf = state.shelves.find((s) => s.id === pallet.shelfId);
      if (!shelf) return state;

      let current = state.items.filter((i) => i.palletId === palletId);
      const newItems: WarehouseItem[] = [];
      const dims = clampItemDims(state.pendingItemDims);

      for (let i = 0; i < count; i++) {
        const slot = findSlot(current);
        if (!slot) break;
        if (!canFitItemUnderUpperBeam(pallet, shelf, current, slot, dims.sizeH)) break;
        const item: WarehouseItem = {
            id: genId(),
            name: 'Товар',
            roomId: pallet.roomId ?? shelf.roomId ?? state.activeRoomId,
            floorIndex: pallet.floorIndex ?? shelf.floorIndex ?? state.activeFloorIndex,
            description: '',
            color: ITEM_COLORS[(state.items.length + newItems.length) % ITEM_COLORS.length],
            kind: 'product',
            coilStackId: null,
            sizeW: dims.sizeW,
          sizeD: dims.sizeD,
          sizeH: dims.sizeH,
          weightKg: 0,
          rotation: 0,
          boxId: null,
          quantity: 1,
          createdAt: new Date().toISOString(),
          palletId,
          layer: slot.layer,
          position: slot.position,
        };
        newItems.push(item);
        current = [...current, item];
      }

      if (newItems.length === 0) return state;
      return { items: [...state.items, ...newItems] };
    }),

  removeItem: (id) =>
    set((state) => {
      const removed = state.items.find((i) => i.id === id);
      if (!removed) return state;
      pushWarehouseUndoSnapshot(state);
      let items = state.items.filter((i) => i.id !== id);
      if (removed?.kind === 'coil' && removed.coilStackId) {
        items = layoutCoilStack(items, removed.coilStackId);
      }
      return {
        items,
        selectedItemId: state.selectedItemId === id ? null : state.selectedItemId,
        selectedObjectType: state.selectedItemId === id ? null : state.selectedObjectType,
        itemInfoOpen: state.selectedItemId === id ? false : state.itemInfoOpen,
        highlightedItemId: state.highlightedItemId === id ? null : state.highlightedItemId,
        highlightedObjectType: state.highlightedItemId === id ? null : state.highlightedObjectType,
      };
    }),

  moveItemToPallet: (itemId, targetPalletId) => {
    let success = false;
    set((state) => {
      const item = state.items.find((i) => i.id === itemId);
      const targetPallet = state.pallets.find((p) => p.id === targetPalletId);
      if (!item || !targetPallet) return state;
      if (item.palletId === targetPalletId) {
        success = true;
        return state;
      }
      const existingOnTarget = state.items.filter(
        (i) => i.palletId === targetPalletId && i.id !== itemId,
      );
      const slot = findSlot(existingOnTarget);
      if (!slot) return state;
      const shelf = targetPallet.shelfId
        ? state.shelves.find((s) => s.id === targetPallet.shelfId)
        : null;
      if (shelf && !canFitItemUnderUpperBeam(targetPallet, shelf, existingOnTarget, slot, item.sizeH)) {
        return state;
      }
      success = true;
      return {
        items: state.items.map((i) =>
          i.id === itemId
            ? {
                ...i,
                palletId: targetPalletId,
                boxId: null,
                shelfId: null,
                shelfLevel: 0,
                shelfSlot: 0,
                groundPosition: null,
                floorZoneId: null,
                roomId: targetPallet.roomId ?? shelf?.roomId ?? state.activeRoomId,
                floorIndex: targetPallet.floorIndex ?? shelf?.floorIndex ?? state.activeFloorIndex,
                layer: slot.layer,
                position: slot.position,
              }
            : i,
        ),
      };
    });
    return success;
  },

  moveItemToBox: (itemId, targetBoxId) => {
    let success = false;
    set((state) => {
      const item = state.items.find((i) => i.id === itemId);
      const targetBox = state.boxes.find((b) => b.id === targetBoxId);
      if (!item || !targetBox) return state;
      if (item.boxId === targetBoxId) {
        success = true;
        return state;
      }

      const existingOnTarget = state.items.filter((i) => i.boxId === targetBoxId && i.id !== itemId);
      const slot = findSlot(existingOnTarget);
      if (!slot) return state;

      pushWarehouseUndoSnapshot(state);
      success = true;
      return {
        items: state.items.map((i) =>
          i.id === itemId
            ? {
                ...i,
                palletId: null,
                boxId: targetBoxId,
                pendingPlacement: null,
                coilStackId: null,
                shelfId: null,
                shelfLevel: 0,
                shelfSlot: 0,
                groundPosition: null,
                floorZoneId: null,
                roomId: targetBox.roomId ?? state.activeRoomId,
                floorIndex: targetBox.floorIndex ?? state.activeFloorIndex,
                layer: slot.layer,
                position: slot.position,
              }
            : i,
        ),
        selectedItemId: itemId,
        selectedObjectType: 'item',
        itemInfoOpen: false,
        highlightedItemId: itemId,
        highlightedObjectType: 'item',
      };
    });
    return success;
  },

  moveItemToShelf: (itemId, targetShelfId, targetShelfLevel, targetShelfSlot) => {
    let success = false;
    set((state) => {
      const item = state.items.find((i) => i.id === itemId);
      const shelf = state.shelves.find((s) => s.id === targetShelfId);
      if (!item || !shelf) return state;
      const preferredLevel =
        typeof targetShelfLevel === 'number'
          ? Math.max(0, Math.min(shelf.beamTiers - 1, Math.floor(targetShelfLevel)))
          : null;

      const stackName = normalizeStackName(item.name);
      const stackTarget = stackName
        ? state.items.find(
            (i) =>
              i.id !== item.id &&
              normalizeStackName(i.name) === stackName && (i.batchNumber || '') === (item.batchNumber || '') &&
              (i.kind ?? 'product') === (item.kind ?? 'product') &&
              !i.palletId &&
              !i.boxId &&
              i.shelfId === shelf.id &&
              (preferredLevel === null || (i.shelfLevel ?? 0) === preferredLevel),
          )
        : null;

      if (stackTarget) {
        success = true;
        const addedQuantity = stockQuantity(item.quantity);
        return {
          items: state.items
            .filter((i) => i.id !== item.id)
            .map((i) =>
              i.id === stackTarget.id
                ? { ...i, quantity: stockQuantity(stockQuantity(i.quantity) + addedQuantity) }
                : i,
            ),
          selectedItemId: stackTarget.id,
          selectedObjectType: 'item',
          itemInfoOpen: false,
          highlightedItemId: stackTarget.id,
          highlightedObjectType: 'item',
        };
      }

      const rawPreferredSlot =
        typeof targetShelfSlot === 'number'
          ? Math.max(0, Math.floor(targetShelfSlot))
          : null;
      const levelsToTry =
        preferredLevel === null
          ? activeTiers(shelf)
          : [preferredLevel];
      for (const level of levelsToTry) {
        if (!tierActive(shelf, level)) continue;
        const slotCount = getShelfLevelSlotCount(shelf, level);
        const preferredSlot = rawPreferredSlot === null ? null : Math.min(slotCount - 1, rawPreferredSlot);
        const slotsToTry = preferredSlot === null ? Array.from({ length: slotCount }, (_, index) => index) : [preferredSlot];
        for (const shelfSlot of slotsToTry) {
          const existing = state.items.filter(
            (i) =>
              i.id !== itemId &&
              !i.palletId &&
              !i.boxId &&
              i.shelfId === shelf.id &&
              (i.shelfLevel ?? 0) === level &&
              (i.shelfSlot ?? 0) === shelfSlot,
          );
          const slot = findSlot(existing);
          if (!slot) continue;
          if (
            slot.layer * (item.sizeH + ITEM_LAYER_GAP_M) + item.sizeH >
            Math.max(MIN_ITEM_DIM_M, getShelfLevelHeight(shelf, level) - SHELF_BEAM_H_M)
          ) {
            continue;
          }

          success = true;
          return {
            items: state.items.map((i) =>
              i.id === itemId
                ? {
                    ...i,
                    palletId: null,
                    boxId: null,
                    shelfId: shelf.id,
                    shelfLevel: level,
                    shelfSlot,
                    groundPosition: null,
                    floorZoneId: null,
                    roomId: shelf.roomId ?? state.activeRoomId,
                    floorIndex: shelf.floorIndex ?? state.activeFloorIndex,
                    layer: slot.layer,
                    position: slot.position,
                  }
                : i,
            ),
            selectedItemId: itemId,
            selectedObjectType: 'item',
            itemInfoOpen: false,
            highlightedItemId: itemId,
            highlightedObjectType: 'item',
          };
        }
      }

      return state;
    });
    return success;
  },

  moveBoxToShelf: (boxId, targetShelfId, targetShelfLevel, targetShelfSlot) => {
    let success = false;
    set((state) => {
      const box = state.boxes.find((b) => b.id === boxId);
      const shelf = state.shelves.find((s) => s.id === targetShelfId);
      if (!box || !shelf) return state;

      const preferredLevel =
        typeof targetShelfLevel === 'number'
          ? Math.max(0, Math.min(shelf.beamTiers - 1, Math.floor(targetShelfLevel)))
          : null;
      const rawPreferredSlot =
        typeof targetShelfSlot === 'number'
          ? Math.max(0, Math.floor(targetShelfSlot))
          : null;
      const levelsToTry =
        preferredLevel === null
          ? activeTiers(shelf)
          : [preferredLevel];

      for (const level of levelsToTry) {
        if (!tierActive(shelf, level)) continue;
        const slotCount = getShelfLevelSlotCount(shelf, level);
        const preferredSlot = rawPreferredSlot === null ? null : Math.min(slotCount - 1, rawPreferredSlot);
        const slotsToTry = preferredSlot === null ? Array.from({ length: slotCount }, (_, index) => index) : [preferredSlot];
        for (const shelfSlot of slotsToTry) {
          const slotHasPallet = state.pallets.some(
            (p) => p.shelfId === shelf.id && p.shelfLevel === level && p.position === shelfSlot,
          );
          const slotHasDirectBox = state.boxes.some(
            (b) =>
              b.id !== box.id &&
              !b.parentPalletId &&
              b.shelfId === shelf.id &&
              b.shelfLevel === level &&
              b.position === shelfSlot,
          );
          const slotHasDirectItem = state.items.some(
            (i) =>
              !i.palletId &&
              !i.boxId &&
              i.shelfId === shelf.id &&
              (i.shelfLevel ?? 0) === level &&
              (i.shelfSlot ?? 0) === shelfSlot,
          );
          if (slotHasPallet || slotHasDirectBox || slotHasDirectItem) continue;

          pushWarehouseUndoSnapshot(state);
          success = true;
          return {
            boxes: state.boxes.map((b) =>
              b.id === box.id
                ? {
                    ...b,
                    roomId: shelf.roomId ?? state.activeRoomId,
                    floorIndex: shelf.floorIndex ?? state.activeFloorIndex,
                    shelfId: shelf.id,
                    shelfLevel: level,
                    position: shelfSlot,
                    parentPalletId: null,
                    groundPosition: null,
                  }
                : b,
            ),
            items: state.items.map((i) =>
              i.boxId === box.id
                ? {
                    ...i,
                    roomId: shelf.roomId ?? state.activeRoomId,
                    floorIndex: shelf.floorIndex ?? state.activeFloorIndex,
                    groundPosition: null,
                    floorZoneId: null,
                  }
                : i,
            ),
            selectedItemId: box.id,
            selectedObjectType: 'box',
            itemInfoOpen: false,
            highlightedItemId: box.id,
            highlightedObjectType: 'box',
          };
        }
      }

      return state;
    });
    return success;
  },

  movePalletToShelf: (palletId, targetShelfId, targetShelfLevel, targetShelfSlot) => {
    let success = false;
    set((state) => {
      const pallet = state.pallets.find((p) => p.id === palletId || p.name === palletId);
      const shelf = state.shelves.find((s) => s.id === targetShelfId);
      if (!pallet || !shelf) return state;

      const preferredLevel =
        typeof targetShelfLevel === 'number'
          ? Math.max(0, Math.min(shelf.beamTiers - 1, Math.floor(targetShelfLevel)))
          : null;
      const rawPreferredSlot =
        typeof targetShelfSlot === 'number'
          ? Math.max(0, Math.floor(targetShelfSlot))
          : null;
      const levelsToTry =
        preferredLevel === null
          ? activeTiers(shelf)
          : [preferredLevel];

      for (const level of levelsToTry) {
        if (!tierActive(shelf, level)) continue;
        const slotCount = getShelfLevelSlotCount(shelf, level);
        const preferredSlot = rawPreferredSlot === null ? null : Math.min(slotCount - 1, rawPreferredSlot);
        const slotsToTry = preferredSlot === null ? Array.from({ length: slotCount }, (_, index) => index) : [preferredSlot];
        for (const shelfSlot of slotsToTry) {
          const slotHasPallet = state.pallets.some(
            (p) => p.id !== pallet.id && p.shelfId === shelf.id && p.shelfLevel === level && p.position === shelfSlot,
          );
          const slotHasDirectBox = state.boxes.some(
            (b) =>
              !b.parentPalletId &&
              b.shelfId === shelf.id &&
              b.shelfLevel === level &&
              b.position === shelfSlot,
          );
          const slotHasDirectItem = state.items.some(
            (i) =>
              !i.palletId &&
              !i.boxId &&
              i.shelfId === shelf.id &&
              (i.shelfLevel ?? 0) === level &&
              (i.shelfSlot ?? 0) === shelfSlot,
          );
          if (slotHasPallet || slotHasDirectBox || slotHasDirectItem) continue;

          pushWarehouseUndoSnapshot(state);
          success = true;
          return {
            pallets: state.pallets.map((p) =>
              p.id === pallet.id
                ? {
                    ...p,
                    roomId: shelf.roomId ?? state.activeRoomId,
                    floorIndex: shelf.floorIndex ?? state.activeFloorIndex,
                    shelfId: shelf.id,
                    shelfLevel: level,
                    position: shelfSlot,
                    groundPosition: null,
                    floorZoneId: null,
                    sizeW: getShelfLevelPalletSlotWidth(shelf, level),
                    sizeD: Math.min(PALLET_DEPTH_M, getShelfLevelPalletSlotDepth(shelf, level) * 0.94),
                  }
                : p,
            ),
            boxes: state.boxes.map((b) =>
              b.parentPalletId === pallet.id
                ? {
                    ...b,
                    roomId: shelf.roomId ?? state.activeRoomId,
                    floorIndex: shelf.floorIndex ?? state.activeFloorIndex,
                    shelfId: shelf.id,
                    shelfLevel: level,
                    groundPosition: null,
                  }
                : b,
            ),
            items: state.items.map((i) =>
              i.palletId === pallet.id
                ? {
                    ...i,
                    roomId: shelf.roomId ?? state.activeRoomId,
                    floorIndex: shelf.floorIndex ?? state.activeFloorIndex,
                    groundPosition: null,
                    floorZoneId: null,
                  }
                : i,
            ),
            selectedItemId: pallet.id,
            selectedObjectType: 'pallet',
            itemInfoOpen: false,
            highlightedItemId: pallet.id,
            highlightedObjectType: 'pallet',
          };
        }
      }

      return state;
    });
    return success;
  },

  moveItemToFloorZone: (itemId, targetZoneId) => {
    let success = false;
    set((state) => {
      const item = state.items.find((i) => i.id === itemId);
      const zone = state.floorZones.find((z) => z.id === targetZoneId || z.name === targetZoneId);
      if (!item || !zone) return state;

      const stackName = normalizeStackName(item.name);
      const stackTarget = stackName
        ? state.items.find(
            (i) =>
              i.id !== item.id &&
              normalizeStackName(i.name) === stackName && (i.batchNumber || '') === (item.batchNumber || '') &&
              (i.kind ?? 'product') === (item.kind ?? 'product') &&
              isItemOnFloorInsideZone(i, zone, state.activeRoomId, state.activeFloorIndex),
          )
        : null;

      if (stackTarget) {
        success = true;
        const addedQuantity = stockQuantity(item.quantity);
        return {
          items: state.items
            .filter((i) => i.id !== item.id)
            .map((i) =>
              i.id === stackTarget.id
                ? {
                    ...i,
                    quantity: stockQuantity(stockQuantity(i.quantity) + addedQuantity),
                    floorZoneId: zone.id,
                  }
                : i,
            ),
          selectedItemId: stackTarget.id,
          selectedObjectType: 'item',
          itemInfoOpen: false,
          highlightedItemId: stackTarget.id,
          highlightedObjectType: 'item',
        };
      }

      const occupiedCount = countFloorZoneOccupants(zone, state.items, state.boxes, state.pallets, { itemId });
      const [x, z] = nextFloorPositionInZone(zone, occupiedCount);

      success = true;
      const movedItems = state.items.map((i) =>
        i.id === itemId
          ? {
              ...i,
              palletId: null,
              boxId: null,
              shelfId: null,
              shelfLevel: 0,
              shelfSlot: 0,
              groundPosition: [x, z] as [number, number],
              floorZoneId: zone.id,
              roomId: zone.roomId ?? state.activeRoomId,
              floorIndex: zone.floorIndex ?? state.activeFloorIndex,
              layer: 0,
              position: 0,
            }
          : i,
      );
      const moved = movedItems.find((i) => i.id === itemId);
      return {
        items: moved?.kind === 'coil' && moved.coilStackId ? layoutCoilStack(movedItems, moved.coilStackId) : movedItems,
        selectedItemId: itemId,
        selectedObjectType: 'item',
        itemInfoOpen: false,
        highlightedItemId: itemId,
        highlightedObjectType: 'item',
      };
    });
    return success;
  },

  movePalletToFloorZone: (palletId, targetZoneId) => {
    let success = false;
    set((state) => {
      const pallet = state.pallets.find((p) => p.id === palletId || p.name === palletId);
      const zone = state.floorZones.find((z) => z.id === targetZoneId || z.name === targetZoneId);
      if (!pallet || !zone) return state;

      const occupiedCount = countFloorZoneOccupants(zone, state.items, state.boxes, state.pallets, { palletId: pallet.id });
      const [x, z] = nextFloorPositionInZone(zone, occupiedCount);

      success = true;
      return {
        pallets: state.pallets.map((p) =>
          p.id === pallet.id
            ? {
                ...p,
                shelfId: null,
                shelfLevel: 0,
                position: 0,
                groundPosition: [x, z] as [number, number],
                floorZoneId: zone.id,
                roomId: zone.roomId ?? state.activeRoomId,
                floorIndex: zone.floorIndex ?? state.activeFloorIndex,
              }
            : p,
        ),
        boxes: state.boxes.map((box) =>
          box.parentPalletId === pallet.id
            ? {
                ...box,
                shelfId: null,
                groundPosition: null,
                roomId: zone.roomId ?? state.activeRoomId,
                floorIndex: zone.floorIndex ?? state.activeFloorIndex,
              }
            : box,
        ),
        items: state.items.map((item) =>
          item.palletId === pallet.id
            ? {
                ...item,
                shelfId: null,
                groundPosition: null,
                floorZoneId: null,
                roomId: zone.roomId ?? state.activeRoomId,
                floorIndex: zone.floorIndex ?? state.activeFloorIndex,
              }
            : item,
        ),
        selectedItemId: pallet.id,
        selectedObjectType: 'pallet',
        itemInfoOpen: false,
        highlightedItemId: pallet.id,
        highlightedObjectType: 'pallet',
      };
    });
    return success;
  },

  moveSelectedObjectToPosition: (position, allowDetachToFloor = false) => {
    let result: 'ok' | 'no-selection' | 'not-ground' | 'not-storage-zone' | 'drag-shelf' = 'no-selection';
    set((state) => {
      const zone = getActiveStorageZoneAtPosition(state, position);
      const selectedId = state.selectedItemId;
      const selectedType = state.selectedObjectType;

      if (state.selectedShelfId) {
        result = 'drag-shelf';
        return state;
      }

      if (!selectedId || !selectedType) return state;

      if (selectedType === 'sceneObject') {
        const sceneObject = state.sceneObjects.find((object) => object.id === selectedId);
        if (!sceneObject || sceneObject.id.startsWith('plan2d:')) return state;
        pushWarehouseUndoSnapshot(state);
        result = 'ok';
        return {
          sceneObjects: state.sceneObjects.map((object) =>
            object.id === sceneObject.id
              ? {
                  ...object,
                  ...scopePatch(state),
                  position: [position[0], state.activeFloorIndex * 3.2, position[1]] as [number, number, number],
                }
              : object,
          ),
        };
      }

      if (selectedType === 'zone') {
        const floorZone = state.floorZones.find((z) => z.id === selectedId);
        if (!floorZone) return state;
        const width = floorZone.maxX - floorZone.minX;
        const depth = floorZone.maxZ - floorZone.minZ;
        const currentCenterX = (floorZone.minX + floorZone.maxX) / 2;
        const currentCenterZ = (floorZone.minZ + floorZone.maxZ) / 2;
        const dx = position[0] - currentCenterX;
        const dz = position[1] - currentCenterZ;
        pushWarehouseUndoSnapshot(state);
        result = 'ok';
        return {
          floorZones: state.floorZones.map((z) =>
            z.id === floorZone.id
              ? {
                  ...z,
                  ...scopePatch(state),
                  minX: position[0] - width / 2,
                  maxX: position[0] + width / 2,
                  minZ: position[1] - depth / 2,
                  maxZ: position[1] + depth / 2,
                  points:
                    Array.isArray(floorZone.points) && floorZone.points.length >= 3
                      ? floorZone.points.map(([x, z]) => [x + dx, z + dz] as [number, number])
                      : undefined,
                  parts: Array.isArray(floorZone.parts)
                    ? floorZone.parts.map((part) => ({
                        minX: part.minX + dx,
                        maxX: part.maxX + dx,
                        minZ: part.minZ + dz,
                        maxZ: part.maxZ + dz,
                        points: Array.isArray(part.points)
                          ? part.points.map(([x, z]) => [x + dx, z + dz] as [number, number])
                          : undefined,
                      }))
                    : undefined,
                }
              : z,
          ),
        };
      }

      if (!zone && !allowDetachToFloor) {
        result = 'not-storage-zone';
        return state;
      }

      if (selectedType === 'pallet') {
        const pallet = state.pallets.find((p) => p.id === selectedId);
        if (!pallet) return state;
        if (!allowDetachToFloor && (pallet.shelfId || !pallet.groundPosition)) {
          result = 'not-ground';
          return state;
        }
        pushWarehouseUndoSnapshot(state);
        result = 'ok';
        return {
          pallets: state.pallets.map((p) =>
            p.id === pallet.id
              ? {
                  ...p,
                  ...scopePatch(state),
                  shelfId: null,
                  groundPosition: position,
                  floorZoneId: zone?.id ?? null,
                }
              : p,
          ),
        };
      }

      if (selectedType === 'box') {
        const box = state.boxes.find((b) => b.id === selectedId);
        if (!box) return state;
        if (!allowDetachToFloor && (box.shelfId || box.parentPalletId || !box.groundPosition)) {
          result = 'not-ground';
          return state;
        }
        if (floorPlacementBlocked(state, box.id, position, box.sizeW, box.sizeD, box.rotation ?? 0)) return state;
        pushWarehouseUndoSnapshot(state);
        result = 'ok';
        return {
          boxes: state.boxes.map((b) =>
            b.id === box.id
              ? {
                  ...b,
                  ...scopePatch(state),
                  shelfId: null,
                  parentPalletId: null,
                  groundPosition: position,
                }
              : b,
          ),
          items: state.items.map(item => item.boxId === box.id ? {
            ...item, ...scopePatch(state), groundPosition: null, floorZoneId: null,
          } : item),
        };
      }

      if (selectedType === 'item') {
        const item = state.items.find((i) => i.id === selectedId);
        if (!item) return state;
        if (!allowDetachToFloor && (item.palletId || item.boxId || item.shelfId || !item.groundPosition)) {
          result = 'not-ground';
          return state;
        }
        pushWarehouseUndoSnapshot(state);
        result = 'ok';
        const sourcePosition = item.groundPosition ?? position;
        const movedItems = state.items.map((i) => {
          if (item.kind === 'coil' && item.coilStackId && i.coilStackId === item.coilStackId && i.groundPosition) {
            const dx = position[0] - sourcePosition[0];
            const dz = position[1] - sourcePosition[1];
            return {
              ...i,
              ...scopePatch(state),
              palletId: null,
              boxId: null,
              shelfId: null,
              floorZoneId: zone?.id ?? null,
              groundPosition: [i.groundPosition[0] + dx, i.groundPosition[1] + dz] as [number, number],
            };
          }
          return i.id === item.id
            ? {
                ...i,
                ...scopePatch(state),
                palletId: null,
                boxId: null,
                shelfId: null,
                groundPosition: position,
                floorZoneId: zone?.id ?? null,
              }
            : i;
        });
        return {
          items: item.kind === 'coil' && item.coilStackId ? layoutCoilStack(movedItems, item.coilStackId) : movedItems,
        };
      }

      return state;
    });
    return result;
  },

  moveSelectedObjectToShelfSlot: (targetShelfId, level, shelfSlot) => {
    let result: 'ok' | 'no-selection' | 'not-supported' | 'not-found' | 'occupied' | 'no-space' | 'too-tall' = 'no-selection';
    set((state) => {
      const shelf = state.shelves.find((s) => s.id === targetShelfId);
      if (!shelf || !tierActive(shelf, level) || !isShelfSlotInBounds(shelf, level, shelfSlot)) {
        result = 'not-found';
        return state;
      }

      const selectedId = state.selectedItemId;
      const selectedType = state.selectedObjectType;
      if (!selectedId || !selectedType) return state;
      if (selectedType === 'shelf' || selectedType === 'zone') {
        result = 'not-supported';
        return state;
      }

      const slotHasPallet = state.pallets.some(
        (p) => p.id !== selectedId && p.shelfId === shelf.id && p.shelfLevel === level && p.position === shelfSlot,
      );
      const slotHasDirectBox = state.boxes.some(
        (b) =>
          b.id !== selectedId &&
          !b.parentPalletId &&
          b.shelfId === shelf.id &&
          b.shelfLevel === level &&
          b.position === shelfSlot,
      );
      const directItemsInSlot = state.items.filter(
        (i) =>
          i.id !== selectedId &&
          !i.palletId &&
          !i.boxId &&
          i.shelfId === shelf.id &&
          (i.shelfLevel ?? 0) === level &&
          (i.shelfSlot ?? 0) === shelfSlot,
      );

      if (selectedType === 'pallet') {
        const pallet = state.pallets.find((p) => p.id === selectedId);
        if (!pallet) {
          result = 'not-found';
          return state;
        }
        if (slotHasPallet || slotHasDirectBox || directItemsInSlot.length > 0) {
          result = 'occupied';
          return state;
        }

        pushWarehouseUndoSnapshot(state);
        result = 'ok';
        return {
          pallets: state.pallets.map((p) =>
            p.id === pallet.id
              ? {
                  ...p,
                  roomId: shelf.roomId ?? state.activeRoomId,
                  floorIndex: shelf.floorIndex ?? state.activeFloorIndex,
                  shelfId: shelf.id,
                  shelfLevel: level,
                  position: shelfSlot,
                  groundPosition: null,
                  floorZoneId: null,
                  sizeW: getShelfLevelPalletSlotWidth(shelf, level),
                  sizeD: Math.min(PALLET_DEPTH_M, getShelfLevelPalletSlotDepth(shelf, level) * 0.94),
                }
              : p,
          ),
          boxes: state.boxes.map((b) =>
            b.parentPalletId === pallet.id
              ? {
                  ...b,
                  roomId: shelf.roomId ?? state.activeRoomId,
                  floorIndex: shelf.floorIndex ?? state.activeFloorIndex,
                  shelfId: shelf.id,
                  shelfLevel: level,
                  groundPosition: null,
                }
              : b,
          ),
          items: state.items.map((i) =>
            i.palletId === pallet.id
              ? {
                  ...i,
                  roomId: shelf.roomId ?? state.activeRoomId,
                  floorIndex: shelf.floorIndex ?? state.activeFloorIndex,
                  groundPosition: null,
                  floorZoneId: null,
                }
              : i,
          ),
          selectedItemId: pallet.id,
          selectedObjectType: 'pallet',
          itemInfoOpen: false,
          highlightedItemId: pallet.id,
          highlightedObjectType: 'pallet',
        };
      }

      if (selectedType === 'box') {
        const box = state.boxes.find((b) => b.id === selectedId);
        if (!box) {
          result = 'not-found';
          return state;
        }
        if (slotHasPallet || slotHasDirectBox || directItemsInSlot.length > 0) {
          result = 'occupied';
          return state;
        }

        pushWarehouseUndoSnapshot(state);
        result = 'ok';
        return {
          boxes: state.boxes.map((b) =>
            b.id === box.id
              ? {
                  ...b,
                  roomId: shelf.roomId ?? state.activeRoomId,
                  floorIndex: shelf.floorIndex ?? state.activeFloorIndex,
                  shelfId: shelf.id,
                  shelfLevel: level,
                  position: shelfSlot,
                  parentPalletId: null,
                  groundPosition: null,
                }
              : b,
          ),
          items: state.items.map((i) =>
            i.boxId === box.id
              ? {
                  ...i,
                  roomId: shelf.roomId ?? state.activeRoomId,
                  floorIndex: shelf.floorIndex ?? state.activeFloorIndex,
                  groundPosition: null,
                  floorZoneId: null,
                }
              : i,
          ),
          selectedItemId: box.id,
          selectedObjectType: 'box',
          itemInfoOpen: false,
          highlightedItemId: box.id,
          highlightedObjectType: 'box',
        };
      }

      if (selectedType === 'item') {
        const item = state.items.find((i) => i.id === selectedId);
        if (!item) {
          result = 'not-found';
          return state;
        }
        if (slotHasPallet || slotHasDirectBox) {
          result = 'occupied';
          return state;
        }

        const stackName = normalizeStackName(item.name);
        const stackTarget = stackName
          ? directItemsInSlot.find(
              (i) => normalizeStackName(i.name) === stackName && (i.batchNumber || '') === (item.batchNumber || '') && (i.kind ?? 'product') === (item.kind ?? 'product'),
            )
          : null;

        if (stackTarget) {
          pushWarehouseUndoSnapshot(state);
          result = 'ok';
          const addedQuantity = stockQuantity(item.quantity);
          return {
            items: state.items
              .filter((i) => i.id !== item.id)
              .map((i) =>
                i.id === stackTarget.id
                  ? { ...i, quantity: stockQuantity(stockQuantity(i.quantity) + addedQuantity) }
                  : i,
              ),
            selectedItemId: stackTarget.id,
            selectedObjectType: 'item',
            itemInfoOpen: false,
            highlightedItemId: stackTarget.id,
            highlightedObjectType: 'item',
          };
        }

        const slot = findSlot(directItemsInSlot);
        if (!slot) {
          result = 'no-space';
          return state;
        }
        if (
          slot.layer * (item.sizeH + ITEM_LAYER_GAP_M) + item.sizeH >
          Math.max(MIN_ITEM_DIM_M, getShelfLevelHeight(shelf, level) - SHELF_BEAM_H_M)
        ) {
          result = 'too-tall';
          return state;
        }

        pushWarehouseUndoSnapshot(state);
        result = 'ok';
        return {
          items: state.items.map((i) =>
            i.id === item.id
              ? {
                  ...i,
                  palletId: null,
                  boxId: null,
                  shelfId: shelf.id,
                  shelfLevel: level,
                  shelfSlot,
                  roomId: shelf.roomId ?? state.activeRoomId,
                  floorIndex: shelf.floorIndex ?? state.activeFloorIndex,
                  groundPosition: null,
                  floorZoneId: null,
                  layer: slot.layer,
                  position: slot.position,
                }
              : i,
          ),
          selectedItemId: item.id,
          selectedObjectType: 'item',
          itemInfoOpen: false,
          highlightedItemId: item.id,
          highlightedObjectType: 'item',
        };
      }

      result = 'not-supported';
      return state;
    });
    return result;
  },

  setTool: (tool) => {
    set((state) => ({
      selectedTool: tool,
      selectedShelfId: tool === 'move' || tool === 'zoneResize' ? state.selectedShelfId : null,
      selectedItemId: tool === 'move' || tool === 'zoneResize' ? state.selectedItemId : null,
      selectedObjectType: tool === 'move' || tool === 'zoneResize' ? state.selectedObjectType : null,
      itemInfoOpen: tool === 'move' ? state.itemInfoOpen : false,
      addItemTargetPalletId: null,
      highlightedItemId: null,
      highlightedObjectType: null,
      userLocationPickMode: false,
      zoneDrawFirstCorner: null,
      zoneDrawCurrentPoint: null,
    }));
  },

  setSelectedZoneKind: (k) => set({ selectedZoneKind: k }),

  addFloorZonePolygon: (points) => set((state) => {
    if (points.length < 3) return state;
    pushWarehouseUndoSnapshot(state);
    const zone: FloorZone = { id: genId(), kind: state.selectedZoneKind, ...scopePatch(state), points,
      minX: Math.min(...points.map((p) => p[0])), maxX: Math.max(...points.map((p) => p[0])),
      minZ: Math.min(...points.map((p) => p[1])), maxZ: Math.max(...points.map((p) => p[1])) };
    return { floorZones: mergeMatchingFloorZones(replaceZoneArea(state.floorZones, zone), zone.id), zoneDrawFirstCorner: null, zoneDrawCurrentPoint: null };
  }),
  addFloorZoneFromCorners: (a, b) =>
    set((state) => {
      const minX = Math.min(a[0], b[0]);
      const maxX = Math.max(a[0], b[0]);
      const minZ = Math.min(a[1], b[1]);
      const maxZ = Math.max(a[1], b[1]);
      if (maxX - minX < 0.35 || maxZ - minZ < 0.35) return { zoneDrawFirstCorner: null };
      const zone: FloorZone = {
        id: genId(),
        kind: state.selectedZoneKind,
        ...scopePatch(state),
        minX,
        maxX,
        minZ,
        maxZ,
      };
      pushWarehouseUndoSnapshot(state);
      return {
        floorZones: mergeMatchingFloorZones([...state.floorZones, zone], zone.id),
        zoneDrawFirstCorner: null,
        zoneDrawCurrentPoint: null,
      };
    }),

  resolveFloorZoneOverlap: (conflict, winnerId) => set((state) => {
    if (!conflict.zoneIds.includes(winnerId) || !state.floorZones.some((z) => z.id === winnerId)) return state;
    pushWarehouseUndoSnapshot(state);
    return { floorZones: resolveZoneConflict(state.floorZones, conflict, winnerId) };
  }),

  removeFloorZone: (id) =>
    set((state) => {
      if (!state.floorZones.some((z) => z.id === id)) return state;
      pushWarehouseUndoSnapshot(state);
      return {
        floorZones: state.floorZones.filter((z) => z.id !== id),
        selectedItemId: state.selectedItemId === id ? null : state.selectedItemId,
        selectedObjectType: state.selectedItemId === id ? null : state.selectedObjectType,
        itemInfoOpen: state.selectedItemId === id ? false : state.itemInfoOpen,
        highlightedItemId: state.highlightedItemId === id ? null : state.highlightedItemId,
        highlightedObjectType: state.highlightedItemId === id ? null : state.highlightedObjectType,
      };
    }),

  undoLastChange: () => {
    const snapshot = undoStack.pop();
    if (!snapshot) return false;
    redoStack.push(cloneSnapshot(buildWarehouseSnapshotFromState(get())));
    if (redoStack.length > UNDO_STACK_LIMIT) redoStack.shift();
    setNextIdCounter(snapshot.nextId);
    const legacyFloorPlan = normalizeFloorPlan(snapshot.floorPlan);
    const rooms = snapshot.rooms && snapshot.rooms.length > 0
      ? snapshot.rooms.map((room, index) => ({
          ...room,
          name: String(room.name || getWarehouseIslandName(index)).slice(0, 80),
          floors: clamp(Math.floor(Number(room.floors) || 1), 1, 12),
          floorPlan: normalizeFloorPlan(room.floorPlan ?? (index === 0 ? legacyFloorPlan : DEFAULT_FLOOR_PLAN)),
        }))
      : [{ ...DEFAULT_ROOM, floorPlan: legacyFloorPlan }];
    const activeRoom = rooms.find((room) => room.id === snapshot.activeRoomId) ?? rooms[0] ?? DEFAULT_ROOM;
    set({
      shelves: snapshot.shelves,
      pallets: snapshot.pallets,
      boxes: snapshot.boxes,
      items: snapshot.items,
      layerAddTargetByPallet: snapshot.layerAddTargetByPallet,
      pendingItemDims: snapshot.pendingItemDims ?? getDefaultPendingItemDims(),
      floorZones: snapshot.floorZones ?? [],
      floorPlan: getRoomFloorPlan(activeRoom, legacyFloorPlan),
      rooms,
      activeRoomId: activeRoom.id,
      activeFloorIndex: clamp(Math.floor(Number(snapshot.activeFloorIndex) || 0), 0, activeRoom.floors - 1),
      sceneObjects: snapshot.sceneObjects ?? [],
      warehouse2DPlans: snapshot.warehouse2DPlans ?? {},
      gpsHome: snapshot.gpsHome ?? null,
      selectedShelfId: null,
      selectedItemId: null,
      selectedObjectType: null,
      itemInfoOpen: false,
      highlightedItemId: null,
      highlightedObjectType: null,
      mobileInfoPanelOpen: false,
      addItemTargetPalletId: null,
      userLocationPickMode: false,
      navigationUserPosition: null,
      navigationTargetPosition: null,
      zoneDrawFirstCorner: null,
      zoneDrawCurrentPoint: null,
    });
    return true;
  },

  redoLastChange: () => {
    const snapshot = redoStack.pop();
    if (!snapshot) return false;
    undoStack.push(cloneSnapshot(buildWarehouseSnapshotFromState(get())));
    if (undoStack.length > UNDO_STACK_LIMIT) undoStack.shift();
    setNextIdCounter(snapshot.nextId);
    const legacyFloorPlan = normalizeFloorPlan(snapshot.floorPlan);
    const rooms = snapshot.rooms && snapshot.rooms.length > 0
      ? snapshot.rooms.map((room, index) => ({
          ...room,
          name: String(room.name || getWarehouseIslandName(index)).slice(0, 80),
          floors: clamp(Math.floor(Number(room.floors) || 1), 1, 12),
          floorPlan: normalizeFloorPlan(room.floorPlan ?? (index === 0 ? legacyFloorPlan : DEFAULT_FLOOR_PLAN)),
        }))
      : [{ ...DEFAULT_ROOM, floorPlan: legacyFloorPlan }];
    const activeRoom = rooms.find((room) => room.id === snapshot.activeRoomId) ?? rooms[0] ?? DEFAULT_ROOM;
    set({
      shelves: snapshot.shelves,
      pallets: snapshot.pallets,
      boxes: snapshot.boxes,
      items: snapshot.items,
      layerAddTargetByPallet: snapshot.layerAddTargetByPallet,
      pendingItemDims: snapshot.pendingItemDims ?? getDefaultPendingItemDims(),
      floorZones: snapshot.floorZones ?? [],
      floorPlan: getRoomFloorPlan(activeRoom, legacyFloorPlan),
      rooms,
      activeRoomId: activeRoom.id,
      activeFloorIndex: clamp(Math.floor(Number(snapshot.activeFloorIndex) || 0), 0, activeRoom.floors - 1),
      sceneObjects: snapshot.sceneObjects ?? [],
      warehouse2DPlans: snapshot.warehouse2DPlans ?? {},
      gpsHome: snapshot.gpsHome ?? null,
      selectedShelfId: null,
      selectedItemId: null,
      selectedObjectType: null,
      itemInfoOpen: false,
      highlightedItemId: null,
      highlightedObjectType: null,
      mobileInfoPanelOpen: false,
      addItemTargetPalletId: null,
      userLocationPickMode: false,
      navigationUserPosition: null,
      navigationTargetPosition: null,
      zoneDrawFirstCorner: null,
      zoneDrawCurrentPoint: null,
    });
    return true;
  },

  updateFloorZoneFields: (id, fields) =>
    set((state) => ({
      floorZones: state.floorZones.map((z) => (z.id === id ? { ...z, ...fields } : z)),
    })),

  resizeFloorZone: (id, bounds, saveUndo = false) =>
    set((state) => {
      const minSize = 0.35;
      let undoSaved = false;
      const nextFloorZones = state.floorZones.map((z) => {
        if (z.id !== id) return z;
        const next = { ...z, ...bounds };
        if (next.maxX - next.minX < minSize || next.maxZ - next.minZ < minSize) return z;
        const normalizedPoints =
          Array.isArray(next.points) && next.points.length >= 3
            ? next.points.map((point) => [Number(point[0]), Number(point[1])] as [number, number])
            : undefined;
        const normalizedParts = Array.isArray(next.parts)
          ? getFloorZoneParts(next as FloorZone)
          : undefined;
        const changed =
          next.minX !== z.minX ||
          next.maxX !== z.maxX ||
          next.minZ !== z.minZ ||
          next.maxZ !== z.maxZ ||
          JSON.stringify(normalizedPoints ?? null) !== JSON.stringify(z.points ?? null) ||
          JSON.stringify(normalizedParts ?? null) !== JSON.stringify(z.parts ?? null);
        if (!changed) return z;
        if (saveUndo && !undoSaved) {
          pushWarehouseUndoSnapshot(state);
          undoSaved = true;
        }
        return {
          ...next,
          points: normalizedPoints,
          parts: normalizedParts,
        };
      });
      return {
        floorZones: nextFloorZones,
      };
    }),

  setZoneDrawFirstCorner: (corner) => set({ zoneDrawFirstCorner: corner, zoneDrawCurrentPoint: corner }),
  setZoneDrawCurrentPoint: (point) => set((state) => {
    const current = state.zoneDrawCurrentPoint;
    if (current === point || (current && point && Math.abs(current[0] - point[0]) < 0.005 && Math.abs(current[1] - point[1]) < 0.005)) return state;
    return { zoneDrawCurrentPoint: point };
  }),
  selectShelf: (id) => {
    set({ selectedShelfId: id, selectedItemId: null, selectedObjectType: null, itemInfoOpen: false });
  },
  selectItem: (id, type = 'item', openInfo) => {
    set((state) => ({
      selectedShelfId: null,
      selectedItemId: id,
      selectedObjectType: id ? type : null,
      itemInfoOpen:
        state.selectedTool === 'move' || state.selectedTool === 'rotate' || type === 'sceneObject'
          ? false
          : (openInfo ?? type === 'item')
            ? Boolean(id)
            : false,
      highlightedItemId: id,
      highlightedObjectType: id ? type : null,
    }));
  },
  highlightItem: (id, type = 'item') => set({ highlightedItemId: id, highlightedObjectType: id ? type : null }),

  setUserLocationPickMode: (v) => set({ userLocationPickMode: v }),

  setNavigationUserPosition: (pos) =>
    set({ navigationUserPosition: pos, userLocationPickMode: false }),

  setNavigationTargetFromItem: (itemId, type = 'item') =>
    set((state) => {
      if (!itemId) return { navigationTargetPosition: null };
      if (type === 'zone') {
        const zone = state.floorZones.find((z) => z.id === itemId || z.name === itemId);
        if (!zone) return { navigationTargetPosition: null };
        return { navigationTargetPosition: [(zone.minX + zone.maxX) / 2, (zone.minZ + zone.maxZ) / 2] as [number, number] };
      }
      if (type === 'shelf') {
        const shelf = state.shelves.find((s) => s.id === itemId || s.name === itemId);
        if (!shelf) return { navigationTargetPosition: null };
        return { navigationTargetPosition: [shelf.position[0], shelf.position[2]] as [number, number] };
      }
      if (type === 'pallet') {
        const pallet = state.pallets.find((p) => p.id === itemId || p.name === itemId);
        if (pallet && !pallet.shelfId && pallet.groundPosition) {
          return { navigationTargetPosition: [pallet.groundPosition[0], pallet.groundPosition[1]] as [number, number] };
        }
        const shelf = pallet ? state.shelves.find((s) => s.id === pallet.shelfId) : null;
        if (!pallet || !shelf) return { navigationTargetPosition: null };
        const localX = getShelfLevelPalletSlotX(shelf, pallet.shelfLevel, pallet.position);
        const localZ = getShelfLevelPalletSlotZ(shelf, pallet.shelfLevel, pallet.position);
        const c = Math.cos(shelf.rotation);
        const s = Math.sin(shelf.rotation);
        return {
          navigationTargetPosition: [
            shelf.position[0] + localX * c + localZ * s,
            shelf.position[2] - localX * s + localZ * c,
          ] as [number, number],
        };
      }
      if (type === 'box') {
        const box = state.boxes.find((b) => b.id === itemId);
        const xz = box ? getBoxWorldXZ(box, state.shelves, state.pallets) : null;
        if (!xz) return { navigationTargetPosition: null };
        return { navigationTargetPosition: [xz[0], xz[1]] as [number, number] };
      }
      const item = state.items.find((i) => i.id === itemId);
      if (!item) return { navigationTargetPosition: null };
      const box = item.boxId ? state.boxes.find((b) => b.id === item.boxId) : undefined;
      const xz = box
        ? getBoxWorldXZ(box, state.shelves, state.pallets)
        : getItemWorldXZ(item, state.shelves, state.pallets, state.items);
      if (!xz) return { navigationTargetPosition: null };
      return { navigationTargetPosition: [xz[0], xz[1]] as [number, number] };
    }),

  clearNavigationRoute: () =>
    set({
      navigationUserPosition: null,
      navigationTargetPosition: null,
      userLocationPickMode: false,
    }),

  rotateShelf: (id) =>
    set((state) => {
      const shelf = state.shelves.find((s) => s.id === id);
      if (!shelf) return state;
      if (floorPlacementBlocked(state, id, [shelf.position[0], shelf.position[2]], shelf.width, shelf.depth, shelf.rotation + Math.PI / 2,
        { roomId: shelf.roomId ?? state.activeRoomId, floorIndex: shelf.floorIndex ?? state.activeFloorIndex })) return state;
      pushWarehouseUndoSnapshot(state);
      return {
        shelves: state.shelves.map((s) => (s.id === id ? { ...s, rotation: s.rotation + Math.PI / 2 } : s)),
      };
    }),

  rotateObject: (id, type) =>
    set((state) => {
      const nextRotation = (rotation?: number) => (Number(rotation) || 0) + Math.PI / 2;
      if (type === 'shelf') {
        const shelf = state.shelves.find((s) => s.id === id);
        if (!shelf) return state;
        if (floorPlacementBlocked(state, id, [shelf.position[0], shelf.position[2]], shelf.width, shelf.depth, nextRotation(shelf.rotation),
          { roomId: shelf.roomId ?? state.activeRoomId, floorIndex: shelf.floorIndex ?? state.activeFloorIndex })) return state;
        pushWarehouseUndoSnapshot(state);
        return {
          shelves: state.shelves.map((s) => (s.id === id ? { ...s, rotation: nextRotation(s.rotation) } : s)),
        };
      }
      if (type === 'pallet') {
        const pallet = state.pallets.find((p) => p.id === id);
        if (!pallet) return state;
        if (pallet.groundPosition && floorPlacementBlocked(state, id, pallet.groundPosition,
          pallet.sizeW ?? PALLET_SLOT_X, pallet.sizeD ?? PALLET_DEPTH_M, nextRotation(pallet.rotation),
          { roomId: pallet.roomId ?? state.activeRoomId, floorIndex: pallet.floorIndex ?? state.activeFloorIndex })) return state;
        pushWarehouseUndoSnapshot(state);
        return {
          pallets: state.pallets.map((p) => (p.id === id ? { ...p, rotation: nextRotation(p.rotation) } : p)),
        };
      }
      if (type === 'box') {
        const box = state.boxes.find((b) => b.id === id);
        if (!box) return state;
        if (box.groundPosition && floorPlacementBlocked(state, id, box.groundPosition, box.sizeW, box.sizeD, nextRotation(box.rotation),
          { roomId: box.roomId ?? state.activeRoomId, floorIndex: box.floorIndex ?? state.activeFloorIndex })) return state;
        pushWarehouseUndoSnapshot(state);
        return {
          boxes: state.boxes.map((b) => (b.id === id ? { ...b, rotation: nextRotation(b.rotation) } : b)),
        };
      }
      if (type === 'item') {
        const item = state.items.find((i) => i.id === id);
        if (!item) return state;
        if (item.groundPosition && floorPlacementBlocked(state, id, item.groundPosition, item.sizeW, item.sizeD, nextRotation(item.rotation),
          { roomId: item.roomId ?? state.activeRoomId, floorIndex: item.floorIndex ?? state.activeFloorIndex },
          item.kind === 'coil' && item.coilStackId ? new Set(state.items.filter((row) => row.coilStackId === item.coilStackId).map((row) => row.id)) : undefined)) return state;
        pushWarehouseUndoSnapshot(state);
        return {
          items: state.items.map((i) => (i.id === id ? { ...i, rotation: nextRotation(i.rotation) } : i)),
        };
      }
      if (type === 'sceneObject') {
        if (id.startsWith('plan2d:')) {
          const link = linkedPlanWall(state, id);
          if (!link) return state;
          const patch = changeLinkedPlanWall(state, id, { rotation: link.wall.rotation - (nextRotation(link.object.rotation) - link.object.rotation) });
          if (patch) pushWarehouseUndoSnapshot(state);
          return patch ?? state;
        }
        const object = state.sceneObjects.find((row) => row.id === id);
        if (!object) return state;
        if (!['wall', 'door', 'window', 'entrance', 'exit', 'gate'].includes(object.kind)) {
          const size = normalizeSceneObjectSize(object.kind, object);
          if (floorPlacementBlocked(state, id, [object.position[0], object.position[2]], size.sizeW, size.sizeD, nextRotation(object.rotation),
            { roomId: object.roomId ?? state.activeRoomId, floorIndex: object.floorIndex ?? state.activeFloorIndex })) return state;
        }
        pushWarehouseUndoSnapshot(state);
        return {
          sceneObjects: state.sceneObjects.map((object) =>
            object.id === id ? { ...object, rotation: nextRotation(object.rotation) } : object,
          ),
        };
      }
      return state;
    }),

  setObjectRotation: (id, type, rotation, saveUndo = false) =>
    set((state) => {
      const nextRotation = Number.isFinite(rotation) ? rotation : 0;
      if (type === 'sceneObject' && id.startsWith('plan2d:')) {
        const link = linkedPlanWall(state, id);
        if (!link) return state;
        const patch = changeLinkedPlanWall(state, id, { rotation: link.wall.rotation - (nextRotation - link.object.rotation) });
        if (patch && saveUndo) pushWarehouseUndoSnapshot(state);
        return patch ?? state;
      }
      const object = type === 'shelf' ? state.shelves.find(row => row.id === id) : type === 'sceneObject' ? state.sceneObjects.find(row => row.id === id) : type === 'pallet' ? state.pallets.find(row => row.id === id) : type === 'box' ? state.boxes.find(row => row.id === id) : state.items.find(row => row.id === id);
      const center: [number, number] | null = object && Array.isArray(object.position) ? [object.position[0], object.position[2]] : object && 'groundPosition' in object ? object.groundPosition ?? null : null;
      if (object && center) {
        const size = type === 'sceneObject' ? normalizeSceneObjectSize((object as WarehouseSceneObject).kind, object as WarehouseSceneObject) : null;
        const width = 'width' in object ? object.width : size?.sizeW ?? ('sizeW' in object ? object.sizeW ?? 0.8 : 0.8);
        const depth = 'depth' in object ? object.depth : size?.sizeD ?? ('sizeD' in object ? object.sizeD ?? 1.2 : 1.2);
        const before = { center, width, depth, rotation: object.rotation ?? 0 };
        const obstacles = warehouseObstacles({ movingId: id, raw: center, ...before, roomId: object.roomId ?? state.activeRoomId, floorIndex: object.floorIndex ?? state.activeFloorIndex, shelves: state.shelves, sceneObjects: state.sceneObjects, pallets: state.pallets, boxes: state.boxes, items: state.items }).filter(peer => !footprintsOverlap(before, peer));
        const delta = nextRotation - before.rotation;
        const steps = Math.min(720, Math.max(1, Math.ceil(Math.abs(delta) * 180 / Math.PI)));
        for (let step = 1; step <= steps; step++) {
          if (obstacles.some(peer => footprintsOverlap({ ...before, rotation: before.rotation + delta * step / steps }, peer))) return state;
        }
      }
      const maybePushUndo = () => {
        if (saveUndo) pushWarehouseUndoSnapshot(state);
      };
      if (type === 'shelf') {
        if (!state.shelves.some((s) => s.id === id)) return state;
        maybePushUndo();
        return {
          shelves: state.shelves.map((s) => (s.id === id ? { ...s, rotation: nextRotation } : s)),
        };
      }
      if (type === 'pallet') {
        if (!state.pallets.some((p) => p.id === id)) return state;
        maybePushUndo();
        return {
          pallets: state.pallets.map((p) => (p.id === id ? { ...p, rotation: nextRotation } : p)),
        };
      }
      if (type === 'box') {
        if (!state.boxes.some((b) => b.id === id)) return state;
        maybePushUndo();
        return {
          boxes: state.boxes.map((b) => (b.id === id ? { ...b, rotation: nextRotation } : b)),
        };
      }
      if (type === 'item') {
        if (!state.items.some((i) => i.id === id)) return state;
        maybePushUndo();
        return {
          items: state.items.map((i) => (i.id === id ? { ...i, rotation: nextRotation } : i)),
        };
      }
      if (type === 'sceneObject') {
        if (!state.sceneObjects.some((object) => object.id === id) || id.startsWith('plan2d:')) return state;
        maybePushUndo();
        return {
          sceneObjects: state.sceneObjects.map((object) =>
            object.id === id ? { ...object, rotation: nextRotation } : object,
          ),
        };
      }
      return state;
    }),

  applyServerSnapshot: (snap) => {
    undoStack.length = 0;
    redoStack.length = 0;
    setNextIdCounter(snap.nextId ?? 1);
    const pending =
      snap.pendingItemDims &&
      typeof snap.pendingItemDims.sizeW === 'number' &&
      typeof snap.pendingItemDims.sizeD === 'number' &&
      typeof snap.pendingItemDims.sizeH === 'number'
        ? clampItemDims(snap.pendingItemDims)
        : getDefaultPendingItemDims();
    const rawZones = snap.floorZones;
    const floorZones: FloorZone[] = Array.isArray(rawZones)
      ? rawZones
          .filter(
            (z: unknown): z is Record<string, unknown> =>
              !!z && typeof z === 'object' && typeof (z as { id?: unknown }).id === 'string',
          )
          .filter((z) => typeof z.kind === 'string' && isFloorZoneKind(z.kind))
          .map((z) => {
            const points =
              Array.isArray(z.points) && z.points.length >= 3
                ? z.points.map((point) =>
                    Array.isArray(point)
                      ? ([Number(point[0]), Number(point[1])] as [number, number])
                      : ([NaN, NaN] as [number, number]),
                  )
                : undefined;
            const rawParts = Array.isArray(z.parts) ? z.parts : [];
            const parts = rawParts
              .map((part): FloorZonePart | null => {
                if (!part || typeof part !== 'object') return null;
                const p = part as unknown as Record<string, unknown>;
                const partPoints =
                  Array.isArray(p.points) && p.points.length >= 3
                    ? p.points.map((point) =>
                        Array.isArray(point)
                          ? ([Number(point[0]), Number(point[1])] as [number, number])
                          : ([NaN, NaN] as [number, number]),
                      )
                    : undefined;
                const partZone = {
                  minX: Number(p.minX),
                  maxX: Number(p.maxX),
                  minZ: Number(p.minZ),
                  maxZ: Number(p.maxZ),
                  points: partPoints?.every((point) => point.every((n) => Number.isFinite(n))) ? partPoints : undefined,
                };
                return [partZone.minX, partZone.maxX, partZone.minZ, partZone.maxZ].every((n) => Number.isFinite(n))
                  ? {
                      ...partZone,
                      minX: Math.min(partZone.minX, partZone.maxX),
                      maxX: Math.max(partZone.minX, partZone.maxX),
                      minZ: Math.min(partZone.minZ, partZone.maxZ),
                      maxZ: Math.max(partZone.minZ, partZone.maxZ),
                    }
                  : null;
              })
              .filter((part): part is FloorZonePart => Boolean(part));
            const bounds = parts.length ? getFloorZoneBoundsFromParts(parts) : null;
            return {
              id: String(z.id),
              name: typeof z.name === 'string' ? z.name : undefined,
              oneCId: typeof z.oneCId === 'string' ? z.oneCId : '',
              kind: z.kind as FloorZoneKind,
              roomId: typeof z.roomId === 'string' ? z.roomId : DEFAULT_ROOM.id,
              floorIndex: Math.max(0, Math.floor(Number(z.floorIndex) || 0)),
              minX: bounds?.minX ?? Number(z.minX),
              maxX: bounds?.maxX ?? Number(z.maxX),
              minZ: bounds?.minZ ?? Number(z.minZ),
              maxZ: bounds?.maxZ ?? Number(z.maxZ),
              points: points?.every((point) => point.every((n) => Number.isFinite(n))) ? points : undefined,
              parts: parts.length ? parts : undefined,
            };
          })
          .filter((z) => [z.minX, z.maxX, z.minZ, z.maxZ].every((n) => Number.isFinite(n)))
      : [];

    const normalizedShelves = Array.isArray(snap.shelves)
      ? snap.shelves.map((s) => {
          const beamTiers = clamp(Math.floor(Number(s.beamTiers) || 1), 1, 14);
          const levelHeight = clamp(Number(s.levelHeight) || 1.8, 0.55, 3.5);
          const rackType = (RACK_TYPE_ORDER.includes(s.rackType) ? s.rackType : 'r1300') as RackType;
          return {
            ...s,
            oneCId: typeof s.oneCId === 'string' ? s.oneCId : '',
            roomId: typeof s.roomId === 'string' ? s.roomId : DEFAULT_ROOM.id,
            floorIndex: Math.max(0, Math.floor(Number(s.floorIndex) || 0)),
            beamTiers,
            levelHeight,
            rackType,
            levelHeights: normalizeShelfLevelHeights({
              beamTiers,
              levelHeight,
              levelHeights: Array.isArray(s.levelHeights) ? s.levelHeights : undefined,
            }),
            levelLoadLimitsKg: normalizeShelfLevelLoads({
              beamTiers,
              rackType,
              levelLoadLimitsKg: Array.isArray(s.levelLoadLimitsKg) ? s.levelLoadLimitsKg : undefined,
            }),
            rotation: Number(s.rotation) || 0,
            width: clamp(Number(s.width) || BEAM_LENGTH_M, MIN_SHELF_LENGTH_M, MAX_SHELF_LENGTH_M),
            depth: clamp(Number(s.depth) || PALLET_DEPTH_M, MIN_SHELF_DEPTH_M, MAX_SHELF_DEPTH_M),
            slotColumns: normalizeShelfSlotAxis(s.slotColumns) ?? undefined,
            slotRows: normalizeShelfSlotAxis(s.slotRows) ?? undefined,
            slotColumnsByLevel: Array.from({ length: beamTiers }, (_, index) => normalizeShelfSlotAxis(s.slotColumnsByLevel?.[index])),
            slotRowsByLevel: Array.from({ length: beamTiers }, (_, index) => normalizeShelfSlotAxis(s.slotRowsByLevel?.[index])),
          };
        })
      : [];
    const normalizedPallets: Pallet[] = Array.isArray(snap.pallets)
      ? snap.pallets.map((p, index): Pallet => ({
          ...p,
          name: normalizePalletName(p.name, index),
          oneCId: typeof p.oneCId === 'string' ? p.oneCId : '',
          shelfId: typeof p.shelfId === 'string' ? p.shelfId : null,
          roomId: typeof p.roomId === 'string' ? p.roomId : normalizedShelves.find((s) => s.id === p.shelfId)?.roomId ?? DEFAULT_ROOM.id,
          floorIndex: Math.max(0, Math.floor(Number(p.floorIndex ?? normalizedShelves.find((s) => s.id === p.shelfId)?.floorIndex) || 0)),
          groundPosition: Array.isArray(p.groundPosition) ? p.groundPosition : null,
          floorZoneId: typeof p.floorZoneId === 'string' ? p.floorZoneId : null,
          condition: p.condition === 'damaged' ? 'damaged' : 'normal',
          sizeW: Number(p.sizeW) || PALLET_SLOT_X,
          sizeD: Number(p.sizeD) || PALLET_DEPTH_M,
          sizeH: Number(p.sizeH) || PALLET_H,
          deckCount: clamp(
            Math.round(Number(p.deckCount) || DEFAULT_PALLET_DECK_COUNT),
            MIN_PALLET_DECK_COUNT,
            MAX_PALLET_DECK_COUNT,
          ),
          weightKg: Number.isFinite(Number(p.weightKg)) ? Math.max(0, Number(p.weightKg)) : 10,
          rotation: Number(p.rotation) || 0,
        }))
      : [];
    const rawBoxes: Box[] = Array.isArray(snap.boxes)
      ? snap.boxes.map((b): Box => ({
          ...b,
          oneCId: typeof b.oneCId === 'string' ? b.oneCId : '',
          shelfId: b.shelfId ?? null,
          roomId: typeof b.roomId === 'string' ? b.roomId : (b.shelfId ? normalizedShelves.find((s) => s.id === b.shelfId)?.roomId : DEFAULT_ROOM.id) ?? DEFAULT_ROOM.id,
          floorIndex: Math.max(0, Math.floor(Number(b.floorIndex ?? (b.shelfId ? normalizedShelves.find((s) => s.id === b.shelfId)?.floorIndex : 0)) || 0)),
          groundPosition: Array.isArray(b.groundPosition) ? b.groundPosition : null,
          condition: b.condition === 'damaged' ? 'damaged' : 'normal',
          rotation: Number(b.rotation) || 0,
        }))
      : [];
    const rawItems = Array.isArray(snap.items) ? snap.items : [];
    const boxesById = new Map(rawBoxes.map((b) => [b.id, b]));
    const shelvesById = new Map(normalizedShelves.map((s) => [s.id, s]));
    const normalizedItems: WarehouseItem[] = rawItems
      ? rawItems.map((i): WarehouseItem => ({
          ...i,
          hiddenForSales: i.hiddenForSales === true,
          pendingPlacement: i.pendingPlacement,
          name: ONE_C_ID_PLACEHOLDER_RE.test(String(i.name ?? '').trim()) ? '' : i.name,
          oneCId: typeof i.oneCId === 'string' ? i.oneCId : '',
          roomId:
            typeof i.roomId === 'string'
              ? i.roomId
              : i.boxId
                ? boxesById.get(i.boxId)?.roomId ?? DEFAULT_ROOM.id
                : i.palletId
                  ? normalizedPallets.find((p) => p.id === i.palletId)?.roomId ?? DEFAULT_ROOM.id
                  : i.shelfId
                    ? shelvesById.get(i.shelfId)?.roomId ?? DEFAULT_ROOM.id
                  : DEFAULT_ROOM.id,
          floorIndex: Math.max(
            0,
            Math.floor(
              Number(
                i.floorIndex ??
                  (i.boxId
                    ? boxesById.get(i.boxId)?.floorIndex
                    : i.palletId
                      ? normalizedPallets.find((p) => p.id === i.palletId)?.floorIndex
                      : i.shelfId
                        ? shelvesById.get(i.shelfId)?.floorIndex
                      : 0),
              ) || 0,
            ),
          ),
          kind: i.kind === 'coil' ? 'coil' : 'product',
          coilStackId: i.kind === 'coil' ? i.coilStackId ?? i.id : null,
          boxId: i.boxId,
          shelfId: i.shelfId ?? null,
          shelfLevel: Math.max(0, Math.floor(Number(i.shelfLevel) || 0)),
          shelfSlot: Math.max(0, Math.floor(Number(i.shelfSlot) || 0)),
          groundPosition:
            Array.isArray(i.groundPosition)
              ? i.groundPosition
              : null,
          floorZoneId: typeof i.floorZoneId === 'string' ? i.floorZoneId : null,
          rotation: Number(i.rotation) || 0,
        }))
      : [];
    const normalizedBoxes = rawBoxes;
    const legacyFloorPlan = normalizeFloorPlan(snap.floorPlan);
    const rooms: WarehouseRoom[] = Array.isArray(snap.rooms) && snap.rooms.length > 0
      ? snap.rooms
          .filter((room) => room && typeof room.id === 'string')
          .map((room, index) => ({
            id: String(room.id),
            name: String(room.name || getWarehouseIslandName(index)).slice(0, 80),
            floors: clamp(Math.floor(Number(room.floors) || 1), 1, 12),
            floorPlan: normalizeFloorPlan(room.floorPlan ?? (index === 0 ? legacyFloorPlan : DEFAULT_FLOOR_PLAN)),
          }))
      : [{ ...DEFAULT_ROOM, floorPlan: legacyFloorPlan }];
    const activeRoom = rooms.find((room) => room.id === snap.activeRoomId) ?? rooms[0];
    const activeFloorIndex = clamp(Math.floor(Number(snap.activeFloorIndex) || 0), 0, activeRoom.floors - 1);
    const sceneObjects: WarehouseSceneObject[] = Array.isArray(snap.sceneObjects)
      ? snap.sceneObjects
          .filter((object) => object && typeof object.id === 'string' && SCENE_OBJECT_KINDS.includes(object.kind))
          .map((object) => ({
            id: String(object.id),
            kind: object.kind,
            name: String(object.name || SCENE_OBJECT_LABELS[object.kind]).slice(0, 80),
            oneCId: typeof object.oneCId === 'string' ? object.oneCId : '',
            ...normalizeSceneObjectSize(object.kind, object),
            roomId: rooms.some((room) => room.id === object.roomId) ? object.roomId : activeRoom.id,
            floorIndex: clamp(Math.floor(Number(object.floorIndex) || 0), 0, (rooms.find((room) => room.id === object.roomId)?.floors ?? activeRoom.floors) - 1),
            position: Array.isArray(object.position)
              ? [Number(object.position[0]) || 0, Number(object.position[1]) || 0, Number(object.position[2]) || 0]
              : [0, 0, 0],
            rotation: Number(object.rotation) || 0,
            scale: Array.isArray(object.scale)
              ? [Number(object.scale[0]) || 1, Number(object.scale[1]) || 1, Number(object.scale[2]) || 1]
              : [1, 1, 1],
          }))
      : [];

    const state = get();
    const selectionExists = (id: string | null, type: WarehouseObjectType | null): boolean => {
      if (!id || !type) return false;
      if (type === 'item') return normalizedItems.some((item) => item.id === id);
      if (type === 'box') return normalizedBoxes.some((box) => box.id === id);
      if (type === 'pallet') return normalizedPallets.some((pallet) => pallet.id === id);
      if (type === 'shelf') return normalizedShelves.some((shelf) => shelf.id === id);
      if (type === 'zone') return floorZones.some((zone) => zone.id === id);
      if (type === 'sceneObject') return sceneObjects.some((object) => object.id === id);
      if (type === 'shelfLevel') {
        const match = /^shelf-level:([^:]+):(\d+)$/.exec(id);
        const level = match ? Math.floor(Number(match[2]) || 0) : -1;
        const shelf = match ? normalizedShelves.find((row) => row.id === match[1]) : null;
        return !!shelf && tierActive(shelf, level);
      }
      if (type === 'shelfSlot') {
        const match = /^shelf-slot:([^:]+):(\d+):(\d+)$/.exec(id);
        const level = match ? Math.floor(Number(match[2]) || 0) : -1;
        const slot = match ? Math.floor(Number(match[3]) || 0) : -1;
        const shelf = match ? normalizedShelves.find((row) => row.id === match[1]) : null;
        return !!shelf && isShelfSlotInBounds(shelf, level, slot);
      }
      return false;
    };
    const keepSelectedShelfId =
      state.selectedShelfId && normalizedShelves.some((shelf) => shelf.id === state.selectedShelfId)
        ? state.selectedShelfId
        : null;
    const keepSelectedItem =
      !keepSelectedShelfId && selectionExists(state.selectedItemId, state.selectedObjectType)
        ? { id: state.selectedItemId, type: state.selectedObjectType }
        : { id: null, type: null };
    const keepHighlighted =
      selectionExists(state.highlightedItemId, state.highlightedObjectType)
        ? { id: state.highlightedItemId, type: state.highlightedObjectType }
        : { id: null, type: null };

    set({
      shelves: normalizedShelves,
      pallets: normalizedPallets,
      boxes: normalizedBoxes,
      items: normalizedItems,
      layerAddTargetByPallet:
        snap.layerAddTargetByPallet && typeof snap.layerAddTargetByPallet === 'object'
          ? snap.layerAddTargetByPallet
          : {},
      pendingItemDims: pending,
      floorZones,
      floorPlan: getRoomFloorPlan(activeRoom, legacyFloorPlan),
      rooms,
      activeRoomId: activeRoom.id,
      activeFloorIndex,
      sceneObjects,
      warehouse2DPlans:
        snap.warehouse2DPlans && typeof snap.warehouse2DPlans === 'object'
          ? Object.fromEntries(
              Object.entries(snap.warehouse2DPlans)
                .filter(([, plan]) => plan && typeof plan === 'object')
                .map(([key, plan]) => {
                  const rawPlan = plan as Warehouse2DPlan;
                  const planRoom = rooms.find((room) => room.id === rawPlan.roomId) ?? activeRoom;
                  const planFloor = clamp(Math.floor(Number(rawPlan.floorIndex) || 0), 0, planRoom.floors - 1);
                  const uwbSurvey = key === `${planRoom.id}:${planFloor}` && rawPlan.roomId === planRoom.id && rawPlan.floorIndex === planFloor
                    ? normalizeUwbSurvey(rawPlan.uwbSurvey) : undefined;
                  return [
                    `${planRoom.id}:${planFloor}`,
                    {
                      roomId: planRoom.id,
                      floorIndex: planFloor,
                      ...(uwbSurvey && { uwbSurvey }),
                      width: clamp(Number(rawPlan.width) || getRoomFloorPlan(planRoom, legacyFloorPlan).width, MIN_FLOOR_SIZE_M, MAX_FLOOR_SIZE_M),
                      depth: clamp(Number(rawPlan.depth) || getRoomFloorPlan(planRoom, legacyFloorPlan).depth, MIN_FLOOR_SIZE_M, MAX_FLOOR_SIZE_M),
                      elements: Array.isArray(rawPlan.elements)
                        ? rawPlan.elements
                            .filter((element) => element && typeof element.id === 'string' && WAREHOUSE_2D_PLAN_ELEMENT_KINDS.includes(element.kind))
                            .map((element) => ({
                              id: String(element.id),
                              kind: element.kind,
                              label: String(element.label || 'Объект').slice(0, 80),
                              x: Number(element.x) || 0,
                              z: Number(element.z) || 0,
                              width: Math.max(0.1, Number(element.width) || 1),
                              depth: Math.max(0.03, Number(element.depth) || 1),
                              rotation: Number(element.rotation) || 0,
                              zoneKind: element.zoneKind && isFloorZoneKind(element.zoneKind) ? element.zoneKind : undefined,
                              sceneObjectKind:
                                element.sceneObjectKind && SCENE_OBJECT_KINDS.includes(element.sceneObjectKind) ? element.sceneObjectKind : undefined,
                              wallGroupId: typeof element.wallGroupId === 'string' ? element.wallGroupId : undefined,
                              height: Number.isFinite(element.height) ? clamp(element.height, 0.1, 30) : undefined,
                              sillHeight: Number.isFinite(element.sillHeight) ? Math.max(0, element.sillHeight) : undefined,
                              hostWallId: typeof element.hostWallId === 'string' ? element.hostWallId : undefined,
                              wallOffset: Number.isFinite(element.wallOffset) ? element.wallOffset : undefined,
                              flipped: Boolean(element.flipped),
                              attachmentSide: element.attachmentSide === -1 || element.attachmentSide === 1 ? element.attachmentSide : undefined,
                            }))
                        : [],
                      updatedAt: typeof rawPlan.updatedAt === 'string' ? rawPlan.updatedAt : new Date().toISOString(),
                    } satisfies Warehouse2DPlan,
                  ];
                }),
            )
          : {},
      gpsHome: Array.isArray(snap.gpsHome) ? snap.gpsHome : null,
      selectedShelfId: keepSelectedShelfId,
      selectedItemId: keepSelectedItem.id,
      selectedObjectType: keepSelectedItem.type,
      itemInfoOpen: keepSelectedItem.id ? state.itemInfoOpen : false,
      highlightedItemId: keepHighlighted.id,
      highlightedObjectType: keepHighlighted.type,
      addItemTargetPalletId: state.addItemTargetPalletId && (
        normalizedBoxes.some(box => box.id === state.addItemTargetPalletId) ||
        normalizedPallets.some(pallet => pallet.id === state.addItemTargetPalletId) ||
        Boolean(parseShelfItemTargetId(state.addItemTargetPalletId))
      ) ? state.addItemTargetPalletId : null,
      mobileInfoPanelOpen: false,
      userLocationPickMode: false,
      navigationUserPosition: null,
      navigationTargetPosition: null,
      zoneDrawFirstCorner: state.zoneDrawFirstCorner,
      zoneDrawCurrentPoint: state.zoneDrawCurrentPoint,
    });
  },

  resetWarehouse: () => {
    objectClipboard = null;
    clipboardPasteCount = 0;
    undoStack.length = 0;
    redoStack.length = 0;
    setNextIdCounter(1);
    set({
      copyPreview: null,
      shelves: [],
      pallets: [],
      boxes: [],
      items: [],
      layerAddTargetByPallet: {},
      pendingItemDims: getDefaultPendingItemDims(),
      selectedTool: 'select',
      selectedShelfId: null,
      selectedItemId: null,
      selectedObjectType: null,
      itemInfoOpen: false,
      highlightedItemId: null,
      highlightedObjectType: null,
      addItemTargetPalletId: null,
      mobileInfoPanelOpen: false,
      userLocationPickMode: false,
      navigationUserPosition: null,
      navigationTargetPosition: null,
      gpsHome: null,
      gpsCurrent: null,
      floorZones: [],
      floorPlan: DEFAULT_FLOOR_PLAN,
      rooms: [DEFAULT_ROOM],
      activeRoomId: DEFAULT_ROOM.id,
      activeFloorIndex: 0,
      sceneObjects: [],
      warehouse2DPlans: {},
      selectedSceneObjectKind: 'wall',
      zoneDrawFirstCorner: null,
      zoneDrawCurrentPoint: null,
      selectedZoneKind: 'free',
    });
  },
}));

/** Данные товара из QR (JSON), чтобы показать карточку даже без записи в локальном складе */
export interface QrEmbeddedItem {
  id: string;
  name: string;
  description: string;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  weightKg: number;
}

export type ParsedItemQr =
  | { kind: 'item'; id: string; embedded: QrEmbeddedItem }
  | { kind: 'draft' }
  | null;

function readQrNum(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

function normalizeQrId(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string') {
    const t = raw.trim();
    return t.length > 0 ? t : null;
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) return `obj_${Math.floor(raw)}`;
  return null;
}

/** Убираем BOM, невидимые символы, нормализуем переводы строк */
function sanitizeQrScanInput(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .replace(/\u200B/g, '')
    .replace(/\r\n/g, '\n')
    .trim();
}

/**
 * QR-сканер на iOS/Android иногда декодирует UTF-8 кириллицу как Latin-1.
 * В результате в JS-строке появляются U+0000–U+001F внутри значений JSON —
 * JSON.parse падает (эти символы запрещены без \uXXXX-экранирования).
 * Безопасно заменяем: в нашем payload строки никогда не содержат управляющих символов.
 */
function stripJsonBreakingControlChars(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    const isControl =
      (code >= 0x00 && code <= 0x08) ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      code === 0x7f;
    if (!isControl) out += s[i];
  }
  return out;
}

/** Последний fallback: вытащить id и другие поля регулярками, без JSON.parse */
function regexExtractSmartspaceItem(s: string): ParsedItemQr | null {
  const idMatch = s.match(/"id"\s*:\s*"([^"]+)"/);
  if (!idMatch) return null;
  const id = idMatch[1].trim();
  if (!id) return null;

  const str = (re: RegExp) => s.match(re)?.[1] ?? '';
  const num = (re: RegExp) => {
    const m = s.match(re);
    if (!m) return 0;
    const n = Number(m[1]);
    return Number.isFinite(n) ? n : 0;
  };

  return {
    kind: 'item',
    id,
    embedded: {
      id,
      name: str(/"name"\s*:\s*"([^"]*)"/) || 'Товар',
      description: str(/"description"\s*:\s*"([^"]*)"/),
      widthMm: num(/"widthMm"\s*:\s*([\d.]+)/),
      depthMm: num(/"depthMm"\s*:\s*([\d.]+)/),
      heightMm: num(/"heightMm"\s*:\s*([\d.]+)/),
      weightKg: num(/"weightKg"\s*:\s*([\d.]+)/),
    },
  };
}

function tryDecodeURIComponent(s: string): string {
  const t = s.trim();
  if (t.startsWith('{') || t.startsWith('[')) return s;
  if (!/%[0-9A-Fa-f]{2}/.test(t)) return s;
  try {
    return decodeURIComponent(t);
  } catch {
    return s;
  }
}

/** data:application/json;base64,... из некоторых генераторов QR */
function unwrapDataUriBase64Payload(s: string): string {
  const t = s.trim();
  const m = t.match(/^data:[^;]*;base64,([\s\S]+)$/i);
  if (!m) return s;
  try {
    const bin = atob(m[1].replace(/\s/g, ''));
    return bin.trim();
  } catch {
    return s;
  }
}

/** Вырезать первый сбалансированный JSON-объект из строки (сканер добавил префикс/суффикс) */
function extractBalancedJsonObject(s: string): string | null {
  const start = s.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) {
        esc = false;
        continue;
      }
      if (c === '\\') {
        esc = true;
        continue;
      }
      if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') {
      inStr = true;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return s.slice(start, i + 1);
    }
  }
  return null;
}

/** Попытка вытащить payload из URL (?data= / #) */
function unwrapPossibleUrlPayload(s: string): string {
  const t = s.trim();
  if (!/^https?:\/\//i.test(t) && !t.includes('://')) return s;
  try {
    const u = new URL(t);
    const fromParam =
      u.searchParams.get('data') ||
      u.searchParams.get('payload') ||
      u.searchParams.get('q') ||
      u.searchParams.get('json');
    if (fromParam) {
      try {
        return decodeURIComponent(fromParam);
      } catch {
        return fromParam;
      }
    }
    const hash = u.hash.replace(/^#/, '');
    if (hash.startsWith('{')) return hash;
  } catch {
    /* ignore */
  }
  return s;
}

function buildEmbeddedFromPayload(o: Record<string, unknown>, id: string): QrEmbeddedItem {
  const title =
    typeof o.name === 'string'
      ? o.name
      : typeof o.title === 'string'
        ? o.title
        : typeof o.label === 'string'
          ? o.label
          : 'Товар';
  return {
    id,
    name: title,
    description: typeof o.description === 'string' ? o.description : '',
    widthMm: Math.round(readQrNum(o.widthMm)),
    depthMm: Math.round(readQrNum(o.depthMm)),
    heightMm: Math.round(readQrNum(o.heightMm)),
    weightKg: readQrNum(o.weightKg),
  };
}

/** id в JSON из разных учётных систем (не только `id`) */
function pickRawIdFromRecord(rec: Record<string, unknown>): unknown {
  const keys = ['id', 'itemId', 'item_id', 'sku', 'article', 'code', 'externalId', 'guid'] as const;
  for (const k of keys) {
    const v = rec[k];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return rec.id;
}

function tryParseSmartspaceObject(o: unknown): ParsedItemQr | null {
  if (o && typeof o === 'object' && Array.isArray(o) && o.length === 1) {
    return tryParseSmartspaceObject(o[0]);
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const rec = o as Record<string, unknown>;
  if (rec.status === 'draft') return { kind: 'draft' };
  const idRaw = pickRawIdFromRecord(rec);
  if (idRaw === null) return { kind: 'draft' };
  const id = normalizeQrId(idRaw);
  if (!id) return null;
  const embedded = buildEmbeddedFromPayload(rec, id);
  return { kind: 'item', id, embedded };
}

/** Вытащить id товара из URL (путь или query) */
function tryParseIdFromUrlString(s: string): ParsedItemQr | null {
  const t = s.trim();
  if (!t.includes('://') && !t.startsWith('//')) return null;
  try {
    const u = new URL(t.startsWith('//') ? `https:${t}` : t);
    const fromQuery =
      u.searchParams.get('id') ||
      u.searchParams.get('item') ||
      u.searchParams.get('itemId') ||
      u.searchParams.get('sku');
    if (fromQuery) {
      const id = normalizeQrId(fromQuery.trim());
      if (id) {
        return {
          kind: 'item',
          id,
          embedded: {
            id,
            name: 'Товар',
            description: '',
            widthMm: 0,
            depthMm: 0,
            heightMm: 0,
            weightKg: 0,
          },
        };
      }
    }
    const publicItemMatch = u.pathname.match(/\/public\/item\/([^/?#]+)/i);
    if (publicItemMatch) {
      const id = normalizeQrId(decodeURIComponent(publicItemMatch[1]));
      if (id) {
        return {
          kind: 'item',
          id,
          embedded: {
            id,
            name: id,
            description: '',
            widthMm: 0,
            depthMm: 0,
            heightMm: 0,
            weightKg: 0,
          },
        };
      }
    }
    const pathObj = u.pathname.match(/obj_(\d+)/i);
    if (pathObj) {
      const idStr = `obj_${pathObj[1]}`;
      return {
        kind: 'item',
        id: idStr,
        embedded: {
          id: idStr,
          name: 'Товар',
          description: '',
          widthMm: 0,
          depthMm: 0,
          heightMm: 0,
          weightKg: 0,
        },
      };
    }
  } catch {
    /* ignore */
  }
  return null;
}

/** Поиск obj_N в произвольной строке (хвост текста от сканера). Не трогаем JSON — иначе ловим id из полей. */
function tryParseObjIdInText(s: string): ParsedItemQr | null {
  if (s.includes('{')) return null;
  const m = s.match(/\bobj_(\d+)\b/i);
  if (!m) return null;
  const idStr = `obj_${m[1]}`;
  return {
    kind: 'item',
    id: idStr,
    embedded: {
      id: idStr,
      name: 'Товар',
      description: '',
      widthMm: 0,
      depthMm: 0,
      heightMm: 0,
      weightKg: 0,
    },
  };
}

/** Распознать id товара из отсканированной строки (JSON QR или «голый» id) */
export function parseItemQrPayload(raw: string): ParsedItemQr {
  let s = sanitizeQrScanInput(raw);
  if (!s) return null;
  s = unwrapDataUriBase64Payload(s);
  s = tryDecodeURIComponent(s);
  s = unwrapPossibleUrlPayload(s);

  const tryJson = (jsonStr: string): ParsedItemQr | null => {
    const t = jsonStr.trim();
    if (!t) return null;

    const attempts: string[] = [t];
    const cleaned = stripJsonBreakingControlChars(t);
    if (cleaned !== t) attempts.push(cleaned);

    for (const candidate of attempts) {
      try {
        const o = JSON.parse(candidate) as unknown;
        const parsed = tryParseSmartspaceObject(o);
        if (parsed) return parsed;
      } catch {
        /* try next */
      }
      let fixed = candidate;
      let prev = '';
      while (fixed !== prev) {
        prev = fixed;
        fixed = fixed.replace(/,\s*([}\]])/g, '$1');
      }
      if (fixed !== candidate) {
        try {
          const o = JSON.parse(fixed) as unknown;
          const parsed = tryParseSmartspaceObject(o);
          if (parsed) return parsed;
        } catch {
          /* next */
        }
      }
    }
    return null;
  };

  let result = tryJson(s);
  if (result) return result;

  try {
    const unwrapped = JSON.parse(s) as unknown;
    if (typeof unwrapped === 'string') {
      result = parseItemQrPayload(unwrapped);
      if (result) return result;
    }
  } catch {
    /* не JSON-строка */
  }

  const extracted = extractBalancedJsonObject(s);
  if (extracted) {
    result = tryJson(extracted);
    if (result) return result;
  }

  result = tryParseIdFromUrlString(s);
  if (result) return result;

  const bare = s.trim().match(/^obj_(\d+)$/i);
  if (bare) {
    const idStr = `obj_${bare[1]}`;
    return {
      kind: 'item',
      id: idStr,
      embedded: {
        id: idStr,
        name: 'Товар',
        description: '',
        widthMm: 0,
        depthMm: 0,
        heightMm: 0,
        weightKg: 0,
      },
    };
  }

  result = tryParseObjIdInText(s);
  if (result) return result;

  result = regexExtractSmartspaceItem(s);
  if (result) return result;

  // Старые этикетки Open Factory содержали просто id/название объекта без
  // JSON и URL. Они остаются действительными: точный тип определяется уже по
  // данным текущего склада (товар, коробка, палета, стеллаж или его ячейка).
  const legacyId = normalizeQrId(s);
  const hasUnsafeControlCharacter = Array.from(legacyId).some((char) => {
    const code = char.charCodeAt(0);
    return code <= 31 || code === 127;
  });
  if (legacyId && legacyId.length <= 512 && !hasUnsafeControlCharacter) {
    return {
      kind: 'item',
      id: legacyId,
      embedded: {
        id: legacyId,
        name: legacyId,
        description: '',
        widthMm: 0,
        depthMm: 0,
        heightMm: 0,
        weightKg: 0,
      },
    };
  }

  return null;
}

/** Полезная нагрузка для QR (сканер / внешние системы) */
export function buildItemQrPayload(
  item: { id: string; name?: string },
  companyId?: number | null,
): string {
  const name = String(item.name || item.id).trim();
  if (!name || ONE_C_ID_PLACEHOLDER_RE.test(name)) return '';
  if (typeof window === 'undefined') return name;
  const companyQuery = companyId ? `?companyId=${encodeURIComponent(String(companyId))}` : '';
  return `${window.location.origin}/public/item/${encodeURIComponent(name)}${companyQuery}`;
}

/** Предпросмотр QR до сохранения товара на палету */
export function buildDraftItemQrPayload(p: {
  name: string;
}): string {
  return p.name.trim();
}
