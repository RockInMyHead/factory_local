import { createHash, randomUUID } from 'node:crypto';

const TYPES = [['shelf', 'shelves'], ['pallet', 'pallets']];
const LABEL_ID = /^(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

export function parseWarehouseLabel(value) {
  const match = /^warehouse-label:([1-9]\d*):(shelf|pallet):([0-9a-f-]+)$/.exec(value);
  if (!match || !LABEL_ID.test(match[3]) || !Number.isSafeInteger(Number(match[1]))) return null;
  return { companyId: Number(match[1]), type: match[2], labelId: match[3] };
}

export function readWarehouseLabels(db, companyId, stored) {
  const labels = stored === undefined
    ? db.prepare("SELECT value FROM warehouse_meta WHERE company_id = ? AND key = 'object_labels'").get(companyId)?.value
    : stored;
  if (labels) return JSON.parse(labels);

  // Until the first save, an existing object's label must agree across processes and reads.
  return Object.fromEntries(TYPES.map(([type, table]) => [
    type, Object.fromEntries(db.prepare(`SELECT id FROM ${table} WHERE company_id = ?`).all(companyId)
      .map(({ id }) => [id, createHash('sha256').update(JSON.stringify([companyId, type, id])).digest('hex').slice(0, 32)])),
  ]));
}

export function reconcileWarehouseLabels(previous, shelves, pallets) {
  const retired = new Set(previous.retired);
  const used = new Set([...retired, ...Object.values(previous.shelf), ...Object.values(previous.pallet)]);
  const active = {};
  const requested = {};
  for (const [type, rows] of [['shelf', shelves], ['pallet', pallets]]) {
    const old = new Map(Object.entries(previous[type]));
    const oldRequests = new Map(Object.entries(previous.requested?.[type] ?? {}));
    const newRequests = Object.create(null);
    active[type] = Object.fromEntries(rows.map((row) => {
      const id = String(row.id);
      const existing = old.get(id);
      old.delete(id);
      const proposed = row.labelId;
      const valid = typeof proposed === 'string' && LABEL_ID.test(proposed);
      const priorRequest = oldRequests.get(id);
      if (existing && (!valid || proposed === existing || proposed === priorRequest)) {
        if (priorRequest) newRequests[id] = priorRequest;
        return [id, existing];
      }
      if (existing) retired.add(existing);
      const label = valid && !used.has(proposed) ? proposed : randomUUID();
      // Retried snapshots of a restored object must keep the newly issued label.
      if (valid && label !== proposed) newRequests[id] = proposed;
      used.add(label);
      return [id, label];
    }));
    requested[type] = newRequests;
    for (const label of old.values()) retired.add(label);
  }
  return { ...active, requested, retired: [...retired] };
}

export function resolveWarehouseLabel(db, companyId, label) {
  if (label?.companyId !== Number(companyId)) return null;
  const labels = readWarehouseLabels(db, companyId);
  return Object.entries(labels[label.type]).find(([, id]) => id === label.labelId)?.[0] ?? null;
}
