export function requiredPermissionForPath(path, permission) {
  if (!path.startsWith('/api/production/')) return permission;
  if (permission === 'view_warehouse') return 'view_production';
  if (permission === 'edit_warehouse') return 'edit_production';
  return permission;
}

// Preserve the access employees had before production received separate permissions.
// The marker prevents later manual revocations from being undone on server restart.
export function backfillLegacyProductionPermissions(db) {
  const usersTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'").get();
  if (!usersTable) return { skipped: true, updated: 0 };
  db.exec(`CREATE TABLE IF NOT EXISTS production_permission_migrations (
    key TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_users INTEGER NOT NULL DEFAULT 0
  )`);
  const key = 'legacy_warehouse_access_v1';
  return db.transaction(() => {
    if (db.prepare('SELECT 1 FROM production_permission_migrations WHERE key = ?').get(key)) {
      return { skipped: true, updated: 0 };
    }
    const users = db.prepare("SELECT id, permissions FROM users WHERE role = 'employee' AND company_id IS NOT NULL").all();
    const update = db.prepare('UPDATE users SET permissions = ? WHERE id = ?');
    let updated = 0;
    for (const user of users) {
      let permissions;
      try {
        permissions = JSON.parse(user.permissions || '[]');
      } catch {
        throw new Error(`Invalid permissions JSON for employee ${user.id}`);
      }
      if (!Array.isArray(permissions)) throw new Error(`Invalid permissions for employee ${user.id}`);
      const next = new Set(permissions);
      // serializeUser historically gave every company employee view_warehouse.
      next.add('view_production');
      if (next.has('edit_warehouse')) next.add('edit_production');
      if (next.size !== permissions.length) {
        update.run(JSON.stringify([...next]), user.id);
        updated += 1;
      }
    }
    db.prepare('INSERT INTO production_permission_migrations (key, updated_users) VALUES (?, ?)').run(key, updated);
    return { skipped: false, updated };
  }).immediate();
}
