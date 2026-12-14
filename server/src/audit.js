import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';

const ENTITY_COLLECTIONS = [
  ['shelves', 'shelf'],
  ['pallets', 'pallet'],
  ['boxes', 'box'],
  ['items', 'item'],
  ['floorZones', 'floor_zone'],
  ['rooms', 'room'],
  ['sceneObjects', 'scene_object'],
];

const ROOT_FIELDS = [
  ['floorPlan', 'floor_plan'],
  ['activeRoomId', 'active_room'],
  ['activeFloorIndex', 'active_floor'],
];

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
}

function json(value) {
  if (value === undefined) return null;
  return JSON.stringify(stable(value));
}

function same(a, b) {
  return json(a) === json(b);
}

function safeText(value, max = 500) {
  return String(value ?? '').slice(0, max);
}

function entityQuantity(entity) {
  if (!entity || typeof entity !== 'object') return null;
  const quantity = Number(entity.quantity);
  return Number.isFinite(quantity) ? quantity : null;
}

function entityOneCId(entity) {
  return safeText(entity?.oneCId || entity?.onecId || entity?.onec_id || '', 200);
}

export function openAuditDatabase(path, { skipSchema = false } = {}) {
  const auditDb = new Database(path, { fileMustExist: skipSchema });
  if (!skipSchema) auditDb.pragma('journal_mode = WAL');
  auditDb.pragma('synchronous = NORMAL');
  if (!skipSchema) auditDb.exec(`
    CREATE TABLE IF NOT EXISTS audit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT NOT NULL UNIQUE,
      company_id INTEGER,
      user_id INTEGER,
      user_login TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL,
      action_type TEXT NOT NULL,
      entity_type TEXT NOT NULL DEFAULT '',
      entity_id TEXT NOT NULL DEFAULT '',
      entity_name TEXT NOT NULL DEFAULT '',
      onec_id TEXT NOT NULL DEFAULT '',
      quantity_delta REAL,
      status TEXT NOT NULL DEFAULT 'success',
      request_id TEXT NOT NULL DEFAULT '',
      source_ref TEXT UNIQUE,
      before_json TEXT,
      after_json TEXT,
      details_json TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE INDEX IF NOT EXISTS idx_audit_company_created ON audit_events(company_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_onec_created ON audit_events(company_id, onec_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_entity_created ON audit_events(company_id, entity_type, entity_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_source_created ON audit_events(source, created_at DESC);

    CREATE TABLE IF NOT EXISTS warehouse_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT NOT NULL UNIQUE,
      company_id INTEGER NOT NULL,
      user_id INTEGER,
      user_login TEXT NOT NULL DEFAULT '',
      movement_type TEXT NOT NULL,
      item_id TEXT NOT NULL DEFAULT '',
      item_name TEXT NOT NULL DEFAULT '',
      onec_id TEXT NOT NULL DEFAULT '',
      quantity REAL NOT NULL DEFAULT 0,
      from_location TEXT NOT NULL DEFAULT '',
      to_location TEXT NOT NULL DEFAULT '',
      from_json TEXT,
      to_json TEXT,
      request_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE INDEX IF NOT EXISTS idx_movements_company_created ON warehouse_movements(company_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_movements_company_item ON warehouse_movements(company_id, item_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_movements_company_onec ON warehouse_movements(company_id, onec_id, created_at DESC);
  `);
  return auditDb;
}

function byId(rows) {
  return new Map((Array.isArray(rows) ? rows : []).map((row) => [String(row?.id ?? ''), row]));
}

