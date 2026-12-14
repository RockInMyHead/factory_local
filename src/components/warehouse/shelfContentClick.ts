type Click = { id: string; time: number; x: number; y: number };

let previousClick: Click | null = null;
let hintDisabled = false;
const hintPreferenceKey = 'warehouse-shelf-double-click-hint-disabled-v1';

export function disableShelfDoubleClickHint(): void {
  hintDisabled = true;
  try { localStorage.setItem(hintPreferenceKey, '1'); } catch { /* Keep the choice for this session. */ }
  window.dispatchEvent(new Event('warehouse-shelf-double-click-hint-dismiss'));
}

export function resetShelfContentClick(): void {
  previousClick = null;
  window.dispatchEvent(new Event('warehouse-shelf-double-click-hint-dismiss'));
}

export function isSecondShelfContentClick(previous: Click | null, current: Click): boolean {
  return Boolean(previous && previous.id === current.id && current.time - previous.time <= 480 && current.time >= previous.time && Math.hypot(current.x - previous.x, current.y - previous.y) <= 28);
}

export function handleShelfContentClick(id: string, event: MouseEvent, select: () => void, message = 'чтобы открыть объект'): void {
  if (event.button !== 0) return;
  const current = { id, time: performance.now(), x: event.clientX, y: event.clientY };
  if (isSecondShelfContentClick(previousClick, current)) {
    resetShelfContentClick();
    select();
    return;
  }
  previousClick = current;
  if (hintDisabled) return;
  try {
    if (localStorage.getItem(hintPreferenceKey) === '1') {
      hintDisabled = true;
      return;
    }
  } catch { /* Show the hint when storage is unavailable. */ }
  window.dispatchEvent(new CustomEvent('warehouse-shelf-double-click-hint', { detail: { x: current.x, y: current.y, message } }));
}
