import { useEffect, useState } from 'react';
import { MousePointer2 } from 'lucide-react';
import { disableShelfDoubleClickHint } from './shelfContentClick';
import './shelf-double-click-hint.css';

export function ShelfDoubleClickHint() {
  const [position, setPosition] = useState<{ x: number; y: number; message: string } | null>(null);

  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const dismiss = () => { if (timeout) clearTimeout(timeout); setPosition(null); };
    const show = (event: Event) => {
      const { x, y, message = 'чтобы открыть объект' } = (event as CustomEvent<{ x: number; y: number; message?: string }>).detail;
      setPosition({ x: Math.min(x + 18, window.innerWidth - 242), y: Math.min(y + 20, window.innerHeight - 112), message });
      if (timeout) clearTimeout(timeout);
      timeout = setTimeout(dismiss, 3500);
    };
    window.addEventListener('warehouse-shelf-double-click-hint', show);
    window.addEventListener('warehouse-shelf-double-click-hint-dismiss', dismiss);
    return () => {
      if (timeout) clearTimeout(timeout);
      window.removeEventListener('warehouse-shelf-double-click-hint', show);
      window.removeEventListener('warehouse-shelf-double-click-hint-dismiss', dismiss);
    };
  }, []);

  if (!position) return null;
  return (
    <div className="shelf-double-click-hint" style={{ left: Math.max(12, position.x), top: Math.max(12, position.y) }} role="status" aria-live="polite">
      <span className="shelf-double-click-hint__cursor" aria-hidden="true">
        <MousePointer2 size={20} strokeWidth={1.8} />
        <i /><i />
      </span>
      <span className="shelf-double-click-hint__content">
        <strong>Дважды нажмите</strong><small>{position.message}</small>
        <label className="shelf-double-click-hint__preference">
          <input type="checkbox" onChange={disableShelfDoubleClickHint} />
          <span>Больше не показывать</span>
        </label>
      </span>
    </div>
  );
}
