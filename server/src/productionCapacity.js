const round = (value) => Math.round(value * 1000) / 1000;
import {initResourceSchema,resourceCalendar,resourceCenterCapacity} from './productionResources.js';

export function initCapacitySchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS production_work_centers (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL, shift_minutes REAL NOT NULL, shifts_per_day INTEGER NOT NULL,
      resource_count INTEGER NOT NULL, working_days TEXT NOT NULL,
      UNIQUE(company_id, name)
    );
    CREATE TABLE IF NOT EXISTS production_capacity_exceptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      work_center_id INTEGER NOT NULL REFERENCES production_work_centers(id) ON DELETE CASCADE,
      date TEXT NOT NULL, available_minutes REAL NOT NULL, reason TEXT NOT NULL DEFAULT '',
      UNIQUE(company_id, work_center_id, date)
    );
    CREATE TABLE IF NOT EXISTS production_capacity_reservations (
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE, order_id INTEGER NOT NULL REFERENCES production_orders(id) ON DELETE CASCADE,
      work_center TEXT NOT NULL, date TEXT NOT NULL, minutes REAL NOT NULL,
      PRIMARY KEY(company_id, order_id, work_center, date)
    );
    CREATE INDEX IF NOT EXISTS idx_production_capacity_dates ON production_capacity_reservations(company_id, date, work_center);
  `);
  const migrations = {
    production_crp_runs: { planning_start_date: "TEXT NOT NULL DEFAULT ''" },
    production_crp_items: {
      gross_minutes: 'REAL NOT NULL DEFAULT 0', reserved_minutes: 'REAL NOT NULL DEFAULT 0',
      configured: 'INTEGER NOT NULL DEFAULT 0', daily_plan_json: "TEXT NOT NULL DEFAULT '[]'",
    },
  };
  for (const [table, fields] of Object.entries(migrations)) {
    const columns = db.prepare(`PRAGMA table_info('${table}')`).all().map((row) => row.name);
    for (const [column, type] of Object.entries(fields)) {
      if (!columns.includes(column)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
        if (column === 'gross_minutes') db.exec('UPDATE production_crp_items SET gross_minutes = available_minutes');
      }
    }
  }
  initResourceSchema(db);
}

function serializeCenter(row) {
  return { id: row.id, name: row.name, shiftMinutes: row.shift_minutes, shiftsPerDay: row.shifts_per_day,
    resourceCount: row.resource_count, workingDays: JSON.parse(row.working_days) };
}

export function listWorkCenters(db, companyId) {
  return db.prepare('SELECT * FROM production_work_centers WHERE company_id = ? ORDER BY name').all(companyId).map(serializeCenter);
}

export function saveWorkCenter(db, companyId, payload = {}) {
  const name = String(payload.name || '').trim();
  const shiftMinutes = Number(payload.shiftMinutes);
  const shiftsPerDay = Number(payload.shiftsPerDay);
  const resourceCount = Number(payload.resourceCount);
  const days = payload.workingDays;
  if (!name) throw new Error('Укажите название рабочего центра');
  if (!Number.isFinite(shiftMinutes) || shiftMinutes <= 0 || !Number.isInteger(shiftsPerDay) || shiftsPerDay < 1 || shiftMinutes * shiftsPerDay > 1440) {
    throw new Error('Укажите длительность и число смен: не более 1440 минут в сутки на один ресурс');
  }
  if (!Number.isInteger(resourceCount) || resourceCount < 1 || resourceCount > 1000) throw new Error('Количество ресурсов должно быть от 1 до 1000');
  if (!Array.isArray(days) || days.some((day) => !Number.isInteger(day) || day < 1 || day > 7)) throw new Error('Рабочие дни должны быть от 1 (пн) до 7 (вс)');
  db.prepare(`INSERT INTO production_work_centers (company_id, name, shift_minutes, shifts_per_day, resource_count, working_days)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(company_id, name) DO UPDATE SET shift_minutes = excluded.shift_minutes,
    shifts_per_day = excluded.shifts_per_day, resource_count = excluded.resource_count, working_days = excluded.working_days`)
    .run(companyId, name, shiftMinutes, shiftsPerDay, resourceCount, JSON.stringify([...new Set(days)].sort()));
  return listWorkCenters(db, companyId).find((row) => row.name === name);
}

export function listCapacityExceptions(db, companyId) {
  return db.prepare(`SELECT e.*, c.name FROM production_capacity_exceptions e
    JOIN production_work_centers c ON c.id = e.work_center_id AND c.company_id = e.company_id
    WHERE e.company_id = ? ORDER BY e.date, c.name`).all(companyId)
    .map((row) => ({ id: row.id, workCenterName: row.name, date: row.date, availableMinutes: row.available_minutes, reason: row.reason }));
}

export function saveCapacityException(db, companyId, payload = {}) {
  const center = db.prepare('SELECT id FROM production_work_centers WHERE company_id = ? AND name = ?').get(companyId, String(payload.workCenterName || '').trim());
  if (!center) throw new Error('Рабочий центр не найден');
  const date = validatePlanningDate(payload.date);
  const minutes = Number(payload.availableMinutes);
  if (!Number.isFinite(minutes) || minutes < 0 || minutes > 1440000) throw new Error('Укажите неотрицательную доступную мощность в минутах');
  db.prepare(`INSERT INTO production_capacity_exceptions (company_id, work_center_id, date, available_minutes, reason)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(company_id, work_center_id, date) DO UPDATE SET available_minutes = excluded.available_minutes, reason = excluded.reason`)
    .run(companyId, center.id, date, minutes, String(payload.reason || '').trim());
  return listCapacityExceptions(db, companyId).find((row) => row.workCenterName === String(payload.workCenterName || '').trim() && row.date === date);
}

export function deleteCapacityException(db, companyId, id) {
  return db.prepare('DELETE FROM production_capacity_exceptions WHERE company_id = ? AND id = ?').run(companyId, id).changes > 0;
}

export function validatePlanningDate(value) {
  const date = String(value || '').trim();
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) throw new Error('Укажите корректную дату планирования');
  return date;
}

export function planningWindow(startDate, dueDate) {
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const part = (type) => parts.find((entry) => entry.type === type).value;
  const start = validatePlanningDate(startDate || `${part('year')}-${part('month')}-${part('day')}`);
  const end = validatePlanningDate(dueDate || start);
  if (end < start) throw new Error('Срок потребности раньше начала планирования');
  if ((Date.parse(end) - Date.parse(start)) / 86400000 > 365) throw new Error('Период CRP не должен превышать 366 дней');
  return { start, end };
}

function datesBetween(start, end) {
  const dates = [];
  for (let time = Date.parse(start); time <= Date.parse(end); time += 86400000) dates.push(new Date(time).toISOString().slice(0, 10));
  return dates;
}

function capacityOnDate(center, date, exceptions) {
  if (!center) return 0;
  const override = exceptions.get(`${center.name}:${date}`);
  if (override !== undefined) return override;
  const day = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
  return center.workingDays.includes(day) ? center.shiftMinutes * center.shiftsPerDay * center.resourceCount : 0;
}

export function planCapacity(db, companyId, requirements, start, end, excludeOrderId = null) {
  const centers = new Map(listWorkCenters(db, companyId).map((row) => [row.name, row]));
  const exceptions = new Map(listCapacityExceptions(db, companyId).map((row) => [`${row.workCenterName}:${row.date}`, row.availableMinutes]));
  const booked = new Map();
  const carryOver = new Map();
  const addBooked = (name, date, minutes) => {
    const key = `${name}:${date}`;
    booked.set(key, (booked.get(key) || 0) + minutes);
  };
  const reservations = db.prepare(`SELECT r.work_center, r.date, SUM(r.minutes) AS minutes
    FROM production_capacity_reservations r JOIN production_orders o ON o.id = r.order_id AND o.company_id = r.company_id
    WHERE r.company_id = ? AND o.status IN ('released', 'in_progress') AND r.date BETWEEN ? AND ?
      AND (? IS NULL OR o.id != ?) GROUP BY r.work_center, r.date`).all(companyId, start, end, excludeOrderId, excludeOrderId);
  for (const row of reservations) addBooked(row.work_center, row.date, row.minutes);
  const overdue = db.prepare(`SELECT r.work_center, SUM(r.minutes) AS minutes
    FROM production_capacity_reservations r JOIN production_orders o ON o.id = r.order_id AND o.company_id = r.company_id
    WHERE r.company_id = ? AND o.status IN ('released', 'in_progress') AND r.date < ?
      AND (? IS NULL OR o.id != ?) GROUP BY r.work_center`).all(companyId, start, excludeOrderId, excludeOrderId);
  for (const row of overdue) carryOver.set(row.work_center, row.minutes);
  // Older active orders have no daily reservations. Conservatively charge their saved load on the deadline.
  const legacy = db.prepare(`SELECT i.work_center, i.total_minutes, COALESCE(NULLIF(o.due_date, ''), SUBSTR(o.created_at, 1, 10)) AS date
    FROM production_orders o JOIN production_crp_items i ON i.crp_run_id = o.crp_run_id AND i.company_id = o.company_id
    WHERE o.company_id = ? AND o.status IN ('released', 'in_progress') AND (? IS NULL OR o.id != ?)
      AND NOT EXISTS (SELECT 1 FROM production_capacity_reservations r WHERE r.company_id = o.company_id AND r.order_id = o.id)`)
    .all(companyId, excludeOrderId, excludeOrderId);
  for (const row of legacy) {
    if (row.date < start) carryOver.set(row.work_center, (carryOver.get(row.work_center) || 0) + row.total_minutes);
    else if (row.date <= end) addBooked(row.work_center, row.date, row.total_minutes);
  }

  const dates = datesBetween(start, end);
  return requirements.map((row) => {
    const center = centers.get(row.workCenter);
    let remaining = row.totalMinutes;
    let backlog = carryOver.get(row.workCenter) || 0;
    let grossMinutes = 0;
    let reservedMinutes = 0;
    let availableMinutes = 0;
    const dailyPlan = dates.map((date) => {
      const gross = resourceCenterCapacity(db,companyId,row.workCenter,date,capacityOnDate(center, date, exceptions));
      const reserved = (booked.get(`${row.workCenter}:${date}`) || 0) + backlog;
      const available = Math.max(0, gross - reserved);
      backlog = Math.max(0, reserved - gross);
      const allocated = Math.min(remaining, available);
      remaining = round(Math.max(0, remaining - allocated));
      grossMinutes += gross;
      reservedMinutes += Math.min(gross, reserved);
      availableMinutes += available;
      return { date, grossMinutes: round(gross), reservedMinutes: round(reserved), availableMinutes: round(available), allocatedMinutes: round(allocated) };
    });
    const resources=(row.resourceRequirements||[]).map(requirement=>{
      const calendar=resourceCalendar(db,companyId,row.workCenter,requirement.resourceCode,start,end,excludeOrderId);
      return{...requirement,...calendar,overloadMinutes:round(Math.max(0,requirement.totalMinutes-calendar.availableMinutes))};
    });
    return { ...row, resources, configured: Boolean(center)&&resources.every(r=>r.configured), grossMinutes: round(grossMinutes), reservedMinutes: round(reservedMinutes),
      availableMinutes: round(availableMinutes), overloadMinutes: round(Math.max(remaining,...resources.map(r=>r.overloadMinutes))),
      loadPercent: availableMinutes > 0 ? round(row.totalMinutes / availableMinutes * 100) : 0, dailyPlan };
  });
}

export function reserveOrderCapacity(db, companyId, order) {
  const run = db.prepare('SELECT * FROM production_crp_runs WHERE company_id = ? AND id = ?').get(companyId, order.crp_run_id);
  if (!run) throw new Error('CRP заказа не найден');
  const rows = db.prepare('SELECT work_center AS workCenter, total_minutes AS totalMinutes FROM production_crp_items WHERE company_id = ? AND crp_run_id = ?').all(companyId, run.id);
  if (order.quantity > 0 && !rows.length) throw new Error('В заказе нет операций CRP — заполните Routing и создайте заказ заново');
  if (order.quantity > 0 && rows.some((row) => row.totalMinutes <= 0)) throw new Error('В заказе нет норм времени CRP — заполните Routing и создайте заказ заново');
  const today = planningWindow().start;
  const savedStart = run.planning_start_date || order.due_date || today;
  const window = planningWindow(savedStart < today ? today : savedStart, order.due_date);
  const operations = db.prepare('SELECT * FROM production_order_operations WHERE company_id = ? AND order_id = ? ORDER BY position')
    .all(companyId, order.id);
  if (operations.length) {
    const allocated = new Map();
    const resourceAllocated=new Map();
    const slots = [];
    const dates = new Map();
    let cursor = window.start;
    for (const operation of operations) {
      let remaining = round(operation.planned_minutes);
      if (remaining <= 0) throw new Error(`Для операции «${operation.name}» не задано плановое время`);
      const capacity = planCapacity(db, companyId, [{ workCenter: operation.work_center, totalMinutes: remaining,
        resourceRequirements:operation.resource_code?[{resourceCode:operation.resource_code,totalMinutes:remaining}]:[] }], cursor, window.end, order.id)[0];
      if (!capacity.configured) throw new Error(`Рабочий центр «${operation.work_center}» не настроен`);
      let first = '';
      let last = '';
      for (const day of capacity.dailyPlan) {
        const key = `${operation.work_center}:${day.date}`;
        const resourceKey=`${operation.work_center}:${operation.resource_code}:${day.date}`;
        const resourceDay=capacity.resources?.[0]?.dailyPlan.find(d=>d.date===day.date);
        const free = Math.max(0, Math.min(day.availableMinutes - (allocated.get(key) || 0),
          resourceDay?resourceDay.availableMinutes-(resourceAllocated.get(resourceKey)||0):Infinity));
        const minutes = round(Math.min(remaining, free));
        if (minutes <= 0) continue;
        first ||= day.date;
        last = day.date;
        remaining = round(remaining - minutes);
        allocated.set(key, round((allocated.get(key) || 0) + minutes));
        if(operation.resource_code)resourceAllocated.set(resourceKey,round((resourceAllocated.get(resourceKey)||0)+minutes));
        slots.push({ operationId: operation.id, date: day.date, minutes });
        if (remaining <= 0) break;
      }
      if (remaining > 0) throw new Error(`Недостаточно мощности для операции «${operation.name}» до срока заказа`);
      dates.set(operation.id, { first, last });
      cursor = last;
    }
    db.prepare('DELETE FROM production_capacity_reservations WHERE company_id = ? AND order_id = ?').run(companyId, order.id);
    db.prepare('DELETE FROM production_operation_calendar_slots WHERE company_id = ? AND order_id = ?').run(companyId, order.id);
    const insertReservation = db.prepare('INSERT INTO production_capacity_reservations (company_id, order_id, work_center, date, minutes) VALUES (?, ?, ?, ?, ?)');
    for (const [key, minutes] of allocated) {
      const divider = key.lastIndexOf(':');
      insertReservation.run(companyId, order.id, key.slice(0, divider), key.slice(divider + 1), minutes);
    }
    const insertSlot = db.prepare('INSERT INTO production_operation_calendar_slots (company_id, order_id, operation_id, date, minutes) VALUES (?, ?, ?, ?, ?)');
    for (const slot of slots) insertSlot.run(companyId, order.id, slot.operationId, slot.date, slot.minutes);
    const updateOperation = db.prepare('UPDATE production_order_operations SET planned_start_date = ?, planned_end_date = ? WHERE company_id = ? AND order_id = ? AND id = ?');
    for (const [operationId, date] of dates) updateOperation.run(date.first, date.last, companyId, order.id, operationId);
    return;
  }
  const plan = planCapacity(db, companyId, rows, window.start, window.end, order.id);
  if (plan.some((row) => !row.configured || row.overloadMinutes > 0)) throw new Error('Недостаточно мощности для выпуска заказа — пересчитайте CRP или измените календарь');
  db.prepare('DELETE FROM production_capacity_reservations WHERE company_id = ? AND order_id = ?').run(companyId, order.id);
  const insert = db.prepare('INSERT INTO production_capacity_reservations (company_id, order_id, work_center, date, minutes) VALUES (?, ?, ?, ?, ?)');
  for (const row of plan) for (const day of row.dailyPlan) {
    if (day.allocatedMinutes > 0) insert.run(companyId, order.id, row.workCenter, day.date, day.allocatedMinutes);
  }
}
