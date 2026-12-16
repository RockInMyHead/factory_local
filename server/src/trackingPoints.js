// X/Z are coordinates on the warehouse floor. Missing Y is distinct from Y=0.
// PostgreSQL applies its own numbered migration before routes are installed.
export function ensureTrackingHeight(db) {
  const columns = db.prepare("PRAGMA table_info('employee_tracking_points')").all();
  if (!columns.some(column => column.name === 'y')) {
    db.exec('ALTER TABLE employee_tracking_points ADD COLUMN y REAL');
  }
}

function serializeTrackingPoint(row) {
  return {
    id: row.id,
    companyId: row.company_id,
    userId: row.user_id ?? null,
    trackerId: row.tracker_id || '',
    userLogin: row.user_login || '',
    userName: row.user_name || row.user_login || row.tracker_id || 'Сотрудник',
    userPhotoUrl: row.user_photo_url || '',
    x: Number(row.x) || 0,
    ...(Number.isFinite(row.y) ? { y: row.y } : {}),
    z: Number(row.z) || 0,
    speed: Number(row.speed) || 0,
    accuracy: Number(row.accuracy) || 0,
    source: row.source || 'tracker',
    createdAt: row.created_at,
  };
}

export function installTrackingPoints(app, { db, authMiddleware, requirePermission, trackingWindowHours, requireHeight=false, planarOnly=false }) {
  if (requireHeight && planarOnly) throw new Error('Choose a single receiver profile');
  // A pre-migration SQLite database can be opened with schema changes disabled.
  // Keep the original X/Z insert valid in that case, without discarding height.
  const hasHeight = db.prepare("PRAGMA table_info('employee_tracking_points')").all().some(c => c.name === 'y');
  app.post('/api/tracking/positions', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
    const x = Number(req.body?.x);
    const z = Number(req.body?.z);
    if (!Number.isFinite(x) || !Number.isFinite(z)) return res.status(400).json({ error: 'Нужны координаты x и z' });
    const y = req.body?.y ?? null;
    if (planarOnly && y !== null) return res.status(400).json({ error: 'Для координат с высотой y используйте приёмник XYZ.' });
    if (requireHeight && y === null) return res.status(400).json({ error: 'Приёмнику XYZ нужна высота y в метрах.' });
    if (y !== null && !Number.isFinite(y)) return res.status(400).json({ error: 'Координата y должна быть числом в метрах' });
    if (y !== null && !hasHeight) return res.status(503).json({ error: 'Требуется миграция базы для записи высоты' });
    const trackerId = String(req.body?.trackerId || '').trim().slice(0, 80);
    const userId = req.body?.userId === null || req.body?.userId === undefined || req.body?.userId === ''
      ? (trackerId ? null : req.user.sub)
      : Number(req.body.userId);
    if (userId && userId !== req.user.sub && req.user.role !== 'admin' && !req.user.permissions?.includes('manage_employees') && !req.user.permissions?.includes('manage_users')) {
      return res.status(403).json({ error: 'Нет доступа к трекингу другого сотрудника' });
    }
    const user = userId ? db.prepare('SELECT id, company_id FROM users WHERE id = ?').get(userId) : null;
    if (userId && (!user || Number(user.company_id) !== Number(req.user.companyId))) return res.status(404).json({ error: 'Сотрудник не найден в этом складе' });
    const result = db.prepare(`
      INSERT INTO employee_tracking_points (company_id, user_id, tracker_id, x, z, speed, accuracy, source${hasHeight ? ', y' : ''})
      VALUES (?, ?, ?, ?, ?, ?, ?, ?${hasHeight ? ', ?' : ''})
    `).run(
      req.user.companyId,
      userId,
      trackerId || `user:${userId || req.user.sub}`,
      x,
      z,
      Math.max(0, Number(req.body?.speed) || 0),
      Math.max(0, Number(req.body?.accuracy) || 1),
      String(req.body?.source || 'tracker').slice(0, 40),
      ...(hasHeight ? [y] : []),
    );
    const row = db.prepare(`
      SELECT tp.*, u.login AS user_login, u.full_name AS user_name, u.photo_url AS user_photo_url
      FROM employee_tracking_points tp
      LEFT JOIN users u ON u.id = tp.user_id
      WHERE tp.id = ?
    `).get(result.lastInsertRowid);
    res.status(201).json({ point: serializeTrackingPoint(row) });
  });

  app.get('/api/tracking/current', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
    const rows = db.prepare(`
      SELECT tp.*, u.login AS user_login, u.full_name AS user_name, u.photo_url AS user_photo_url
      FROM employee_tracking_points tp
      LEFT JOIN users u ON u.id = tp.user_id
      INNER JOIN (
        SELECT COALESCE(CAST(user_id AS TEXT), tracker_id) AS track_key, MAX(id) AS max_id
        FROM employee_tracking_points
        WHERE company_id = ?
          AND source <> 'demo-generator'
        GROUP BY COALESCE(CAST(user_id AS TEXT), tracker_id)
      ) latest ON latest.max_id = tp.id
      ORDER BY tp.created_at DESC
    `).all(req.user.companyId);
    res.json({ employees: rows.map(serializeTrackingPoint) });
  });

  app.get('/api/tracking/history', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
    const userId = Number(req.query.userId || 0);
    const hours = trackingWindowHours(req.query.window);
    const params = [req.user.companyId, `-${hours} hours`];
    const clauses = ['tp.company_id = ?', "tp.source <> 'demo-generator'", "tp.created_at >= datetime('now', ?)"];
    if (userId) {
      clauses.push('tp.user_id = ?');
      params.push(userId);
    }
    params.push(Math.max(20, Math.min(5000, Number(req.query.limit) || 1200)));
    const rows = db.prepare(`
      SELECT tp.*, u.login AS user_login, u.full_name AS user_name, u.photo_url AS user_photo_url
      FROM employee_tracking_points tp
      LEFT JOIN users u ON u.id = tp.user_id
      WHERE ${clauses.join(' AND ')}
      ORDER BY tp.created_at ASC, tp.id ASC
      LIMIT ?
    `).all(...params);
    res.json({ points: rows.map(serializeTrackingPoint) });
  });
}
