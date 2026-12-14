import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Box, BrickWall, Check, ChevronLeft, ChevronRight, DoorOpen, Expand, Grid2X2, Hand, Layers, Magnet, Maximize2, Minus, MousePointer2, PanelLeftClose, Plus, Redo2, Ruler, Save, Settings2, Square, Trash2, Undo2, X } from 'lucide-react';
import { toast } from 'sonner';
import { isTextInput, shortcutKey } from './keyboardShortcut';
import {
  FLOOR_ZONE_COLORS,
  getPalletRenderSize,
  getShelfLevelSlotColumnCount,
  getShelfLevelSlotRowCount,
  normalizePalletName,
  normalizeSceneObjectSize,
  useWarehouseStore,
  type FloorZone,
  type Warehouse2DPlan,
  type Warehouse2DPlanElement as PlanElement,
  type Warehouse2DPlanElementKind as Kind,
} from '@/store/warehouseStore';
import { attachElement, canAttachToWall, distance, drawingAssist, endpoints, findRooms, isOpening, moveVertex, moveWall, placeOpening, snapPoint, syncOpenings, validOpenings, wallFromPoints, wallPolygon, type Point, type Snap } from './plannerGeometry';
import { usePlannerCamera, type Camera } from './usePlannerCamera';
import { Dimension, Field, IconButton, PlanSymbol, format } from './plannerPrimitives';
import './planner.css';

type Tool = Kind | 'select' | 'pan';
const tools: { id: Tool; label: string; icon: typeof Square; key?: string }[] = [
  { id: 'select', label: 'Выбор', icon: MousePointer2, key: 'V' },
  { id: 'wall', label: 'Стена', icon: BrickWall, key: 'W' },
  { id: 'window', label: 'Окно', icon: Grid2X2, key: 'O' },
  { id: 'door', label: 'Дверь', icon: DoorOpen, key: 'D' },
  { id: 'technicalExit', label: 'Технический выезд', icon: DoorOpen },
  { id: 'opening', label: 'Проём', icon: Expand },
  { id: 'column', label: 'Колонна', icon: Square },
  { id: 'beam', label: 'Ригель', icon: Minus },
  { id: 'stairs', label: 'Лестница', icon: Layers },
  { id: 'balcony', label: 'Балкон', icon: PanelLeftClose },
  { id: 'floorOpening', label: 'Проём в полу', icon: Box },
  { id: 'pan', label: 'Перемещение', icon: Hand, key: 'H' },
];
const labels: Partial<Record<Kind, string>> = Object.fromEntries(tools.map(t => [t.id, t.label]));
const newElement = (kind: Kind, p: Point, width: number, depth: number, height: number): PlanElement => ({
  id: `plan_${crypto.randomUUID()}`, kind, label: labels[kind] || 'Объект', x: p[0], z: p[1], width, depth, height, rotation: 0,
  sillHeight: kind === 'window' ? 0.85 : 0,
});
type WarehousePlanFootprint = {
  id: string;
  kind: 'shelf' | 'pallet' | 'box' | 'item' | 'sceneObject';
  label: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  rotation: number;
  color: string;
};
type WarehousePlanDraggableKind = WarehousePlanFootprint['kind'] | 'zone';
type WarehouseDragPreview = { id: string; kind: WarehousePlanDraggableKind; dx: number; dz: number } | null;
type PlannerHistoryEntry = { type: 'plan'; elements: PlanElement[] } | { type: 'warehouse' };

function floorZonePoints(zone: FloorZone): Point[] {
  if (zone.points?.length) return zone.points;
  return [
    [zone.minX, zone.minZ],
    [zone.maxX, zone.minZ],
    [zone.maxX, zone.maxZ],
    [zone.minX, zone.maxZ],
  ];
}

function floorZonePartPoints(part: { minX: number; maxX: number; minZ: number; maxZ: number; points?: [number, number][] }): Point[] {
  if (part.points?.length) return part.points;
  return [
    [part.minX, part.minZ],
    [part.maxX, part.minZ],
    [part.maxX, part.maxZ],
    [part.minX, part.maxZ],
  ];
}

function floorZoneParts(zone: FloorZone) {
  return Array.isArray(zone.parts) && zone.parts.length
    ? zone.parts
    : [{
        minX: zone.minX,
        maxX: zone.maxX,
        minZ: zone.minZ,
        maxZ: zone.maxZ,
        points: zone.points,
      }];
}

function pointKey([x, z]: Point) {
  return `${x.toFixed(6)}:${z.toFixed(6)}`;
}

function floorZoneBoundarySegments(parts: ReturnType<typeof floorZoneParts>): [Point, Point][] {
  const edges = new Map<string, { a: Point; b: Point; count: number }>();
  for (const part of parts) {
    const points = floorZonePartPoints(part);
    points.forEach((point, index) => {
      const next = points[(index + 1) % points.length];
      const aKey = pointKey(point);
      const bKey = pointKey(next);
      const key = aKey < bKey ? `${aKey}|${bKey}` : `${bKey}|${aKey}`;
      const current = edges.get(key);
      if (current) current.count += 1;
      else edges.set(key, { a: point, b: next, count: 1 });
    });
  }
  return [...edges.values()].filter((edge) => edge.count === 1).map((edge) => [edge.a, edge.b]);
}

function footprintLabel(kind: WarehousePlanFootprint['kind']) {
  if (kind === 'shelf') return 'Стеллаж';
  if (kind === 'pallet') return 'Палета';
  if (kind === 'box') return 'Коробка';
  if (kind === 'item') return 'Товар';
  return 'Объект';
}

function rotateOffset(x: number, z: number, rotation: number): Point {
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return [x * cos - z * sin, x * sin + z * cos];
}

