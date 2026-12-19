import { findRooms, type PlanRoom } from '@/components/warehouse/plannerGeometry';
import { getFloorZoneLabel, type FloorZone, type useWarehouseStore } from '@/store/warehouseStore';

type AreaTarget =
  | { kind: 'floor'; roomId: string; floor: number }
  | { kind: 'room'; roomId: string; floor: number; boundary: string };
export type LocationTarget = AreaTarget | { kind: 'zone'; id: string };
type LocationCode = { companyId: number; target: LocationTarget };

export interface LocationCard {
  target: LocationTarget;
  title: string;
  subtitle: string;
  type: string;
  area: number;
  dimensions?: string;
}

export function buildLocationQr(target: LocationTarget, companyId: number | null | undefined) {
  if (!companyId || typeof window === 'undefined') return '';
  return window.location.origin + '/app?' + new URLSearchParams({ locationQr: JSON.stringify({ companyId, target }) });
}

export function parseLocationQr(raw: string | null): LocationCode | null {
  if (!raw || raw.length > 1024) return null;
  try {
    const { companyId, target } = JSON.parse(raw) as LocationCode;
    if (!Number.isSafeInteger(companyId) || companyId <= 0 || !target) return null;
    if (target.kind === 'zone') {
      return typeof target.id === 'string' && target.id.length > 0 && target.id.length <= 160
        ? { companyId, target: { kind: 'zone', id: target.id } } : null;
    }
    if (target.kind !== 'floor' && target.kind !== 'room') return null;
    if (typeof target.roomId !== 'string' || !target.roomId || target.roomId.length > 160 ||
      !Number.isInteger(target.floor) || target.floor < 0 || target.floor >= 12) return null;
    const { roomId, floor } = target;
    if (target.kind === 'floor') return { companyId, target: { kind: 'floor', roomId, floor } };
    return typeof target.boundary === 'string' && /^[a-f0-9]{16}$/.test(target.boundary)
      ? { companyId, target: { kind: 'room', roomId, floor, boundary: target.boundary } } : null;
  } catch {
    return null;
  }
}

export function readLocationQrUrl(raw: string) {
  try {
    const url = new URL(raw.trim());
    const code = url.searchParams.get('locationQr');
    return url.origin === window.location.origin && url.pathname === '/app' && parseLocationQr(code) ? code : null;
  } catch {
    return null;
  }
}

// FNV-1a 64, used only to keep the stable wall identifiers short enough for printed QR codes.
export function roomBoundaryKey(room: PlanRoom) {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(JSON.stringify(room.wallIds))) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, '0');
}

export function getFloorZoneArea(zone: FloorZone) {
  const parts = zone.parts?.length ? zone.parts : [zone];
  return parts.reduce((area, part) => {
    const points = part.points;
    if (!points || points.length < 3) return area + Math.max(0, part.maxX - part.minX) * Math.max(0, part.maxZ - part.minZ);
    const doubled = points.reduce((sum, [x, y], index) => {
      const [nextX, nextY] = points[(index + 1) % points.length];
      return sum + x * nextY - nextX * y;
    }, 0);
    return area + Math.abs(doubled) / 2;
  }, 0);
}

type LocationState = Pick<ReturnType<typeof useWarehouseStore.getState>,
  'floorZones' | 'rooms' | 'warehouse2DPlans' | 'floorPlan'>;

export function resolveWarehouseLocation(target: LocationTarget, state: LocationState) {
  const zone = target.kind === 'zone' ? state.floorZones.find(zone => zone.id === target.id) : undefined;
  if (target.kind === 'zone' && !zone) return null;
  const roomId = target.kind === 'zone' ? zone?.roomId ?? state.rooms[0]?.id : target.roomId;
  const floor = target.kind === 'zone' ? zone?.floorIndex ?? 0 : target.floor;
  const room = state.rooms.find(room => room.id === roomId);
  if (!room || floor >= room.floors) return null;
  let card: LocationCard;
  const subtitle = `${room.name} · Этаж ${floor + 1}`;
  if (target.kind === 'zone' && zone) {
    const type = getFloorZoneLabel(zone.kind);
    card = { target, title: zone.name || type, subtitle, type, area: getFloorZoneArea(zone) };
  } else if (target.kind === 'room') {
    const areas = findRooms(state.warehouse2DPlans[`${room.id}:${floor}`]?.elements ?? []);
    const matches = areas.filter(area => roomBoundaryKey(area) === target.boundary);
    if (matches.length !== 1) return null;
    card = { target, title: `Помещение ${areas.indexOf(matches[0]) + 1}`, subtitle, type: 'Площадь помещения', area: matches[0].area };
  } else {
    const plan = room.floorPlan ?? state.floorPlan;
    card = { target, title: 'Площадь этажа', subtitle, type: 'Площадь этажа', area: plan.width * plan.depth,
      dimensions: `${plan.width} × ${plan.depth} м` };
  }
  return { roomId: room.id, floor, card };
}
