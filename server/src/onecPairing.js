import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

const base = '/api/onec-pairing';
const digest = (value) => createHash('sha256').update(value).digest('hex');
const newSecret = () => randomBytes(32).toString('hex');
const secretPattern = /^[a-f0-9]{64}$/;
const codePattern = /^[a-f0-9]{32}$/;
const valid = (value, pattern) => typeof value === 'string' && pattern.test(value);

export function installOnecPairing(app, { db, authMiddleware, requirePermission, gatewaySecret }) {
  if (!gatewaySecret || gatewaySecret.length < 32) return;

  db.exec(`
    CREATE TABLE IF NOT EXISTS onec_pairings (
      code TEXT PRIMARY KEY,
      device_hash TEXT NOT NULL UNIQUE,
      expires_at BIGINT NOT NULL,
      company_id BIGINT,
      connection_id TEXT,
      automatic INTEGER NOT NULL DEFAULT 0,
      publisher_hash TEXT UNIQUE,
      chat_hash TEXT UNIQUE,
      credentials_expire_at BIGINT
    )
  `);

  const start = db.transaction(() => {
    const now = Date.now();
    db.prepare('DELETE FROM onec_pairings WHERE COALESCE(credentials_expire_at, expires_at) <= ?').run(now);
    if (db.prepare('SELECT count(*) AS total FROM onec_pairings WHERE publisher_hash IS NULL').get().total >= 500) return null;
    const code = randomBytes(16).toString('hex');
    const deviceKey = newSecret();
    db.prepare('INSERT INTO onec_pairings (code, device_hash, expires_at) VALUES (?, ?, ?)').run(code, digest(deviceKey), now + 600_000);
    return { code, deviceKey };
  });

  const redeem = db.transaction((deviceKey) => {
    const now = Date.now();
    const row = db.prepare('SELECT * FROM onec_pairings WHERE device_hash = ?').get(digest(deviceKey));
    if (!row || row.expires_at <= now || row.publisher_hash) return { state: 'expired' };
    if (!row.connection_id) return { state: 'pending' };
    const publisherKey = newSecret();
    const chatKey = newSecret();
    db.prepare(`
      UPDATE onec_pairings SET publisher_hash = ?, chat_hash = ?, credentials_expire_at = ?
      WHERE code = ?
    `).run(digest(publisherKey), digest(chatKey), now + 86_400_000, row.code);
    return { state: 'connected', publisherKey, chatKey, automatic: Boolean(row.automatic) };
  });

  app.post(base + '/start', (req, res) => {
    if (!req.is('application/json')) return res.sendStatus(415);
    const pairing = start.immediate();
    return pairing ? res.json(pairing) : res.sendStatus(429);
  });

  app.post(base + '/poll', (req, res) => {
    if (!valid(req.body?.deviceKey, secretPattern)) return res.sendStatus(400);
    return res.json(redeem.immediate(req.body.deviceKey));
  });

  app.post(base + '/confirm', authMiddleware, requirePermission('manage_company'), (req, res) => {
    const { code, automatic } = req.body || {};
    if (!req.is('application/json') || !valid(code, codePattern) || typeof automatic !== 'boolean') return res.sendStatus(400);
    if (!req.user.companyId) return res.status(403).json({ error: 'Выберите аккаунт, привязанный к складу.' });
    const updated = db.prepare(`
      UPDATE onec_pairings SET company_id = ?, connection_id = ?, automatic = ?
      WHERE code = ? AND expires_at > ? AND company_id IS NULL
    `).run(req.user.companyId, randomUUID(), Number(automatic), code, Date.now());
    if (!updated.changes) return res.status(409).json({ error: 'Запрос уже использован или истёк. Откройте новое подключение в 1С.' });
    return res.json({ connected: true });
  });

  app.post(base + '/resolve', (req, res) => {
    if (!timingSafeEqual(Buffer.from(digest(req.headers.authorization || '')), Buffer.from(digest('Bearer ' + gatewaySecret)))) {
      return res.sendStatus(401);
    }
    const token = req.body?.token;
    if (!valid(token, secretPattern)) return res.sendStatus(400);
    const hash = digest(token);
    const row = db.prepare(`
      SELECT p.connection_id, p.publisher_hash FROM onec_pairings p
      JOIN companies c ON c.id = p.company_id
      WHERE (p.publisher_hash = ? OR p.chat_hash = ?) AND p.credentials_expire_at > ?
    `).get(hash, hash, Date.now());
    if (!row) return res.sendStatus(404);
    return res.json({ connectionId: row.connection_id, role: row.publisher_hash === hash ? 'publisher' : 'chat' });
  });
}
