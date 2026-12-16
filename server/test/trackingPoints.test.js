import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureTrackingHeight, installTrackingPoints } from '../src/trackingPoints.js';

// Use the Node 24 built-in SQLite adapter for isolated tests, including on
// PostgreSQL-only installations that do not build the native SQLite addon.
const Database = process.getBuiltinModule?.('node:sqlite')?.DatabaseSync
  ?? (await import('better-sqlite3')).default;

function oldDatabase(t) {
  const db = new Database(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, company_id INTEGER, login TEXT, full_name TEXT, photo_url TEXT);
    CREATE TABLE employee_tracking_points (
      id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL, user_id INTEGER, tracker_id TEXT,
      x REAL NOT NULL, z REAL NOT NULL, speed REAL, accuracy REAL, source TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    INSERT INTO employee_tracking_points(company_id, tracker_id, x, z, source)
      VALUES (1, 'board-15', 1, 2, 'tracker'), (2, 'board-15', 10, 20, 'tracker'),
             (1, 'demo', 10, 20, 'demo-generator');
  `);
  return db;
}

function routes(db, requireHeight=false, planarOnly=false) {
  const handlers = {};
  const auth = () => {};
  const register = (path, middleware, permission, handle) => {
    assert.equal(middleware, auth);
    assert.equal(permission, 'view_warehouse');
    handlers[path] = handle;
  };
  installTrackingPoints({ get: register, post: register }, {
    db, requireHeight, planarOnly, authMiddleware: auth, requirePermission: p => p, trackingWindowHours: () => 12,
  });
  return (endpoint, body = {}, status = 200) => {
    const req = { body, query: {}, user: { companyId: 1, sub: 101, role: 'employee' } };
    const res = {
      code: 200,
      status(value) { this.code = value; return this; },
      json(value) { this.body = value; },
    };
    handlers['/api/tracking/' + endpoint](req, res);
    assert.equal(res.code, status);
    return res.body;
  };
}

const point = { trackerId: 'board-15', x: -1.5, z: 2.75 };

test('dedicated X/Z station never silently drops height', t => {
  const db = oldDatabase(t);
  ensureTrackingHeight(db);
  assert.throws(() => routes(db,true,true), /single receiver/);
  const request = routes(db,false,true);
  request('positions',{...point,y:0},400);
  request('positions',{...point,y:1.75},400);
  assert.equal('y' in request('positions',point,201).point,false);
  assert.equal(request('history').points.length,2);
});

test('dedicated spatial station rejects missing height but permits an antenna on the floor', t => {
  const db = oldDatabase(t);
  ensureTrackingHeight(db);
  const request = routes(db,true);
  request('positions',point,400);
  request('positions',{...point,y:null},400);
  assert.equal(request('positions',{...point,y:0},201).point.y,0);
  assert.equal(request('current').employees[0].y,0);
});

test('height migration preserves planar history and distinguishes zero from an unknown Y', t => {
  const db = oldDatabase(t);
  ensureTrackingHeight(db);
  ensureTrackingHeight(db);
  const request = routes(db);
  const old = request('current').employees;
  assert.equal(old.length, 1);
  assert.equal('y' in old[0], false);
  for (const y of [0, 1.2345, null, undefined]) {
    const payload = y === undefined ? point : { ...point, y };
    const stored = request('positions', payload, 201).point;
    assert.equal(stored.x, point.x);
    assert.equal(stored.z, point.z);
    assert.equal(stored.y, y ?? undefined);
    assert.equal('y' in stored, y != null);
    assert.deepEqual(request('current').employees, [stored]);
    assert.deepEqual(request('history').points.at(-1), stored);
  }
  assert.deepEqual(request('history').points.map(p => p.y), [undefined, 0, 1.2345, undefined, undefined]);
});

test('invalid heights and unauthorized assignments cannot write a position', t => {
  const db = oldDatabase(t);
  ensureTrackingHeight(db);
  const request = routes(db);
  for (const y of [false, '', '2.5', [], {}, NaN, Infinity, -Infinity])
    request('positions', { ...point, y }, 400);
  request('positions', { ...point, y: 1.2, userId: 102 }, 403);
  assert.equal(request('history').points.length, 1);
});

test('legacy SQLite with migration disabled keeps X/Z writes but rejects dropping Y', t => {
  const request = routes(oldDatabase(t));
  request('positions', point, 201);
  request('positions', { ...point, y: 0 }, 503);
  assert.equal(request('history').points.length, 2);
  assert.equal('y' in request('current').employees[0], false);
});