function Warehouse3DReferenceLayer({
  zones,
  footprints,
  unit,
  dragPreview,
}: {
  zones: FloorZone[];
  footprints: WarehousePlanFootprint[];
  unit: number;
  dragPreview: WarehouseDragPreview;
}) {
  return (
    <g className="plan-warehouse-reference">
      {zones.map((zone) => {
        const parts = floorZoneParts(zone);
        const points = parts.flatMap(floorZonePartPoints);
        const centerX = points.reduce((sum, point) => sum + point[0], 0) / Math.max(1, points.length);
        const centerZ = points.reduce((sum, point) => sum + point[1], 0) / Math.max(1, points.length);
        const dx = dragPreview?.kind === 'zone' && dragPreview.id === zone.id ? dragPreview.dx : 0;
        const dz = dragPreview?.kind === 'zone' && dragPreview.id === zone.id ? dragPreview.dz : 0;
        return (
          <g
            key={zone.id}
            transform={`translate(${dx} ${dz})`}
            data-warehouse-kind="zone"
            data-warehouse-id={zone.id}
            style={{ cursor: 'grab' }}
          >
            {parts.map((part, index) => (
              <polygon
                key={index}
                points={floorZonePartPoints(part).map(p => p.join(',')).join(' ')}
                fill={FLOOR_ZONE_COLORS[zone.kind] ?? '#94a3b8'}
                fillOpacity="0.14"
                stroke="none"
              />
            ))}
            {floorZoneBoundarySegments(parts).map(([a, b], index) => (
              <line
                key={`edge-${index}`}
                x1={a[0]}
                y1={a[1]}
                x2={b[0]}
                y2={b[1]}
                stroke={FLOOR_ZONE_COLORS[zone.kind] ?? '#94a3b8'}
                strokeOpacity="0.42"
                strokeWidth={1.2 * unit}
                strokeDasharray={`${5 * unit} ${4 * unit}`}
              />
            ))}
            <text
              x={centerX}
              y={centerZ}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={10 * unit}
              fontWeight="800"
              fill="#475569"
              stroke="white"
              strokeWidth={3 * unit}
              paintOrder="stroke"
            >
              {zone.name || 'Зона'}
            </text>
          </g>
        );
      })}
      {footprints.map((item) => {
        const isShelf = item.kind === 'shelf';
        const isSceneWall = item.kind === 'sceneObject' && item.color === '#334155';
        const dx = dragPreview?.kind === item.kind && dragPreview.id === item.id ? dragPreview.dx : 0;
        const dz = dragPreview?.kind === item.kind && dragPreview.id === item.id ? dragPreview.dz : 0;
        return (
          <g
            key={`${item.kind}:${item.id}`}
            data-warehouse-kind={item.kind}
            data-warehouse-id={item.id}
            transform={`translate(${item.x + dx} ${item.z + dz}) rotate(${item.rotation * 180 / Math.PI})`}
            style={{ cursor: 'grab' }}
          >
            <rect
              x={-item.width / 2}
              y={-item.depth / 2}
              width={item.width}
              height={item.depth}
              rx={Math.min(item.width, item.depth, 0.25) * 0.18}
              fill={isSceneWall ? 'url(#plan-hatch)' : item.color}
              fillOpacity={isShelf ? 0.2 : isSceneWall ? 0.75 : 0.14}
              stroke={item.color}
              strokeWidth={(isShelf || isSceneWall ? 1.5 : 1.1) * unit}
              strokeDasharray={item.kind === 'sceneObject' && !isSceneWall ? `${4 * unit} ${3 * unit}` : undefined}
            />
            {isShelf && (
              <>
                <line x1={-item.width / 2} y1={-item.depth * 0.18} x2={item.width / 2} y2={-item.depth * 0.18} stroke={item.color} strokeWidth={0.9 * unit} />
                <line x1={-item.width / 2} y1={item.depth * 0.18} x2={item.width / 2} y2={item.depth * 0.18} stroke={item.color} strokeWidth={0.9 * unit} />
              </>
            )}
            <title>{item.label || footprintLabel(item.kind)}</title>
            {item.width / unit >= 28 && (
              <foreignObject
                x={-item.width / 2}
                y={-item.depth / 2 - 19 * unit}
                width={item.width}
                height={16 * unit}
                pointerEvents="none"
              >
                <div
                  className="plan-footprint-label"
                  style={{ fontSize: 9 * unit, lineHeight: `${14 * unit}px`, color: item.color }}
                >
                  {item.label || footprintLabel(item.kind)}
                </div>
              </foreignObject>
            )}
          </g>
        );
      })}
    </g>
  );
}
type Action =
  | { type: 'place'; client: Point }
  | { type: 'pan'; client: Point; camera: Camera }
  | { type: 'wall'; client: Point; start: Point; wasDrawing: boolean }
  | { type: 'move'; client: Point; point: Point; id: string; before: PlanElement[]; vertex?: Point; moved: boolean }
  | { type: 'moveWarehouse'; client: Point; point: Point; id: string; kind: WarehousePlanDraggableKind; start: Point; moved: boolean };

