import { FLOOR_ZONE_COLORS, getPalletRenderSize, getShelfLevelSlotColumnCount, getShelfLevelSlotRowCount, normalizeSceneObjectSize, type Warehouse2DPlan } from '@/store/warehouseStore';
import type { PlanState } from './model';
/** Read-only projection of the same snapshot geometry used by Warehouse2DPlanner. */
export function snapshotDrawing(state: PlanState, plan: Warehouse2DPlan) {
    const inFloor = (row: {
        roomId?: string;
        floorIndex?: number;
    }) => (row.roomId ?? plan.roomId) === plan.roomId && (row.floorIndex ?? 0) === plan.floorIndex;
    const shelves = (state.shelves ?? []).filter(inFloor);
    const byShelf = new Map(shelves.map(s => [s.id, s]));
    type Footprint = {
        id: string;
        kind: string;
        label: string;
        x: number;
        z: number;
        width: number;
        depth: number;
        rotation: number;
        color: string;
    };
    const objects: Footprint[] = shelves.map(s => ({ id: s.id, kind: 'shelf', label: s.name, x: s.position[0], z: s.position[2], width: s.width, depth: s.depth, rotation: s.rotation, color: '#1f4f82' }));
    for (const p of state.pallets ?? []) {
        const shelf = p.shelfId ? byShelf.get(p.shelfId) : undefined;
        if (p.shelfId ? !shelf : !inFloor(p))
            continue;
        const level = Math.max(0, Math.floor(p.shelfLevel || 0));
        const cols = shelf ? getShelfLevelSlotColumnCount(shelf, level) : 1, rows = shelf ? getShelfLevelSlotRowCount(shelf, level) : 1;
        const slotW = shelf ? shelf.width / cols : undefined, slotD = shelf ? shelf.depth / rows : undefined;
        const size = getPalletRenderSize(p, shelf, slotW, slotD);
        let x = p.groundPosition?.[0], z = p.groundPosition?.[1], rotation = p.rotation ?? 0;
        if (shelf) {
            const pos = Math.max(0, Math.floor(p.position || 0)), lx = -shelf.width / 2 + (pos % cols + .5) * slotW!, lz = -shelf.depth / 2 + (Math.floor(pos / cols) % rows + .5) * slotD!, c = Math.cos(shelf.rotation), s = Math.sin(shelf.rotation);
            x = shelf.position[0] + lx * c - lz * s;
            z = shelf.position[2] + lx * s + lz * c;
            rotation += shelf.rotation;
        }
        if (x !== undefined && z !== undefined)
            objects.push({ id: p.id, kind: 'pallet', label: p.name, x, z, width: size.sizeW, depth: size.sizeD, rotation, color: '#b45309' });
    }
    for (const b of state.boxes ?? [])
        if (inFloor(b) && !b.shelfId && !b.parentPalletId && b.groundPosition)
            objects.push({ id: b.id, kind: 'box', label: b.name, x: b.groundPosition[0], z: b.groundPosition[1], width: b.sizeW, depth: b.sizeD, rotation: b.rotation ?? 0, color: b.color || '#64748b' });
    for (const i of state.items ?? [])
        if (inFloor(i) && !i.shelfId && !i.palletId && !i.boxId && i.groundPosition)
            objects.push({ id: i.id, kind: 'item', label: i.name, x: i.groundPosition[0], z: i.groundPosition[1], width: i.sizeW, depth: i.sizeD, rotation: i.rotation ?? 0, color: i.color || '#0f766e' });
    for (const o of state.sceneObjects ?? [])
        if (o.roomId === plan.roomId && o.floorIndex === plan.floorIndex && !o.id.startsWith('plan2d:') && o.kind !== 'floor') {
            const size = normalizeSceneObjectSize(o.kind, o);
            objects.push({ id: o.id, kind: 'sceneObject', label: o.name, x: o.position[0], z: o.position[2], width: size.sizeW * Math.max(.1, o.scale?.[0] ?? 1), depth: size.sizeD * Math.max(.1, o.scale?.[2] ?? 1), rotation: o.rotation, color: o.kind === 'wall' ? '#63758c' : '#7994b6' });
        }
    const zones = (state.floorZones ?? []).filter(inFloor).map(zone => ({ id: zone.id, name: zone.name, color: FLOOR_ZONE_COLORS[zone.kind] ?? '#94a3b8', parts: (zone.parts?.length ? zone.parts : [zone]).map(part => part.points?.length ? part.points : [[part.minX, part.minZ], [part.maxX, part.minZ], [part.maxX, part.maxZ], [part.minX, part.maxZ]]) }));
    return { objects: objects.filter(o => o.width > 0 && o.depth > 0), zones };
}
