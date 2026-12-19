import type { Shelf } from './warehouseStore';

type Rack = Pick<Shelf, 'beamTiers' | 'removedLevels'>;

export function tierActive(shelf: Rack, level: number) {
  return Number.isInteger(level) && level >= 0 && level < shelf.beamTiers && !shelf.removedLevels?.includes(level);
}

export function activeTiers(shelf: Rack) {
  return Array.from({ length: shelf.beamTiers }, (_, i) => i).filter(i => tierActive(shelf, i));
}

// Keep physical indices and per-level settings stable for existing labels and stock.
export function resizeTiers(shelf: Shelf, count: number) {
  const active = activeTiers(shelf);
  const hidden = new Set(shelf.removedLevels);
  if (count < active.length) active.slice(count).forEach(i => hidden.add(i));
  let extra = Math.max(0, count - active.length);
  for (let i = 0; i < shelf.beamTiers && extra; ++i) {
    if (hidden.delete(i)) extra--;
  }
  return { ...shelf, beamTiers: shelf.beamTiers + extra, removedLevels: [...hidden].sort((a,b) => a-b) };
}
