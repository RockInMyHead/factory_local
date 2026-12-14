import { initCapacitySchema, planCapacity, planningWindow, reserveOrderCapacity } from './productionCapacity.js';
import { initExecutionSchema, snapshotOrderOperations, listOperationsForOrders, validateOrderExecution, validateOrderCancellation } from './productionExecution.js';
import { backfillLegacyProductionPermissions } from './productionPermissions.js';
import { randomUUID } from 'node:crypto';
import { initProductionAuditSchema } from './productionAudit.js';
import { initCustomerOrderSchema } from './customerOrders.js';
import { initFulfillmentDecisionSchema, decorateFulfillmentPlan, recordFulfillmentDecision, validateFulfillmentDecision } from './fulfillmentDecision.js';
import { initSupplySchema, getSupplyState, shippedQuantity,producedQuantity } from './productionSupply.js';
import {initDemandSourceSchema} from './productionDemandSources.js';
import {initOutputSchema,finalizeTrackedOutput,syncOutputDemand} from './productionOutput.js';
import {initGroupSchema,assertNoDemandOrder,syncGroupOutput,listGroupAllocations} from './productionGroups.js';

function nowIso() {
  return new Date().toISOString();
}

function asText(value, fallback = '') {
  const text = String(value ?? '').trim();
  return text || fallback;
}

function asNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function asPositiveNumber(value, fallback = 0) {
  return Math.max(0, asNumber(value, fallback));
}

function asInt(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : fallback;
}

function parseArray(value) {
  return Array.isArray(value) ? value : [];
}

export function initProductionSchema(db) {
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS production_products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      sku_item_id TEXT,
      name TEXT NOT NULL,
      article TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      uom TEXT NOT NULL DEFAULT 'шт',
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'active', 'archived')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_production_products_company ON production_products(company_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_production_products_sku ON production_products(company_id, sku_item_id);

    CREATE TABLE IF NOT EXISTS production_bom_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES production_products(id) ON DELETE CASCADE,
      material_item_id TEXT,
      material_name TEXT NOT NULL,
      quantity_per_unit REAL NOT NULL DEFAULT 0,
      uom TEXT NOT NULL DEFAULT 'шт',
      scrap_percent REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_production_bom_product ON production_bom_items(company_id, product_id);

    CREATE TABLE IF NOT EXISTS production_routings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES production_products(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT 'Основной маршрут',
      is_primary INTEGER NOT NULL DEFAULT 1,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_production_routings_product ON production_routings(company_id, product_id);

    CREATE TABLE IF NOT EXISTS production_routing_operations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      routing_id INTEGER NOT NULL REFERENCES production_routings(id) ON DELETE CASCADE,
      sequence_no INTEGER NOT NULL DEFAULT 10,
      name TEXT NOT NULL,
      work_center TEXT NOT NULL DEFAULT '',
      resource_code TEXT NOT NULL DEFAULT '',
      setup_minutes REAL NOT NULL DEFAULT 0,
      run_minutes_per_unit REAL NOT NULL DEFAULT 0,
      queue_minutes REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_production_operations_routing ON production_routing_operations(company_id, routing_id, sequence_no);

    CREATE TABLE IF NOT EXISTS production_demands (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      product_id INTEGER REFERENCES production_products(id) ON DELETE SET NULL,
      source_type TEXT NOT NULL DEFAULT 'manual' CHECK(source_type IN ('manual', 'ocr_order', 'forecast', 'stock_replenishment')),
      source_ref TEXT NOT NULL DEFAULT '',
      customer_name TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      quantity REAL NOT NULL DEFAULT 0,
      uom TEXT NOT NULL DEFAULT 'шт',
      due_date TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('low', 'normal', 'high', 'urgent')),
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'confirmed', 'planned', 'done', 'cancelled')),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_production_demands_company ON production_demands(company_id, due_date, status, id DESC);
    CREATE INDEX IF NOT EXISTS idx_production_demands_product ON production_demands(company_id, product_id);

    CREATE TABLE IF NOT EXISTS production_mrp_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      demand_id INTEGER NOT NULL REFERENCES production_demands(id) ON DELETE CASCADE,
      product_id INTEGER REFERENCES production_products(id) ON DELETE SET NULL,
      demand_quantity REAL NOT NULL DEFAULT 0,
      shortage_quantity REAL NOT NULL DEFAULT 0,
      due_date TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'ready', 'blocked')),
      recommendation TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_production_mrp_runs_demand ON production_mrp_runs(company_id, demand_id, id DESC);

    CREATE TABLE IF NOT EXISTS production_mrp_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      mrp_run_id INTEGER NOT NULL REFERENCES production_mrp_runs(id) ON DELETE CASCADE,
      demand_id INTEGER NOT NULL REFERENCES production_demands(id) ON DELETE CASCADE,
      product_id INTEGER REFERENCES production_products(id) ON DELETE SET NULL,
      material_item_id TEXT,
      material_name TEXT NOT NULL,
      required_quantity REAL NOT NULL DEFAULT 0,
      available_quantity REAL NOT NULL DEFAULT 0,
      shortage_quantity REAL NOT NULL DEFAULT 0,
      purchase_quantity REAL NOT NULL DEFAULT 0,
      uom TEXT NOT NULL DEFAULT 'шт',
      needed_by TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL DEFAULT 'consume' CHECK(action IN ('consume', 'purchase')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_production_mrp_items_run ON production_mrp_items(company_id, mrp_run_id);

    CREATE TABLE IF NOT EXISTS production_crp_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      demand_id INTEGER NOT NULL REFERENCES production_demands(id) ON DELETE CASCADE,
      product_id INTEGER REFERENCES production_products(id) ON DELETE SET NULL,
      production_quantity REAL NOT NULL DEFAULT 0,
      due_date TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'ready', 'overloaded')),
      recommendation TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_production_crp_runs_demand ON production_crp_runs(company_id, demand_id, id DESC);

    CREATE TABLE IF NOT EXISTS production_crp_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      crp_run_id INTEGER NOT NULL REFERENCES production_crp_runs(id) ON DELETE CASCADE,
      demand_id INTEGER NOT NULL REFERENCES production_demands(id) ON DELETE CASCADE,
      product_id INTEGER REFERENCES production_products(id) ON DELETE SET NULL,
      work_center TEXT NOT NULL,
      operations_count INTEGER NOT NULL DEFAULT 0,
      setup_minutes REAL NOT NULL DEFAULT 0,
      run_minutes REAL NOT NULL DEFAULT 0,
      queue_minutes REAL NOT NULL DEFAULT 0,
      total_minutes REAL NOT NULL DEFAULT 0,
      available_minutes REAL NOT NULL DEFAULT 480,
      overload_minutes REAL NOT NULL DEFAULT 0,
      load_percent REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_production_crp_items_run ON production_crp_items(company_id, crp_run_id);

    CREATE TABLE IF NOT EXISTS production_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      demand_id INTEGER REFERENCES production_demands(id) ON DELETE SET NULL,
      product_id INTEGER REFERENCES production_products(id) ON DELETE SET NULL,
      mrp_run_id INTEGER REFERENCES production_mrp_runs(id) ON DELETE SET NULL,
      crp_run_id INTEGER REFERENCES production_crp_runs(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      quantity REAL NOT NULL DEFAULT 0,
      uom TEXT NOT NULL DEFAULT 'шт',
      due_date TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned', 'released', 'in_progress', 'done', 'cancelled')),
      notes TEXT NOT NULL DEFAULT '',
      wms_applied_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_production_orders_company ON production_orders(company_id, status, due_date, id DESC);
    CREATE INDEX IF NOT EXISTS idx_production_orders_demand ON production_orders(company_id, demand_id, id DESC);

    CREATE TABLE IF NOT EXISTS production_order_materials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      order_id INTEGER NOT NULL REFERENCES production_orders(id) ON DELETE CASCADE,
      demand_id INTEGER REFERENCES production_demands(id) ON DELETE SET NULL,
      product_id INTEGER REFERENCES production_products(id) ON DELETE SET NULL,
      material_item_id TEXT,
      material_name TEXT NOT NULL,
      required_quantity REAL NOT NULL DEFAULT 0,
      available_quantity REAL NOT NULL DEFAULT 0,
      shortage_quantity REAL NOT NULL DEFAULT 0,
      purchase_quantity REAL NOT NULL DEFAULT 0,
      reserved_quantity REAL NOT NULL DEFAULT 0,
      consumed_quantity REAL NOT NULL DEFAULT 0,
      uom TEXT NOT NULL DEFAULT 'шт',
      action TEXT NOT NULL DEFAULT 'consume' CHECK(action IN ('consume', 'purchase')),
      status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned', 'reserved', 'consumed', 'shortage')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_production_order_materials_order ON production_order_materials(company_id, order_id, id ASC);
    CREATE INDEX IF NOT EXISTS idx_production_material_reservations ON production_order_materials(company_id, material_item_id, order_id);
  `);

  const orderCols = db.prepare("PRAGMA table_info('production_orders')").all().map((row) => row.name);
  if (!orderCols.includes('wms_applied_at')) {
    db.exec('ALTER TABLE production_orders ADD COLUMN wms_applied_at TEXT');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS production_expected_receipts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      demand_id INTEGER NOT NULL,
      material_item_id TEXT NOT NULL,
      material_name TEXT NOT NULL,
      quantity REAL NOT NULL CHECK(quantity > 0),
      uom TEXT NOT NULL,
      expected_date TEXT NOT NULL,
      supplier TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'expected' CHECK(status IN ('expected', 'received', 'cancelled')),
      received_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(demand_id) REFERENCES production_demands(id) ON DELETE RESTRICT
    );
    CREATE INDEX IF NOT EXISTS idx_production_receipts_demand ON production_expected_receipts(company_id, demand_id, status, material_item_id, expected_date);
  `);
  const mrpItemCols = db.prepare("PRAGMA table_info('production_mrp_items')").all().map((row) => row.name);
  for (const column of ['expected_quantity', 'projected_shortage_quantity']) {
    if (!mrpItemCols.includes(column)) {
      db.exec(`ALTER TABLE production_mrp_items ADD COLUMN ${column} REAL NOT NULL DEFAULT 0`);
      if (column === 'projected_shortage_quantity') db.exec('UPDATE production_mrp_items SET projected_shortage_quantity = shortage_quantity');
    }
  }
  initCapacitySchema(db);
  initExecutionSchema(db);
  const bomColumns = db.prepare("PRAGMA table_info('production_bom_items')").all().map((row) => row.name);
  if (!bomColumns.includes('component_product_id')) {
    db.exec('ALTER TABLE production_bom_items ADD COLUMN component_product_id INTEGER REFERENCES production_products(id) ON DELETE RESTRICT');
  }
  const demandColumns = db.prepare("PRAGMA table_info('production_demands')").all().map((row) => row.name);
  if(!demandColumns.includes('planning_start_date'))db.exec("ALTER TABLE production_demands ADD COLUMN planning_start_date TEXT NOT NULL DEFAULT ''");
  if(!db.pragma('table_info(production_mrp_runs)').some(row=>row.name==='material_need_date'))db.exec("ALTER TABLE production_mrp_runs ADD COLUMN material_need_date TEXT NOT NULL DEFAULT ''");
  if (!demandColumns.includes('parent_demand_id')) {
    db.exec('ALTER TABLE production_demands ADD COLUMN parent_demand_id INTEGER REFERENCES production_demands(id) ON DELETE SET NULL');
  }
  if (!demandColumns.includes('source_bom_item_id')) {
    db.exec('ALTER TABLE production_demands ADD COLUMN source_bom_item_id INTEGER');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_production_demands_parent ON production_demands(company_id, parent_demand_id, source_bom_item_id)');
  db.exec(`CREATE TABLE IF NOT EXISTS production_purchase_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    demand_id INTEGER NOT NULL REFERENCES production_demands(id) ON DELETE RESTRICT,
    mrp_run_id INTEGER NOT NULL REFERENCES production_mrp_runs(id) ON DELETE RESTRICT,
    supplier_name TEXT NOT NULL,
    expected_on TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'ordered', 'received', 'cancelled')),
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_production_purchase_active ON production_purchase_orders(company_id, mrp_run_id)
    WHERE status != 'cancelled';
  CREATE TABLE IF NOT EXISTS production_purchase_order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    purchase_order_id INTEGER NOT NULL REFERENCES production_purchase_orders(id) ON DELETE RESTRICT,
    material_item_id TEXT NOT NULL,
    material_name TEXT NOT NULL,
    quantity REAL NOT NULL CHECK(quantity > 0),
    uom TEXT NOT NULL DEFAULT 'шт',
    expected_receipt_id INTEGER REFERENCES production_expected_receipts(id) ON DELETE RESTRICT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_production_purchase_items_order ON production_purchase_order_items(company_id, purchase_order_id);`);
  const materialColumns = db.prepare("PRAGMA table_info('production_order_materials')").all().map((row) => row.name);
  for (const column of ['issued_quantity', 'returned_quantity']) {
    if (!materialColumns.includes(column)) db.exec(`ALTER TABLE production_order_materials ADD COLUMN ${column} REAL NOT NULL DEFAULT 0`);
  }
  db.exec(`CREATE TABLE IF NOT EXISTS production_stock_movements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL,
    item_name TEXT NOT NULL,
    quantity_delta REAL NOT NULL,
    movement_type TEXT NOT NULL CHECK(movement_type IN ('material_issue', 'material_return', 'finished_receipt', 'purchase_receipt')),
    reference_type TEXT NOT NULL,
    reference_id INTEGER NOT NULL,
    quantity_before REAL NOT NULL,
    quantity_after REAL NOT NULL,
    actor_id INTEGER,
    actor_label TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_production_movements_company ON production_stock_movements(company_id, id DESC);`);
  backfillLegacyProductionPermissions(db);
  initProductionAuditSchema(db);
  db.exec(`CREATE TABLE IF NOT EXISTS production_finished_reservations (
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    demand_id INTEGER NOT NULL REFERENCES production_demands(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES production_products(id), item_id TEXT NOT NULL,
    quantity REAL NOT NULL CHECK(quantity >= 0), actor_id INTEGER, actor_label TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL, PRIMARY KEY(company_id, demand_id)
  ); CREATE INDEX IF NOT EXISTS idx_finished_reservation_item ON production_finished_reservations(company_id, item_id);`);
  initCustomerOrderSchema(db);
  initFulfillmentDecisionSchema(db);
  initSupplySchema(db);
  initDemandSourceSchema(db);
  initOutputSchema(db);
  initGroupSchema(db);
  db.exec(`CREATE TABLE IF NOT EXISTS production_mechanics_migrations(key TEXT PRIMARY KEY,applied_at TEXT NOT NULL)`);
  db.transaction(()=>{
    if(db.prepare('SELECT 1 FROM production_mechanics_migrations WHERE key=?').get('internal_component_reservations_v1'))return;
    db.prepare(`UPDATE production_finished_reservations AS r SET quantity=0,updated_at=? WHERE quantity>0 AND EXISTS(
      SELECT 1 FROM production_demands d WHERE d.company_id=r.company_id AND d.id=r.demand_id AND d.parent_demand_id IS NOT NULL)`)
      .run(nowIso());
    db.prepare('INSERT INTO production_mechanics_migrations VALUES(?,?)').run('internal_component_reservations_v1',nowIso());
  }).immediate();
}

