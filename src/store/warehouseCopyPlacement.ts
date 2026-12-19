import { warehouseObstacles } from '@/components/warehouse/dragSnap';
import { footprintsOverlap, type FloorFootprint } from '@/components/warehouse/wallCollision';
import { findRooms, inside, wallPolygon } from '@/components/warehouse/plannerGeometry';
import { findZoneConflicts, polygonCoveredByZones, polygonPart } from '@/components/warehouse/zoneOverlap';
import { layoutPalletBoxes } from '@/components/warehouse/palletBoxLayout';
import { getPalletCargoAreas } from '@/components/warehouse/PalletItemsMesh';
import { captureObject, pasteObject, type ObjectClipboard } from './warehouseClipboard';
import {
  MAX_BOXES_PER_PALLET, MAX_ITEMS_PER_LAYER, PALLET_DEPTH_M, PALLET_H, PALLET_SLOT_X, getPalletRenderSize,
  getShelfLevelHeight, getShelfLevelLoadLimitKg, getShelfLevelPalletSlotDepth, getShelfLevelPalletSlotWidth,
  getShelfLevelPalletSlotX, getShelfLevelPalletSlotZ, getShelfLevelSlotCount, getShelfLevelY,
  getShelfTotalHeight, isGroundPositionInsideZone, isStorageFloorZone,
  type Box, type FloorZone, type Pallet, type Shelf, type WarehouseState,
} from './warehouseStore';

type Point = [number, number];
type Point3 = [number, number, number];
type Scope = { roomId: string; floorIndex: number };
export const MAX_WAREHOUSE_COPY_COUNT = 100;
const MAX_COPY_ROWS = 10_000;
const LEVEL_GAP = 0.064;
const PALLET_CARGO_CLEARANCE = 0.084;

export type EquipmentCopyType = 'shelf' | 'pallet' | 'box';
export type WarehouseCopyRequest = { type: EquipmentCopyType; id: string; count: number; contents: boolean; palletId?: string; floorPositions?: Point[] };

type Destination =
  | { kind: 'floor'; center: Point; zoneId?: string }
  | { kind: 'shelf'; shelfId: string; level: number; slot: number }
  | { kind: 'pallet'; palletId: string; shelfId: string | null; level: number; slot: number };

export type CopyGhost = {
  position: Point3;
  size: Point3;
  rotation: number;
  levels?: number[];
};

export type WarehouseCopyPlan = {
  request: WarehouseCopyRequest;
  scope: Scope;
  source: ObjectClipboard;
  destinations: Destination[];
  ghosts: CopyGhost[];
};

type Layout = Pick<WarehouseState,
  'shelves' | 'pallets' | 'boxes' | 'items' | 'sceneObjects' | 'floorZones' |
  'floorPlan' | 'warehouse2DPlans' | 'activeRoomId' | 'activeFloorIndex'>;

function transformXZ(origin: Point, x: number, z: number, angle: number): Point {
  const c = Math.cos(angle), s = Math.sin(angle);
  return [origin[0] + x * c + z * s, origin[1] - x * s + z * c];
}

function tierActive(shelf: Shelf, level: number) {
  return level >= 0 && level < shelf.beamTiers && !shelf.removedLevels?.includes(level);
}

function shelfCenter(shelf: Shelf, level: number, slot: number): Point {
  return transformXZ([shelf.position[0], shelf.position[2]],
    getShelfLevelPalletSlotX(shelf, level, slot), getShelfLevelPalletSlotZ(shelf, level, slot), shelf.rotation);
}

function shelfDeck(shelf: Shelf, level: number) {
  return shelf.position[1] + getShelfLevelY(shelf, level) + 0.032;
}

function clearance(shelf: Shelf, level: number) {
  for (let above = level + 1; above < shelf.beamTiers; above++) {
    if (tierActive(shelf, above)) return getShelfLevelY(shelf, above) - getShelfLevelY(shelf, level) - LEVEL_GAP;
  }
  return Infinity;
}

function palletCargoHeight(shelf: Shelf, level: number, palletHeight: number) {
  return level + 1 < shelf.beamTiers
    ? Math.max(0, getShelfLevelHeight(shelf, level) - PALLET_CARGO_CLEARANCE - palletHeight)
    : Infinity;
}

function footprintCorners(center: Point, width: number, depth: number, rotation: number): Point[] {
  return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,z]) =>
    transformXZ(center, x * width / 2, z * depth / 2, rotation));
}

function extent(width: number, depth: number, rotation: number) {
  const c = Math.abs(Math.cos(rotation)), s = Math.abs(Math.sin(rotation));
  return [width * c + depth * s, width * s + depth * c];
}

