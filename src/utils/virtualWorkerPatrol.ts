import type { FloorZone, Shelf } from '@/store/warehouseStore';

/** Точки маршрута: стеллажи, центры зон пола, запасная сетка если пусто */
export function buildPatrolWaypoints(shelves: Shelf[], zones: FloorZone[] | undefined): [number, number][] {
  const pts: [number, number][] = [];
  for (const s of shelves) {
    const [x, , z] = s.position;
    pts.push([x, z]);
    const rx = Math.cos(s.rotation) * 1.4;
    const rz = Math.sin(s.rotation) * 1.4;
    pts.push([x + rx, z + rz]);
  }
  if (zones) {
    for (const z of zones) {
      pts.push([(z.minX + z.maxX) / 2, (z.minZ + z.maxZ) / 2]);
    }
  }
  const seen = new Set<string>();
  const out: [number, number][] = [];
  for (const p of pts) {
    const k = `${p[0].toFixed(2)}_${p[1].toFixed(2)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(p);
  }
  if (out.length === 0) {
    for (let x = -14; x <= 14; x += 7) {
      for (let z = -14; z <= 14; z += 7) {
        out.push([x, z]);
      }
    }
  }
  return out;
}

export function hashWorkerId(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (Math.imul(31, h) + id.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function initialPatrolLeg(workerId: string, n: number): number {
  if (n <= 0) return 0;
  return hashWorkerId(workerId) % n;
}