export function shouldReserveDemandOutput(demand){
  return demand.sourceType!=='stock_replenishment'&&!demand.parentDemandId;
}

export function getFinishedReservation(db, companyId, demandId) {
  const row = db.prepare('SELECT * FROM production_finished_reservations WHERE company_id = ? AND demand_id = ?').get(companyId, demandId);
  return row ? { itemId: row.item_id, quantity: row.quantity, actorLabel: row.actor_label, updatedAt: row.updated_at } : null;
}

export function reserveDemandFinishedStock(db, companyId, demandId, quantity, actor = {}) {
  if (!['number', 'string'].includes(typeof quantity) || String(quantity).trim() === '' || !Number.isFinite(Number(quantity)) || Number(quantity) < 0) {
    throw new Error('Укажите неотрицательное количество резерва');
  }
  const requested = roundQuantity(quantity);
  return db.transaction(() => {
    const demand = getProductionDemand(db, companyId, demandId);
    if (!demand) return null;
    if(requested>0&&!shouldReserveDemandOutput(demand))throw new Error('Пополнение и внутренние полуфабрикаты должны быть доступны складу и родительскому производству — готовый резерв под них не создаётся');
    const current = getFinishedReservation(db, companyId, demandId);
    if (requested !== (current?.quantity || 0)) validateNoActiveDemandOrder(db, companyId, demandId);
    if (requested === 0) {
      db.prepare('UPDATE production_finished_reservations SET quantity = 0, actor_id = ?, actor_label = ?, updated_at = ? WHERE company_id = ? AND demand_id = ?')
        .run(actor.id || null, asText(actor.label), nowIso(), companyId, demandId);
      return getFinishedReservation(db, companyId, demandId);
    }
    validateDemandPlanningStatus(demand);
    if (requested > Math.max(0,demand.quantity-shippedQuantity(db,companyId,demandId))) throw new Error('Резерв не может превышать неотгруженное количество потребности');
    const product = getProductionProduct(db, companyId, demand.productId);
    if (!product?.skuItemId) throw new Error('Для резерва привяжите складской SKU готового изделия');
    const available = getStockQuantity(db, companyId, { itemId: product.skuItemId, excludeDemandId: demandId });
    if (requested - available > 1e-9) throw new Error(`Недостаточно готовой продукции: свободно ${available}, требуется ${requested}`);
    writeFinishedReservation(db, companyId, demandId, product, requested, actor);
    return getFinishedReservation(db, companyId, demandId);
  }).immediate();
}

function writeFinishedReservation(db, companyId, demandId, product, requested, actor) {
    db.prepare(`INSERT INTO production_finished_reservations (company_id, demand_id, product_id, item_id, quantity, actor_id, actor_label, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(company_id, demand_id) DO UPDATE SET
      product_id = excluded.product_id, item_id = excluded.item_id, quantity = excluded.quantity,
      actor_id = excluded.actor_id, actor_label = excluded.actor_label, updated_at = excluded.updated_at`)
      .run(companyId, demandId, product.id, product.skuItemId, requested, actor.id || null, asText(actor.label), nowIso());
}

