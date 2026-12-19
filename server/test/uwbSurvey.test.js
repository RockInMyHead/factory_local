import test from 'node:test';
import assert from 'node:assert/strict';
import { installUwbSurvey } from '../src/uwbSurvey.js';

const Database = process.getBuiltinModule?.('node:sqlite')?.DatabaseSync
  ?? (await import('better-sqlite3')).default;

const survey = {
  version: 1, mode: 'xyz', tagId: 15, tagHeight: 0, centerX: 0, centerZ: 0,
  anchors: [[0, 0, 0], [1, 0, 3], [0, 1, 4], [3, 2, 0]].map(([x, height, z], i) => ({ id: i + 21, x, height, z })),
};
const plan = { roomId: 'west', floorIndex: 0, elements: [{ id: 'keep' }], updatedAt: '2026-01-01T00:00:00.000Z' };
const body = { roomId: 'west', floorIndex: 0, expectedUpdatedAt: plan.updatedAt, expectedSurvey: null, survey };

function fixture(t) {
  const db = new Database(':memory:');
  t.after(() => db.close());
  // Node's built-in driver exposes SQL transactions via exec only.
  db.transaction ??= fn => ({
    immediate() {
      db.exec('BEGIN IMMEDIATE');
      try { const result = fn(); db.exec('COMMIT'); return result; }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    },
  });
  db.exec('CREATE TABLE warehouse_meta(company_id INTEGER, key TEXT, value TEXT, PRIMARY KEY(company_id,key))');
  const insert = db.prepare('INSERT INTO warehouse_meta VALUES (?,?,?)');
  const plans = { 'west:0': plan, 'west:1': { ...plan, floorIndex: 1 } };
  for (const id of [1, 2]) {
    insert.run(id, 'warehouse_2d_plans', JSON.stringify(plans));
    insert.run(id, 'client_saved_at', '25');
    insert.run(id, 'floor_zones', 'preserve');
  }
  const value = (key, id = 1) => db.prepare('SELECT value FROM warehouse_meta WHERE key = ? AND company_id = ?').get(key, id).value;
  const auth = () => {};
  let handler;
  installUwbSurvey({ put(path, middleware, permission, handle) {
    assert.equal(path, '/api/warehouse/uwb-survey');
    assert.equal(middleware, auth);
    assert.equal(permission, 'edit_warehouse');
    handler = handle;
  } }, { db, authMiddleware: auth, requirePermission: p => p });
  const put = (payload, companyId = 1) => {
    const response = {
      code: 200, status(v) { this.code = v; return this; }, json(v) { this.body = v; },
    };
    handler({ body: payload, user: { companyId } }, response);
    return response;
  };
  return { db, put, value, plans };
}

test('only the authorized floor receives XYZ, stale surveys and plan timestamps are rejected', t => {
  const { put, value, plans } = fixture(t);
  const result = put({ ...body, companyId: 2, survey: { ...survey, injected: 'ignored' }, sceneObjects: [] });
  assert.equal(result.code, 200);
  assert.equal(result.body.ok, true);
  const { updatedAt, clientSavedAt } = result.body;
  assert.notEqual(updatedAt, plan.updatedAt);
  assert.equal(value('client_saved_at'), String(clientSavedAt));
  assert.equal(value('client_saved_at', 2), '25');
  assert.equal(value('floor_zones'), 'preserve');
  assert.deepEqual(JSON.parse(value('warehouse_2d_plans', 2)), plans);
  const expected = { ...plans, 'west:0': { ...plan, updatedAt, uwbSurvey: survey } };
  assert.deepEqual(JSON.parse(value('warehouse_2d_plans')), expected);
  assert.equal(put({ ...body, expectedSurvey: survey }).code, 409);
  assert.equal(put({ ...body, expectedUpdatedAt: updatedAt }).code, 409);
  assert.equal(put({ ...body, roomId: 'absent' }).code, 409);
  assert.deepEqual(JSON.parse(value('warehouse_2d_plans')), expected);
  assert.equal(put({ ...body, expectedUpdatedAt: updatedAt, expectedSurvey: survey, survey: { ...survey, tagId: 16 } }).code, 200);
  assert.equal(JSON.parse(value('warehouse_2d_plans'))['west:0'].uwbSurvey.tagId, 16);
});

test('invalid IDs, dimensions, degenerate geometry and missing preconditions cannot replace a plan', t => {
  const { put, value, plans } = fixture(t);
  assert.equal(put(body, null).code, 403);
  assert.equal(put({ ...body, expectedSurvey: undefined }).code, 400);
  assert.equal(put({ ...body, expectedUpdatedAt: undefined }).code, 400);
  const changeFirst = patch => [{ ...survey.anchors[0], ...patch }, ...survey.anchors.slice(1)];
  for (const change of [
    { tagId: -1 }, { tagHeight: 1 }, { centerZ: Infinity }, { mode: 'xz' },
    { anchors: survey.anchors.slice(0, 3) }, { anchors: changeFirst({ id: 22 }) },
    { anchors: changeFirst({ id: 45 }) }, { anchors: changeFirst({ x: '1' }) },
    { anchors: changeFirst({ height: -1 }) }, { anchors: survey.anchors.map(a => ({ ...a, height: 2 })) },
  ]) assert.equal(put({ ...body, survey: { ...survey, ...change } }).code, 400);
  assert.deepEqual(JSON.parse(value('warehouse_2d_plans')), plans);
  assert.equal(value('client_saved_at'), '25');
});

test('failed compare-and-swap never advances the warehouse clock', t => {
  const { db, put, value, plans } = fixture(t);
  db.exec(`CREATE TRIGGER skip_write BEFORE UPDATE ON warehouse_meta
    WHEN OLD.key = 'warehouse_2d_plans' BEGIN SELECT RAISE(IGNORE); END`);
  assert.equal(put(body).code, 409);
  assert.deepEqual(JSON.parse(value('warehouse_2d_plans')), plans);
  assert.equal(value('client_saved_at'), '25');
});