function itemLocation(state, item) {
  if (!item) return { key: 'outside', label: 'Вне склада', kind: 'outside' };
  const shelves = byId(state?.shelves);
  const pallets = byId(state?.pallets);
  const boxes = byId(state?.boxes);
  const zones = byId(state?.floorZones);
  const rooms = byId(state?.rooms);
  const box = item.boxId ? boxes.get(String(item.boxId)) : null;
  const pallet = box?.parentPalletId
    ? pallets.get(String(box.parentPalletId))
    : item.palletId
      ? pallets.get(String(item.palletId))
      : null;
  const carrier = pallet || box || item;
  const roomId = carrier.roomId || item.roomId || '';
  const floorIndex = Number(carrier.floorIndex ?? item.floorIndex ?? 0);
  const room = rooms.get(String(roomId));
  const prefix = `${room?.name || (roomId ? `Помещение ${roomId}` : 'Склад')}, этаж ${floorIndex + 1}`;
  const shelfId = carrier.shelfId || item.shelfId || '';
  if (shelfId) {
    const shelf = shelves.get(String(shelfId));
    const level = Number(carrier.shelfLevel ?? item.shelfLevel ?? 0);
    const slot = Number(carrier.position ?? item.shelfSlot ?? item.position ?? 0);
    const container = pallet ? `, палета «${pallet.name || pallet.id}»` : box ? `, коробка «${box.name || box.id}»` : '';
    return {
      key: `shelf:${shelfId}:${level}:${slot}:${pallet?.id || ''}:${box?.id || ''}`,
      label: `${prefix} → стеллаж «${shelf?.name || shelfId}» → ярус ${level + 1} → ячейка ${slot + 1}${container}`,
      kind: 'shelf', roomId, floorIndex, shelfId, shelfName: shelf?.name || '', level: level + 1, slot: slot + 1,
      palletId: pallet?.id || '', palletName: pallet?.name || '', boxId: box?.id || '', boxName: box?.name || '',
    };
  }
  const zoneId = carrier.floorZoneId || item.floorZoneId || '';
  const zone = zoneId ? zones.get(String(zoneId)) : null;
  const position = carrier.groundPosition || item.groundPosition;
  const container = pallet ? `Палета «${pallet.name || pallet.id}»` : box ? `Коробка «${box.name || box.id}»` : 'На полу';
  const coordinates = Array.isArray(position) ? ` (${Number(position[0]).toFixed(1)}; ${Number(position[1]).toFixed(1)})` : '';
  return {
    key: `floor:${roomId}:${floorIndex}:${zoneId}:${pallet?.id || ''}:${box?.id || ''}:${coordinates}`,
    label: `${prefix} → ${zone ? `зона «${zone.name || zone.id}» → ` : ''}${container}${coordinates}`,
    kind: zone ? 'zone' : 'floor', roomId, floorIndex, zoneId, zoneName: zone?.name || '',
    palletId: pallet?.id || '', palletName: pallet?.name || '', boxId: box?.id || '', boxName: box?.name || '', position: position || null,
  };
}