function itemWeight(items: ObjectClipboard['items']) {
  return items.reduce((total, item) => total + Math.max(0, item.weightKg || 0) * Math.max(0, item.quantity ?? 1), 0);
}

function stackHeight(rows: { sizeH: number }[], groupSize: number, gap: number) {
  let total = 0;
  for (let i = 0; i < rows.length; i += groupSize) {
    total += Math.max(...rows.slice(i, i + groupSize).map(row => row.sizeH)) + gap;
  }
  return total;
}

function palletSize(pallet: Pallet, shelf?: Shelf, level = pallet.shelfLevel) {
  if (!shelf) return {sizeW:pallet.sizeW??PALLET_SLOT_X,sizeH:pallet.sizeH??PALLET_H,sizeD:pallet.sizeD??PALLET_DEPTH_M};
  return getPalletRenderSize(pallet, shelf,
    getShelfLevelPalletSlotWidth(shelf, level), getShelfLevelPalletSlotDepth(shelf, level));
}

function shelfLoad(state: Layout, shelf: Shelf, level: number, movingBoxId?: string) {
  const pallets = state.pallets.filter(pallet => pallet.shelfId === shelf.id && pallet.shelfLevel === level);
  const palletIds = new Set(pallets.map(row => row.id));
  const boxIds = new Set(state.boxes.filter(box => box.parentPalletId
    ? palletIds.has(box.parentPalletId) : box.shelfId === shelf.id && box.shelfLevel === level).map(row => row.id));
  return pallets.reduce((total, pallet) => total + Math.max(0, pallet.weightKg ?? 0), 0)
    + itemWeight(state.items.filter(item => item.boxId ? item.boxId !== movingBoxId && boxIds.has(item.boxId)
      : item.palletId ? palletIds.has(item.palletId) : item.shelfId === shelf.id && (item.shelfLevel ?? 0) === level));
}

function planOnShelf(state: Layout, plan: WarehouseCopyPlan, shelf: Shelf, object: Box | Pallet) {
  const isBox = plan.request.type === 'box';
  const size = isBox ? object as Box : palletSize(object as Pallet, shelf);
  const rotation = object.rotation ?? 0;
  const load = itemWeight(plan.source.items) + (isBox ? 0 : (object as Pallet).weightKg ?? 0);
  const palletItems = plan.source.items.filter(item => !item.boxId && item.palletId);
  const layers = [...new Set(palletItems.map(item => item.layer))];
  const cargoHeight = Math.max(
    stackHeight([...plan.source.boxes].sort((a,b) => a.position-b.position), MAX_ITEMS_PER_LAYER, 0.016),
    layers.reduce((sum, layer) => sum + Math.max(...palletItems.filter(item => item.layer === layer).map(item => item.sizeH)) + 0.005, 0),
  );
  for (let level of Array.from({length: shelf.beamTiers}, (_, i) => i)
    .sort((a,b) => Math.abs(a-object.shelfLevel)-Math.abs(b-object.shelfLevel))) {
    const targetSize = isBox ? size : palletSize(object as Pallet, shelf, level);
    const [width, depth] = extent(targetSize.sizeW, targetSize.sizeD, rotation);
    if (!tierActive(shelf, level) || targetSize.sizeH > clearance(shelf, level) + 1e-6 ||
        (!isBox && cargoHeight > palletCargoHeight(shelf, level, targetSize.sizeH) + 1e-6) ||
        targetSize.sizeD < size.sizeD - 1e-6 ||
        width > getShelfLevelPalletSlotWidth(shelf, level) + 1e-6 ||
        depth > getShelfLevelPalletSlotDepth(shelf, level) + 1e-6) continue;
    const occupied = new Set([
      ...state.pallets.filter(row => row.shelfId === shelf.id && row.shelfLevel === level).map(row => row.position),
      ...state.boxes.filter(row => !row.parentPalletId && row.shelfId === shelf.id && row.shelfLevel === level).map(row => row.position),
      ...state.items.filter(row => !row.palletId && !row.boxId && row.shelfId === shelf.id && (row.shelfLevel ?? 0) === level).map(row => row.shelfSlot ?? 0),
    ]);
    let tierLoad = shelfLoad(state, shelf, level);
    const slots = Array.from({length:getShelfLevelSlotCount(shelf, level)}, (_, slot) => slot)
      .sort((a,b) => Math.abs(a-object.position) - Math.abs(b-object.position));
    for (const slot of slots) {
      if (occupied.has(slot) || tierLoad + load > getShelfLevelLoadLimitKg(shelf, level)) continue;
      const [x,z] = shelfCenter(shelf, level, slot);
      plan.destinations.push({kind:'shelf',shelfId:shelf.id,level,slot});
      plan.ghosts.push({position:[x,shelfDeck(shelf, level)+targetSize.sizeH/2,z],
        size:[targetSize.sizeW,targetSize.sizeH,targetSize.sizeD],rotation:shelf.rotation+rotation});
      tierLoad += load;
      if (plan.destinations.length === plan.request.count) return;
    }
  }
}

