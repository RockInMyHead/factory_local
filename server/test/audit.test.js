import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getWarehouseMovements, openAuditDatabase, writeWarehouseMovements } from '../src/audit.js';

function state(overrides = {}) {
  return {
    rooms: [{ id: 'room-1', name: 'Основной склад', floors: 1 }],
    shelves: [{ id: 'shelf-1', name: 'Стеллаж A' }, { id: 'shelf-2', name: 'Стеллаж B' }],
    floorZones: [], boxes: [],
    pallets: [{ id: 'pallet-1', name: 'Палета 1', shelfId: 'shelf-1', shelfLevel: 0, position: 1, roomId: 'room-1', floorIndex: 0 }],
    items: [{ id: 'item-1', name: 'Подшипник', oneCId: 'T-001', quantity: 10, palletId: 'pallet-1', boxId: null }],
    ...overrides,
  };
}

test('movement register records receipt, quantity shipment and parent pallet transfer', () => {
  const dir = mkdtempSync(join(tmpdir(), 'warehouse-audit-'));
  const db = openAuditDatabase(join(dir, 'audit.db'));
  const actor = { companyId: 7, userId: 3, userLogin: 'employee', requestId: 'req-1' };
  try {
    const initial = state({ items: [] });
    const received = state();
    assert.equal(writeWarehouseMovements(db, initial, received, actor), 1);

    const reduced = state({ items: [{ ...received.items[0], quantity: 8 }] });
    assert.equal(writeWarehouseMovements(db, received, reduced, { ...actor, requestId: 'req-2' }), 1);

    const moved = state({
      items: reduced.items,
      pallets: [{ ...reduced.pallets[0], shelfId: 'shelf-2', shelfLevel: 2, position: 0 }],
    });
    assert.equal(writeWarehouseMovements(db, reduced, moved, { ...actor, requestId: 'req-3' }), 1);

    const rows = getWarehouseMovements(db, 7, { limit: 10 });
    assert.deepEqual(rows.map((row) => row.movement_type), ['transfer', 'shipment', 'receipt']);
    assert.equal(rows[1].quantity, 2);
    assert.match(rows[0].from_location, /Стеллаж A/);
    assert.match(rows[0].to_location, /Стеллаж B/);
    assert.equal(rows[0].user_login, 'employee');
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
