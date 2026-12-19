import test from 'node:test';
import assert from 'node:assert/strict';
import { createProductLifecycle } from '../src/productLifecycle.js';

test('local warehouses ignore expired trials without modifying cloud accounts', () => {
  const account = { trial_ends_at: 100, imported_count: 100 };
  const db = { prepare: () => ({ get: () => account, all: () => [] }) };
  const now = () => 200;
  const local = createProductLifecycle(db, { localWarehouse: true, now });
  const status = local.status(1);
  assert.equal(status.readonly, false);
  assert.equal(status.trialEndsAt, null);
  assert.equal(status.importRemaining, null);
  assert.deepEqual(status.blockedFeatures, []);
  assert.equal(status.pricing, undefined);
  assert.equal(local.guard({user:{role:'director',companyId:1},method:'POST',path:'/api/warehouse/state'}), false);
  assert.equal(createProductLifecycle(db, {now}).status(1).readonly, true);
});
