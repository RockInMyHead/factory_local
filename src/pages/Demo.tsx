import { Link } from 'react-router-dom';
import { useEffect, useRef } from 'react';
import Index from '@/pages/Index';
import { buildDemoWarehouse, demoWarehouseNeedsSeed } from '@/lib/demoWarehouse';
import { useWarehouseStore } from '@/store/warehouseStore';

export default function Demo() {
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current) return;
    seeded.current = true;
    const state = useWarehouseStore.getState();
    if (demoWarehouseNeedsSeed(state.items, state.shelves, state.boxes)) state.applyServerSnapshot(buildDemoWarehouse());
  }, []);
  return <><div className="fixed top-0 left-0 right-0 z-[60] flex justify-center gap-4 bg-white p-2 text-xs shadow"><Link to="/login?tab=register&from=demo">Попробовать на своём складе</Link><span>14 дней бесплатно, без карты</span></div><Index demoMode /></>;
}