export function Warehouse2DPlanner({ onOpen3D, headerActions }: { onOpen3D: () => void; headerActions?: ReactNode }) {
  const roomId = useWarehouseStore(s => s.activeRoomId);
  const floorIndex = useWarehouseStore(s => s.activeFloorIndex);
  const room = useWarehouseStore(s => s.rooms.find(r => r.id === s.activeRoomId));
  const warehouseRooms = useWarehouseStore(s => s.rooms);
  const setActiveWarehouseRoom = useWarehouseStore(s => s.setActiveWarehouseRoom);
  const setActiveFloorIndex = useWarehouseStore(s => s.setActiveFloorIndex);
  const savedPlans = useWarehouseStore(s => s.warehouse2DPlans);
  const save = useWarehouseStore(s => s.saveWarehouse2DPlan);
  const promoteLegacyWalls = useWarehouseStore(s => s.promoteLegacyWallsTo2DPlan);
  const convert = useWarehouseStore(s => s.convertWarehouse2DPlanTo3D);
  const selectShelf = useWarehouseStore(s => s.selectShelf);
  const selectItem = useWarehouseStore(s => s.selectItem);
  const setShelfPosition = useWarehouseStore(s => s.setShelfPosition);
  const setSceneObjectPosition = useWarehouseStore(s => s.setSceneObjectPosition);
  const removeSceneObject = useWarehouseStore(s => s.removeSceneObject);
  const moveSelectedObjectToPosition = useWarehouseStore(s => s.moveSelectedObjectToPosition);
  const undoWarehouseChange = useWarehouseStore(s => s.undoLastChange);
  const redoWarehouseChange = useWarehouseStore(s => s.redoLastChange);
  const shelves = useWarehouseStore(s => s.shelves);
  const pallets = useWarehouseStore(s => s.pallets);
  const boxes = useWarehouseStore(s => s.boxes);
  const items = useWarehouseStore(s => s.items);
  const floorZones = useWarehouseStore(s => s.floorZones);
  const sceneObjects = useWarehouseStore(s => s.sceneObjects);
  const planId = `${roomId}:${floorIndex}`;
  const [elements, setElements] = useState<PlanElement[]>([]);
  const elementsRef = useRef(elements);
  const [tool, setTool] = useState<Tool>('select');
  const [expanded, setExpanded] = useState(false);
  const [settings, setSettings] = useState(false);
  const [help, setHelp] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedWarehouse, setSelectedWarehouse] = useState<{ kind: WarehousePlanDraggableKind; id: string } | null>(null);
  const [anchor, setAnchor] = useState<Point | null>(null);
  const chainStart = useRef<Point | null>(null);
  const [hover, setHover] = useState<Snap | null>(null);
  const [warehouseDragPreview, setWarehouseDragPreview] = useState<WarehouseDragPreview>(null);
  const warehouseDragPreviewRef = useRef<WarehouseDragPreview>(null);
  const updateWarehouseDragPreview = (preview: WarehouseDragPreview) => {
    warehouseDragPreviewRef.current = preview;
    setWarehouseDragPreview(preview);
  };
  const [freePlacement, setFreePlacement] = useState(false);
  const [thickness, setThickness] = useState(0.2);
  const [height, setHeight] = useState(2.7);
  const [openingWidth, setOpeningWidth] = useState(0.9);
  const [snapping, setSnapping] = useState(true);
  const [dimensions, setDimensions] = useState(true);
  // Warehouse plans need a generous starting canvas: 100×100 m keeps the
  // first drawn walls in industrial scale instead of apartment scale.
  const [bounds, setBounds] = useState({ width: 100, depth: 100 });
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const [, setHistoryVersion] = useState(0);
  const history = useRef<{ past: PlannerHistoryEntry[]; future: PlannerHistoryEntry[] }>({ past: [], future: [] });
  const action = useRef<Action | null>(null);
  const space = useRef(false);
  const [panning, setPanning] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const camera = usePlannerCamera(svgRef);
  const loaded = useRef<string | null>(null);
  const touches = useRef(new Map<number, Point>());
  const pinch = useRef<{ length: number; center: Point } | null>(null);
  const suppressTouchClick = useRef(false);
  const walls = useMemo(() => elements.filter(e => e.kind === 'wall'), [elements]);
  const detectedRooms = useMemo(() => findRooms(elements), [elements]);
  const selected = elements.find(e => e.id === selectedId);
  const currentTool = tools.find(t => t.id === tool)!;
  const unit = 1 / camera.camera.scale;
  const activeShelves = useMemo(
    () => shelves.filter(shelf => (shelf.roomId ?? roomId) === roomId && (shelf.floorIndex ?? 0) === floorIndex),
    [floorIndex, roomId, shelves],
  );
  const activeShelfIds = useMemo(() => new Set(activeShelves.map(shelf => shelf.id)), [activeShelves]);
  const activePallets = useMemo(
    () => pallets.filter(pallet => (pallet.shelfId ? activeShelfIds.has(pallet.shelfId) : (pallet.roomId ?? roomId) === roomId && (pallet.floorIndex ?? 0) === floorIndex)),
    [activeShelfIds, floorIndex, pallets, roomId],
  );
  const activeBoxes = useMemo(
    () => boxes.filter(box => (box.shelfId ? activeShelfIds.has(box.shelfId) : (box.roomId ?? roomId) === roomId && (box.floorIndex ?? 0) === floorIndex)),
    [activeShelfIds, boxes, floorIndex, roomId],
  );
  const activeItems = useMemo(
    () => items.filter(item => (item.shelfId ? activeShelfIds.has(item.shelfId) : (item.roomId ?? roomId) === roomId && (item.floorIndex ?? 0) === floorIndex)),
    [activeShelfIds, floorIndex, items, roomId],
  );
  const activeFloorZones = useMemo(
    () => floorZones.filter(zone => (zone.roomId ?? roomId) === roomId && (zone.floorIndex ?? 0) === floorIndex),
    [floorIndex, floorZones, roomId],
  );
  const activeSceneObjects = useMemo(
    () => sceneObjects.filter(object => object.roomId === roomId && object.floorIndex === floorIndex && !object.id.startsWith('plan2d:') && object.kind !== 'floor'),
    [floorIndex, roomId, sceneObjects],
  );
  const warehouseFootprints = useMemo<WarehousePlanFootprint[]>(() => {
    const shelfById = new Map(activeShelves.map(shelf => [shelf.id, shelf]));
    const shelfFootprints = activeShelves.map((shelf): WarehousePlanFootprint => ({
      id: shelf.id,
      kind: 'shelf',
      label: shelf.name,
      x: shelf.position[0],
      z: shelf.position[2],
      width: shelf.width,
      depth: shelf.depth,
      rotation: shelf.rotation,
      color: '#1f4f82',
    }));
    const palletFootprints = activePallets.map((pallet, index): WarehousePlanFootprint | null => {
      const shelf = pallet.shelfId ? shelfById.get(pallet.shelfId) : null;
      const level = Math.max(0, Math.floor(pallet.shelfLevel || 0));
      const columns = shelf ? getShelfLevelSlotColumnCount(shelf, level) : 1;
      const rows = shelf ? getShelfLevelSlotRowCount(shelf, level) : 1;
      const slotWidth = shelf ? shelf.width / columns : undefined;
      const slotDepth = shelf ? shelf.depth / rows : undefined;
      const size = getPalletRenderSize(pallet, shelf ?? undefined, slotWidth, slotDepth);
      let x = pallet.groundPosition?.[0];
      let z = pallet.groundPosition?.[1];
      let rotation = pallet.rotation ?? 0;
      if (shelf) {
        const position = Math.max(0, Math.floor(pallet.position || 0));
        const column = position % columns;
        const row = Math.floor(position / columns) % rows;
        const localX = -shelf.width / 2 + (column + 0.5) * (slotWidth ?? size.sizeW);
        const localZ = -shelf.depth / 2 + (row + 0.5) * (slotDepth ?? size.sizeD);
        const offset = rotateOffset(localX, localZ, shelf.rotation);
        x = shelf.position[0] + offset[0];
        z = shelf.position[2] + offset[1];
        rotation += shelf.rotation;
      }
      if (x === undefined || z === undefined) return null;
      return {
        id: pallet.id,
        kind: 'pallet',
        label: normalizePalletName(pallet.name, index),
        x,
        z,
        width: size.sizeW,
        depth: size.sizeD,
        rotation,
        color: pallet.condition === 'damaged' ? '#dc2626' : '#b45309',
      };
    }).filter(Boolean) as WarehousePlanFootprint[];
    const boxFootprints = activeBoxes.map((box): WarehousePlanFootprint | null => {
      if (box.shelfId || box.parentPalletId) return null;
      const pos = box.groundPosition;
      if (!pos) return null;
      return {
        id: box.id,
        kind: 'box',
        label: box.name,
        x: pos[0],
        z: pos[1],
        width: box.sizeW,
        depth: box.sizeD,
        rotation: box.rotation ?? 0,
        color: box.condition === 'damaged' ? '#dc2626' : box.color || '#64748b',
      };
    }).filter(Boolean) as WarehousePlanFootprint[];
    const itemFootprints = activeItems.map((item): WarehousePlanFootprint | null => {
      if (item.shelfId || item.palletId || item.boxId) return null;
      const pos = item.groundPosition;
      if (!pos) return null;
      return {
        id: item.id,
        kind: 'item',
        label: item.name,
        x: pos[0],
        z: pos[1],
        width: item.sizeW,
        depth: item.sizeD,
        rotation: item.rotation ?? 0,
        color: item.color || '#0f766e',
      };
    }).filter(Boolean) as WarehousePlanFootprint[];
    const sceneFootprints = activeSceneObjects.map((object): WarehousePlanFootprint => {
      const size = normalizeSceneObjectSize(object.kind, object);
      return {
        id: object.id,
        kind: 'sceneObject',
        label: object.name,
        x: object.position[0],
        z: object.position[2],
        width: size.sizeW * Math.max(0.1, object.scale?.[0] ?? 1),
        depth: size.sizeD * Math.max(0.1, object.scale?.[2] ?? 1),
        rotation: object.rotation,
        color: object.kind === 'wall' ? '#334155' : object.kind === 'column' ? '#475569' : '#2563eb',
      };
    });
    return [...shelfFootprints, ...palletFootprints, ...boxFootprints, ...itemFootprints, ...sceneFootprints].filter(footprint => footprint.width > 0 && footprint.depth > 0);
  }, [activeBoxes, activeItems, activePallets, activeSceneObjects, activeShelves]);
  const getWarehouseFootprintCenter = (kind: WarehousePlanDraggableKind, id: string): Point | null => {
    if (kind === 'zone') {
      const zone = activeFloorZones.find(row => row.id === id);
      if (!zone) return null;
      return [(zone.minX + zone.maxX) / 2, (zone.minZ + zone.maxZ) / 2];
    }
    const footprint = warehouseFootprints.find(row => row.kind === kind && row.id === id);
    return footprint ? [footprint.x, footprint.z] : null;
  };
  const selectWarehouseObject = (kind: WarehousePlanDraggableKind, id: string) => {
    if (kind === 'shelf') selectShelf(id);
    else selectItem(id, kind === 'sceneObject' ? 'sceneObject' : kind, false);
  };
  const commitWarehouseMove = (kind: WarehousePlanDraggableKind, id: string, position: Point) => {
    selectWarehouseObject(kind, id);
    const moved = kind === 'shelf'
      ? setShelfPosition(id, position, true)
      : kind === 'sceneObject'
        ? setSceneObjectPosition(id, position, true)
        : moveSelectedObjectToPosition(position, true) === 'ok';
    if (moved) {
      history.current.past = [...history.current.past.slice(-79), { type: 'warehouse' }];
      history.current.future = [];
      setHistoryVersion(v => v + 1);
    }
  };

  const replace = (next: PlanElement[], changed = true) => {
    elementsRef.current = next; setElements(next);
    if (changed) { dirtyRef.current = true; setDirty(true); }
  };
  const remember = (before = elementsRef.current) => {
    history.current.past = [...history.current.past.slice(-79), { type: 'plan', elements: before }];
    history.current.future = []; setHistoryVersion(v => v + 1);
  };
  const commit = (next: PlanElement[]) => {
    const normalized = syncOpenings(next);
    if (!validOpenings(normalized)) { toast.info('В стене недостаточно места для проёмов'); return; }
    remember(); replace(normalized);
  };
  const fit = (items = elementsRef.current) => {
    const footprintPoints = warehouseFootprints.flatMap(e => [[e.x - e.width / 2, e.z - e.depth / 2], [e.x + e.width / 2, e.z + e.depth / 2]] as Point[]);
    const zonePoints = activeFloorZones.flatMap(zone => floorZoneParts(zone).flatMap(floorZonePartPoints));
    if (!items.length && !footprintPoints.length && !zonePoints.length) { camera.update({ x: 0, y: 0, scale: 60 }); return; }
    const pts = [
      ...items.flatMap(e => e.kind === 'wall' ? endpoints(e) : [[e.x - e.width / 2, e.z - e.depth / 2], [e.x + e.width / 2, e.z + e.depth / 2]] as Point[]),
      ...footprintPoints,
      ...zonePoints,
    ];
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const rect = svgRef.current?.getBoundingClientRect();
    camera.update({ x: (minX + maxX) / 2, y: (minY + maxY) / 2,
      scale: Math.min(100, Math.max(240, (rect?.width ?? 1200) - 420) / (maxX - minX + 2), Math.max(200, (rect?.height ?? 800) - 180) / (maxY - minY + 2)) });
  };
  const plan = (): Warehouse2DPlan => ({ roomId, floorIndex, ...bounds, elements: elementsRef.current, updatedAt: new Date().toISOString() });
  const pendingPlan = useRef<Warehouse2DPlan | null>(null);
  useEffect(() => {
    const saved = promoteLegacyWalls(roomId, floorIndex) ?? savedPlans[planId];
    if (loaded.current === planId) {
      if (dirtyRef.current || history.current.past.length || history.current.future.length || elementsRef.current.length || !saved?.elements.length) return;
    } else if (dirtyRef.current && pendingPlan.current) save(pendingPlan.current);
    loaded.current = planId;
    const next = saved?.elements ?? [];
    replace(next, false); dirtyRef.current = false; setDirty(false);
    setBounds({ width: saved?.width ?? room?.floorPlan?.width ?? 100, depth: saved?.depth ?? room?.floorPlan?.depth ?? 100 });
    history.current = { past: [], future: [] }; setHistoryVersion(v => v + 1);
    setSelectedId(null); setAnchor(null); chainStart.current = null; action.current = null;
    fit(next);
    if (saved?.elements.length) convert(saved, { recordUndo: false });
  }, [planId, savedPlans]);
  useEffect(() => { if (loaded.current === planId) pendingPlan.current = plan(); }, [elements, bounds, planId]);
  const savePlan = (notify = false) => {
    const nextPlan = plan();
    save(nextPlan);
    convert(nextPlan, { recordUndo: false });
    dirtyRef.current = false; setDirty(false);
    if (notify) toast.success('План и 3D-модель синхронизированы');
  };
  useEffect(() => {
    if (!dirty || action.current?.type === 'move') return;
    const timer = window.setTimeout(() => savePlan(), 800);
    return () => clearTimeout(timer);
  }, [elements, bounds, dirty]);
  useEffect(() => () => { if (dirtyRef.current && pendingPlan.current) { save(pendingPlan.current); convert(pendingPlan.current, { recordUndo: false }); } }, []);
  const choose = (next: Tool) => {
    setTool(next); setAnchor(null); chainStart.current = null; setHover(null); setSelectedId(null); setSelectedWarehouse(null);
    if (next === 'window') setOpeningWidth(1.2);
    if (next === 'door' || next === 'opening') setOpeningWidth(0.9);
    if (next === 'technicalExit') setOpeningWidth(3);
  };
  const undo = (redo = false) => {
    const source = redo ? history.current.future : history.current.past;
    const target = redo ? history.current.past : history.current.future;
    const entry = source.pop(); if (!entry) return;
    if (entry.type === 'warehouse') {
      if (!(redo ? redoWarehouseChange() : undoWarehouseChange())) {
        source.push(entry);
        return;
      }
      target.push(entry);
    } else {
      target.push({ type: 'plan', elements: elementsRef.current });
      replace(entry.elements);
    }
    setHistoryVersion(v => v + 1);
    setSelectedId(null); setSelectedWarehouse(null); setAnchor(null); chainStart.current = null;
  };
  const removeSelected = () => {
    if (selectedId) {
      commit(elementsRef.current.filter(e => e.id !== selectedId && !(isOpening(e) && e.hostWallId === selectedId)));
      setSelectedId(null);
      return;
    }
    if (selectedWarehouse?.kind !== 'sceneObject' || !sceneObjects.some(object => object.id === selectedWarehouse.id && !object.id.startsWith('plan2d:'))) return;
    removeSceneObject(selectedWarehouse.id);
    selectItem(null);
    setSelectedWarehouse(null);
    history.current.past = [...history.current.past.slice(-79), { type: 'warehouse' }];
    history.current.future = [];
    setHistoryVersion(v => v + 1);
  };
  const cancel = () => {
    if (action.current?.type === 'move') replace(action.current.before, false);
    if (action.current?.type === 'moveWarehouse') updateWarehouseDragPreview(null);
    action.current = null; setPanning(false);
    if (anchor) { setAnchor(null); chainStart.current = null; }
    else { choose('select'); setSelectedId(null); setSelectedWarehouse(null); }
  };
  const keyHandler = useRef<(e: KeyboardEvent) => void>();
  keyHandler.current = e => {
    if (e.defaultPrevented || isTextInput(e.target)) return;
    const key = shortcutKey(e);
    if ((e.ctrlKey || e.metaKey) && key === 'z') { e.preventDefault(); undo(e.shiftKey); return; }
    if ((e.ctrlKey || e.metaKey) && key === 's') { e.preventDefault(); savePlan(true); return; }
    if ((e.ctrlKey || e.metaKey) && key === 'y') { e.preventDefault(); undo(true); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (key === 'escape') cancel();
    if (key === 'delete' || key === 'backspace') { e.preventDefault(); removeSelected(); }
    if (key === ' ') { e.preventDefault(); space.current = true; }
    const found = tools.find(t => t.key?.toLowerCase() === key); if (found) choose(found.id);
  };
  useEffect(() => {
    const down = (e: KeyboardEvent) => keyHandler.current?.(e);
    const up = (e: KeyboardEvent) => { if (e.key === ' ') space.current = false; };
    const blur = () => { space.current = false; if (action.current?.type === 'move') replace(action.current.before, false); updateWarehouseDragPreview(null); action.current = null; setPanning(false); };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); };
  }, []);
  const snapped = (event: React.PointerEvent, origin = anchor) => snapPoint(camera.toWorld(event.clientX, event.clientY), walls,
    10 / camera.cameraRef.current.scale, origin, !snapping || event.altKey, event.shiftKey);
  const addWall = (a: Point, b: Point) => {
    if (distance(a, b) < 0.05) return false;
    if (walls.some(w => { const [p, q] = endpoints(w); return (distance(a, p) < 0.001 && distance(b, q) < 0.001) || (distance(a, q) < 0.001 && distance(b, p) < 0.001); })) return false;
    commit([...elementsRef.current, wallFromPoints(newElement('wall', a, 1, thickness, height), a, b)]); return true;
  };
  const openingTemplate = (p: Point) => newElement(tool as Kind, p, tool === 'technicalExit' ? Math.max(openingWidth, 3) : openingWidth, thickness, tool === 'window' ? 1.5 : tool === 'technicalExit' ? 3.2 : 2.1);
  const objectTemplate = (point: Point) => {
    const sizes: Partial<Record<Kind, [number, number, number]>> = { column: [0.4, 0.4, height], beam: [2, 0.3, 0.3], stairs: [1.2, 3, height], balcony: [3, 1.5, 0.15], floorOpening: [1.2, 1.2, 0.1] };
    const [w, d, h] = sizes[tool as Kind] ?? [1, 1, 1];
    return newElement(tool as Kind, point, w, d, h);
  };
  const ghost = !hover ? null : isOpening({ kind: tool as Kind })
    ? placeOpening({ ...openingTemplate(hover.point), id: 'preview' }, hover.point, elements, 24 * unit)
    : canAttachToWall(tool as Kind) ? attachElement({ ...objectTemplate(hover.point), id: 'preview' }, hover.point, elements, 12 * unit, freePlacement || !snapping) : null;
  const pointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'touch') {
      touches.current.set(e.pointerId, [e.clientX, e.clientY]);
      if (touches.current.size === 2) {
        const [a, b] = [...touches.current.values()];
        pinch.current = { length: distance(a, b), center: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
        if (action.current?.type === 'move') replace(action.current.before, false);
        if (action.current?.type === 'wall' && !action.current.wasDrawing) { setAnchor(null); chainStart.current = null; }
        action.current = null; suppressTouchClick.current = true; svgRef.current?.setPointerCapture(e.pointerId); return;
      }
    }
    e.preventDefault(); svgRef.current?.setPointerCapture(e.pointerId);
    if (e.button === 1 || e.button === 2 || tool === 'pan' || space.current) {
      action.current = { type: 'pan', client: [e.clientX, e.clientY], camera: { ...camera.cameraRef.current } }; setPanning(true); return;
    }
    if (e.button !== 0) return;
    const point = camera.toWorld(e.clientX, e.clientY);
    if (tool === 'wall') {
      const p = snapped(e).point;
      action.current = { type: 'wall', client: [e.clientX, e.clientY], start: anchor ?? p, wasDrawing: Boolean(anchor) };
      if (!anchor) { setAnchor(p); chainStart.current = p; }
      setHover(snapped(e)); return;
    }
    if (isOpening({ kind: tool as Kind })) {
      action.current = { type: 'place', client: [e.clientX, e.clientY] };
      return;
    }
    if (tool !== 'select') {
      action.current = { type: 'place', client: [e.clientX, e.clientY] }; return;
    }
    const target = (e.target as Element).closest('[data-element-id]'), id = target?.getAttribute('data-element-id');
    setSelectedId(id || null);
    if (id) {
      setSelectedWarehouse(null);
      const el = elementsRef.current.find(x => x.id === id); if (!el) return;
      const handle = (e.target as Element).getAttribute('data-handle');
      action.current = { type: 'move', id, client: [e.clientX, e.clientY], point, before: elementsRef.current, moved: false,
        vertex: handle !== null && el.kind === 'wall' ? endpoints(el)[Number(handle)] : undefined };
      return;
    }
    const warehouseTarget = (e.target as Element).closest('[data-warehouse-id]') as HTMLElement | null;
    const warehouseId = warehouseTarget?.getAttribute('data-warehouse-id');
    const warehouseKind = warehouseTarget?.getAttribute('data-warehouse-kind') as WarehousePlanDraggableKind | null;
    if (warehouseId && warehouseKind) {
      const center = getWarehouseFootprintCenter(warehouseKind, warehouseId);
      if (!center) return;
      setSelectedId(null);
      setSelectedWarehouse({ kind: warehouseKind, id: warehouseId });
      selectWarehouseObject(warehouseKind, warehouseId);
      action.current = { type: 'moveWarehouse', id: warehouseId, kind: warehouseKind, client: [e.clientX, e.clientY], point, start: center, moved: false };
    } else {
      setSelectedWarehouse(null);
    }
  };
  const pointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (touches.current.has(e.pointerId)) {
      touches.current.set(e.pointerId, [e.clientX, e.clientY]);
      if (touches.current.size >= 2 && pinch.current) {
        const [a, b] = [...touches.current.values()], length = distance(a, b), center: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        camera.zoomAt(length / Math.max(1, pinch.current.length), ...pinch.current.center);
        const c = camera.cameraRef.current;
        camera.update({ ...c, x: c.x - (center[0] - pinch.current.center[0]) / c.scale, y: c.y - (center[1] - pinch.current.center[1]) / c.scale });
        pinch.current = { length, center }; return;
      }
      if (suppressTouchClick.current) return;
    }
    const a = action.current;
    if (a?.type === 'pan') { camera.update({ ...a.camera, x: a.camera.x - (e.clientX - a.client[0]) / a.camera.scale, y: a.camera.y - (e.clientY - a.client[1]) / a.camera.scale }); return; }
    if (a?.type === 'move') {
      if (!a.moved && distance(a.client, [e.clientX, e.clientY]) < 3) return;
      a.moved = true;
      const p = camera.toWorld(e.clientX, e.clientY), el = a.before.find(x => x.id === a.id)!;
      if (a.vertex) {
        const others = a.before.filter(w => w.kind === 'wall' && !endpoints(w).some(q => distance(q, a.vertex!) < 0.001));
        const s = snapPoint(p, others, 10 * unit, endpoints(el).find(q => distance(q, a.vertex!) > 0.001), !snapping || e.altKey, e.shiftKey);
        const next = moveVertex(a.before, a.vertex, s.point);
        if (next.some(w => w.kind === 'wall' && w.width < 0.05) || !validOpenings(next)) return;
        replace(next, false); setHover(s);
      } else if (isOpening(el)) {
        const placed = placeOpening(el, p, a.before, 40 * unit);
        if (placed) replace(a.before.map(x => x.id === el.id ? placed : x), false);
      } else {
        let delta: Point = [p[0] - a.point[0], p[1] - a.point[1]];
        if (!e.altKey && snapping) delta = [Math.round(delta[0] * 100) / 100, Math.round(delta[1] * 100) / 100];
        let next = a.before;
        if (el.kind === 'wall') {
          if (snapping && !e.altKey) {
            let best = 12 * unit;
            let correction: Point = [0, 0];
            for (const endpoint of endpoints(el)) {
              const moved: Point = [endpoint[0] + delta[0], endpoint[1] + delta[1]];
              const snap = snapPoint(moved, a.before.filter(w => w.kind === 'wall' && w.id !== el.id), best);
              const gap = distance(moved, snap.point);
              if ((snap.kind === 'endpoint' || snap.kind === 'wall') && gap < best) {
                best = gap; correction = [snap.point[0] - moved[0], snap.point[1] - moved[1]];
              }
            }
            delta = [delta[0] + correction[0], delta[1] + correction[1]];
          }
          next = moveWall(a.before, el.id, delta);
        } else {
          const moved = attachElement(el, [el.x + delta[0], el.z + delta[1]], a.before, 12 * unit, !snapping || e.altKey);
          next = a.before.map(x => x.id === el.id ? moved : x);
        }
        if (!next.some(w => w.kind === 'wall' && w.width < 0.05) && validOpenings(next)) replace(next, false);
      }
      return;
    }
    if (a?.type === 'moveWarehouse') {
      if (!a.moved && distance(a.client, [e.clientX, e.clientY]) < 3) return;
      a.moved = true;
      const p = camera.toWorld(e.clientX, e.clientY);
      let dx = p[0] - a.point[0];
      let dz = p[1] - a.point[1];
      if (!e.altKey && snapping) {
        dx = Math.round(dx * 100) / 100;
        dz = Math.round(dz * 100) / 100;
      }
      updateWarehouseDragPreview({ id: a.id, kind: a.kind, dx, dz });
      return;
    }
    setFreePlacement(e.altKey);
    setHover(canAttachToWall(tool as Kind) ? { point: camera.toWorld(e.clientX, e.clientY), kind: 'grid', guides: [] } : snapped(e));
  };
  const pointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    touches.current.delete(e.pointerId);
    if (suppressTouchClick.current) {
      if (!touches.current.size) { suppressTouchClick.current = false; pinch.current = null; }
      action.current = null; return;
    }
    const a = action.current; action.current = null; setPanning(false);
    if (a?.type === 'place') {
      const point = camera.toWorld(e.clientX, e.clientY);
      if (isOpening({ kind: tool as Kind })) {
        const placed = placeOpening(openingTemplate(point), point, elementsRef.current, 24 / camera.cameraRef.current.scale);
        if (placed) commit([...elementsRef.current, placed]); else toast.info('Наведите на свободный участок стены подходящей длины');
      } else {
        const element = attachElement(objectTemplate(point), point, elementsRef.current, 12 / camera.cameraRef.current.scale, !snapping || e.altKey);
        commit([...elementsRef.current, element]); choose('select'); setSelectedId(element.id);
      }
    }
    if (a?.type === 'wall') {
      const next = snapped(e, a.start).point;
      if (a.wasDrawing || distance(a.client, [e.clientX, e.clientY]) > 5) if (addWall(a.start, next)) {
        const closed = chainStart.current && distance(next, chainStart.current) < 0.001;
        setAnchor(closed ? null : next); if (closed) chainStart.current = null;
      }
    }
    if (a?.type === 'move' && a.moved) { remember(a.before); replace(elementsRef.current); }
    if (a?.type === 'moveWarehouse') {
      if (a.moved) {
        const preview = warehouseDragPreviewRef.current;
        const dx = preview?.id === a.id && preview.kind === a.kind ? preview.dx : 0;
        const dz = preview?.id === a.id && preview.kind === a.kind ? preview.dz : 0;
        commitWarehouseMove(a.kind, a.id, [a.start[0] + dx, a.start[1] + dz]);
      }
      updateWarehouseDragPreview(null);
    }
    if (svgRef.current?.hasPointerCapture(e.pointerId)) svgRef.current.releasePointerCapture(e.pointerId);
  };
  const updateSelected = (patch: Partial<PlanElement>) => {
    if (!selected) return;
    let next = elementsRef.current.map(e => e.id === selected.id ? { ...e, ...patch } : e);
    if (selected.attachmentSide && patch.rotation !== undefined) {
      next = next.map(e => e.id === selected.id ? { ...e, hostWallId: undefined, wallOffset: undefined, attachmentSide: undefined } : e);
    }
    if (selected.kind === 'wall' && (patch.width !== undefined || patch.rotation !== undefined)) {
      const [a, b] = endpoints(selected), rotation = patch.rotation ?? selected.rotation, width = patch.width ?? selected.width;
      next = moveVertex(elementsRef.current, b, [a[0] + Math.cos(rotation) * width, a[1] + Math.sin(rotation) * width]);
    }
    if (isOpening(selected)) {
      const candidate = next.find(e => e.id === selected.id)!, host = elementsRef.current.find(e => e.id === candidate.hostWallId);
      if (host) {
        const [a] = endpoints(host), offset = candidate.wallOffset ?? host.width / 2;
        const placed = placeOpening(candidate, [a[0] + Math.cos(host.rotation) * offset, a[1] + Math.sin(host.rotation) * offset], elementsRef.current.filter(e => e.kind !== 'wall' || e.id === host.id));
        if (!placed) { toast.info('Проём не помещается: уменьшите ширину или измените отступ'); return; }
        next = next.map(e => e.id === selected.id ? placed : e);
      }
    }
    commit(next);
  };
  const convertPlan = () => {
    savePlan(); onOpen3D();
  };
  const previewLength = anchor && hover ? distance(anchor, hover.point) : 0;
  const assist = useMemo(() => anchor && hover
    ? drawingAssist(anchor, hover.point, walls, Math.max(camera.size.width, camera.size.height) / camera.camera.scale * 1.4, 8 / camera.camera.scale)
    : null, [anchor, hover, walls, camera.size.width, camera.size.height, camera.camera.scale]);
  const exactLength = (cm: number) => {
    if (!anchor || !hover || cm <= 0) return;
    const angle = Math.atan2(hover.point[1] - anchor[1], hover.point[0] - anchor[0]);
    const end: Point = [anchor[0] + Math.cos(angle) * cm / 100, anchor[1] + Math.sin(angle) * cm / 100];
    if (addWall(anchor, end)) { setAnchor(end); setHover({ point: end, kind: 'grid', guides: [] }); }
    svgRef.current?.focus();
  };
  const gridStep = camera.camera.scale >= 90 ? 0.1 : camera.camera.scale >= 35 ? 0.25 : camera.camera.scale >= 16 ? 0.5 : 1;
  return <div className="plan-editor" data-testid="planner">
    <div className="plan-topbar"><div className="plan-breadcrumb plan-room-picker">
      <select
        aria-label="Выбрать островок склада"
        value={roomId}
        onChange={(event) => setActiveWarehouseRoom(event.target.value)}
      >
        {warehouseRooms.map((warehouseRoom) => (
          <option key={warehouseRoom.id} value={warehouseRoom.id}>{warehouseRoom.name}</option>
        ))}
      </select>
      <ChevronRight size={14} />
      <select
        aria-label="Выбрать этаж островка"
        value={floorIndex}
        onChange={(event) => setActiveFloorIndex(Number(event.target.value))}
      >
        {Array.from({ length: Math.max(1, room?.floors ?? 1) }, (_, index) => (
          <option key={index} value={index}>Этаж {index + 1}</option>
        ))}
      </select>
    </div>
      <div className="plan-top-actions"><span className="plan-save-state"><i className={dirty ? 'pending' : ''} />{dirty ? 'Сохранение…' : 'Сохранено'}</span><IconButton label="Сохранить план" onClick={() => savePlan(true)}><Save size={17} /></IconButton><IconButton label="Настройки плана" active={settings} onClick={() => setSettings(!settings)}><Settings2 size={17} /></IconButton><button className="plan-primary" aria-label="Открыть 3D план" title="Открыть 3D план" onClick={convertPlan}><Box size={16} />3D план<ChevronRight size={14} /></button>{headerActions}</div>
    </div>
    <aside className={`plan-tools ${expanded ? 'expanded' : ''}`} aria-label="Инструменты рисования">
      <button className="plan-tool-toggle" onClick={() => setExpanded(!expanded)} aria-label={expanded ? 'Свернуть инструменты' : 'Развернуть инструменты'} title="Инструменты"><Grid2X2 size={19} />{expanded && <><strong>Инструменты</strong><ChevronLeft size={16} /></>}</button>
      <div className="plan-tool-list">{tools.map(({ id, label, icon: Icon, key }) => <button key={id} title={`${label}${key ? ` · ${key}` : ''}`} aria-label={label} aria-pressed={tool === id} className={`plan-tool ${tool === id ? 'active' : ''}`} onClick={() => choose(id)}><Icon size={19} strokeWidth={1.7} />{expanded && <><span>{label}</span>{key && <kbd>{key}</kbd>}</>}</button>)}</div>
      <div className="plan-tool-footer"><IconButton label="Привязка к точкам" active={snapping} onClick={() => setSnapping(!snapping)}><Magnet size={18} /></IconButton>{expanded && <span>Привязки {snapping ? 'включены' : 'выключены'}</span>}</div>
    </aside>
    {(tool === 'wall' || isOpening({ kind: tool as Kind })) && !selected && <div className="plan-context"><span className="plan-context-title">{currentTool.label}</span>
      {tool === 'wall' ? <><Field label="Толщина" value={thickness * 100} unit="см" min={3} max={100} onChange={n => setThickness(n / 100)} /><Field label="Высота" value={height * 100} unit="см" min={30} max={1200} onChange={n => setHeight(n / 100)} /></> : <Field label="Ширина" value={openingWidth * 100} unit="см" min={20} max={1000} onChange={n => setOpeningWidth(n / 100)} />}
      {anchor && <Field label="Длина → Enter" value={previewLength * 100} unit="см" min={5} max={100000} onChange={exactLength} submitOnly />}
      <IconButton label="Завершить рисование" onClick={() => choose('select')}><Check size={17} /></IconButton>
    </div>}
    {settings && <aside className="plan-properties"><div className="plan-panel-heading"><strong>Настройки плана</strong><IconButton label="Закрыть настройки" onClick={() => setSettings(false)}><X size={16} /></IconButton></div><p className="plan-muted">Размер основания для 3D, м</p><div className="plan-field-grid"><Field label="Длина" value={bounds.width} min={1} max={160} onChange={n => { setBounds(b => ({ ...b, width: n })); dirtyRef.current = true; setDirty(true); }} /><Field label="Ширина" value={bounds.depth} min={1} max={160} onChange={n => { setBounds(b => ({ ...b, depth: n })); dirtyRef.current = true; setDirty(true); }} /></div><button className="plan-option" onClick={() => setDimensions(!dimensions)}><Ruler size={17} />Размеры на чертеже<span>{dimensions ? 'Вкл' : 'Выкл'}</span></button><button className="plan-option" onClick={() => setSnapping(!snapping)}><Magnet size={17} />Привязка<span>{snapping ? 'Вкл' : 'Выкл'}</span></button></aside>}
    {selected && !settings && <aside className="plan-properties" aria-label="Свойства элемента"><div className="plan-panel-heading"><strong>{labels[selected.kind] || selected.label}</strong><IconButton label="Закрыть свойства" onClick={() => setSelectedId(null)}><X size={16} /></IconButton></div>
      <label className="plan-name">Название<input key={selected.id} defaultValue={selected.label} onBlur={e => { if (e.target.value !== selected.label) updateSelected({ label: e.target.value }); }} /></label>
      <div className="plan-field-grid"><Field label="Длина" unit="см" value={selected.width * 100} min={5} max={16000} controls={selected.kind === 'door' || selected.kind === 'technicalExit'} step={10} onChange={n => updateSelected({ width: n / 100 })} />
        {!isOpening(selected) && <Field label={selected.kind === 'wall' ? 'Толщина' : 'Ширина'} unit="см" value={selected.depth * 100} min={3} max={16000} onChange={n => updateSelected({ depth: n / 100 })} />}
        <Field label="Высота" unit="см" value={(selected.height ?? 2.7) * 100} min={5} max={1200} controls={selected.kind === 'door' || selected.kind === 'technicalExit'} step={10} onChange={n => updateSelected({ height: n / 100 })} />
        {selected.kind === 'window' && <Field label="Подоконник" unit="см" value={(selected.sillHeight ?? 0.85) * 100} min={0} max={1200} onChange={n => updateSelected({ sillHeight: n / 100 })} />}
        {isOpening(selected) ? <Field label="От начала стены" unit="см" value={(selected.wallOffset ?? 0) * 100} min={0} max={16000} onChange={n => updateSelected({ wallOffset: n / 100 })} /> : <Field label="Угол" unit="°" value={selected.rotation * 180 / Math.PI} min={-360} max={360} onChange={n => updateSelected({ rotation: n * Math.PI / 180 })} />}
      </div>{selected.kind === 'door' && <button className="plan-option" onClick={() => updateSelected({ flipped: !selected.flipped })}><DoorOpen size={17} />Изменить открывание</button>}{(selected.kind === 'door' || selected.kind === 'technicalExit') && <button className="plan-save-changes" onClick={() => savePlan(true)}><Save size={16} />Сохранить изменения</button>}{selected.kind === 'wall' && <p className="plan-muted">Потяните точку на конце стены, чтобы изменить контур.</p>}<button className="plan-delete" onClick={removeSelected}><Trash2 size={16} />Удалить элемент<kbd>⌫</kbd></button>
    </aside>}
    <svg ref={svgRef} className={`plan-canvas ${panning ? 'panning' : tool === 'pan' ? 'pan' : tool !== 'select' ? 'drawing' : ''}`} viewBox={camera.viewBox} tabIndex={0} aria-label="Полотно 2D-плана" data-testid="plan-canvas" onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={() => { cancel(); touches.current.clear(); pinch.current = null; suppressTouchClick.current = false; }} onContextMenu={e => e.preventDefault()} onDoubleClick={() => { setAnchor(null); chainStart.current = null; }} onPointerLeave={() => { if (!action.current && !anchor) setHover(null); }}>
      <defs><pattern id="plan-grid-small" width={gridStep} height={gridStep} patternUnits="userSpaceOnUse"><path d={`M ${gridStep} 0 H 0 V ${gridStep}`} fill="none" stroke="#e3e7ea" strokeWidth={0.6 * unit} /></pattern><pattern id="plan-grid" width={gridStep * 10} height={gridStep * 10} patternUnits="userSpaceOnUse"><rect width={gridStep * 10} height={gridStep * 10} fill="url(#plan-grid-small)" /><path d={`M ${gridStep * 10} 0 H 0 V ${gridStep * 10}`} fill="none" stroke="#ccd3d9" strokeWidth={0.8 * unit} /></pattern><pattern id="plan-hatch" width={6 * unit} height={6 * unit} patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width={6 * unit} height={6 * unit} fill="#fff" /><path d={`M0 0 V${6 * unit}`} stroke="#65707b" strokeWidth={0.9 * unit} /></pattern></defs>
      <rect x={camera.camera.x - camera.size.width * unit / 2} y={camera.camera.y - camera.size.height * unit / 2} width={camera.size.width * unit} height={camera.size.height * unit} fill="url(#plan-grid)" />
      {detectedRooms.map((r, i) => <g key={r.id} pointerEvents="none" data-testid="plan-room"><polygon points={r.points.map(p => p.join(',')).join(' ')} fill="#fff" fillOpacity="0.93" /><text x={r.center[0]} y={r.center[1] - 12 * unit} textAnchor="middle" fill="#6b7584" fontSize={11 * unit}>Помещение {i + 1}</text><text x={r.center[0]} y={r.center[1] + 8 * unit} textAnchor="middle" fill="#223246" fontSize={17 * unit} fontWeight="600">{format(r.area)} м²</text><text x={r.center[0]} y={r.center[1] + 27 * unit} textAnchor="middle" fill="#8c96a3" fontSize={10 * unit}>H {Math.round(r.height * 100)} см</text></g>)}
      <Warehouse3DReferenceLayer zones={activeFloorZones} footprints={warehouseFootprints} unit={unit} dragPreview={warehouseDragPreview} />
      {walls.map(w => <polygon key={w.id} data-element-id={w.id} data-testid="plan-wall" points={wallPolygon(w, walls).map(p => p.join(',')).join(' ')} fill="url(#plan-hatch)" stroke={selectedId === w.id ? '#2563eb' : '#333c46'} strokeWidth={(selectedId === w.id ? 2 : 1.3) * unit} />)}
      {walls.map(w => <g key={`hit-${w.id}`}><line data-element-id={w.id} x1={endpoints(w)[0][0]} y1={endpoints(w)[0][1]} x2={endpoints(w)[1][0]} y2={endpoints(w)[1][1]} stroke="transparent" strokeWidth={Math.max(w.depth, 12 * unit)} />{dimensions && <Dimension element={w} unit={unit} />}</g>)}
      {elements.filter(e => e.kind !== 'wall').map(el => <PlanSymbol key={el.id} element={el} selected={selectedId === el.id} unit={unit} />)}
      {ghost && <g opacity="0.65" pointerEvents="none"><PlanSymbol element={ghost} selected unit={unit} />{ghost.hostWallId && (() => {
        const host = walls.find(w => w.id === ghost.hostWallId); if (!host) return null;
        const [a, b] = endpoints(host);
        return <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke="#2563eb" strokeWidth={2 * unit} strokeDasharray={`${5 * unit} ${4 * unit}`} />;
      })()}</g>}
      {selected?.kind === 'wall' && tool === 'select' && endpoints(selected).map((p, i) => <circle key={i} data-element-id={selected.id} data-handle={i} cx={p[0]} cy={p[1]} r={5 * unit} fill="white" stroke="#2563eb" strokeWidth={2 * unit} style={{ cursor: 'crosshair' }} />)}
      {hover && tool === 'wall' && <g pointerEvents="none">
        {assist?.rays.map((ray, i) => <line key={`ray-${i}`} x1={ray.from[0]} y1={ray.from[1]} x2={ray.to[0]} y2={ray.to[1]} className={`plan-guide plan-guide-${ray.kind}`} strokeWidth={unit} strokeDasharray={`${5 * unit} ${5 * unit}`} />)}
        {assist?.projections.map((projection, i) => <g key={`projection-${i}`}><line x1={projection.from[0]} y1={projection.from[1]} x2={projection.to[0]} y2={projection.to[1]} className="plan-guide plan-guide-distance" strokeWidth={unit} strokeDasharray={`${3 * unit} ${3 * unit}`} /><circle cx={projection.from[0]} cy={projection.from[1]} r={2 * unit} fill="#74a96a" /><text x={(projection.from[0] + projection.to[0]) / 2} y={(projection.from[1] + projection.to[1]) / 2 - 5 * unit} textAnchor="middle" fontSize={9 * unit} fontWeight="600" fill="#55954d" stroke="white" strokeWidth={3 * unit} paintOrder="stroke">{format(projection.distance * 100)}</text></g>)}
        {hover.guides.map((g, i) => <line key={i} x1={g[0][0]} y1={g[0][1]} x2={g[1][0]} y2={g[1][1]} stroke="#3b82f6" strokeWidth={unit} strokeDasharray={`${4 * unit} ${4 * unit}`} />)}
        {anchor && previewLength > 0.01 && <><line x1={anchor[0]} y1={anchor[1]} x2={hover.point[0]} y2={hover.point[1]} stroke="#2563eb" strokeOpacity="0.35" strokeWidth={thickness} /><Dimension element={wallFromPoints(newElement('wall', anchor, 1, thickness, height), anchor, hover.point)} unit={unit} active />
          {assist?.angle !== null && <AngleGuide center={anchor} radius={30 * unit} from={assist?.angleFrom ?? 0} to={Math.atan2(hover.point[1] - anchor[1], hover.point[0] - anchor[0])} label={assist?.angle ?? 0} unit={unit} />}
          {assist?.relation && <g transform={`translate(${hover.point[0] + 14 * unit} ${hover.point[1] - 14 * unit})`}><rect x={-9 * unit} y={-9 * unit} width={18 * unit} height={18 * unit} rx={3 * unit} fill="white" stroke="#62a85a" strokeWidth={unit} /><text textAnchor="middle" dominantBaseline="central" fontSize={11 * unit} fontWeight="700" fill="#438a3c">{assist.relation === 'parallel' ? '∥' : '⊥'}</text></g>}
        </>}
        <circle cx={hover.point[0]} cy={hover.point[1]} r={4 * unit} fill={hover.kind === 'endpoint' ? '#2563eb' : 'white'} stroke="#2563eb" strokeWidth={1.5 * unit} />{anchor && <circle cx={anchor[0]} cy={anchor[1]} r={3 * unit} fill="#2563eb" />}
      </g>}
    </svg>
    {!elements.length && !warehouseFootprints.length && !activeFloorZones.length && !anchor && tool === 'select' && <div className="plan-empty"><div className="plan-empty-icon"><BrickWall size={28} strokeWidth={1.3} /></div><h2>Начните с контура</h2><p>Выберите стену и отметьте углы помещения.</p><button onClick={() => choose('wall')}>Нарисовать первую стену <span>W</span></button></div>}
    <div className="plan-bottom"><div className="plan-history"><IconButton label="Отменить" disabled={!history.current.past.length} onClick={() => undo()}><Undo2 size={17} /></IconButton><IconButton label="Повторить" disabled={!history.current.future.length} onClick={() => undo(true)}><Redo2 size={17} /></IconButton><span className="plan-divider" /><button className="plan-help-button" onClick={() => setHelp(!help)} aria-label="Управление и горячие клавиши">?</button></div><div className="plan-status">{tool === 'wall' ? anchor ? 'Следующий угол · Esc завершить · Alt без привязки' : 'Укажите начало стены' : isOpening({ kind: tool as Kind }) ? 'Наведите на стену и нажмите' : detectedRooms.length ? `${detectedRooms.length} помещ. · ${format(detectedRooms.reduce((s, r) => s + r.area, 0))} м²` : 'Размеры в сантиметрах'}</div><div className="plan-zoom"><IconButton label="Уменьшить масштаб" onClick={() => camera.zoomAt(1 / 1.2)}><Minus size={17} /></IconButton><button className="plan-zoom-value" onClick={() => fit()} title="Показать весь план" data-testid="plan-zoom">{Math.round(camera.camera.scale / 60 * 100)}%</button><IconButton label="Увеличить масштаб" onClick={() => camera.zoomAt(1.2)}><Plus size={17} /></IconButton><span className="plan-divider" /><IconButton label="Показать весь план" onClick={() => fit()}><Maximize2 size={16} /></IconButton></div></div>
    {help && <div className="plan-help"><strong>Управление</strong><p>Колесо или жест масштабирования — зум к курсору.</p><p>Правая кнопка / пробел + перетаскивание — перемещение.</p><p>Shift + прокрутка — перемещение на тачпаде.</p><p>Стена: клики по углам или протягивание. Shift — прямой угол, Alt — без привязки.</p><p>Esc — закончить цепочку. ⌘/Ctrl + Z — отменить.</p></div>}
  </div>;
}

function AngleGuide({ center, radius, from, to, label, unit }: { center: Point; radius: number; from: number; to: number; label: number; unit: number }) {
  let delta = ((to - from) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  const end = from + delta;
  const startPoint: Point = [center[0] + Math.cos(from) * radius, center[1] + Math.sin(from) * radius];
  const endPoint: Point = [center[0] + Math.cos(end) * radius, center[1] + Math.sin(end) * radius];
  const mid = from + delta / 2;
  const text: Point = [center[0] + Math.cos(mid) * (radius + 14 * unit), center[1] + Math.sin(mid) * (radius + 14 * unit)];
  return <g className="plan-angle-guide"><path d={`M${startPoint[0]} ${startPoint[1]} A${radius} ${radius} 0 ${Math.abs(delta) > Math.PI ? 1 : 0} ${delta >= 0 ? 1 : 0} ${endPoint[0]} ${endPoint[1]}`} fill="none" stroke="#db5461" strokeWidth={1.4 * unit} /><text x={text[0]} y={text[1]} textAnchor="middle" dominantBaseline="central" fontSize={11 * unit} fontWeight="700" fill="#d83e4e" stroke="white" strokeWidth={4 * unit} paintOrder="stroke">{label.toFixed(1)}°</text></g>;
}
