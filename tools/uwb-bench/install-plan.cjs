'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual: same } = require('node:util');
const { anchorLayout } = require('./bench-fix.cjs');

const fields = ['shelves', 'pallets', 'boxes', 'items', 'floorZones', 'sceneObjects'];

function surveyBounds(anchors,stand) {
  // Retain the old drawing on its original plan. A survey along 22–24
  // has a different origin and dimensions. Allow margin around all anchors.
  if (stand.sides?.['21-23'] != null) return {width:3.368,depth:6.211,centerX:.934,centerZ:2.3555};
  const bounds = (key, minimum) => {
    const values=Object.values(anchors).map(p=>p[key]);
    const lo=Math.min(...values), hi=Math.max(...values);
    return [Math.max(minimum,Math.ceil((hi-lo+1.5)*10)/10),Math.round((hi+lo)*100)/200];
  };
  const [width,centerX]=bounds('x',3.4), [depth,centerZ]=bounds('z',6.8);
  return {width,depth,centerX,centerZ};
}

// Build the drawing without loading credentials or connecting to the API.
function planForStand(stand) {
  const spatial = stand.mode === 'xyz';
  const positions = anchorLayout(stand);
  const roomId = (spatial ? 'uwb_bench_xyz_' : 'uwb_bench_') + stand.tagId;
  const name = 'Стенд UWB · зона измерений' + (spatial ? ' XYZ' : '');
  const floorPlan = surveyBounds(positions,stand);
  const room = { id: roomId, name, floors: 1, floorPlan };
  const { width, depth, centerX, centerZ } = floorPlan;
  if (width > 160 || depth > 160) throw Error('Survey exceeds the warehouse floor size limit');
  const anchors = [21, 22, 23, 24].map(id => {
    const { x, y, z } = positions[id];
    if (!Number.isFinite(x) || !Number.isFinite(z) ||
        Math.abs(x - centerX) > width / 2 || Math.abs(z - centerZ) > depth / 2)
      throw Error('Anchor outside the surveyed area');
    return { id, x: x === 0 ? 0 : x, z: z === 0 ? 0 : z, height: spatial ? y : 0 };
  });
  const plan = {
    roomId, floorIndex: 0, width, depth, updatedAt: new Date().toISOString(),
    elements: [{ id: 'uwb_survey_frame', kind: 'zone', zoneKind: 'free',
      label: 'Зона измерений', x: centerX, z: centerZ, width, depth, rotation: 0 }],
    uwbSurvey: { version: 1, ...(spatial ? {mode:'xyz'} : {}),
      tagId: stand.tagId, centerX, centerZ, tagHeight: 0, anchors },
  };
  return {room,plan};
}

async function install() {
  const { addr, priv, xyzOnly, xzOnly } = require('./lab.cjs');
  const { login, cfg, request } = require('./api.cjs');
  const stand = require('./private/uwb.json');
  if (xyzOnly && stand.mode!=='xyz') throw Error('XYZ-only installation requires a spatial survey');
  if (xzOnly && stand.mode==='xyz') throw Error('X/Z installation requires a planar survey');
  if (addr !== (xyzOnly?'http://127.0.0.1:3102':'http://127.0.0.1:3101') || !Number.isSafeInteger(stand.companyId) ||
      stand.companyId <= 0 || !Number.isInteger(stand.tagId) || stand.tagId < 0 || stand.tagId > 255)
    throw Error('Unexpected stand');
  const {room,plan} = planForStand(stand);
  const {id:roomId,name,floorPlan} = room;
  const key = roomId + ':0';
  const { user, token } = await login('uwb', cfg.ui);
  if (user.login !== 'uwb' || user.companyId !== stand.companyId || user.companyName !== 'Стенд UWB' ||
      !(user.role === 'director' || user.permissions?.includes('edit_warehouse')))
    throw Error('Unexpected tenant or insufficient permission');
  const read = () => request('warehouse/state', token);
  const before = await read();
  const rooms = before.rooms ?? [];
  const plans = before.warehouse2DPlans ?? {};
  if (!Array.isArray(rooms) || !plans || typeof plans !== 'object' || Array.isArray(plans) ||
      fields.some(k => !Array.isArray(before[k])) || !Number.isSafeInteger(before.clientSavedAt))
    throw Error('Unexpected warehouse format');
  const existing = plans[key];
  if (existing && same(existing.uwbSurvey, plan.uwbSurvey) &&
      existing.roomId === roomId && existing.floorIndex === 0 && rooms.some(r => r.id === roomId)) {
    console.log(JSON.stringify({ result: 'already installed', key, survey: existing.uwbSurvey }));
    return;
  }
  if (rooms.some(r => r.id === roomId || r.name === name) || Object.hasOwn(plans, key) ||
      Object.values(plans).some(p => p?.roomId === roomId) ||
      fields.some(k => before[k].some(row => row.roomId === roomId)))
    throw Error('Room or plan conflict, no changes made');
  if (!rooms.length && (fields.some(k => before[k].length) || Object.keys(plans).length || before.floorPlan))
    throw Error('Unassigned warehouse data, no changes made');
  const backup = path.join(priv, 'warehouse-before-uwb-' + Date.now() + '.json');
  fs.writeFileSync(backup, JSON.stringify(before, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  if (!same(JSON.parse(fs.readFileSync(backup, 'utf8')), before)) throw Error('Snapshot backup mismatch');
  console.log('Backup:', backup);

  // Keep the active floor in its room when changing the default selection.
  const oldRooms = rooms.map(r => r.id === before.activeRoomId && !r.floorPlan && before.floorPlan
    ? { ...r, floorPlan: before.floorPlan } : r);
  const next = {
    ...before, rooms: [...oldRooms, room], floorPlan,
    activeRoomId: roomId, activeFloorIndex: 0, warehouse2DPlans: { ...plans, [key]: plan },
    clientSavedAt: Math.max(Date.now(), before.clientSavedAt + 1),
  };
  if (!same(before, await read())) throw Error('Warehouse changed during preparation, no changes made');
  const reply = await fetch(addr + '/api/warehouse/state', {
    method: 'PUT', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(next),
  });
  if (reply.status === 409) throw Error('Concurrent update rejected. No retry performed.');
  if (reply.status !== 200 || !(await reply.json()).ok)
    throw Error('Save failed, HTTP ' + reply.status + '. Verify the warehouse before retrying.');
  const saved = await read();
  if (saved.activeRoomId !== roomId || saved.activeFloorIndex !== 0 ||
      !same(saved.warehouse2DPlans, next.warehouse2DPlans) || !same(saved.rooms, next.rooms) ||
      !same(saved.floorPlan, floorPlan) || fields.some(k => !same(saved[k], before[k])))
    throw Error('Warehouse read-back mismatch. Check the backup and current state.');
  console.log(JSON.stringify({ result: 'installed', key, name, floorPlan, survey: plan.uwbSurvey }));
}

module.exports = {planForStand};
if (require.main === module) install().catch(error => {
  console.error(error.message.slice(0, 170));
  process.exitCode = 1;
});
