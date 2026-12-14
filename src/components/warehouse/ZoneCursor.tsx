import { useEffect, useRef } from 'react';
import { FLOOR_ZONE_COLORS, useWarehouseStore } from '@/store/warehouseStore';

export function ZoneCursor() {
  const tool = useWarehouseStore((s) => s.selectedTool);
  const kind = useWarehouseStore((s) => s.selectedZoneKind);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (tool !== 'zone') return;
    const move = (e: PointerEvent) => {
      if (!ref.current) return;
      ref.current.style.display = e.target instanceof HTMLCanvasElement ? 'block' : 'none';
      ref.current.style.transform = `translate(${e.clientX + 16}px, ${e.clientY + 16}px)`;
    };
    window.addEventListener('pointermove', move);
    return () => window.removeEventListener('pointermove', move);
  }, [tool]);
  return tool === 'zone' ? <div ref={ref} aria-hidden="true" className="pointer-events-none fixed left-0 top-0 z-[110] hidden h-5 w-5 rounded-full border-2 border-white shadow-md" style={{ background: FLOOR_ZONE_COLORS[kind] }} /> : null;
}
