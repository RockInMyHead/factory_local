import { createHash } from 'node:crypto';

export function initFulfillmentDecisionSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS production_fulfillment_decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    demand_id INTEGER NOT NULL REFERENCES production_demands(id) ON DELETE RESTRICT,
    version INTEGER NOT NULL, strategy TEXT NOT NULL CHECK(strategy IN ('stock','production','procurement')),
    plan_token TEXT NOT NULL, snapshot_json TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '',
    actor_id INTEGER, actor_label TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
    UNIQUE(company_id,demand_id,version)
  );`);
}

function hydrate(row) {
  if (!row) return null;
  const snapshot = JSON.parse(row.snapshot_json);
  return { id: row.id, version: row.version, strategy: row.strategy, notes: row.notes,
    actorLabel: row.actor_label, createdAt: row.created_at, planToken: row.plan_token,
    stockQuantity: snapshot.inventory.fromStockQuantity,
    productionQuantity: row.strategy === 'production' ? snapshot.inventory.shortageQuantity : 0 };
}

export function decorateFulfillmentPlan(db, companyId, plan, sourceProduct) {
  // Only deterministic planning inputs; decision history and timestamps cannot invalidate themselves.
  const inputs = { demand: [plan.demand.id, plan.demand.productId, plan.demand.quantity, plan.demand.uom,
    plan.demand.dueDate,plan.demand.planningStartDate, ['done','cancelled'].includes(plan.demand.status)], product: plan.product, inventory: plan.inventory,
    materials: plan.materialRequirements, capacity: plan.capacityPreview,
    specification: sourceProduct.bomItems, routing: sourceProduct.routings,
    allocationVersion: plan.supply?.allocation?.version || 0, shipped: plan.supply?.shippedQuantity || 0 };
  const planToken = createHash('sha256').update(JSON.stringify(inputs)).digest('hex');
  const rows = db.prepare('SELECT * FROM production_fulfillment_decisions WHERE company_id=? AND demand_id=? ORDER BY version DESC LIMIT 10')
    .all(companyId, plan.demand.id);
  const decision = hydrate(rows[0]);
  return { ...plan, planToken, decision: decision ? { ...decision, stale: decision.planToken !== planToken } : null,
    decisionHistory: rows.map(hydrate) };
}

export function recordFulfillmentDecision(db, companyId, demandId, payload, actor, callbacks) {
  return db.transaction(() => {
    const plan = callbacks.plan();
    if (!plan) return null;
    if (plan.product.status === 'archived') throw new Error('Нельзя подтвердить обеспечение архивного изделия');
    if (plan.demand.uom !== plan.product.uom) throw new Error('Единица потребности должна совпадать с единицей изделия');
    if (plan.inventory.demandQuantity <= 0) throw new Error('Укажите положительное количество потребности');
    if (['done','cancelled'].includes(plan.demand.status)) throw new Error('Нельзя подтвердить решение для закрытой потребности');
    callbacks.validateNoActiveOrder();
    if (!Number.isInteger(payload.version) || payload.version !== (plan.decision?.version || 0) ||
        payload.planToken !== plan.planToken) throw new Error('План или решение изменились — пересчитайте обеспечение');
    const strategy = payload.strategy;
    if (!['stock','production','procurement'].includes(strategy)) throw new Error('Выберите вариант обеспечения');
    if (strategy === 'stock' && plan.inventory.shortageQuantity > 0) throw new Error('Готового остатка недостаточно для полного покрытия');
    if (strategy !== 'stock' && plan.inventory.shortageQuantity <= 0) throw new Error('Дефицита нет — выберите покрытие готовым остатком');
    if (strategy === 'procurement' && !plan.materialRequirements.some(row => row.projectedShortageQuantity > 0)) {
      throw new Error('Нет непокрытого дефицита материалов для закупки');
    }
    if (plan.inventory.fromStockQuantity > 0 && !plan.product.skuItemId) throw new Error('Для закрепления готового остатка привяжите складской SKU изделия');
    callbacks.reserve(plan.inventory.fromStockQuantity);
    const reservedPlan = callbacks.plan();
    const { decision, decisionHistory, planToken, ...snapshot } = reservedPlan;
    db.prepare(`INSERT INTO production_fulfillment_decisions
      (company_id,demand_id,version,strategy,plan_token,snapshot_json,notes,actor_id,actor_label,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(companyId,demandId,(decision?.version || 0)+1,strategy,planToken,
      JSON.stringify(snapshot),String(payload.notes || '').trim().slice(0,2000),actor.id || null,String(actor.label || '').slice(0,300),new Date().toISOString());
    return callbacks.plan();
  }).immediate();
}

export function validateFulfillmentDecision(plan) {
  // Existing demands without a recorded choice retain the established MRP/CRP workflow.
  if (!plan.decision) return;
  if (plan.decision.stale) throw new Error('Решение диспетчера устарело — пересчитайте обеспечение и подтвердите заново');
  if (plan.decision.strategy !== 'production') throw new Error('Решение диспетчера не разрешает производство — подтвердите вариант с производством');
}
