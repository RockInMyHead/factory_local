import { createHash, randomUUID } from 'node:crypto';

const EDIT_ID = /^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/;
const LOCATION_CODE = /^warehouse-location:([1-9]\d*):([a-f0-9]{32}|[a-f0-9-]{36}):(0|[1-9]\d*)(?::(0|[1-9]\d*))?$/;

export function parseWarehouseLocation(code) {
  const match = LOCATION_CODE.exec(code);
  if (!match) return null;
  const companyId = Number(match[1]);
  const level = Number(match[3]);
  const slot = match[4] === undefined ? null : Number(match[4]);
  if (![companyId, level, slot ?? 0].every(Number.isSafeInteger)) return null;
  return { companyId, labelId: match[2], level, slot };
}

export function getLocationGrid(shelf, level) {
  const axis = (atLevel, common, size) => atLevel?.[level] ?? common ?? Math.max(1, Math.floor(size));
  return [
    axis(shelf.slotColumnsByLevel, shelf.slotColumns, shelf.width),
    axis(shelf.slotRowsByLevel, shelf.slotRows, shelf.depth),
  ];
}

export function isWarehouseLocationValid(shelf, level, slot) {
  if (!shelf || !Number.isSafeInteger(level) || level < 0 || level >= shelf.beamTiers || shelf.removedLevels?.includes(level)) return false;
  const [columns, rows] = getLocationGrid(shelf, level);
  return slot === null || (Number.isSafeInteger(slot) && slot >= 0 && slot < columns * rows);
}

function topology(shelf) {
  // Retiring a tier changes its availability without changing other printed addresses.
  return JSON.stringify([
    shelf.width, shelf.depth, shelf.levelHeights,
    Array.from({ length: shelf.beamTiers }, (_, level) => getLocationGrid(shelf, level)),
  ]);
}

export function getLocationLabelId(objectLabelId, row) {
  return row?.location_label_id || createHash('sha256')
    .update('warehouse-location:' + objectLabelId).digest('hex').slice(0, 32);
}

export function reconcileLocationLabel(previous, next, previousRow, oldObjectLabel, newObjectLabel, editId) {
  const oldEditId = previousRow?.location_edit_id ?? null;
  const edit = typeof editId === 'string' && EDIT_ID.test(editId) ? editId : oldEditId;
  const replaced = !previous || oldObjectLabel !== newObjectLabel;
  const changed = !replaced && (oldEditId !== edit || topology(previous) !== topology(next));
  return {
    labelId: changed ? randomUUID() : getLocationLabelId(newObjectLabel, replaced ? null : previousRow),
    editId: edit,
  };
}
