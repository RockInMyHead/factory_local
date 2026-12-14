import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { backfillLegacyProductionPermissions, requiredPermissionForPath } from '../src/productionPermissions.js';

test('legacy production rights preserve previous employee access exactly once', () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, role TEXT, company_id INTEGER, permissions TEXT);
    INSERT INTO users VALUES (1, 'employee', 1, '["view_warehouse"]');
    INSERT INTO users VALUES (2, 'employee', 1, '["edit_warehouse","scanner"]');
    INSERT INTO users VALUES (3, 'director', 1, '[]');
    INSERT INTO users VALUES (4, 'employee', NULL, '[]');`);
  assert.deepEqual(backfillLegacyProductionPermissions(db), { skipped: false, updated: 2 });
  const rows = db.prepare('SELECT permissions FROM users ORDER BY id').all().map((row) => JSON.parse(row.permissions));
  assert.deepEqual(rows[0], ['view_warehouse', 'view_production']);
  assert.deepEqual(rows[1], ['edit_warehouse', 'scanner', 'view_production', 'edit_production']);
  assert.deepEqual(rows[2], []);
  assert.deepEqual(rows[3], []);
  db.prepare("UPDATE users SET permissions = '[]' WHERE id = 1").run();
  assert.deepEqual(backfillLegacyProductionPermissions(db), { skipped: true, updated: 0 });
  assert.equal(db.prepare('SELECT permissions FROM users WHERE id = 1').get().permissions, '[]');
  db.close();
});

test('invalid legacy permissions abort the entire migration', () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, role TEXT, company_id INTEGER, permissions TEXT);
    INSERT INTO users VALUES (1, 'employee', 1, '[]');
    INSERT INTO users VALUES (2, 'employee', 1, 'invalid');`);
  assert.throws(() => backfillLegacyProductionPermissions(db), /Invalid permissions JSON/);
  assert.equal(db.prepare('SELECT permissions FROM users WHERE id = 1').get().permissions, '[]');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM production_permission_migrations').get().count, 0);
  db.close();
});

test('production endpoints require separate production permissions', () => {
  assert.equal(requiredPermissionForPath('/api/production/products', 'view_warehouse'), 'view_production');
  assert.equal(requiredPermissionForPath('/api/production/orders/3/status', 'edit_warehouse'), 'edit_production');
  assert.equal(requiredPermissionForPath('/api/warehouse/state', 'edit_warehouse'), 'edit_warehouse');
});