export function getPalletPlacementScope(state: Pick<Layout, 'shelves' | 'activeRoomId' | 'activeFloorIndex'>, pallet: Pallet) {
  const shelf = state.shelves.find(row => row.id === pallet.shelfId);
  if (pallet.shelfId ? !shelf || !tierActive(shelf, pallet.shelfLevel) : !pallet.groundPosition) return null;
  const roomId = shelf?.roomId ?? pallet.roomId ?? state.activeRoomId;
  const floorIndex = shelf?.floorIndex ?? pallet.floorIndex ?? 0;
  return roomId === state.activeRoomId && floorIndex === state.activeFloorIndex ? { shelf, roomId, floorIndex } : null;
}

type PalletDestination = Extract<Destination, { kind: 'pallet' }>;

function planBoxesOnPallet(
  state: Layout, pallet: Pallet, shelf: Shelf | undefined, box: Box,
  items: ObjectClipboard['items'], count: number, moving = false,
): { destination: PalletDestination; ghost: CopyGhost }[] {
  const level = pallet.shelfLevel;
  const center = shelf ? shelfCenter(shelf, level, pallet.position) : pallet.groundPosition;
  if (!center) return [];
  const size = palletSize(pallet, shelf);
  const peers = state.boxes.filter(row => row.parentPalletId === pallet.id).sort((a,b) => a.position-b.position);
  const hasItems = state.items.some(row => row.palletId === pallet.id && !row.boxId);
  const cargo = getPalletCargoAreas(size.sizeD, hasItems, true);
  const [width,depth] = extent(box.sizeW, box.sizeD, box.rotation ?? 0);
  if (width > size.sizeW || depth > cargo.boxDepth) return [];
  const availableHeight = shelf ? palletCargoHeight(shelf, level, size.sizeH) : Infinity;
  const maxSlot = peers.reduce((last, row) => Math.max(last, row.position), -1);
  const load = itemWeight(items);
  const initialLoad = shelf ? shelfLoad(state, shelf, level, moving ? box.id : undefined) : 0;
  const copies: Box[] = [];
  for (let i=0; i<count && peers.length+i<MAX_BOXES_PER_PALLET; i++) {
    const proposed = {...box,id:`copy-preview:${i}`,position:maxSlot+i+1};
    if (stackHeight([...peers,...copies,proposed], MAX_ITEMS_PER_LAYER, 0.016) > availableHeight + 1e-6 ||
        (shelf && initialLoad+(i+1)*load > getShelfLevelLoadLimitKg(shelf, level))) break;
    copies.push(proposed);
  }
  const rotation = (shelf?.rotation ?? 0) + (pallet.rotation ?? 0);
  const firstY = shelf ? shelfDeck(shelf, level) : 0;
  const newBoxes = layoutPalletBoxes([...peers,...copies], size.sizeW, cargo.boxDepth, size.sizeH, cargo.boxOffsetZ)
    .slice(peers.length);
  return newBoxes.map(row => {
    const [x,y,z] = row.position;
    const [worldX,worldZ] = transformXZ(center, x, z, rotation);
    return {
      destination: {kind:'pallet',palletId:pallet.id,shelfId:shelf?.id??null,level,slot:row.box.position},
      ghost: {position:[worldX,firstY+y,worldZ],size:[row.width,row.height,row.depth],rotation:rotation+(box.rotation??0)},
    };
  });
}

export function planBoxMoveToPallet(state: Layout, boxId: string, palletId: string) {
  const box = state.boxes.find(row => row.id === boxId);
  const pallet = state.pallets.find(row => row.id === palletId);
  if (!box || !pallet || box.parentPalletId === pallet.id) return null;
  const sourcePallet = state.pallets.find(row => row.id === box.parentPalletId);
  const sourceShelf = state.shelves.find(row => row.id === (sourcePallet ? sourcePallet.shelfId : box.shelfId));
  const scope = getPalletPlacementScope(state, pallet);
  if (!scope || (sourceShelf?.roomId ?? sourcePallet?.roomId ?? box.roomId ?? state.activeRoomId) !== scope.roomId ||
      (sourceShelf?.floorIndex ?? sourcePallet?.floorIndex ?? box.floorIndex ?? 0) !== scope.floorIndex) return null;

  const items = state.items.filter(row => row.boxId === box.id);
  const placement = planBoxesOnPallet(state, pallet, scope.shelf, box, items, 1, true)[0];
  if (!placement) return null;
  const { destination } = placement;
  return { roomId: scope.roomId, floorIndex: scope.floorIndex, shelfId: destination.shelfId,
    shelfLevel: destination.level, position: destination.slot, groundPosition: null, parentPalletId: pallet.id };
}