function insertMovement(auditDb, actor, movement) {
  auditDb.prepare(`
    INSERT INTO warehouse_movements (
      event_id, company_id, user_id, user_login, movement_type, item_id, item_name,
      onec_id, quantity, from_location, to_location, from_json, to_json, request_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    randomUUID(), Number(actor.companyId), Number.isFinite(Number(actor.userId)) ? Number(actor.userId) : null,
    safeText(actor.userLogin || 'system', 200), movement.type, safeText(movement.item?.id, 300),
    safeText(movement.item?.name, 500), entityOneCId(movement.item), Number(movement.quantity) || 0,
    movement.from.label, movement.to.label, json(movement.from), json(movement.to), safeText(actor.requestId, 100),
  );
}

export function writeWarehouseMovements(auditDb, beforeState, afterState, actor = {}) {
  const beforeItems = byId(beforeState?.items);
  const afterItems = byId(afterState?.items);
  const ids = new Set([...beforeItems.keys(), ...afterItems.keys()]);
  const outside = { key: 'outside', label: 'Вне склада', kind: 'outside' };
  let count = 0;
  const tx = auditDb.transaction(() => {
    for (const id of ids) {
      if (!id) continue;
      const before = beforeItems.get(id);
      const after = afterItems.get(id);
      const beforeQty = before ? Math.max(0, Number(before.quantity ?? 1) || 0) : 0;
      const afterQty = after ? Math.max(0, Number(after.quantity ?? 1) || 0) : 0;
      const from = before ? itemLocation(beforeState, before) : outside;
      const to = after ? itemLocation(afterState, after) : outside;
      const item = after || before;
      if (!before && afterQty > 0) {
        insertMovement(auditDb, actor, { type: 'receipt', item, quantity: afterQty, from: outside, to }); count += 1;
      } else if (!after && beforeQty > 0) {
        insertMovement(auditDb, actor, { type: 'shipment', item, quantity: beforeQty, from, to: outside }); count += 1;
      } else if (before && after) {
        if (from.key !== to.key && afterQty > 0) {
          insertMovement(auditDb, actor, { type: 'transfer', item, quantity: afterQty, from, to }); count += 1;
        }
        if (afterQty > beforeQty) {
          insertMovement(auditDb, actor, { type: 'receipt', item, quantity: afterQty - beforeQty, from: outside, to }); count += 1;
        } else if (afterQty < beforeQty) {
          insertMovement(auditDb, actor, { type: 'shipment', item, quantity: beforeQty - afterQty, from, to: outside }); count += 1;
        }
      }
    }
  });
  tx();
  return count;
}

export function getWarehouseMovements(auditDb, companyId, { limit = 1000, type = '', search = '', from = '', to = '' } = {}) {
  const clauses = ['company_id = ?'];
  const params = [companyId];
  if (type) { clauses.push('movement_type = ?'); params.push(String(type)); }
  if (from) { clauses.push('created_at >= ?'); params.push(String(from)); }
  if (to) { clauses.push('created_at < ?'); params.push(String(to)); }
  if (search) {
    clauses.push('(item_name LIKE ? OR item_id LIKE ? OR onec_id LIKE ? OR user_login LIKE ? OR from_location LIKE ? OR to_location LIKE ?)');
    const query = `%${String(search).slice(0, 200)}%`;
    params.push(query, query, query, query, query, query);
  }
  params.push(Math.max(1, Math.min(10000, Number(limit) || 1000)));
  return auditDb.prepare(`SELECT * FROM warehouse_movements WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ?`).all(...params);
}

export function writeAuditEvent(auditDb, event) {
  const stmt = auditDb.prepare(`
    INSERT OR IGNORE INTO audit_events (
      event_id, company_id, user_id, user_login, source, action_type,
      entity_type, entity_id, entity_name, onec_id, quantity_delta,
      status, request_id, source_ref, before_json, after_json, details_json, created_at
    ) VALUES (
      @event_id, @company_id, @user_id, @user_login, @source, @action_type,
      @entity_type, @entity_id, @entity_name, @onec_id, @quantity_delta,
      @status, @request_id, @source_ref, @before_json, @after_json, @details_json,
      COALESCE(@created_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )
  `);
  return stmt.run({
    event_id: safeText(event.eventId || randomUUID(), 100),
    company_id: Number.isFinite(Number(event.companyId)) ? Number(event.companyId) : null,
    user_id: Number.isFinite(Number(event.userId)) ? Number(event.userId) : null,
    user_login: safeText(event.userLogin, 200),
    source: safeText(event.source || 'warehouse', 80),
    action_type: safeText(event.actionType || 'update', 80),
    entity_type: safeText(event.entityType, 80),
    entity_id: safeText(event.entityId, 300),
    entity_name: safeText(event.entityName, 500),
    onec_id: safeText(event.oneCId, 200),
    quantity_delta:
      event.quantityDelta !== null &&
      event.quantityDelta !== undefined &&
      Number.isFinite(Number(event.quantityDelta))
        ? Number(event.quantityDelta)
        : null,
    status: safeText(event.status || 'success', 40),
    request_id: safeText(event.requestId, 100),
    source_ref: event.sourceRef ? safeText(event.sourceRef, 300) : null,
    before_json: json(event.before),
    after_json: json(event.after),
    details_json: json(event.details),
    created_at: event.createdAt ? safeText(event.createdAt, 50) : null,
  });
}

function diffCollection(beforeRows, afterRows, entityType) {
  const before = new Map((Array.isArray(beforeRows) ? beforeRows : []).map((row) => [String(row?.id ?? ''), row]));
  const after = new Map((Array.isArray(afterRows) ? afterRows : []).map((row) => [String(row?.id ?? ''), row]));
  const changes = [];
  for (const [id, next] of after) {
    if (!id) continue;
    const previous = before.get(id);
    if (!previous) changes.push({ actionType: 'add', entityType, entityId: id, after: next });
    else if (!same(previous, next)) changes.push({ actionType: 'update', entityType, entityId: id, before: previous, after: next });
  }
  for (const [id, previous] of before) {
    if (id && !after.has(id)) changes.push({ actionType: 'remove', entityType, entityId: id, before: previous });
  }
  return changes;
}

export function diffWarehouseStates(beforeState, afterState) {
  const changes = [];
  for (const [field, entityType] of ENTITY_COLLECTIONS) {
    changes.push(...diffCollection(beforeState?.[field], afterState?.[field], entityType));
  }
  for (const [field, entityType] of ROOT_FIELDS) {
    if (!same(beforeState?.[field], afterState?.[field])) {
      changes.push({
        actionType: 'update',
        entityType,
        entityId: field,
        before: beforeState?.[field],
        after: afterState?.[field],
      });
    }
  }
  return changes;
}

export function writeWarehouseDiff(auditDb, beforeState, afterState, actor = {}) {
  const changes = diffWarehouseStates(beforeState || {}, afterState || {});
  const tx = auditDb.transaction(() => {
    for (const change of changes) {
      const entity = change.after || change.before || {};
      const beforeQuantity = entityQuantity(change.before);
      const afterQuantity = entityQuantity(change.after);
      writeAuditEvent(auditDb, {
        ...actor,
        source: 'warehouse',
        ...change,
        entityName: entity.name || '',
        oneCId: entityOneCId(change.after) || entityOneCId(change.before),
        quantityDelta:
          beforeQuantity !== null || afterQuantity !== null
            ? (afterQuantity || 0) - (beforeQuantity || 0)
            : null,
      });
    }
  });
  tx();
  return changes.length;
}

export function getAuditEvents(auditDb, companyId, { limit = 300, oneCId = '', entityId = '', source = '' } = {}) {
  const clauses = ['company_id = ?'];
  const params = [companyId];
  if (oneCId) {
    clauses.push('onec_id = ?');
    params.push(String(oneCId));
  }
  if (entityId) {
    clauses.push('entity_id = ?');
    params.push(String(entityId));
  }
  if (source) {
    clauses.push('source = ?');
    params.push(String(source));
  }
  params.push(Math.max(1, Math.min(2000, Number(limit) || 300)));
  return auditDb.prepare(`
    SELECT * FROM audit_events
    WHERE ${clauses.join(' AND ')}
    ORDER BY created_at DESC, id DESC
    LIMIT ?
  `).all(...params);
}

export function importLegacyEmployeeActions(auditDb, mainDb) {
  const rows = mainDb.prepare('SELECT * FROM employee_actions ORDER BY id ASC').all();
  const tx = auditDb.transaction(() => {
    for (const row of rows) {
      let details = row.details || '';
      try {
        details = JSON.parse(details);
      } catch {}
      writeAuditEvent(auditDb, {
        companyId: row.company_id,
        userId: row.user_id,
        userLogin: row.user_login,
        source: 'warehouse_legacy',
        actionType: row.action_type,
        entityType: row.target_type,
        entityId: row.target_id,
        entityName: row.target_name,
        oneCId: details && typeof details === 'object' ? details.oneCId || '' : '',
        details,
        sourceRef: `employee_actions:${row.id}`,
        createdAt: row.created_at,
      });
    }
  });
  tx();
  return rows.length;
}
