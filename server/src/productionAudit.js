export function initProductionAuditSchema(db) {
  const columns = db.pragma('table_info(production_stock_movements)').map(row => row.name);
  if (!columns.includes('audit_event_id')) db.exec("ALTER TABLE production_stock_movements ADD COLUMN audit_event_id TEXT NOT NULL DEFAULT ''");
  if (!columns.includes('audit_delivered_at')) db.exec('ALTER TABLE production_stock_movements ADD COLUMN audit_delivered_at TEXT');
  // Give pre-existing journal rows a durable identity once, including after restart.
  db.exec("UPDATE production_stock_movements SET audit_event_id = lower(hex(randomblob(16))) WHERE audit_event_id = ''");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_production_audit_identity ON production_stock_movements(audit_event_id) WHERE audit_event_id != ''; CREATE INDEX IF NOT EXISTS idx_production_audit_pending ON production_stock_movements(id) WHERE audit_delivered_at IS NULL");
}

export function flushProductionAudit(db, auditDb, limit = 200) {
  if (!db.pragma('table_info(production_stock_movements)').some(row => row.name === 'audit_delivered_at')) return 0;
  const rows = db.prepare('SELECT * FROM production_stock_movements WHERE audit_delivered_at IS NULL ORDER BY id LIMIT ?').all(limit);
  if (!rows.length) return 0;
  const insert = auditDb.prepare(`INSERT INTO warehouse_movements
    (event_id, company_id, user_id, user_login, movement_type, item_id, item_name, quantity,
     from_location, to_location, from_json, to_json, request_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(event_id) DO NOTHING`);
  // Commit audit first. A crash before acknowledging in the main DB is safe:
  // the stable event_id makes replay a no-op in the audit DB.
  auditDb.transaction(() => {
    for (const row of rows) {
      if (!row.audit_event_id) throw new Error('Production movement has no durable audit identity');
      const incoming = row.quantity_delta > 0;
      const warehouse = { kind: 'warehouse', label: 'Склад (адрес не зафиксирован)' };
      const external = ['customer_shipment','customer_return'].includes(row.reference_type)
        ? { kind: 'customer', label: `Клиент · операция #${row.reference_id}` }
        : row.movement_type === 'purchase_receipt'
        ? { kind: 'supplier', label: `Поставка #${row.reference_id}` }
        : { kind: 'production', label: `Производство · заказ #${row.reference_id}` };
      const from = incoming ? external : warehouse;
      const to = incoming ? warehouse : external;
      insert.run(`production:${row.audit_event_id}`, row.company_id, row.actor_id, row.actor_label || 'system',
        incoming ? 'receipt' : 'shipment', row.item_id, row.item_name, Math.abs(row.quantity_delta),
        from.label, to.label, JSON.stringify(from), JSON.stringify(to),
        `production:${row.reference_type}:${row.reference_id}`, row.created_at);
    }
  }).immediate();
  db.transaction(() => {
    const acknowledge = db.prepare('UPDATE production_stock_movements SET audit_delivered_at = ? WHERE id = ? AND audit_event_id = ? AND audit_delivered_at IS NULL');
    const timestamp = new Date().toISOString();
    for (const row of rows) acknowledge.run(timestamp, row.id, row.audit_event_id);
  }).immediate();
  return rows.length;
}