function planOnFloor(state: Layout, plan: WarehouseCopyPlan, anchor: Point, size: Point3, rotation: number, levels?: number[], baseY = 0) {
  const {scope,request}=plan;
  const zones=state.floorZones.filter(zone => (zone.roomId??scope.roomId)===scope.roomId && (zone.floorIndex??0)===scope.floorIndex);
  const allowed=zones.find(zone => isStorageFloorZone(zone.kind) && isGroundPositionInsideZone(anchor,zone));
  const elements=state.warehouse2DPlans[`${scope.roomId}:${scope.floorIndex}`]?.elements??[];
  const walls=elements.filter(element => element.kind==='wall');
  const rooms=findRooms(elements);
  const room=rooms.find(room => inside(anchor,room.points));
  const asZone=(points: Point[], kind: FloorZone['kind'] = 'storage', id = '__copy_footprint__'): FloorZone =>
    ({...polygonPart(points),kind,id});
  const roomZone=room ? asZone(room.points) : null;
  const restricted=[
    ...zones.filter(zone => !isStorageFloorZone(zone.kind)),
    ...walls.map(wall => asZone(wallPolygon(wall,walls),'free',`wall:${wall.id}`)),
    ...rooms.filter(other => other!==room).map((other,index) => asZone(other.points,'free',`room:${index}`)),
  ];
  const [width,height,depth]=size;
  if (!size.every(value=>Number.isFinite(value)&&value>0)) return;
  const floor=state.floorPlan;
  const obstacles: FloorFootprint[]=warehouseObstacles({
    movingId:'__warehouse_batch_copy__',raw:anchor,width,depth,rotation,...scope,
    shelves:state.shelves,pallets:state.pallets,boxes:state.boxes,items:state.items,sceneObjects:state.sceneObjects,
  });
  const minX=floor.centerX-floor.width/2,maxX=floor.centerX+floor.width/2;
  const minZ=floor.centerZ-floor.depth/2,maxZ=floor.centerZ+floor.depth/2;
  const stepX=width+.15,stepZ=depth+(request.type==='shelf'?1:.15);
  const radius=Math.hypot(width,depth)/2;
  const addPosition = (center: Point) => {
    if (!center.every(Number.isFinite)) return false;
  const points=footprintCorners(center,width,depth,rotation);
  if (points.some(([x,z])=>x<minX||x>maxX||z<minZ||z>maxZ)) return false;
  const footprint={center,width,depth,rotation};
  if (obstacles.some(peer=>Math.hypot(peer.center[0]-center[0],peer.center[1]-center[1])<=radius+Math.hypot(peer.width,peer.depth)/2+.02
      && footprintsOverlap(footprint,peer))) return false;
  if (roomZone && !polygonCoveredByZones(points,[roomZone])) return false;
  if (allowed && !polygonCoveredByZones(points,[allowed])) return false;
  if (restricted.some(zone=>zone.maxX>=center[0]-radius && zone.minX<=center[0]+radius
      && zone.maxZ>=center[1]-radius && zone.minZ<=center[1]+radius &&
      findZoneConflicts([asZone(points),zone]).length>0)) return false;
  obstacles.push(footprint);
  plan.destinations.push({kind:'floor',center,zoneId:allowed?.id});
  plan.ghosts.push({position:[center[0],baseY+height/2,center[1]],rotation,size,levels});
    return true;
  };
  if (request.floorPositions) {
    for (const center of request.floorPositions.slice(0,request.count)) addPosition(center);
    if (plan.destinations.length === request.count) return;
  }
  for (let ring=1;ring<=30 && plan.destinations.length<request.count;ring++) {
    const offsets:Point[]=[];
    for (let i=-ring;i<=ring;i++) {
      offsets.push([i,-ring],[i,ring]);
      if (Math.abs(i)<ring) offsets.push([-ring,i],[ring,i]);
    }
    offsets.sort(([ax,az],[bx,bz])=> Math.abs(az)-Math.abs(bz)||Math.abs(ax)-Math.abs(bx));
    for (const [dx,dz] of offsets) {
      const center=transformXZ(anchor,dx*stepX,dz*stepZ,rotation);
      addPosition(center);
      if (plan.destinations.length===request.count) return;
    }
  }
}

