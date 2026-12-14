import { useMemo, useRef, useState } from 'react';
import { Html, Line } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { Group, Mesh, MeshBasicMaterial, Shape } from 'three';
import { FLOOR_ZONE_COLORS, FLOOR_ZONE_LABELS, useWarehouseStore, type FloorZone } from '@/store/warehouseStore';
import { useCanEditWarehouse } from '@/store/authStore';
import { findZoneConflicts, type ZoneConflict } from './zoneOverlap';

function Conflict({ conflict, zones }: { conflict: ZoneConflict; zones: FloorZone[] }) {
  const [open, setOpen] = useState(false);
  const fill = useRef<Mesh>(null);
  const outline = useRef<Group>(null);
  const canEdit = useCanEditWarehouse();
  const resolve = useWarehouseStore((s) => s.resolveFloorZoneOverlap);
  const shape = useMemo(() => {
    const result = new Shape();
    conflict.points.forEach(([x, z], i) => i ? result.lineTo(x, -z) : result.moveTo(x, -z));
    result.closePath();
    return result;
  }, [conflict]);
  useFrame(({ clock }) => {
    if (fill.current) (fill.current.material as MeshBasicMaterial).opacity = 0.24 + 0.12 * (1 + Math.sin(clock.elapsedTime * 3));
    outline.current?.traverse((child) => {
      const material = (child as Mesh).material as MeshBasicMaterial | undefined;
      if (material && !Array.isArray(material)) { material.transparent = true; material.opacity = 0.85 + 0.15 * Math.sin(clock.elapsedTime * 3); }
    });
  });
  const center: [number, number, number] = [conflict.points.reduce((s, p) => s + p[0], 0) / conflict.points.length, 0.12, conflict.points.reduce((s, p) => s + p[1], 0) / conflict.points.length];
  return <group>
    <mesh ref={fill} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.08, 0]} renderOrder={10}
      onClick={(e) => { if (!canEdit) return; e.stopPropagation(); setOpen(true); }}>
      <shapeGeometry args={[shape]} />
      <meshBasicMaterial color="#ffb020" transparent depthWrite={false} depthTest={false} toneMapped={false} />
    </mesh>
    <group ref={outline}><Line points={[...conflict.points, conflict.points[0]].map(([x, z]) => [x, 0.09, z])} color="#f59e0b" lineWidth={3} dashed dashSize={0.22} gapSize={0.12} depthTest={false} toneMapped={false} renderOrder={11} raycast={() => {}} /></group>
    {open && canEdit && <Html position={center} center zIndexRange={[90, 80]}>
      <div className="w-64 rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-700 shadow-xl" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
        <div className="mb-2 flex items-center justify-between"><span className="font-semibold">Какой зоне принадлежит участок?</span><button aria-label="Закрыть" onClick={() => setOpen(false)}>×</button></div>
        {conflict.zoneIds.map((id, index) => {
          const zone = zones.find((z) => z.id === id)!;
          return <button key={id} className="mt-1 flex w-full items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-left hover:bg-slate-50"
            onClick={() => { resolve(conflict, id); setOpen(false); }}>
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: FLOOR_ZONE_COLORS[zone.kind] }} />
            {zone.name || `${FLOOR_ZONE_LABELS[zone.kind]} · ${index + 1}`}
          </button>;
        })}
      </div>
    </Html>}
  </group>;
}
export function ZoneConflictOverlay({ zones }: { zones: FloorZone[] }) {
  const conflicts = useMemo(() => findZoneConflicts(zones), [zones]);
  return <group>{conflicts.map((conflict) => <Conflict key={JSON.stringify(conflict)} conflict={conflict} zones={zones} />)}</group>;
}
