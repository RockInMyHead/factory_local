import { isDeepStrictEqual } from 'node:util';
import { spatialLayoutIssue } from '../../shared/uwbSpatial.mjs';

const coordinate = value => Number.isFinite(value) && Math.abs(value) <= 10000;
const index = (value, max) => Number.isInteger(value) && value >= 0 && value <= max;

function readSurvey(value) {
  if (!value || value.version !== 1 || value.mode !== 'xyz' || value.tagHeight !== 0 ||
      !index(value.tagId, 255) || !coordinate(value.centerX) || !coordinate(value.centerZ) ||
      !Array.isArray(value.anchors) || value.anchors.length < 4 || value.anchors.length > 45) return null;
  const anchors = [];
  for (const a of value.anchors) {
    if (!a || !index(a.id, 44) || !coordinate(a.x) || !coordinate(a.z) ||
        !Number.isFinite(a.height) || a.height < 0 || a.height > 100) return null;
    anchors.push({ id: a.id, x: a.x, z: a.z, height: a.height });
  }
  return {
    version: 1, mode: 'xyz', tagId: value.tagId, tagHeight: 0,
    centerX: value.centerX, centerZ: value.centerZ, anchors,
  };
}

function saveSurvey(db, companyId, { roomId, floorIndex, expectedUpdatedAt, expectedSurvey }, survey) {
  return db.transaction(() => {
    const read = db.prepare('SELECT value FROM warehouse_meta WHERE company_id = ? AND key = ?');
    const original = read.get(companyId, 'warehouse_2d_plans')?.value;
    if (!original) return null;
    const plans = JSON.parse(original);
    const plan = plans?.[roomId + ':' + floorIndex];
    if (!plan || plan.roomId !== roomId || plan.floorIndex !== floorIndex ||
        plan.updatedAt !== expectedUpdatedAt || !isDeepStrictEqual(plan.uwbSurvey ?? null, expectedSurvey)) return null;

    // The full warehouse save uses client_saved_at for conflict detection.
    // Advance it together with this drawing, leaving items and other floors intact.
    const last = Number(read.get(companyId, 'client_saved_at')?.value) || 0;
    const clientSavedAt = Math.max(Date.now(), last + 1);
    plan.uwbSurvey = survey;
    plan.updatedAt = new Date(Math.max(clientSavedAt, (Date.parse(expectedUpdatedAt) || 0) + 1)).toISOString();
    // All floors share a single JSON value. Compare its original text at write
    // time so a concurrent edit anywhere in the document cannot be lost.
    const update = db.prepare(`
      UPDATE warehouse_meta SET value = ?
      WHERE company_id = ? AND key = 'warehouse_2d_plans' AND value = ?
    `).run(JSON.stringify(plans), companyId, original);
    if (update.changes !== 1) return null;
    db.prepare(`
      INSERT INTO warehouse_meta (company_id, key, value) VALUES (?, 'client_saved_at', ?)
      ON CONFLICT(company_id, key) DO UPDATE SET value = excluded.value
    `).run(companyId, String(clientSavedAt));
    return { ok: true, updatedAt: plan.updatedAt, clientSavedAt };
  }).immediate();
}

export function installUwbSurvey(app, { db, authMiddleware, requirePermission }) {
  app.put('/api/warehouse/uwb-survey', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
    if (!req.user.companyId) return res.status(403).json({ error: 'Выберите склад компании.' });
    const body = req.body;
    const survey = readSurvey(body?.survey);
    if (!survey || typeof body.roomId !== 'string' || !body.roomId.trim() ||
        !Number.isSafeInteger(body.floorIndex) || body.floorIndex < 0 ||
        typeof body.expectedUpdatedAt !== 'string' ||
        !(body.expectedSurvey === null || (body.expectedSurvey && typeof body.expectedSurvey === 'object' &&
          !Array.isArray(body.expectedSurvey)))) {
      return res.status(400).json({ error: 'Проверьте план, версию и координаты якорей.' });
    }
    try {
      const issue = spatialLayoutIssue(survey.anchors.map(a => ({ ...a, y: a.height })));
      if (issue) return res.status(400).json({ error: issue });
      const result = saveSurvey(db, req.user.companyId, body, survey);
      if (!result) return res.status(409).json({ error: 'План или расстановка изменились. Обновите план и повторите сохранение.' });
      res.json(result);
    } catch (error) {
      console.error('UWB survey update failed', error);
      res.status(500).json({ error: 'Не удалось сохранить координаты якорей.' });
    }
  });
}