export function planWarehouseCopies(state: Layout, request: WarehouseCopyRequest): WarehouseCopyPlan | null {
  if (!Number.isSafeInteger(request.count) || request.count<1 || request.count>MAX_WAREHOUSE_COPY_COUNT) return null;
  const source=captureObject(state,request.type,request.id);
  if (!source) return null;
  const root=source.shelves[0] ?? source.pallets.find(row=>row.id===source.rootId) ?? source.boxes.find(row=>row.id===source.rootId);
  if (!root) return null;
  if (!request.contents) {
    source.items=[];
    source.boxes=request.type==='box'?source.boxes:[];
    source.pallets=request.type==='pallet'?source.pallets:[];
  }
  const count=source.shelves.length+source.items.length+source.boxes.length+source.pallets.length;
  if (count*request.count>MAX_COPY_ROWS) return null;
  const parent='parentPalletId' in root && root.parentPalletId ? state.pallets.find(row=>row.id===root.parentPalletId) : undefined;
  const shelfId=parent ? parent.shelfId : ('shelfId' in root ? root.shelfId : null);
  const shelf=state.shelves.find(row=>row.id===shelfId);
  const scope={roomId:shelf?.roomId??parent?.roomId??root.roomId??state.activeRoomId,
    floorIndex:shelf?.floorIndex??parent?.floorIndex??root.floorIndex??0};
  if (scope.roomId!==state.activeRoomId || scope.floorIndex!==state.activeFloorIndex) return null;
  const plan: WarehouseCopyPlan={request,scope,source,destinations:[],ghosts:[]};
  const sourceShelf=source.shelves[0];
  if (request.type === 'box' && (request.palletId || parent)) {
    const pallet = request.palletId ? state.pallets.find(row => row.id === request.palletId) : parent;
    const target = pallet && getPalletPlacementScope(state, pallet);
    if (pallet && target) for (const slot of planBoxesOnPallet(state, pallet, target.shelf, root as Box, source.items, request.count)) {
      plan.destinations.push(slot.destination);
      plan.ghosts.push(slot.ghost);
    }
  } else if (sourceShelf) {
    const levels=Array.from({length:sourceShelf.beamTiers},(_,i)=>i).filter(i=>tierActive(sourceShelf,i)).map(i=>getShelfLevelY(sourceShelf,i));
    planOnFloor(state,plan,source.anchor,[sourceShelf.width,getShelfTotalHeight(sourceShelf),sourceShelf.depth],
      sourceShelf.rotation,levels,sourceShelf.position[1]);
  } else if (shelf) {
    planOnShelf(state,plan,shelf,root as Pallet|Box);
  } else if ('groundPosition' in root && root.groundPosition) {
    const size=request.type==='pallet' ? palletSize(root as Pallet) : root as Box;
    planOnFloor(state,plan,root.groundPosition,[size.sizeW,size.sizeH,size.sizeD],root.rotation??0);
  }
  return plan;
}

export function materializeWarehouseCopies(plan: WarehouseCopyPlan, id: () => string) {
  const additions: LayoutRows = {shelves:[],pallets:[],boxes:[],items:[]};
  for (const destination of plan.destinations) {
    const ground=destination.kind==='floor' ? destination.center : undefined;
    const copy=pasteObject(plan.source,plan.scope,0,id,ground,true);
    const savedPallet=copy.pallets.find(row=>row.id===copy.rootId);
    const savedBox=copy.boxes.find(row=>row.id===copy.rootId);
    if (destination.kind==='floor') {
      if (savedPallet) savedPallet.floorZoneId=destination.zoneId??null;
    } else {
      const placement={shelfId:destination.shelfId,shelfLevel:destination.level,position:destination.slot,groundPosition:null};
      if (savedBox) Object.assign(savedBox,placement,{parentPalletId:destination.kind==='pallet'?destination.palletId:null});
      if (savedPallet) {
        Object.assign(savedPallet,placement);
        for (const box of copy.boxes) Object.assign(box,{shelfId:destination.shelfId,shelfLevel:destination.level});
      }
    }
    additions.shelves.push(...copy.shelves);
    additions.pallets.push(...copy.pallets);
    additions.boxes.push(...copy.boxes);
    additions.items.push(...copy.items);
  }
  return additions;
}

type LayoutRows=Pick<Layout,'shelves'|'pallets'|'boxes'|'items'>;
