const round = (value) => Math.round(value * 1000) / 1000;

export function getOperationActor(db, user) {
  const id = Number(user.sub);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Пользователь сессии не определён');
  const row = db.prepare('SELECT id, full_name, login FROM users WHERE id = ? AND company_id = ?').get(id, user.companyId);
  if (!row) throw new Error('Пользователь сессии не найден в компании');
  return { id: row.id, label: row.full_name || row.login };
}

export function initExecutionSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS production_order_operations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    order_id INTEGER NOT NULL REFERENCES production_orders(id) ON DELETE CASCADE,
    position INTEGER NOT NULL, name TEXT NOT NULL, work_center TEXT NOT NULL,
    resource_code TEXT NOT NULL DEFAULT '', planned_minutes REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'in_progress', 'done')),
    actual_minutes REAL, good_quantity REAL, scrap_quantity REAL,
    started_at TEXT, completed_at TEXT,
    started_by INTEGER, completed_by INTEGER,
    started_by_label TEXT NOT NULL DEFAULT '', completed_by_label TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '', UNIQUE(company_id, order_id, position)
  );
  CREATE INDEX IF NOT EXISTS idx_production_operation_status ON production_order_operations(company_id, order_id, status, position);`);
  const columns = db.prepare("PRAGMA table_info('production_orders')").all().map((row) => row.name);
  const fields = { execution_tracked: 'INTEGER NOT NULL DEFAULT 0', finished_sku_item_id: 'TEXT', actual_good_quantity: 'REAL', actual_scrap_quantity: 'REAL' };
  for (const [name, type] of Object.entries(fields)) if (!columns.includes(name)) db.exec(`ALTER TABLE production_orders ADD COLUMN ${name} ${type}`);
  const operationColumns = db.prepare("PRAGMA table_info('production_order_operations')").all().map((row) => row.name);
  for (const column of ['planned_start_date', 'planned_end_date']) {
    if (!operationColumns.includes(column)) db.exec(`ALTER TABLE production_order_operations ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`);
  }
  db.exec(`CREATE TABLE IF NOT EXISTS production_operation_calendar_slots (
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    order_id INTEGER NOT NULL REFERENCES production_orders(id) ON DELETE CASCADE,
    operation_id INTEGER NOT NULL REFERENCES production_order_operations(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    minutes REAL NOT NULL CHECK(minutes > 0),
    PRIMARY KEY(company_id, operation_id, date)
  );
  CREATE INDEX IF NOT EXISTS idx_production_operation_slots_order ON production_operation_calendar_slots(company_id, order_id, date);`);
}

export function snapshotOrderOperations(db, companyId, orderId, product, quantity) {
  const operations = product.routings[0]?.operations || [];
  if (!operations.length) throw new Error('Заполните Routing перед созданием заказа');
  const insert = db.prepare(`INSERT INTO production_order_operations
    (company_id, order_id, position, name, work_center, resource_code, planned_minutes) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  operations.forEach((operation, index) => insert.run(companyId, orderId, index + 1, operation.name, operation.workCenter,
    operation.resourceCode || '', round(operation.setupMinutes + operation.runMinutesPerUnit * quantity + operation.queueMinutes)));
  db.prepare('UPDATE production_orders SET execution_tracked = 1, finished_sku_item_id = ? WHERE company_id = ? AND id = ?')
    .run(product.skuItemId || '', companyId, orderId);
}

function serializeOperation(row) {
  return { id: row.id, orderId: row.order_id, position: row.position, name: row.name, workCenter: row.work_center, resourceCode: row.resource_code,
    plannedMinutes: row.planned_minutes, plannedStartDate: row.planned_start_date || '', plannedEndDate: row.planned_end_date || '',
    actualMinutes: row.actual_minutes, status: row.status,
    goodQuantity: row.good_quantity, scrapQuantity: row.scrap_quantity, startedAt: row.started_at || '', completedAt: row.completed_at || '',
    startedBy: row.started_by, completedBy: row.completed_by, startedByLabel: row.started_by_label, completedByLabel: row.completed_by_label, notes: row.notes };
}

export function listOrderOperations(db, companyId, orderId) {
  return listOperationsForOrders(db, companyId, [orderId]);
}

export function listOperationsForOrders(db, companyId, ids) {
  if (!ids.length) return [];
  return db.prepare(`SELECT * FROM production_order_operations WHERE company_id = ? AND order_id IN (${ids.map(() => '?').join(',')}) ORDER BY order_id, position`)
    .all(companyId, ...ids).map(serializeOperation);
}