function recordProductionMovement(db, companyId, itemId, itemName, delta, type, referenceType, referenceId, actor = {}) {
  const after = db.prepare('SELECT * FROM items WHERE company_id = ? AND id = ?').get(companyId, itemId);
  if (!after) throw new Error(`Складской SKU «${itemName}» не найден`);
  const afterQuantity = Number(after.quantity || 0);
  db.prepare(`INSERT INTO production_stock_movements
    (company_id, item_id, item_name, quantity_delta, movement_type, reference_type, reference_id,
     quantity_before, quantity_after, actor_id, actor_label, created_at, audit_event_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(companyId, itemId, after.name || itemName, delta, type,
    referenceType, referenceId, afterQuantity - delta, afterQuantity,
    Number.isSafeInteger(Number(actor.id)) ? Number(actor.id) : null, asText(actor.label), nowIso(), randomUUID());
}

export function listProductionStockMovements(db, companyId, limit = 100) {
  const rows = db.prepare('SELECT * FROM production_stock_movements WHERE company_id = ? ORDER BY id DESC LIMIT ?')
    .all(companyId, Math.min(500, Math.max(1, asInt(limit, 100))));
  return rows.map((row) => ({ id: row.id, itemId: row.item_id, itemName: row.item_name,
    quantityDelta: row.quantity_delta, movementType: ['customer_shipment','customer_return'].includes(row.reference_type)?row.reference_type:row.movement_type, referenceType: row.reference_type,
    referenceId: row.reference_id, quantityBefore: row.quantity_before, quantityAfter: row.quantity_after,
    actorId: row.actor_id, actorLabel: row.actor_label, createdAt: row.created_at, auditDeliveredAt: row.audit_delivered_at || '' }));
}

export function issueProductionOrderMaterials(db, companyId, orderId, payload = {}, actor = {}) {
  return db.transaction(() => {
    const order = db.prepare('SELECT * FROM production_orders WHERE company_id = ? AND id = ?').get(companyId, orderId);
    if (!order) return null;
    if (!['released', 'in_progress'].includes(order.status)) throw new Error('Выдача доступна только у выпущенного заказа');
    const materials = db.prepare('SELECT * FROM production_order_materials WHERE company_id = ? AND order_id = ?').all(companyId, orderId);
    const ledger=Boolean(order.execution_tracked&&order.finished_sku_item_id);
    const requested = Array.isArray(payload.items) ? payload.items : materials.map((row) => ({ materialId: row.id, quantity: row.required_quantity - row.issued_quantity+(ledger?row.returned_quantity:0) }));
    if (!requested.length || new Set(requested.map((item) => Number(item.materialId))).size !== requested.length) throw new Error('Укажите неповторяющиеся позиции выдачи');
    for (const item of requested) {
      const material = materials.find((row) => row.id === Number(item.materialId));
      const quantity = Number(item.quantity);
      if (!material || !Number.isFinite(quantity) || quantity <= 0 || quantity > material.required_quantity - material.issued_quantity+(ledger?material.returned_quantity:0) + 0.0001) {
        throw new Error('Количество выдачи превышает остаток по позиции');
      }
      if (!asText(material.material_item_id)) throw new Error('Для выдачи нужен складской SKU');
      if (getStockQuantity(db, companyId, { itemId: material.material_item_id, excludeOrderId: orderId }) + 0.0001 < quantity) {
        throw new Error(`Недостаточно свободного материала «${material.material_name}»`);
      }
      const changed = db.prepare('UPDATE items SET quantity = quantity - ? WHERE company_id = ? AND id = ? AND quantity >= ?')
        .run(quantity, companyId, material.material_item_id, quantity);
      if (changed.changes !== 1) throw new Error('Складской остаток изменился — повторите выдачу');
      db.prepare(`UPDATE production_order_materials SET issued_quantity = issued_quantity + ?,
        reserved_quantity = MAX(0, required_quantity - issued_quantity - ? + CASE WHEN ? THEN returned_quantity ELSE 0 END), updated_at = ? WHERE company_id = ? AND id = ?`)
        .run(quantity, quantity, ledger?1:0, nowIso(), companyId, material.id);
      recordProductionMovement(db, companyId, material.material_item_id, material.material_name,
        -quantity, 'material_issue', 'production_order_material', material.id, actor);
    }
    return getProductionOrder(db, companyId, orderId);
  }).immediate();
}

export function returnProductionOrderMaterials(db, companyId, orderId, payload = {}, actor = {}) {
  return db.transaction(() => {
    const order = db.prepare('SELECT * FROM production_orders WHERE company_id = ? AND id = ?').get(companyId, orderId);
    if (!order) return null;
    if (!['released', 'in_progress'].includes(order.status)) throw new Error('Возврат доступен только до закрытия заказа');
    const requested = payload.items;
    if (!Array.isArray(requested) || !requested.length || new Set(requested.map((item) => Number(item.materialId))).size !== requested.length) {
      throw new Error('Укажите неповторяющиеся позиции возврата');
    }
    for (const item of requested) {
      const material = db.prepare('SELECT * FROM production_order_materials WHERE company_id = ? AND order_id = ? AND id = ?')
        .get(companyId, orderId, Number(item.materialId));
      const quantity = Number(item.quantity);
      if (!material || !Number.isFinite(quantity) || quantity <= 0 || quantity > material.issued_quantity - material.returned_quantity - material.posted_consumed_quantity + 0.0001) {
        throw new Error('Количество возврата превышает выданное по позиции');
      }
      const changed = db.prepare('UPDATE items SET quantity = quantity + ? WHERE company_id = ? AND id = ?')
        .run(quantity, companyId, material.material_item_id);
      if (changed.changes !== 1) throw new Error('Складской SKU материала не найден');
      db.prepare(`UPDATE production_order_materials SET returned_quantity = returned_quantity + ?,
        consumed_quantity = CASE WHEN ? THEN posted_consumed_quantity ELSE MAX(0, consumed_quantity - ?) END,
        reserved_quantity=CASE WHEN ? THEN MAX(0,required_quantity-(issued_quantity-returned_quantity-?)) ELSE reserved_quantity END,
        updated_at = ? WHERE company_id = ? AND id = ?`)
        .run(quantity,order.execution_tracked&&order.finished_sku_item_id?1:0,quantity,order.execution_tracked&&order.finished_sku_item_id?1:0,quantity,nowIso(),companyId,material.id);
      recordProductionMovement(db, companyId, material.material_item_id, material.material_name,
        quantity, 'material_return', 'production_order_material', material.id, actor);
    }
    return getProductionOrder(db, companyId, orderId);
  }).immediate();
}

function purchaseOrderById(db, companyId, orderId) {
  const row = db.prepare('SELECT * FROM production_purchase_orders WHERE company_id = ? AND id = ?').get(companyId, orderId);
  if (!row) return null;
  const items = db.prepare('SELECT * FROM production_purchase_order_items WHERE company_id = ? AND purchase_order_id = ? ORDER BY id').all(companyId, orderId);
  return { id: row.id, demandId: row.demand_id, mrpRunId: row.mrp_run_id, supplierName: row.supplier_name,
    expectedOn: row.expected_on, status: row.status, notes: row.notes, createdAt: row.created_at,
    items: items.map((item) => ({ id: item.id, materialItemId: item.material_item_id, materialName: item.material_name,
      quantity: item.quantity, uom: item.uom, expectedReceiptId: item.expected_receipt_id })) };
}

export function listMaterialPurchaseOrders(db, companyId) {
  const ids = db.prepare('SELECT id FROM production_purchase_orders WHERE company_id = ? ORDER BY id DESC LIMIT 100').all(companyId);
  return ids.map((row) => purchaseOrderById(db, companyId, row.id));
}

export function createMaterialPurchaseOrderFromMrp(db, companyId, mrpRunId, payload = {}) {
  const run = db.prepare('SELECT * FROM production_mrp_runs WHERE company_id = ? AND id = ?').get(companyId, mrpRunId);
  if (!run) return null;
  const supplierName = asText(payload.supplierName);
  if (!supplierName) throw new Error('Укажите поставщика');
  const expectedOn = asText(payload.expectedOn);
  const parsed = new Date(`${expectedOn}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expectedOn) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== expectedOn) {
    throw new Error('Укажите корректную дату поставки');
  }
  if ((run.material_need_date||run.due_date) && expectedOn > (run.material_need_date||run.due_date)) throw new Error('Дата поставки позже даты потребления материала');
  const latest = db.prepare('SELECT MAX(id) AS id FROM production_mrp_runs WHERE company_id = ? AND demand_id = ?').get(companyId, run.demand_id);
  if (latest.id !== run.id) throw new Error('MRP устарел — пересчитайте потребность');
  const materials = db.prepare(`SELECT * FROM production_mrp_items WHERE company_id = ? AND mrp_run_id = ?
    AND projected_shortage_quantity > 0 ORDER BY id`).all(companyId, run.id);
  if (!materials.length) throw new Error('В MRP нет дефицита для закупки');
  if (materials.some((item) => !asText(item.material_item_id))) throw new Error('Для закупаемого материала нужен складской SKU');
  const freshPlan = planDemandFulfillment(db, companyId, run.demand_id);
  const signature = (rows) => JSON.stringify(rows.map((row) => [row.materialItemId || row.material_item_id,
    roundQuantity(row.projectedShortageQuantity ?? row.projected_shortage_quantity)]).filter((row) => row[1] > 0).sort());
  if (!freshPlan || (run.material_need_date||run.due_date||'')!==freshPlan.materialNeedDate || signature(materials) !== signature(freshPlan.materialRequirements)) {
    throw new Error('Остатки или спецификация изменились — пересчитайте MRP перед закупкой');
  }
  const orderId = db.transaction(() => {
    if (db.prepare("SELECT id FROM production_purchase_orders WHERE company_id = ? AND mrp_run_id = ? AND status != 'cancelled'")
      .get(companyId, run.id)) throw new Error('По этому MRP уже есть действующий заказ поставщику');
    const stamp = nowIso();
    const result = db.prepare(`INSERT INTO production_purchase_orders
      (company_id, demand_id, mrp_run_id, supplier_name, expected_on, notes, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(companyId, run.demand_id, run.id, supplierName, expectedOn, asText(payload.notes), stamp, stamp);
    const insert = db.prepare(`INSERT INTO production_purchase_order_items
      (company_id, purchase_order_id, material_item_id, material_name, quantity, uom, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`);
    for (const material of materials) insert.run(companyId, result.lastInsertRowid, material.material_item_id,
      material.material_name, material.projected_shortage_quantity, material.uom, stamp);
    return Number(result.lastInsertRowid);
  }).immediate();
  return purchaseOrderById(db, companyId, orderId);
}

export function updateMaterialPurchaseOrderStatus(db, companyId, orderId, status, actor = {}) {
  if (!['ordered', 'received', 'cancelled'].includes(status)) throw new Error('Недопустимый статус закупки');
  return db.transaction(() => {
    const order = db.prepare('SELECT * FROM production_purchase_orders WHERE company_id = ? AND id = ?').get(companyId, orderId);
    if (!order) return null;
    if (order.status === status) return purchaseOrderById(db, companyId, orderId);
    if (!(order.status === 'draft' && ['ordered', 'cancelled'].includes(status)) &&
        !(order.status === 'ordered' && ['received', 'cancelled'].includes(status))) throw new Error('Недопустимый переход статуса закупки');
    const items = db.prepare('SELECT * FROM production_purchase_order_items WHERE company_id = ? AND purchase_order_id = ?').all(companyId, orderId);
    if (status === 'ordered') {
      for (const item of items) {
        const receipt = createExpectedReceipt(db, companyId, order.demand_id, { materialItemId: item.material_item_id,
          quantity: item.quantity, expectedDate: order.expected_on, supplier: order.supplier_name });
        db.prepare('UPDATE production_purchase_order_items SET expected_receipt_id = ? WHERE company_id = ? AND id = ?')
          .run(receipt.id, companyId, item.id);
      }
    } else if (status === 'received') {
      for (const item of items) {
        const receipt = db.prepare('SELECT status FROM production_expected_receipts WHERE company_id = ? AND id = ?').get(companyId, item.expected_receipt_id);
        if (!receipt || receipt.status === 'cancelled') throw new Error('Поставка отменена или не найдена');
        if (receipt.status === 'expected') updateExpectedReceiptStatus(db, companyId, item.expected_receipt_id, 'received', actor);
      }
    } else if (order.status === 'ordered') {
      for (const item of items) {
        const receipt = db.prepare('SELECT status FROM production_expected_receipts WHERE company_id = ? AND id = ?').get(companyId, item.expected_receipt_id);
        if (receipt?.status === 'received') throw new Error('Материал уже принят — отменить заказ нельзя');
        if (receipt?.status === 'expected') updateExpectedReceiptStatus(db, companyId, item.expected_receipt_id, 'cancelled');
      }
    }
    db.prepare('UPDATE production_purchase_orders SET status = ?, updated_at = ? WHERE company_id = ? AND id = ?')
      .run(status, nowIso(), companyId, orderId);
    return purchaseOrderById(db, companyId, orderId);
  }).immediate();
}

function serializeExpectedReceipt(row) {
  return {
    id: row.id, demandId: row.demand_id, materialItemId: row.material_item_id,
    materialName: row.material_name, quantity: row.quantity, uom: row.uom,
    expectedDate: row.expected_date, supplier: row.supplier, status: row.status,
    receivedAt: row.received_at || '',
  };
}

export function listExpectedReceipts(db, companyId, demandId) {
  return db.prepare('SELECT * FROM production_expected_receipts WHERE company_id = ? AND demand_id = ? ORDER BY expected_date, id')
    .all(companyId, demandId).map(serializeExpectedReceipt);
}

export function createExpectedReceipt(db, companyId, demandId, payload = {}) {
  const demand = getProductionDemand(db, companyId, demandId);
  if (!demand) throw new Error('Потребность не найдена');
  if (['done', 'cancelled'].includes(demand.status)) throw new Error('Потребность уже закрыта');
  const materialItemId = asText(payload.materialItemId);
  const product = getProductionProduct(db, companyId, demand.productId);
  const material = product?.bomItems.find((item) => item.materialItemId === materialItemId);
  if (!materialItemId || !material) throw new Error('Выберите складской SKU из BOM этой потребности');
  if (product.bomItems.some((item) => item.materialItemId === materialItemId && item.uom !== material.uom)) {
    throw new Error('Для одного SKU в BOM указаны разные единицы — приведите их к одной единице перед поставкой');
  }
  if (!tableExists(db, 'items') || !db.prepare('SELECT id FROM items WHERE company_id = ? AND id = ?').get(companyId, materialItemId)) {
    throw new Error('Материал не найден на складе');
  }
  const quantity = Number(payload.quantity);
  if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('Количество поставки должно быть больше нуля');
  const expectedDate = asText(payload.expectedDate);
  const parsedDate = new Date(`${expectedDate}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expectedDate) || !Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== expectedDate) {
    throw new Error('Укажите корректную дату поставки');
  }
  const timestamp = nowIso();
  const result = db.prepare(`INSERT INTO production_expected_receipts
    (company_id, demand_id, material_item_id, material_name, quantity, uom, expected_date, supplier, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(companyId, demandId, materialItemId, material.materialName, quantity, material.uom, expectedDate, asText(payload.supplier), timestamp, timestamp);
  return listExpectedReceipts(db, companyId, demandId).find((row) => row.id === Number(result.lastInsertRowid));
}

export function updateExpectedReceiptStatus(db, companyId, receiptId, status, actor = {}) {
  if (!['received', 'cancelled'].includes(status)) throw new Error('Недопустимый статус поставки');
  return db.transaction(() => {
    const row = db.prepare('SELECT * FROM production_expected_receipts WHERE company_id = ? AND id = ?').get(companyId, receiptId);
    if (!row) return null;
    if (row.status === status) return serializeExpectedReceipt(row);
    if (row.status !== 'expected') throw new Error('Поставка уже закрыта — менять статус нельзя');
    const timestamp = nowIso();
    if (status === 'received') {
      const result = db.prepare('UPDATE items SET quantity = COALESCE(quantity, 0) + ? WHERE company_id = ? AND id = ?')
        .run(row.quantity, companyId, row.material_item_id);
      if (result.changes !== 1) throw new Error('Материал не найден на складе — приёмка отменена');
      recordProductionMovement(db, companyId, row.material_item_id, row.material_name,
        row.quantity, 'purchase_receipt', 'expected_receipt', receiptId, actor);
    }
    db.prepare('UPDATE production_expected_receipts SET status = ?, received_at = ?, updated_at = ? WHERE company_id = ? AND id = ?')
      .run(status, status === 'received' ? timestamp : null, timestamp, companyId, receiptId);
    return serializeExpectedReceipt(db.prepare('SELECT * FROM production_expected_receipts WHERE company_id = ? AND id = ?').get(companyId, receiptId));
  }).immediate();
}

export function serializeProductionProduct(row, bomItems = [], routings = []) {
  if (!row) return null;
  return {
    id: row.id,
    companyId: row.company_id,
    skuItemId: row.sku_item_id || '',
    name: row.name,
    article: row.article || '',
    description: row.description || '',
    uom: row.uom || 'шт',
    status: row.status || 'draft',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    bomItems: bomItems.map(serializeBomItem),
    routings: routings.map((routing) => ({
      id: routing.id,
      productId: routing.product_id,
      name: routing.name,
      isPrimary: Boolean(routing.is_primary),
      notes: routing.notes || '',
      createdAt: routing.created_at,
      updatedAt: routing.updated_at,
      operations: (routing.operations || []).map(serializeRoutingOperation),
    })),
  };
}

export function serializeBomItem(row) {
  return {
    id: row.id,
    productId: row.product_id,
    componentProductId: row.component_product_id ?? null,
    materialItemId: row.material_item_id || '',
    materialName: row.material_name,
    quantityPerUnit: Number(row.quantity_per_unit || 0),
    uom: row.uom || 'шт',
    scrapPercent: Number(row.scrap_percent || 0),
    notes: row.notes || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function serializeRoutingOperation(row) {
  return {
    id: row.id,
    routingId: row.routing_id,
    sequenceNo: Number(row.sequence_no || 0),
    name: row.name,
    workCenter: row.work_center || '',
    resourceCode: row.resource_code || '',
    setupMinutes: Number(row.setup_minutes || 0),
    runMinutesPerUnit: Number(row.run_minutes_per_unit || 0),
    queueMinutes: Number(row.queue_minutes || 0),
    notes: row.notes || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function serializeProductionDemand(row) {
  return {
    id: row.id,
    companyId: row.company_id,
    productId: row.product_id ?? null,
    parentDemandId:row.parent_demand_id??null,
    productName: row.product_name || '',
    productArticle: row.product_article || '',
    sourceType: row.source_type || 'manual',
    sourceRef: row.source_ref || '',
    customerName: row.customer_name || '',
    title: row.title,
    quantity: Number(row.quantity || 0),
    uom: row.uom || 'шт',
    dueDate: row.due_date || '',
    planningStartDate:row.planning_start_date||'',
    priority: row.priority || 'normal',
    status: row.status || 'draft',
    notes: row.notes || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function serializeMrpRun(row, items = []) {
  if (!row) return null;
  return {
    id: row.id,
    companyId: row.company_id,
    demandId: row.demand_id,
    materialNeedDate:row.material_need_date||row.due_date||'',
    productId: row.product_id ?? null,
    demandTitle: row.demand_title || '',
    productName: row.product_name || '',
    demandQuantity: Number(row.demand_quantity || 0),
    shortageQuantity: Number(row.shortage_quantity || 0),
    dueDate: row.due_date || '',
    status: row.status || 'draft',
    recommendation: row.recommendation || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items: items.map((item) => ({
      id: item.id,
      materialItemId: item.material_item_id || '',
      materialName: item.material_name,
      requiredQuantity: Number(item.required_quantity || 0),
      availableQuantity: Number(item.available_quantity || 0),
      expectedQuantity: Number(item.expected_quantity || 0),
      projectedShortageQuantity: item.projected_shortage_quantity == null ? Number(item.shortage_quantity || 0) : Number(item.projected_shortage_quantity),
      shortageQuantity: Number(item.shortage_quantity || 0),
      purchaseQuantity: Number(item.purchase_quantity || 0),
      uom: item.uom || 'шт',
      neededBy: item.needed_by || '',
      action: item.action || 'consume',
      createdAt: item.created_at,
      updatedAt: item.updated_at,
    })),
  };
}

export function serializeCrpRun(row, items = []) {
  if (!row) return null;
  return {
    id: row.id,
    companyId: row.company_id,
    demandId: row.demand_id,
    productId: row.product_id ?? null,
    demandTitle: row.demand_title || '',
    productName: row.product_name || '',
    productionQuantity: Number(row.production_quantity || 0),
    planningStartDate: row.planning_start_date || '',
    dueDate: row.due_date || '',
    status: row.status || 'draft',
    recommendation: row.recommendation || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items: items.map((item) => ({
      id: item.id,
      workCenter: item.work_center,
      operationsCount: Number(item.operations_count || 0),
      setupMinutes: Number(item.setup_minutes || 0),
      runMinutes: Number(item.run_minutes || 0),
      queueMinutes: Number(item.queue_minutes || 0),
      totalMinutes: Number(item.total_minutes || 0),
      availableMinutes: Number(item.available_minutes || 0),
      grossMinutes: Number(item.gross_minutes || 0),
      reservedMinutes: Number(item.reserved_minutes || 0),
      configured: Boolean(item.configured),
      dailyPlan: JSON.parse(item.daily_plan_json || '[]'),
      resources:JSON.parse(item.resource_plan_json||'[]'),
      overloadMinutes: Number(item.overload_minutes || 0),
      loadPercent: Number(item.load_percent || 0),
    })),
  };
}

export function serializeProductionOrder(row, materials = [], operations = []) {
  if (!row) return null;
  return {
    id: row.id,
    companyId: row.company_id,
    demandId: row.demand_id ?? null,
    productId: row.product_id ?? null,
    mrpRunId: row.mrp_run_id ?? null,
    crpRunId: row.crp_run_id ?? null,
    demandTitle: row.demand_title || '',
    productName: row.product_name || '',
    title: row.title,
    quantity: Number(row.quantity || 0),
    uom: row.uom || 'шт',
    dueDate: row.due_date || '',
    status: row.status || 'planned',
    notes: row.notes || '',
    wmsAppliedAt: row.wms_applied_at || '',
    executionTracked: Boolean(row.execution_tracked),
    finishedSkuItemId: row.finished_sku_item_id || '',
    goodQuantity: row.actual_good_quantity == null ? null : Number(row.actual_good_quantity),
    scrapQuantity: row.actual_scrap_quantity == null ? null : Number(row.actual_scrap_quantity),
    operations,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    materials: materials.map((item) => ({
      id: item.id,
      materialItemId: item.material_item_id || '',
      materialName: item.material_name,
      requiredQuantity: Number(item.required_quantity || 0),
      availableQuantity: Number(item.available_quantity || 0),
      shortageQuantity: Number(item.shortage_quantity || 0),
      purchaseQuantity: Number(item.purchase_quantity || 0),
      reservedQuantity: Number(item.reserved_quantity || 0),
      consumedQuantity: Number(item.consumed_quantity || 0),
      issuedQuantity: Number(item.issued_quantity || 0),
      returnedQuantity: Number(item.returned_quantity || 0),
      uom: item.uom || 'шт',
      action: item.action || 'consume',
      status: item.status || 'planned',
      createdAt: item.created_at,
      updatedAt: item.updated_at,
    })),
  };
}

export function listProductionProducts(db, companyId) {
  const products = db.prepare(`
    SELECT *
    FROM production_products
    WHERE company_id = ?
    ORDER BY updated_at DESC, id DESC
  `).all(companyId);
  return hydrateProductionProducts(db, companyId, products);
}

export function getProductionProduct(db, companyId, productId) {
  const product = db.prepare('SELECT * FROM production_products WHERE company_id = ? AND id = ?').get(companyId, productId);
  return hydrateProductionProducts(db, companyId, product ? [product] : [])[0] || null;
}

export function createProductionProduct(db, companyId, payload = {}) {
  return db.transaction(()=>createProductionProductRecord(db,companyId,payload)).immediate();
}

function createProductionProductRecord(db, companyId, payload) {
  const name = asText(payload.name);
  if (!name) throw new Error('Название изделия обязательно');
  const result = db.prepare(`
    INSERT INTO production_products (company_id, sku_item_id, name, article, description, uom, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    companyId,
    asText(payload.skuItemId) || null,
    name,
    asText(payload.article),
    asText(payload.description),
    asText(payload.uom, 'шт'),
    normalizeProductStatus(payload.status),
    nowIso(),
    nowIso(),
  );
  const productId = Number(result.lastInsertRowid);
  replaceBomItems(db, companyId, productId, parseArray(payload.bomItems));
  replaceRoutings(db, companyId, productId, parseArray(payload.routings));
  return getProductionProduct(db, companyId, productId);
}

export function updateProductionProduct(db, companyId, productId, payload = {}) {
  return db.transaction(()=>updateProductionProductRecord(db,companyId,productId,payload)).immediate();
}

function updateProductionProductRecord(db, companyId, productId, payload) {
  const current = db.prepare('SELECT * FROM production_products WHERE company_id = ? AND id = ?').get(companyId, productId);
  if (!current) return null;
  const next = {
    skuItemId: payload.skuItemId === undefined ? current.sku_item_id : asText(payload.skuItemId) || null,
    name: payload.name === undefined ? current.name : asText(payload.name),
    article: payload.article === undefined ? current.article : asText(payload.article),
    description: payload.description === undefined ? current.description : asText(payload.description),
    uom: payload.uom === undefined ? current.uom : asText(payload.uom, 'шт'),
    status: payload.status === undefined ? current.status : normalizeProductStatus(payload.status),
  };
  if (!next.name) throw new Error('Название изделия обязательно');
  if ((asText(next.skuItemId)!==asText(current.sku_item_id)||next.uom!==current.uom) && db.prepare(`
    SELECT 1 FROM production_demands d WHERE d.company_id=? AND d.product_id=? AND (
      EXISTS(SELECT 1 FROM production_supply_events e WHERE e.company_id=d.company_id AND e.demand_id=d.id) OR
      EXISTS(SELECT 1 FROM production_finished_purchases f WHERE f.company_id=d.company_id AND f.demand_id=d.id AND (f.status='ordered' OR f.received>0))) LIMIT 1`).get(companyId,productId)) {
    throw new Error('SKU и единица изделия закреплены историей обеспечения и отгрузок — создайте новую карточку');
  }
  if (next.uom !== current.uom && db.prepare("SELECT 1 FROM production_customer_order_lines l JOIN production_customer_orders o ON o.id=l.order_id AND o.company_id=l.company_id WHERE l.company_id=? AND l.product_id=? AND o.status='confirmed' LIMIT 1").get(companyId, productId)) {
    throw new Error('Единица изделия закреплена подтверждённым клиентским заказом — создайте новую карточку');
  }
  if ((asText(next.skuItemId) !== asText(current.sku_item_id) || next.uom !== current.uom) &&
      db.prepare('SELECT 1 FROM production_finished_reservations WHERE company_id = ? AND product_id = ? AND quantity > 0').get(companyId, productId)) {
    throw new Error('Сначала освободите резерв готовой продукции перед сменой SKU или единицы измерения');
  }
  db.prepare(`
    UPDATE production_products
    SET sku_item_id = ?, name = ?, article = ?, description = ?, uom = ?, status = ?, updated_at = ?
    WHERE company_id = ? AND id = ?
  `).run(next.skuItemId, next.name, next.article, next.description, next.uom, next.status, nowIso(), companyId, productId);

  if (Array.isArray(payload.bomItems)) replaceBomItems(db, companyId, productId, payload.bomItems);
  if (Array.isArray(payload.routings)) replaceRoutings(db, companyId, productId, payload.routings);
  return getProductionProduct(db, companyId, productId);
}

export function deleteProductionProduct(db, companyId, productId) {
  if (db.prepare("SELECT 1 FROM production_customer_order_lines l JOIN production_customer_orders o ON o.id=l.order_id AND o.company_id=l.company_id WHERE l.company_id=? AND l.product_id=? AND o.status='confirmed' LIMIT 1").get(companyId, productId)) throw new Error('У изделия есть подтверждённый клиентский заказ — используйте архив');
  if (db.prepare('SELECT 1 FROM production_finished_reservations WHERE company_id = ? AND product_id = ? AND quantity > 0').get(companyId, productId)) throw new Error('Сначала освободите резерв готовой продукции');
  if (db.prepare('SELECT id FROM production_orders WHERE company_id = ? AND product_id = ? LIMIT 1').get(companyId, productId)) {
    throw new Error('У изделия есть история производственных заказов — используйте статус «Архив» вместо удаления');
  }
  db.prepare('DELETE FROM production_finished_reservations WHERE company_id = ? AND product_id = ? AND quantity = 0').run(companyId, productId);
  const result = db.prepare('DELETE FROM production_products WHERE company_id = ? AND id = ?').run(companyId, productId);
  return result.changes > 0;
}

export function listProductionDemands(db, companyId, filters = {}) {
  const where = ['d.company_id = ?', 'NOT EXISTS(SELECT 1 FROM production_order_groups g JOIN production_orders o ON o.id=g.order_id AND o.company_id=g.company_id WHERE g.company_id=d.company_id AND o.demand_id=d.id)'];
  const params = [companyId];
  const sourceType = asText(filters.sourceType);
  const sourceRef = asText(filters.sourceRef);
  if (sourceType) {
    where.push('d.source_type = ?');
    params.push(sourceType);
  }
  if (sourceRef) {
    where.push('d.source_ref = ?');
    params.push(sourceRef);
  }
  return db.prepare(`
    SELECT d.*, p.name AS product_name, p.article AS product_article
    FROM production_demands d
    LEFT JOIN production_products p ON p.id = d.product_id AND p.company_id = d.company_id
    WHERE ${where.join(' AND ')}
    ORDER BY
      CASE WHEN d.due_date = '' THEN 1 ELSE 0 END,
      d.due_date ASC,
      d.updated_at DESC,
      d.id DESC
  `).all(...params).map(serializeProductionDemand);
}

export function getProductionDemand(db, companyId, demandId) {
  const row = db.prepare(`
    SELECT d.*, p.name AS product_name, p.article AS product_article
    FROM production_demands d
    LEFT JOIN production_products p ON p.id = d.product_id AND p.company_id = d.company_id
    WHERE d.company_id = ? AND d.id = ?
  `).get(companyId, demandId);
  return row ? serializeProductionDemand(row) : null;
}

export function createProductionDemand(db, companyId, payload = {}) {
  if (payload.sourceType === 'ocr_order' && /^document:\d+$/.test(payload.sourceRef || '') &&
      db.prepare("SELECT 1 FROM production_customer_orders WHERE company_id=? AND source_document_id=? AND status!='cancelled'").get(companyId, Number(payload.sourceRef.split(':')[1]))) {
    throw new Error('Для документа есть клиентский заказ — создавайте потребности через его подтверждение');
  }
  const normalized = normalizeDemandPayload(payload);
  const result = db.prepare(`
    INSERT INTO production_demands (
      company_id, product_id, source_type, source_ref, customer_name, title, quantity, uom, due_date, priority, status, notes, created_at, updated_at,planning_start_date
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,?)
  `).run(
    companyId,
    normalized.productId,
    normalized.sourceType,
    normalized.sourceRef,
    normalized.customerName,
    normalized.title,
    normalized.quantity,
    normalized.uom,
    normalized.dueDate,
    normalized.priority,
    normalized.status,
    normalized.notes,
    nowIso(),
    nowIso(),
    normalized.planningStartDate,
  );
  return getProductionDemand(db, companyId, Number(result.lastInsertRowid));
}

export function updateProductionDemand(db, companyId, demandId, payload = {}) {
  return db.transaction(() => updateProductionDemandRecord(db, companyId, demandId, payload)).immediate();
}

function updateProductionDemandRecord(db, companyId, demandId, payload = {}) {
  const current = db.prepare('SELECT * FROM production_demands WHERE company_id = ? AND id = ?').get(companyId, demandId);
  if (!current) return null;
  if(db.prepare(`SELECT 1 FROM production_order_groups g JOIN production_orders o ON o.company_id=g.company_id AND o.id=g.order_id
    WHERE g.company_id=? AND o.demand_id=?`).get(companyId,demandId))throw new Error('Служебная потребность управляется общей производственной партией');
  const normalized = normalizeDemandPayload({
    productId: payload.productId === undefined ? current.product_id : payload.productId,
    sourceType: payload.sourceType === undefined ? current.source_type : payload.sourceType,
    sourceRef: payload.sourceRef === undefined ? current.source_ref : payload.sourceRef,
    customerName: payload.customerName === undefined ? current.customer_name : payload.customerName,
    title: payload.title === undefined ? current.title : payload.title,
    quantity: payload.quantity === undefined ? current.quantity : payload.quantity,
    uom: payload.uom === undefined ? current.uom : payload.uom,
    dueDate: payload.dueDate === undefined ? current.due_date : payload.dueDate,
    planningStartDate:payload.planningStartDate===undefined?current.planning_start_date:payload.planningStartDate,
    priority: payload.priority === undefined ? current.priority : payload.priority,
    status: payload.status === undefined ? current.status : payload.status,
    notes: payload.notes === undefined ? current.notes : payload.notes,
  });
  const reservation = getFinishedReservation(db, companyId, demandId);
  if((normalized.productId!==current.product_id||normalized.quantity!==current.quantity||normalized.uom!==current.uom||normalized.dueDate!==current.due_date||normalized.planningStartDate!==current.planning_start_date||normalized.status==='cancelled')&&
    db.prepare("SELECT 1 FROM production_demands WHERE company_id=? AND parent_demand_id=? AND status NOT IN ('done','cancelled') LIMIT 1").get(companyId,demandId))throw new Error('Сначала согласуйте связанные потребности полуфабрикатов перед изменением родительской потребности');
  if(current.parent_demand_id&&(normalized.productId!==current.product_id||normalized.quantity!==current.quantity||normalized.uom!==current.uom||normalized.sourceRef!==current.source_ref||normalized.sourceType!==current.source_type))throw new Error('Объём и изделие полуфабриката закреплены родительской потребностью');
  if ((normalized.productId!==current.product_id||normalized.quantity!==current.quantity||normalized.uom!==current.uom) && (
    db.prepare('SELECT 1 FROM production_supply_events WHERE company_id=? AND demand_id=? LIMIT 1').get(companyId,demandId) ||
    db.prepare("SELECT 1 FROM production_finished_purchases WHERE company_id=? AND demand_id=? AND (status='ordered' OR received>0) LIMIT 1").get(companyId,demandId) ||
    db.prepare('SELECT 1 FROM production_order_allocations WHERE company_id=? AND demand_id=? LIMIT 1').get(companyId,demandId))) {
    throw new Error('Изделие, количество и единица закреплены историей обеспечения, выпуска или отгрузок');
  }
  const groupedActive=db.prepare("SELECT 1 FROM production_order_allocations a JOIN production_orders o ON o.company_id=a.company_id AND o.id=a.order_id WHERE a.company_id=? AND a.demand_id=? AND o.status IN ('planned','released','in_progress')").get(companyId,demandId);
  if(groupedActive&&(normalized.productId!==current.product_id||normalized.quantity!==current.quantity||normalized.uom!==current.uom||normalized.dueDate!==current.due_date||normalized.planningStartDate!==current.planning_start_date||normalized.status==='cancelled'))throw new Error('Потребность закреплена активной общей партией — сначала закройте или отмените её');
  if (db.prepare('SELECT 1 FROM production_demand_sources WHERE company_id=? AND demand_id=?').get(companyId,demandId) &&
      (normalized.productId!==current.product_id||normalized.quantity!==current.quantity||normalized.uom!==current.uom||normalized.sourceType!==current.source_type||normalized.sourceRef!==current.source_ref)) throw new Error('Объём и изделие потребности закреплены подтверждённым источником спроса');
  if(normalized.status==='cancelled'&&shippedQuantity(db,companyId,demandId)>0)throw new Error('Сначала оформите возврат отгрузок потребности');
  if(normalized.status==='cancelled'&&db.prepare("SELECT 1 FROM production_orders WHERE company_id=? AND demand_id=? AND status IN ('planned','released','in_progress') LIMIT 1").get(companyId,demandId))throw new Error('Сначала завершите или отмените активный производственный заказ перед отменой потребности');
  if(normalized.status==='cancelled'&&db.prepare("SELECT 1 FROM production_finished_purchases WHERE company_id=? AND demand_id=? AND status='ordered' AND received<quantity").get(companyId,demandId))throw new Error('Сначала закройте ожидаемые закупки готовой продукции');
  if ((normalized.productId !== current.product_id || normalized.quantity !== current.quantity || normalized.uom !== current.uom || normalized.sourceType !== current.source_type || normalized.sourceRef !== current.source_ref || normalized.customerName !== current.customer_name) &&
      db.prepare('SELECT 1 FROM production_customer_order_lines WHERE company_id=? AND demand_id=?').get(companyId, demandId)) {
    throw new Error('Изделие, количество и единица потребности закреплены клиентским заказом');
  }
  if (normalized.status !== 'cancelled' && normalized.sourceType === 'ocr_order' && /^document:\d+$/.test(normalized.sourceRef) &&
      !db.prepare('SELECT 1 FROM production_customer_order_lines WHERE company_id=? AND demand_id=?').get(companyId, demandId) &&
      db.prepare("SELECT 1 FROM production_customer_orders WHERE company_id=? AND source_document_id=? AND status!='cancelled'").get(companyId, Number(normalized.sourceRef.split(':')[1]))) {
    throw new Error('Документ обрабатывается клиентским заказом — используйте связанные с ним потребности');
  }
  if (normalized.status !== 'cancelled' && reservation?.quantity > 0 &&
      (normalized.productId !== current.product_id || normalized.quantity !== current.quantity || normalized.uom !== current.uom)) {
    throw new Error('Сначала освободите резерв готовой продукции перед изменением изделия, количества или единицы измерения');
  }
  if (normalized.status === 'cancelled') db.prepare('UPDATE production_finished_reservations SET quantity = 0, updated_at = ? WHERE company_id = ? AND demand_id = ?').run(nowIso(), companyId, demandId);
  db.prepare(`
    UPDATE production_demands
    SET product_id = ?, source_type = ?, source_ref = ?, customer_name = ?, title = ?, quantity = ?, uom = ?, due_date = ?, priority = ?, status = ?, notes = ?, updated_at = ?,planning_start_date=?
    WHERE company_id = ? AND id = ?
  `).run(
    normalized.productId,
    normalized.sourceType,
    normalized.sourceRef,
    normalized.customerName,
    normalized.title,
    normalized.quantity,
    normalized.uom,
    normalized.dueDate,
    normalized.priority,
    normalized.status,
    normalized.notes,
    nowIso(),
    normalized.planningStartDate,
    companyId,
    demandId,
  );
  return getProductionDemand(db, companyId, demandId);
}

export function deleteProductionDemand(db, companyId, demandId) {
  if(db.prepare('SELECT 1 FROM production_demands WHERE company_id=? AND parent_demand_id=? LIMIT 1').get(companyId,demandId))throw new Error('У потребности есть связанные полуфабрикаты — используйте согласованную отмену вместо удаления');
  if(db.prepare('SELECT 1 FROM production_demand_sources WHERE company_id=? AND demand_id=?').get(companyId,demandId))throw new Error('Потребность связана с источником спроса — используйте отмену');
  if (db.prepare('SELECT 1 FROM production_supply_allocations WHERE company_id=? AND demand_id=?').get(companyId,demandId) ||
      db.prepare('SELECT 1 FROM production_supply_events WHERE company_id=? AND demand_id=?').get(companyId,demandId)) throw new Error('У потребности есть история обеспечения — используйте отмену');
  if (db.prepare('SELECT 1 FROM production_fulfillment_decisions WHERE company_id=? AND demand_id=?').get(companyId, demandId)) throw new Error('У потребности есть история решений — используйте отмену вместо удаления');
  if (db.prepare('SELECT 1 FROM production_customer_order_lines WHERE company_id=? AND demand_id=?').get(companyId, demandId)) throw new Error('Потребность связана с клиентским заказом — используйте отмену вместо удаления');
  if (getFinishedReservation(db, companyId, demandId)?.quantity > 0) throw new Error('Сначала освободите резерв готовой продукции');
  if (db.prepare('SELECT id FROM production_orders WHERE company_id = ? AND demand_id = ? LIMIT 1').get(companyId, demandId)) {
    throw new Error('У потребности есть история производственных заказов — используйте статус «Отменена» вместо удаления');
  }
  if (listExpectedReceipts(db, companyId, demandId).length) throw new Error('У потребности есть история поставок — используйте статус «Отменена» вместо удаления');
  const result = db.prepare('DELETE FROM production_demands WHERE company_id = ? AND id = ?').run(companyId, demandId);
  return result.changes > 0;
}

export function planDemandFulfillment(db, companyId, demandId) {
  const demand = getProductionDemand(db, companyId, demandId);
  if (!demand) return null;
  if (!demand.productId) throw new Error('Для расчёта нужно выбрать изделие в потребности');

  const product = getProductionProduct(db, companyId, demand.productId);
  if (!product) throw new Error('Производственная карточка для потребности не найдена');

  const supply = getSupplyState(db, companyId, demandId);
  const demandQuantity = asPositiveNumber(demand.quantity - (supply?.shippedQuantity || 0), 0);
  const finishedAvailable = getStockQuantity(db, companyId, {
    itemId: product.skuItemId,
    name: product.name,
    excludeDemandId: demandId,
  });
  const fromStockQuantity = supply?.allocation
    ? Math.min(finishedAvailable, Math.max(0,demandQuantity-supply.allocation.remainingProduction-supply.allocation.remainingPurchase))
    : Math.min(finishedAvailable, demandQuantity);
  const shortageQuantity = supply?.allocation ? supply.allocation.remainingProduction : Math.max(0, demandQuantity - fromStockQuantity);

  const allocatedMaterials = new Map();
  const allocatedReceipts = new Map();
  const timelyReceipts = new Map();
  const materialNeedDate=demand.planningStartDate||demand.dueDate;
  if (materialNeedDate) {
    for (const receipt of listExpectedReceipts(db, companyId, demandId)) {
      if (receipt.status === 'expected' && receipt.expectedDate <= materialNeedDate) {
        const key = `${receipt.materialItemId}:${receipt.uom}`;
        timelyReceipts.set(key, (timelyReceipts.get(key) || 0) + receipt.quantity);
      }
    }
  }
  const materialRequirements = product.bomItems.map((item) => {
    const requiredQuantity = roundQuantity(
      item.quantityPerUnit * shortageQuantity * (1 + item.scrapPercent / 100),
    );
    const materialKey = item.materialItemId || item.materialName.toLowerCase();
    const stockQuantity = getStockQuantity(db, companyId, {
      itemId: item.materialItemId,
      name: item.materialName,
    });
    const allocated = allocatedMaterials.get(materialKey) || 0;
    const availableQuantity = Math.max(0, stockQuantity - allocated);
    allocatedMaterials.set(materialKey, allocated + requiredQuantity);
    const shortage = Math.max(0, requiredQuantity - availableQuantity);
    const receiptKey = `${item.materialItemId}:${item.uom}`;
    const expectedQuantity = Math.min(shortage, Math.max(0, (timelyReceipts.get(receiptKey) || 0) - (allocatedReceipts.get(receiptKey) || 0)));
    allocatedReceipts.set(receiptKey, (allocatedReceipts.get(receiptKey) || 0) + expectedQuantity);
    return {
      bomItemId: item.id,
      componentProductId: item.componentProductId,
      materialItemId: item.materialItemId || '',
      materialName: item.materialName,
      uom: item.uom || 'шт',
      quantityPerUnit: item.quantityPerUnit,
      scrapPercent: item.scrapPercent,
      requiredQuantity,
      availableQuantity: roundQuantity(availableQuantity),
      shortageQuantity: roundQuantity(shortage),
      expectedQuantity: roundQuantity(expectedQuantity),
      projectedShortageQuantity: roundQuantity(Math.max(0, shortage - expectedQuantity)),
    };
  });

  const primaryRouting = product.routings[0] || { operations: [] };
  const capacityPreview = Array.from(primaryRouting.operations.reduce((map, operation) => {
    const workCenter = operation.workCenter || 'Рабочий центр не задан';
    const current = map.get(workCenter) || {
      workCenter,
      operationsCount: 0,
      setupMinutes: 0,
      runMinutes: 0,
      queueMinutes: 0,
      totalMinutes: 0,
      resourceRequirements: [],
    };
    const setupMinutes = asPositiveNumber(operation.setupMinutes, 0);
    const runMinutes = asPositiveNumber(operation.runMinutesPerUnit, 0) * shortageQuantity;
    const queueMinutes = asPositiveNumber(operation.queueMinutes, 0);
    current.operationsCount += 1;
    current.setupMinutes += setupMinutes;
    current.runMinutes += runMinutes;
    current.queueMinutes += queueMinutes;
    current.totalMinutes += setupMinutes + runMinutes + queueMinutes;
    if(operation.resourceCode){
      const resource=current.resourceRequirements.find(r=>r.resourceCode===operation.resourceCode);
      if(resource)resource.totalMinutes+=setupMinutes+runMinutes+queueMinutes;
      else current.resourceRequirements.push({resourceCode:operation.resourceCode,totalMinutes:setupMinutes+runMinutes+queueMinutes});
    }
    map.set(workCenter, current);
    return map;
  }, new Map()).values()).map((row) => ({
    ...row,
    setupMinutes: roundQuantity(row.setupMinutes),
    runMinutes: roundQuantity(row.runMinutes),
    queueMinutes: roundQuantity(row.queueMinutes),
    totalMinutes: roundQuantity(row.totalMinutes),
  }));

  const missingMaterials = materialRequirements.filter((item) => item.shortageQuantity > 0);
  const uncoveredMaterials = materialRequirements.filter((item) => item.projectedShortageQuantity > 0);
  const options = [
    {
      code: 'stock',
      title: 'Закрыть готовым остатком',
      status: shortageQuantity === 0 ? 'ok' : 'partial',
      quantity: fromStockQuantity,
      note: shortageQuantity === 0
        ? 'Потребность полностью покрывается готовым изделием на складе.'
        : `Готовым остатком закрывается ${roundQuantity(fromStockQuantity)} из ${roundQuantity(demandQuantity)} ${demand.uom}.`,
    },
    {
      code: 'production',
      title: 'Дозапустить производство',
      status: shortageQuantity > 0 && missingMaterials.length === 0 ? 'ok' : shortageQuantity > 0 ? 'warning' : 'disabled',
      quantity: shortageQuantity,
      note: shortageQuantity === 0
        ? 'Производство не требуется.'
        : missingMaterials.length
          ? `Нужно произвести ${roundQuantity(shortageQuantity)} ${demand.uom}, но есть дефицит материалов: ${missingMaterials.length}.`
          : `Можно произвести недостающие ${roundQuantity(shortageQuantity)} ${demand.uom} по BOM и маршруту.`,
    },
    {
      code: 'purchase',
      title: 'Закупка / перенос срока',
      status: uncoveredMaterials.length ? 'warning' : shortageQuantity > 0 ? 'optional' : 'disabled',
      quantity: uncoveredMaterials.reduce((sum, item) => sum + item.projectedShortageQuantity, 0),
      note: uncoveredMaterials.length
        ? 'После учёта ожидаемых поставок к сроку остаётся дефицит — нужна закупка, замена материала или перенос срока.'
        : missingMaterials.length ? 'Поставки покрывают дефицит к сроку. До запуска требуется фактическая приёмка.'
        : shortageQuantity > 0
          ? 'Можно сравнить производство с закупкой готового изделия.'
          : 'Закупка не требуется для этой потребности.',
    },
  ];

  return decorateFulfillmentPlan(db, companyId, {
    supply,
    materialNeedDate,
    demand,
    product: {
      id: product.id,
      name: product.name,
      article: product.article,
      uom: product.uom,
      skuItemId: product.skuItemId,
      status: product.status,
    },
    inventory: {
      reservedQuantity: getFinishedReservation(db, companyId, demandId)?.quantity || 0,
      demandQuantity: roundQuantity(demandQuantity),
      finishedAvailable: roundQuantity(finishedAvailable),
      fromStockQuantity: roundQuantity(fromStockQuantity),
      shortageQuantity: roundQuantity(shortageQuantity),
    },
    materialRequirements,
    capacityPreview,
    options,
    recommendation: shortageQuantity === 0
      ? 'Отдать в диспетчеризацию: готового остатка хватает.'
      : uncoveredMaterials.length
        ? 'Сначала закрыть дефицит материалов, затем запускать производство.'
        : missingMaterials.length ? 'Поставки ожидаются к сроку; подтвердите приёмку и пересчитайте MRP перед запуском.'
        : 'Запускать производство на недостающий объём.',
  }, product);
}

export function saveFulfillmentDecision(db, companyId, demandId, payload = {}, actor = {}) {
  if (getSupplyState(db,companyId,demandId)?.allocation) throw new Error('Используйте распределение объёма обеспечения для этой потребности');
  return recordFulfillmentDecision(db, companyId, demandId, payload, actor, {
    plan: () => planDemandFulfillment(db, companyId, demandId),
    validateNoActiveOrder: () => validateNoActiveDemandOrder(db, companyId, demandId),
    reserve: quantity => reserveDemandFinishedStock(db, companyId, demandId, quantity, actor),
  });
}

export function expandSemiFinishedDemands(db, companyId, demandId) {
  const root = getProductionDemand(db, companyId, demandId);
  if (!root) return null;
  if (!root.productId) throw new Error('Для разузлования нужно выбрать изделие');
  if (['done', 'cancelled'].includes(root.status)) throw new Error('Закрытую потребность нельзя разузловать');
  assertNoBomCycle(db, companyId, root.productId);
  const createdDemandIds = [];
  db.transaction(() => {
    const visit = (currentDemandId, path) => {
      const plan = planDemandFulfillment(db, companyId, currentDemandId);
      if (!plan) throw new Error('Потребность для разузлования не найдена');
      if (path.has(plan.product.id)) throw new Error('Циклическая спецификация полуфабрикатов');
      const nextPath = new Set(path);
      nextPath.add(plan.product.id);
      for (const material of plan.materialRequirements) {
        if (!material.componentProductId || material.projectedShortageQuantity <= 0) continue;
        const childProduct = getProductionProduct(db, companyId, material.componentProductId);
        if (!childProduct || childProduct.skuItemId !== material.materialItemId) {
          throw new Error('Полуфабрикат или его складской SKU изменился — обновите спецификацию');
        }
        const sourceRef = `component:${currentDemandId}:${childProduct.id}`;
        const existing = db.prepare(`SELECT * FROM production_demands
          WHERE company_id = ? AND parent_demand_id = ? AND source_ref = ? AND status != 'cancelled'
          ORDER BY id DESC LIMIT 1`).get(companyId, currentDemandId, sourceRef);
        const received=existing?getSupplyState(db,companyId,existing.id).purchases.reduce((sum,p)=>sum+p.received,0):0;
        const pending=existing?roundQuantity(Math.max(0,Number(existing.quantity)-producedQuantity(db,companyId,existing.id)-received)):0;
        if (existing && (existing.status==='done'||Math.abs(pending - material.projectedShortageQuantity) > 0.0001)) {
          throw new Error(`Объём потребности полуфабриката #${existing.id} изменился — согласуйте её перед повторным расчётом`);
        }
        let childDemandId = existing?.id;
        if (!childDemandId) {
          const childDemand = createProductionDemand(db, companyId, {
            productId: childProduct.id,
            title: `Полуфабрикат ${childProduct.name} для потребности #${currentDemandId}`,
            sourceType: 'manual', sourceRef,
            quantity: material.projectedShortageQuantity, uom: childProduct.uom,
            dueDate: plan.materialNeedDate, priority: plan.demand.priority,
            status: 'confirmed',
          });
          childDemandId = childDemand.id;
          db.prepare(`UPDATE production_demands SET parent_demand_id = ?, source_bom_item_id = ?
            WHERE company_id = ? AND id = ?`).run(currentDemandId, material.bomItemId, companyId, childDemandId);
          createdDemandIds.push(childDemandId);
        }
        const active=db.prepare(`SELECT 1 FROM production_orders o WHERE o.company_id=? AND o.status IN ('planned','released','in_progress') AND
          (o.demand_id=? OR EXISTS(SELECT 1 FROM production_order_allocations a WHERE a.company_id=o.company_id AND a.order_id=o.id AND a.demand_id=?)) LIMIT 1`).get(companyId,childDemandId,childDemandId);
        if(!active)visit(childDemandId, nextPath);
      }
    };
    visit(demandId, new Set());
  }).immediate();
  return { createdDemandIds, linkedDemands: db.prepare(`SELECT id, parent_demand_id, product_id, quantity, status
    FROM production_demands WHERE company_id = ? AND parent_demand_id IS NOT NULL ORDER BY id DESC LIMIT 200`).all(companyId) };
}

export function createMrpRunForDemand(db, companyId, demandId) {
  const plan = planDemandFulfillment(db, companyId, demandId);
  if (!plan) return null;
  validateDemandPlanningStatus(plan.demand);
  const blocked = plan.materialRequirements.some((item) => item.shortageQuantity > 0);
  const purchaseNeeded = plan.materialRequirements.some((item) => item.projectedShortageQuantity > 0);
  const timestamp = nowIso();
  const transaction = db.transaction(() => {
    const runResult = db.prepare(`
      INSERT INTO production_mrp_runs (
        company_id, demand_id, product_id, demand_quantity, shortage_quantity, due_date, status, recommendation, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      companyId,
      plan.demand.id,
      plan.product.id || null,
      plan.inventory.demandQuantity,
      plan.inventory.shortageQuantity,
      plan.demand.dueDate || '',
      blocked ? 'blocked' : 'ready',
      blocked ? (purchaseNeeded ? 'Не хватает материалов даже с учётом поставок к сроку — нужна закупка.' : 'Материалы ожидаются к сроку. Для запуска сначала подтвердите фактическую приёмку.') : 'Материалов хватает для запуска производства.',
      timestamp,
      timestamp,
    );
    const runId = Number(runResult.lastInsertRowid);
    db.prepare('UPDATE production_mrp_runs SET material_need_date=? WHERE company_id=? AND id=?').run(plan.materialNeedDate,companyId,runId);
    const insertItem = db.prepare(`
      INSERT INTO production_mrp_items (
        company_id, mrp_run_id, demand_id, product_id, material_item_id, material_name,
        required_quantity, available_quantity, shortage_quantity, purchase_quantity, uom, needed_by, action, created_at, updated_at, expected_quantity, projected_shortage_quantity
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of plan.materialRequirements) {
      insertItem.run(
        companyId,
        runId,
        plan.demand.id,
        plan.product.id || null,
        item.materialItemId || null,
        item.materialName,
        item.requiredQuantity,
        item.availableQuantity,
        item.shortageQuantity,
        item.projectedShortageQuantity,
        item.uom,
        plan.materialNeedDate || '',
        item.projectedShortageQuantity > 0 ? 'purchase' : 'consume',
        timestamp,
        timestamp,
        item.expectedQuantity,
        item.projectedShortageQuantity,
      );
    }
    db.prepare('UPDATE production_demands SET status = ?, updated_at = ? WHERE company_id = ? AND id = ? AND status != ?')
      .run('planned', timestamp, companyId, plan.demand.id, 'done');
    return runId;
  });
  return getMrpRun(db, companyId, transaction());
}

export function listMrpRuns(db, companyId, demandId = null) {
  const params = [companyId];
  const demandFilter = Number.isSafeInteger(Number(demandId)) && Number(demandId) > 0;
  if (demandFilter) params.push(Number(demandId));
  const rows = db.prepare(`
    SELECT r.*, d.title AS demand_title, p.name AS product_name
    FROM production_mrp_runs r
    LEFT JOIN production_demands d ON d.id = r.demand_id AND d.company_id = r.company_id
    LEFT JOIN production_products p ON p.id = r.product_id AND p.company_id = r.company_id
    WHERE r.company_id = ? ${demandFilter ? 'AND r.demand_id = ?' : ''}
    ORDER BY r.created_at DESC, r.id DESC
    LIMIT 50
  `).all(...params);
  return hydrateMrpRuns(db, companyId, rows);
}

export function getMrpRun(db, companyId, runId) {
  const row = db.prepare(`
    SELECT r.*, d.title AS demand_title, p.name AS product_name
    FROM production_mrp_runs r
    LEFT JOIN production_demands d ON d.id = r.demand_id AND d.company_id = r.company_id
    LEFT JOIN production_products p ON p.id = r.product_id AND p.company_id = r.company_id
    WHERE r.company_id = ? AND r.id = ?
  `).get(companyId, runId);
  return hydrateMrpRuns(db, companyId, row ? [row] : [])[0] || null;
}

export function createCrpRunForDemand(db, companyId, demandId, options = {}) {
  const plan = planDemandFulfillment(db, companyId, demandId);
  if (!plan) return null;
  validateDemandPlanningStatus(plan.demand);
  const window = planningWindow(options.startDate||plan.demand.planningStartDate, plan.demand.dueDate);
  const capacityPlan = planCapacity(db, companyId, plan.capacityPreview, window.start, window.end);
  const missingConfiguration = capacityPlan.some((row) => !row.configured);
  const missingRouting = plan.inventory.shortageQuantity > 0 && !capacityPlan.length;
  const missingNorms = plan.inventory.shortageQuantity > 0 && capacityPlan.some((row) => row.totalMinutes <= 0);
  const overloaded = missingRouting || missingNorms || missingConfiguration || capacityPlan.some((row) => row.overloadMinutes > 0);
  const timestamp = nowIso();
  const transaction = db.transaction(() => {
    const runResult = db.prepare(`
      INSERT INTO production_crp_runs (
        company_id, demand_id, product_id, production_quantity, due_date, status, recommendation, created_at, updated_at, planning_start_date
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      companyId,
      plan.demand.id,
      plan.product.id || null,
      plan.inventory.shortageQuantity,
      plan.demand.dueDate || '',
      overloaded ? 'overloaded' : 'ready',
      missingRouting ? 'Заполните Routing: без операций мощность для производства не проверена.'
        : missingNorms ? 'Укажите нормы времени в Routing — нулевая трудоёмкость не подтверждает мощность.'
        : missingConfiguration ? 'Настройте рабочие центры из Routing: без календаря доступная мощность не подтверждена.'
        : overloaded ? 'Свободной мощности в периоде не хватает — добавьте смены/ресурсы или перенесите срок.'
          : !capacityPlan.length ? 'Routing пустой — загрузка мощностей не проверена.' : 'Свободной мощности по календарю хватает для текущего плана.',
      timestamp,
      timestamp,
      window.start,
    );
    const runId = Number(runResult.lastInsertRowid);
    const insertItem = db.prepare(`
      INSERT INTO production_crp_items (
        company_id, crp_run_id, demand_id, product_id, work_center, operations_count,
        setup_minutes, run_minutes, queue_minutes, total_minutes, available_minutes, overload_minutes, load_percent, created_at, updated_at,
        gross_minutes, reserved_minutes, configured, daily_plan_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const row of capacityPlan) {
      insertItem.run(
        companyId,
        runId,
        plan.demand.id,
        plan.product.id || null,
        row.workCenter,
        row.operationsCount,
        row.setupMinutes,
        row.runMinutes,
        row.queueMinutes,
        row.totalMinutes,
        row.availableMinutes,
        row.overloadMinutes,
        row.loadPercent,
        timestamp,
        timestamp,
        row.grossMinutes,
        row.reservedMinutes,
        row.configured ? 1 : 0,
        JSON.stringify(row.dailyPlan),
      );
      db.prepare('UPDATE production_crp_items SET resource_plan_json=? WHERE company_id=? AND crp_run_id=? AND work_center=?').run(JSON.stringify(row.resources||[]),companyId,runId,row.workCenter);
    }
    return runId;
  });
  return getCrpRun(db, companyId, transaction());
}

export function listCrpRuns(db, companyId, demandId = null) {
  const params = [companyId];
  const demandFilter = Number.isSafeInteger(Number(demandId)) && Number(demandId) > 0;
  if (demandFilter) params.push(Number(demandId));
  const rows = db.prepare(`
    SELECT r.*, d.title AS demand_title, p.name AS product_name
    FROM production_crp_runs r
    LEFT JOIN production_demands d ON d.id = r.demand_id AND d.company_id = r.company_id
    LEFT JOIN production_products p ON p.id = r.product_id AND p.company_id = r.company_id
    WHERE r.company_id = ? ${demandFilter ? 'AND r.demand_id = ?' : ''}
    ORDER BY r.created_at DESC, r.id DESC
    LIMIT 50
  `).all(...params);
  return hydrateCrpRuns(db, companyId, rows);
}

export function getCrpRun(db, companyId, runId) {
  const row = db.prepare(`
    SELECT r.*, d.title AS demand_title, p.name AS product_name
    FROM production_crp_runs r
    LEFT JOIN production_demands d ON d.id = r.demand_id AND d.company_id = r.company_id
    LEFT JOIN production_products p ON p.id = r.product_id AND p.company_id = r.company_id
    WHERE r.company_id = ? AND r.id = ?
  `).get(companyId, runId);
  return hydrateCrpRuns(db, companyId, row ? [row] : [])[0] || null;
}

export function listProductionOrders(db, companyId, demandId = null) {
  const params = [companyId];
  const demandFilter = Number.isSafeInteger(Number(demandId)) && Number(demandId) > 0;
  if (demandFilter) params.push(Number(demandId),Number(demandId));
  const rows = db.prepare(`
    SELECT o.*, d.title AS demand_title, p.name AS product_name
    FROM production_orders o
    LEFT JOIN production_demands d ON d.id = o.demand_id AND d.company_id = o.company_id
    LEFT JOIN production_products p ON p.id = o.product_id AND p.company_id = o.company_id
    WHERE o.company_id = ? ${demandFilter ? 'AND (o.demand_id = ? OR EXISTS(SELECT 1 FROM production_order_allocations a WHERE a.company_id=o.company_id AND a.order_id=o.id AND a.demand_id=?))' : ''}
    ORDER BY o.created_at DESC, o.id DESC
    LIMIT 50
  `).all(...params);
  return hydrateProductionOrders(db, companyId, rows);
}

export function getProductionOrder(db, companyId, orderId) {
  const row = db.prepare(`SELECT o.*, d.title AS demand_title, p.name AS product_name
    FROM production_orders o LEFT JOIN production_demands d ON d.id = o.demand_id AND d.company_id = o.company_id
    LEFT JOIN production_products p ON p.id = o.product_id AND p.company_id = o.company_id
    WHERE o.company_id = ? AND o.id = ?`).get(companyId, orderId);
  return hydrateProductionOrders(db, companyId, row ? [row] : [])[0] || null;
}

export function updateProductionOrderStatus(db, companyId, orderId, status, actor = {}) {
  const normalizedStatus = normalizeEnum(status, ['planned', 'released', 'in_progress', 'done', 'cancelled'], 'planned');
  const timestamp = nowIso();
  const transaction = db.transaction(() => {
    const existing = db.prepare('SELECT * FROM production_orders WHERE company_id = ? AND id = ?').get(companyId, orderId);
    if (!existing) return;
    validateProductionOrderStatusTransition(existing, normalizedStatus);
    if(existing.status===normalizedStatus)return;
    if (normalizedStatus === 'cancelled') validateOrderCancellation(db, companyId, existing);
    if (normalizedStatus === 'cancelled' && db.prepare(`SELECT 1 FROM production_order_materials
      WHERE company_id = ? AND order_id = ? AND issued_quantity - returned_quantity > 0.0001 LIMIT 1`).get(companyId, orderId)) {
      throw new Error('Материалы выданы — оформите возврат перед отменой заказа');
    }
    if (normalizedStatus === 'done' && !existing.wms_applied_at) validateOrderExecution(db, companyId, existing);
    const ledgerOutput=Boolean(existing.execution_tracked&&existing.finished_sku_item_id);
    if(normalizedStatus==='done'&&!existing.wms_applied_at&&ledgerOutput)finalizeTrackedOutput(db,companyId,existing,actor);
    if (existing.status === 'planned' && normalizedStatus === 'released') reserveOrderCapacity(db, companyId, existing);
    if (['released', 'in_progress', 'done'].includes(normalizedStatus) && !existing.wms_applied_at) {
      validateProductionOrderWarehouseImpact(db, companyId, existing);
    }

    db.prepare('UPDATE production_orders SET status = ?, updated_at = ? WHERE company_id = ? AND id = ?')
      .run(normalizedStatus, timestamp, companyId, orderId);

    if (normalizedStatus === 'released') {
      db.prepare(`
        UPDATE production_order_materials
        SET status = CASE WHEN shortage_quantity > 0 THEN 'shortage' ELSE 'reserved' END,
            reserved_quantity = CASE WHEN shortage_quantity > 0 THEN reserved_quantity ELSE required_quantity END,
            consumed_quantity = 0,
            updated_at = ?
        WHERE company_id = ? AND order_id = ?
      `).run(timestamp, companyId, orderId);
    }

    if (normalizedStatus === 'in_progress' || normalizedStatus === 'done') {
      db.prepare(`
        UPDATE production_order_materials
        SET status = CASE WHEN shortage_quantity > 0 THEN 'shortage' ELSE 'consumed' END,
            reserved_quantity = CASE WHEN shortage_quantity > 0 THEN reserved_quantity ELSE MAX(0, required_quantity - issued_quantity + returned_quantity) END,
            consumed_quantity = CASE WHEN ? THEN posted_consumed_quantity WHEN shortage_quantity > 0 THEN consumed_quantity ELSE MAX(0, required_quantity - returned_quantity) END,
            updated_at = ?
        WHERE company_id = ? AND order_id = ?
      `).run(ledgerOutput?1:0,timestamp, companyId, orderId);
    }

    if (normalizedStatus === 'planned' || normalizedStatus === 'cancelled') {
      db.prepare(`
        UPDATE production_order_materials
        SET status = CASE WHEN shortage_quantity > 0 THEN 'shortage' ELSE 'planned' END,
            reserved_quantity = CASE WHEN shortage_quantity > 0 THEN reserved_quantity ELSE 0 END,
            consumed_quantity = CASE WHEN shortage_quantity > 0 THEN consumed_quantity ELSE 0 END,
            updated_at = ?
        WHERE company_id = ? AND order_id = ?
      `).run(timestamp, companyId, orderId);
      if (normalizedStatus === 'cancelled') {
        db.prepare('DELETE FROM production_operation_calendar_slots WHERE company_id = ? AND order_id = ?').run(companyId, orderId);
        db.prepare('DELETE FROM production_capacity_reservations WHERE company_id = ? AND order_id = ?').run(companyId, orderId);
        db.prepare("UPDATE production_order_operations SET planned_start_date = '', planned_end_date = '' WHERE company_id = ? AND order_id = ?")
          .run(companyId, orderId);
      }
    }

    if (normalizedStatus === 'done' && !existing.wms_applied_at) {
      if(ledgerOutput){
        db.prepare('UPDATE production_orders SET wms_applied_at=?,updated_at=? WHERE company_id=? AND id=?').run(timestamp,timestamp,companyId,orderId);
        db.prepare('UPDATE production_order_materials SET reserved_quantity=0 WHERE company_id=? AND order_id=?').run(companyId,orderId);
      }else applyProductionOrderWarehouseImpact(db, companyId, existing, timestamp, actor);
      if (existing.demand_id) {
        const demand = getProductionDemand(db, companyId, existing.demand_id);
        const skuItemId = finishedSkuForOrder(db, companyId, existing);
        const goodQuantity = existing.execution_tracked ? Number(existing.actual_good_quantity) : existing.quantity;
        if (demand) {
          const currentProduct = demand.productId ? getProductionProduct(db, companyId, demand.productId) : null;
          const internalState=!shouldReserveDemandOutput(demand)?getSupplyState(db,companyId,demand.id):null;
          const fulfilled = internalState
            ? internalState.allocation ? internalState.allocation.remainingProduction===0&&internalState.allocation.remainingPurchase===0 : goodQuantity>=existing.quantity
            : skuItemId
            ? currentProduct?.skuItemId === skuItemId && getStockQuantity(db, companyId, { itemId: skuItemId, excludeDemandId: demand.id }) >= Math.max(0,demand.quantity-shippedQuantity(db,companyId,demand.id))
            : existing.execution_tracked
              ? currentProduct?.id === existing.product_id && !currentProduct.skuItemId && goodQuantity >= demand.quantity
              : goodQuantity >= existing.quantity;
          if (existing.execution_tracked && demand.status !== 'cancelled' && currentProduct?.skuItemId === skuItemId && skuItemId && shouldReserveDemandOutput(demand) && !listGroupAllocations(db,companyId,orderId).length) {
            const available = getStockQuantity(db, companyId, { itemId: skuItemId, excludeDemandId: demand.id });
            const supplyState=getSupplyState(db,companyId,demand.id);
            const target=supplyState.allocation?Math.max(0,supplyState.remainingQuantity-supplyState.allocation.remainingProduction-supplyState.allocation.remainingPurchase):supplyState.remainingQuantity;
            writeFinishedReservation(db, companyId, demand.id, currentProduct, roundQuantity(Math.min(target, available)), actor);
          }
          db.prepare("UPDATE production_demands SET status = ?, updated_at = ? WHERE company_id = ? AND id = ? AND status != 'cancelled'")
            .run(fulfilled ? 'done' : 'planned', timestamp, companyId, existing.demand_id);
        }
      }
    }
    if(normalizedStatus==='done')syncGroupOutput(db,companyId,orderId,actor);
  });
  transaction.immediate();

  return getProductionOrder(db, companyId, orderId);
}

function applyProductionOrderWarehouseImpact(db, companyId, order, timestamp, actor = {}) {
  if (!tableExists(db, 'items')) {
    db.prepare('UPDATE production_orders SET wms_applied_at = ?, updated_at = ? WHERE company_id = ? AND id = ?')
      .run(timestamp, timestamp, companyId, order.id);
    return;
  }

  const materials = db.prepare(`
    SELECT id, material_item_id, material_name, MAX(0, required_quantity - issued_quantity) AS remaining_quantity
    FROM production_order_materials
    WHERE company_id = ? AND order_id = ? AND material_item_id IS NOT NULL AND material_item_id != '' AND shortage_quantity <= 0 AND required_quantity > 0
  `).all(companyId, order.id);
  const consumeMaterial = db.prepare(`
    UPDATE items
    SET quantity = COALESCE(quantity, 0) - ?
    WHERE company_id = ? AND id = ?
  `);
  for (const material of materials) {
    if (material.remaining_quantity <= 0) continue;
    consumeMaterial.run(material.remaining_quantity, companyId, material.material_item_id);
    recordProductionMovement(db, companyId, material.material_item_id, material.material_name,
      -material.remaining_quantity, 'material_issue', 'production_order_material', material.id, actor);
  }

  const skuItemId = finishedSkuForOrder(db, companyId, order);
  if (skuItemId) {
    const output = order.execution_tracked ? order.actual_good_quantity : order.quantity;
    db.prepare('UPDATE items SET quantity = COALESCE(quantity, 0) + ? WHERE company_id = ? AND id = ?')
      .run(output, companyId, skuItemId);
    if (output > 0) recordProductionMovement(db, companyId, skuItemId, order.title, output,
      'finished_receipt', 'production_order', order.id, actor);
  }

  db.prepare('UPDATE production_orders SET wms_applied_at = ?, updated_at = ? WHERE company_id = ? AND id = ?')
    .run(timestamp, timestamp, companyId, order.id);
}

function validateProductionOrderStatusTransition(order, nextStatus) {
  if (order.wms_applied_at && nextStatus !== order.status) {
    throw new Error('Заказ уже проведён в WMS — менять статус нельзя');
  }
  if (order.status === 'cancelled' && nextStatus !== 'cancelled') {
    throw new Error('Отменённый производственный заказ нельзя вернуть в работу');
  }
  if (order.status === 'done' && nextStatus !== 'done') {
    throw new Error('Завершённый производственный заказ нельзя вернуть назад');
  }
  const allowed = {
    planned: ['planned', 'released', 'cancelled'],
    released: ['released', 'in_progress', 'cancelled'],
    in_progress: ['in_progress', 'done', 'cancelled'],
    done: ['done'],
    cancelled: ['cancelled'],
  };
  if (!allowed[order.status]?.includes(nextStatus)) {
    throw new Error(`Недопустимый переход статуса: ${order.status} → ${nextStatus}`);
  }
}

function finishedSkuForOrder(db, companyId, order) {
  if (order.finished_sku_item_id != null) return asText(order.finished_sku_item_id);
  const product = order.product_id ? db.prepare('SELECT sku_item_id FROM production_products WHERE company_id = ? AND id = ?').get(companyId, order.product_id) : null;
  return asText(product?.sku_item_id);
}

function validateProductionOrderWarehouseImpact(db, companyId, order) {
  if (!tableExists(db, 'items')) throw new Error('Складские остатки недоступны');

  const materials = db.prepare(`
    SELECT material_item_id, MIN(material_name) AS material_name,
      SUM(MAX(0, required_quantity - issued_quantity)) AS required_quantity
    FROM production_order_materials
    WHERE company_id = ? AND order_id = ? AND required_quantity > 0
    GROUP BY material_item_id
  `).all(companyId, order.id);
  for (const material of materials) {
    if (!asText(material.material_item_id)) {
      throw new Error(`Укажите складской SKU материала "${material.material_name}" перед выпуском заказа`);
    }
    const row = db.prepare('SELECT COALESCE(quantity, 0) AS quantity FROM items WHERE company_id = ? AND id = ?')
      .get(companyId, material.material_item_id);
    if (!row) throw new Error(`Материал "${material.material_name}" не найден на складе`);
    const availableQuantity = getStockQuantity(db, companyId, { itemId: material.material_item_id, excludeOrderId: order.id });
    if (availableQuantity < Number(material.required_quantity || 0)) {
      throw new Error(`Недостаточно материала "${material.material_name}": свободный остаток ${availableQuantity}, требуется ${material.required_quantity}`);
    }
  }

  const skuItemId = finishedSkuForOrder(db, companyId, order);
  if (skuItemId) {
    const finished = db.prepare('SELECT id FROM items WHERE company_id = ? AND id = ?').get(companyId, skuItemId);
    if (!finished) throw new Error(`SKU готового изделия "${skuItemId}" не найден на складе`);
  }
}

function validateDemandPlanningStatus(demand) {
  if (['done', 'cancelled'].includes(demand.status)) throw new Error('Планирование закрытой или отменённой потребности недоступно — сначала измените её статус');
}

function validateNoActiveDemandOrder(db, companyId, demandId) {
  assertNoDemandOrder(db,companyId,demandId);
  if (db.prepare("SELECT id FROM production_orders WHERE company_id = ? AND demand_id = ? AND status IN ('planned', 'released', 'in_progress') LIMIT 1").get(companyId, demandId)) {
    throw new Error('У потребности уже есть активный производственный заказ — сначала завершите или отмените его');
  }
}

export function createProductionOrderFromDemand(db, companyId, demandId, actor = {}) {
  const demand = getProductionDemand(db, companyId, demandId);
  if (!demand) return null;
  if(demand.sourceRef.startsWith('production-group:')&&!actor.groupRoot)throw new Error('Сводная потребность создаёт заказ только через общую партию');
  validateDemandPlanningStatus(demand);
  validateNoActiveDemandOrder(db, companyId, demandId);
  if (!demand.productId) throw new Error('Для производственного заказа нужно выбрать изделие');

  const plan = planDemandFulfillment(db, companyId, demandId);
  if (!plan) return null;
  if (plan.inventory.shortageQuantity <= 0) throw new Error('Производство не требуется: потребность закрывается готовым остатком');
  if (plan.supply?.allocation) {
    if (plan.supply.allocation.stale) throw new Error('Распределение обеспечения устарело — подтвердите его заново');
  } else validateFulfillmentDecision(plan);

  const mrpRun = listMrpRuns(db, companyId, demandId)[0];
  if (!mrpRun) throw new Error('Сначала сформируйте MRP');
  if (mrpRun.status === 'blocked') throw new Error('Нельзя запустить производство: MRP показывает дефицит материалов');

  const crpRun = listCrpRuns(db, companyId, demandId)[0];
  if (!crpRun) throw new Error('Сначала сформируйте CRP');
  if (crpRun.status === 'overloaded') throw new Error('Нельзя запустить производство: CRP показывает перегрузку мощностей');
  const materialSignature = (rows) => JSON.stringify(rows.map((row) => [row.materialItemId, row.materialName, row.uom, row.requiredQuantity]).sort());
  if (mrpRun.productId !== demand.productId || mrpRun.dueDate !== demand.dueDate || mrpRun.demandQuantity !== plan.inventory.demandQuantity ||
      mrpRun.materialNeedDate!==plan.materialNeedDate ||
      mrpRun.shortageQuantity !== plan.inventory.shortageQuantity || materialSignature(mrpRun.items) !== materialSignature(plan.materialRequirements)) {
    throw new Error('Потребность или BOM изменились — пересчитайте MRP перед созданием заказа');
  }
  const capacitySignature = (rows) => JSON.stringify(rows.map((row) => [row.workCenter, row.operationsCount, row.setupMinutes, row.runMinutes, row.queueMinutes, row.totalMinutes]).sort());
  if (crpRun.productId !== demand.productId || crpRun.productionQuantity !== plan.inventory.shortageQuantity || crpRun.dueDate !== demand.dueDate ||
      demand.planningStartDate&&crpRun.planningStartDate!==demand.planningStartDate ||
      capacitySignature(crpRun.items) !== capacitySignature(plan.capacityPreview)) {
    throw new Error('Объём, срок или Routing изменились — пересчитайте CRP перед созданием заказа');
  }
  const resourceSignature=rows=>JSON.stringify(rows.map(row=>[row.workCenter,(row.resourceRequirements||row.resources||[]).map(r=>[r.resourceCode,roundQuantity(r.totalMinutes)]).sort()]).sort());
  if(resourceSignature(crpRun.items)!==resourceSignature(plan.capacityPreview))throw new Error('Ресурсы Routing изменились — пересчитайте CRP');

  const timestamp = nowIso();
  const transaction = db.transaction(() => {
    validateNoActiveDemandOrder(db, companyId, demandId);
    if (plan.inventory.fromStockQuantity > 0 && plan.product.skuItemId && shouldReserveDemandOutput(demand)) reserveDemandFinishedStock(db, companyId, demandId, plan.inventory.fromStockQuantity, actor);
    const result = db.prepare(`
      INSERT INTO production_orders (
        company_id, demand_id, product_id, mrp_run_id, crp_run_id, title, quantity, uom, due_date, status, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      companyId,
      demand.id,
      demand.productId,
      mrpRun.id,
      crpRun.id,
      `Производство: ${demand.title}`,
      plan.inventory.shortageQuantity,
      demand.uom,
      demand.dueDate || '',
      'planned',
      `Создано по MRP #${mrpRun.id} и CRP #${crpRun.id}`,
      timestamp,
      timestamp,
    );
    const orderId = Number(result.lastInsertRowid);
    snapshotOrderOperations(db, companyId, orderId, getProductionProduct(db, companyId, demand.productId), plan.inventory.shortageQuantity);
    const insertMaterial = db.prepare(`
      INSERT INTO production_order_materials (
        company_id, order_id, demand_id, product_id, material_item_id, material_name,
        required_quantity, available_quantity, shortage_quantity, purchase_quantity,
        reserved_quantity, consumed_quantity, uom, action, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of mrpRun.items) {
      insertMaterial.run(
        companyId,
        orderId,
        demand.id,
        demand.productId,
        item.materialItemId || null,
        item.materialName,
        item.requiredQuantity,
        item.availableQuantity,
        item.shortageQuantity,
        item.purchaseQuantity,
        0,
        0,
        item.uom,
        item.action,
        item.shortageQuantity > 0 ? 'shortage' : 'planned',
        timestamp,
        timestamp,
      );
    }
    db.prepare('UPDATE production_demands SET status = ?, updated_at = ? WHERE company_id = ? AND id = ? AND status != ?')
      .run('planned', timestamp, companyId, demand.id, 'done');
    return orderId;
  });
  const orderId = transaction.immediate();
  return listProductionOrders(db, companyId, demandId).find((order) => order.id === orderId) || null;
}

function normalizeProductStatus(value) {
  const status = asText(value, 'draft');
  return ['draft', 'active', 'archived'].includes(status) ? status : 'draft';
}

function normalizeDemandPayload(payload = {}) {
  const title = asText(payload.title);
  if (!title) throw new Error('Название потребности обязательно');
  const planningStartDate=asText(payload.planningStartDate);
  if(planningStartDate&&(!/^\d{4}-\d{2}-\d{2}$/.test(planningStartDate)||!Number.isFinite(Date.parse(planningStartDate))||new Date(planningStartDate).toISOString().slice(0,10)!==planningStartDate||asText(payload.dueDate)&&planningStartDate>asText(payload.dueDate)))throw new Error('Укажите корректное начало производства не позднее срока потребности');
  const productIdRaw = payload.productId === null || payload.productId === '' ? null : Number(payload.productId);
  const productId = Number.isSafeInteger(productIdRaw) && productIdRaw > 0 ? productIdRaw : null;
  return {
    productId,
    sourceType: normalizeEnum(payload.sourceType, ['manual', 'ocr_order', 'forecast', 'stock_replenishment'], 'manual'),
    sourceRef: asText(payload.sourceRef),
    customerName: asText(payload.customerName),
    title,
    planningStartDate,
    quantity: asPositiveNumber(payload.quantity, 0),
    uom: asText(payload.uom, 'шт'),
    dueDate: asText(payload.dueDate),
    priority: normalizeEnum(payload.priority, ['low', 'normal', 'high', 'urgent'], 'normal'),
    status: normalizeEnum(payload.status, ['draft', 'confirmed', 'planned', 'done', 'cancelled'], 'draft'),
    notes: asText(payload.notes),
  };
}

function normalizeEnum(value, allowed, fallback) {
  const text = asText(value, fallback);
  return allowed.includes(text) ? text : fallback;
}

function hydrateProductionProducts(db, companyId, products) {
  if (!products.length) return [];
  const ids = products.map((row) => row.id);
  const placeholders = ids.map(() => '?').join(',');
  const bomRows = db.prepare(`
    SELECT *
    FROM production_bom_items
    WHERE company_id = ? AND product_id IN (${placeholders})
    ORDER BY id ASC
  `).all(companyId, ...ids);
  const routingRows = db.prepare(`
    SELECT *
    FROM production_routings
    WHERE company_id = ? AND product_id IN (${placeholders})
    ORDER BY is_primary DESC, id ASC
  `).all(companyId, ...ids);
  const routingIds = routingRows.map((row) => row.id);
  const operationRows = routingIds.length
    ? db.prepare(`
      SELECT *
      FROM production_routing_operations
      WHERE company_id = ? AND routing_id IN (${routingIds.map(() => '?').join(',')})
      ORDER BY sequence_no ASC, id ASC
    `).all(companyId, ...routingIds)
    : [];

  const bomByProduct = groupBy(bomRows, 'product_id');
  const operationsByRouting = groupBy(operationRows, 'routing_id');
  const routingsByProduct = groupBy(
    routingRows.map((routing) => ({ ...routing, operations: operationsByRouting.get(routing.id) || [] })),
    'product_id',
  );

  return products.map((product) => serializeProductionProduct(
    product,
    bomByProduct.get(product.id) || [],
    routingsByProduct.get(product.id) || [],
  ));
}

function groupBy(rows, key) {
  const out = new Map();
  for (const row of rows) {
    const value = row[key];
    const list = out.get(value) || [];
    list.push(row);
    out.set(value, list);
  }
  return out;
}

function hydrateMrpRuns(db, companyId, runs) {
  if (!runs.length) return [];
  const ids = runs.map((row) => row.id);
  const items = db.prepare(`
    SELECT *
    FROM production_mrp_items
    WHERE company_id = ? AND mrp_run_id IN (${ids.map(() => '?').join(',')})
    ORDER BY action DESC, shortage_quantity DESC, id ASC
  `).all(companyId, ...ids);
  const itemsByRun = groupBy(items, 'mrp_run_id');
  return runs.map((run) => serializeMrpRun(run, itemsByRun.get(run.id) || []));
}

function hydrateCrpRuns(db, companyId, runs) {
  if (!runs.length) return [];
  const ids = runs.map((row) => row.id);
  const items = db.prepare(`
    SELECT *
    FROM production_crp_items
    WHERE company_id = ? AND crp_run_id IN (${ids.map(() => '?').join(',')})
    ORDER BY overload_minutes DESC, load_percent DESC, id ASC
  `).all(companyId, ...ids);
  const itemsByRun = groupBy(items, 'crp_run_id');
  return runs.map((run) => serializeCrpRun(run, itemsByRun.get(run.id) || []));
}

function hydrateProductionOrders(db, companyId, orders) {
  if (!orders.length) return [];
  const ids = orders.map((row) => row.id);
  const materials = db.prepare(`
    SELECT *
    FROM production_order_materials
    WHERE company_id = ? AND order_id IN (${ids.map(() => '?').join(',')})
    ORDER BY shortage_quantity DESC, action DESC, id ASC
  `).all(companyId, ...ids);
  const materialsByOrder = groupBy(materials, 'order_id');
  const operationsByOrder = groupBy(listOperationsForOrders(db, companyId, ids), 'orderId');
  return orders.map((order) => ({...serializeProductionOrder(order, materialsByOrder.get(order.id) || [], operationsByOrder.get(order.id) || []),
    demandAllocations:listGroupAllocations(db,companyId,order.id)}));
}

function tableExists(db, tableName) {
  const row = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(tableName);
  return Boolean(row);
}

function getStockQuantity(db, companyId, { itemId, name, excludeOrderId = null, excludeDemandId = null }) {
  if (!tableExists(db, 'items')) return 0;
  const conditions = [];
  const params = [companyId];
  if (asText(itemId)) {
    conditions.push('id = ?');
    params.push(asText(itemId));
  }
  else if (asText(name)) {
    conditions.push('LOWER(name) = LOWER(?)');
    params.push(asText(name));
  }
  if (!conditions.length) return 0;
  try {
    const row = db.prepare(`
      SELECT COALESCE(SUM(MAX(0, COALESCE(quantity, 0) - COALESCE((
        SELECT SUM(material.reserved_quantity)
        FROM production_order_materials material
        JOIN production_orders production_order ON production_order.id = material.order_id AND production_order.company_id = material.company_id
        WHERE material.company_id = items.company_id AND material.material_item_id = items.id
          AND production_order.status IN ('released', 'in_progress')
          AND COALESCE(production_order.wms_applied_at, '') = ''
          AND (? IS NULL OR production_order.id != ?)
      ), 0) - COALESCE((SELECT SUM(finished.quantity) FROM production_finished_reservations finished
        WHERE finished.company_id = items.company_id AND finished.item_id = items.id
        AND (? IS NULL OR finished.demand_id != ?)), 0))), 0) AS quantity
      FROM items
      WHERE company_id = ? AND (${conditions.join(' OR ')})
    `).get(excludeOrderId, excludeOrderId, excludeDemandId, excludeDemandId, ...params);
    return asPositiveNumber(row?.quantity, 0);
  } catch {
    return 0;
  }
}

function roundQuantity(value) {
  return Math.round(asPositiveNumber(value, 0) * 1000) / 1000;
}

export { getStockQuantity, writeFinishedReservation, recordProductionMovement };

function replaceBomItems(db, companyId, productId, items) {
  const normalized = [];
  const seen = new Set();
  for (const item of items) {
    const componentProductId = asInt(item.componentProductId, 0);
    const component = componentProductId > 0
      ? db.prepare('SELECT id, sku_item_id, name, uom FROM production_products WHERE company_id = ? AND id = ?').get(companyId, componentProductId)
      : null;
    if (componentProductId > 0 && !component) throw new Error('Полуфабрикат должен принадлежать той же компании');
    if (component && !asText(component.sku_item_id)) throw new Error('У полуфабриката должен быть складской SKU');
    const materialName = component?.name || asText(item.materialName);
    if (!materialName) continue;
    const materialItemId = component?.sku_item_id || asText(item.materialItemId);
    if (component) {
      const key = `product:${component.id}`;
      if (seen.has(key)) throw new Error(`Полуфабрикат «${materialName}» повторяется в спецификации`);
      seen.add(key);
    }
    normalized.push({ component, materialItemId, materialName, quantity: asPositiveNumber(item.quantityPerUnit, 0),
      uom: component?.uom || asText(item.uom, 'шт'), scrap: asPositiveNumber(item.scrapPercent, 0), notes: asText(item.notes) });
  }
  db.transaction(() => {
    db.prepare('DELETE FROM production_bom_items WHERE company_id = ? AND product_id = ?').run(companyId, productId);
    const insert = db.prepare(`
      INSERT INTO production_bom_items (
        company_id, product_id, component_product_id, material_item_id, material_name, quantity_per_unit, uom, scrap_percent, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of normalized) {
      insert.run(
        companyId,
        productId,
        item.component?.id || null,
        item.materialItemId || null,
        item.materialName,
        item.quantity,
        item.uom,
        item.scrap,
        item.notes,
        nowIso(),
        nowIso(),
      );
    }
    assertNoBomCycle(db, companyId, productId);
  }).immediate();
}

function assertNoBomCycle(db, companyId, productId, path = new Set()) {
  if (path.has(productId)) throw new Error('Циклическая спецификация полуфабрикатов');
  const next = new Set(path);
  next.add(productId);
  const children = db.prepare(`SELECT component_product_id FROM production_bom_items
    WHERE company_id = ? AND product_id = ? AND component_product_id IS NOT NULL`).all(companyId, productId);
  for (const child of children) assertNoBomCycle(db, companyId, child.component_product_id, next);
}

function replaceRoutings(db, companyId, productId, routings) {
  db.prepare('DELETE FROM production_routings WHERE company_id = ? AND product_id = ?').run(companyId, productId);
  const sourceRoutings = routings.length ? routings : [{ name: 'Основной маршрут', isPrimary: true, operations: [] }];
  const insertRouting = db.prepare(`
    INSERT INTO production_routings (company_id, product_id, name, is_primary, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const insertOperation = db.prepare(`
    INSERT INTO production_routing_operations (
      company_id, routing_id, sequence_no, name, work_center, resource_code, setup_minutes, run_minutes_per_unit, queue_minutes, notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  sourceRoutings.forEach((routing, routingIndex) => {
    const routingResult = insertRouting.run(
      companyId,
      productId,
      asText(routing.name, 'Основной маршрут'),
      routing.isPrimary === false || routingIndex > 0 ? 0 : 1,
      asText(routing.notes),
      nowIso(),
      nowIso(),
    );
    const routingId = Number(routingResult.lastInsertRowid);
    parseArray(routing.operations).forEach((operation, operationIndex) => {
      const name = asText(operation.name);
      if (!name) return;
      insertOperation.run(
        companyId,
        routingId,
        asInt(operation.sequenceNo, (operationIndex + 1) * 10),
        name,
        asText(operation.workCenter),
        asText(operation.resourceCode),
        asPositiveNumber(operation.setupMinutes, 0),
        asPositiveNumber(operation.runMinutesPerUnit, 0),
        asPositiveNumber(operation.queueMinutes, 0),
        asText(operation.notes),
        nowIso(),
        nowIso(),
      );
    });
  });
}