function quantityValue(value, name) {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) throw new Error(`Укажите ${name}`);
  if (!['number', 'string'].includes(typeof value)) throw new Error(`Некорректное значение: ${name}`);
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 1000000000) throw new Error(`Некорректное значение: ${name}`);
  return round(number);
}

export function updateOrderOperation(db, companyId, orderId, operationId, payload = {}, actor = {}) {
  if (!['in_progress', 'done'].includes(payload.status)) throw new Error('Недопустимый статус операции');
  return db.transaction(() => {
    const order = db.prepare('SELECT * FROM production_orders WHERE company_id = ? AND id = ?').get(companyId, orderId);
    const operation = db.prepare('SELECT * FROM production_order_operations WHERE company_id = ? AND order_id = ? AND id = ?').get(companyId, orderId, operationId);
    if (!order || !operation) return null;
    if (!order.execution_tracked) throw new Error('Этот заказ создан без учёта операций');
    const final = !db.prepare('SELECT id FROM production_order_operations WHERE company_id = ? AND order_id = ? AND position > ?').get(companyId, orderId, operation.position);
    const notes = String(payload.notes || '').trim().slice(0, 2000);
    let actualMinutes = null;
    let goodQuantity = null;
    let scrapQuantity = null;
    if (payload.status === 'done') {
      actualMinutes = quantityValue(payload.actualMinutes, 'фактическое время');
      if (final) {
        goodQuantity = quantityValue(payload.goodQuantity, 'годный выпуск');
        scrapQuantity = quantityValue(payload.scrapQuantity, 'брак');
        if (round(goodQuantity + scrapQuantity) !== round(order.quantity)) throw new Error('Годный выпуск и брак в сумме должны равняться количеству партии');
      }
    }
    if (operation.status === 'done') {
      if (payload.status === 'done' && actualMinutes === operation.actual_minutes && goodQuantity === operation.good_quantity &&
          scrapQuantity === operation.scrap_quantity && notes === operation.notes) return serializeOperation(operation);
      throw new Error('Операция уже завершена — менять факт нельзя');
    }
    if (order.status !== 'in_progress') throw new Error('Операции доступны только у заказа «В работе»');
    if (db.prepare("SELECT id FROM production_order_operations WHERE company_id = ? AND order_id = ? AND position < ? AND status != 'done'")
      .get(companyId, orderId, operation.position)) throw new Error('Сначала завершите предыдущие операции');
    const timestamp = new Date().toISOString();
    const actorId = Number.isSafeInteger(actor.id) ? actor.id : null;
    const actorLabel = String(actor.label || 'Пользователь').slice(0, 200);
    if (payload.status === 'in_progress') {
      if (operation.status === 'in_progress') return serializeOperation(operation);
      db.prepare("UPDATE production_order_operations SET status = 'in_progress', started_at = ?, started_by = ?, started_by_label = ? WHERE id = ? AND company_id = ?")
        .run(timestamp, actorId, actorLabel, operationId, companyId);
    } else {
      if (operation.status !== 'in_progress') throw new Error('Сначала начните операцию');
      db.prepare(`UPDATE production_order_operations SET status = 'done', actual_minutes = ?, good_quantity = ?, scrap_quantity = ?,
        completed_at = ?, completed_by = ?, completed_by_label = ?, notes = ? WHERE id = ? AND company_id = ?`)
        .run(actualMinutes, goodQuantity, scrapQuantity, timestamp, actorId, actorLabel, notes, operationId, companyId);
      if (final) db.prepare('UPDATE production_orders SET actual_good_quantity = ?, actual_scrap_quantity = ?, updated_at = ? WHERE company_id = ? AND id = ?')
        .run(goodQuantity, scrapQuantity, timestamp, companyId, orderId);
    }
    return serializeOperation(db.prepare('SELECT * FROM production_order_operations WHERE company_id = ? AND id = ?').get(companyId, operationId));
  }).immediate();
}

export function validateOrderExecution(db, companyId, order) {
  if (!order.execution_tracked) return;
  const operations = listOrderOperations(db, companyId, order.id);
  if (!operations.length || operations.some((row) => row.status !== 'done')) throw new Error('Сначала завершите все операции заказа');
  if (order.actual_good_quantity == null || order.actual_scrap_quantity == null || round(order.actual_good_quantity + order.actual_scrap_quantity) !== round(order.quantity)) {
    throw new Error('Зафиксируйте годный выпуск и брак партии');
  }
}

export function validateOrderCancellation(db, companyId, order) {
  if (order.execution_tracked && db.prepare("SELECT id FROM production_order_operations WHERE company_id = ? AND order_id = ? AND status != 'pending'").get(companyId, order.id)) {
    throw new Error('Операции уже начаты — обычная отмена недоступна. Нужен учёт фактического выпуска и материалов');
  }
}
