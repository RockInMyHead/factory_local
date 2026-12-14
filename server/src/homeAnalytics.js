import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomBytes, createHmac } from 'node:crypto';

const stageTypes = ['home', 'demo', 'form_start', 'proposal_success'];
export function classifySource(source, host, ownHost = 'open-factory.ru') {
  const value = typeof source === 'string' ? source.toLowerCase() : '';
  const ref = typeof host === 'string' ? host.toLowerCase() : '';
  if (value) return value === 'yandex' ? 'Яндекс' : value === 'google' ? 'Google' : ['telegram', 'tg'].includes(value) ? 'Telegram' : 'Другие кампании';
  if (value === 'yandex' || /(^|\.)yandex\.(ru|com)$/.test(ref)) return 'Яндекс';
  if (value === 'google' || /(^|\.)google\.[a-z.]+$/.test(ref)) return 'Google';
  if (['telegram', 'tg'].includes(value) || ['t.me', 'telegram.org'].includes(ref)) return 'Telegram';
  if (value) return 'Другие кампании';
  if (ref && ref !== ownHost && ref !== `www.${ownHost}`) return 'Другие сайты';
  return 'Прямые / неизвестно';
}

export function createHomeAnalytics({ file, now = () => new Date() }) {
  let state;
  let queue = Promise.resolve();
  const recent = new Map();
  async function load() {
    if (state) return;
    try {
      const value = JSON.parse(await readFile(file, 'utf8'));
      if (value.version !== 1 || !value.secret || !value.days) throw new Error('Invalid storage');
      state = value;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      state = { version: 1, secret: randomBytes(32).toString('hex'), days: {}, startedAt: now().toISOString() };
    }
  }
  function serial(action) { const result = queue.then(action); queue = result.catch(() => {}); return result; }
  function today() { return now().toLocaleDateString('sv-SE', { timeZone: 'Europe/Moscow' }); }
  return {
    record(visitor, event, metadata = {}) { return serial(async () => {
      await load();
      const stamp = now().getTime();
      for (const [key, value] of recent) if (stamp - value.time > 60000) recent.delete(key);
      const hash = createHmac('sha256', state.secret).update(visitor).digest('hex');
      const type = metadata.type || 'home';
      if (!stageTypes.includes(type)) throw new Error('Invalid event type');
      const previous = recent.get(hash);
      if (previous?.events.has(event)) return;
      if ((previous?.events.size || 0) >= 20 || (!previous && recent.size >= 10000)) return;
      const date = today(); const next = { ...state, days: { ...state.days } };
      const day = next.days[date] || { views: 0, visitors: {} };
      if (!day.visitors[hash] && Object.keys(day.visitors).length >= 50000) throw new Error('Daily limit');
      const sessions = { ...(day.sessions || {}) };
      const sessionHash = metadata.sessionId ? createHmac('sha256', state.secret).update(`${visitor}:${metadata.sessionId}`).digest('hex') : null;
      // Conversion events can arrive before the home request; keep flags but count only sessions with home.
      if (sessionHash) {
        if (!sessions[sessionHash] && Object.keys(sessions).length >= 50000) throw new Error('Daily session limit');
        const previousSession = sessions[sessionHash] || { stages: {}, source: 'Прямые / неизвестно' };
        sessions[sessionHash] = { ...previousSession, stages: { ...previousSession.stages, [type]: true },
          source: type === 'home' && !previousSession.stages.home ? classifySource(metadata.source, metadata.referrerHost, metadata.ownHost) : previousSession.source };
      }
      next.days[date] = { ...day, views: day.views + (type === 'home' ? 1 : 0), visitors: type === 'home' ? { ...day.visitors, [hash]: true } : day.visitors, sessions };
      next.detailStartedAt ||= metadata.sessionId ? now().toISOString() : undefined;
      const cutoff = new Date(`${date}T12:00:00Z`); cutoff.setUTCDate(cutoff.getUTCDate() - 89);
      for (const key of Object.keys(next.days)) if (key < cutoff.toISOString().slice(0, 10)) delete next.days[key];
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      await writeFile(`${file}.tmp`, JSON.stringify(next), { mode: 0o600 });
      await rename(`${file}.tmp`, file); state = next;
      const record = previous || { time: stamp, events: new Set() };
      record.events.add(event); recent.set(hash, record);
    }); },
    report(days) { return serial(async () => {
      await load(); const start = new Date(`${today()}T12:00:00Z`); start.setUTCDate(start.getUTCDate() - days + 1);
      const unique = new Set();
      const sessions = new Map();
      const points = Array.from({ length: days }, (_, index) => {
        const date = new Date(start); date.setUTCDate(date.getUTCDate() + index);
        const label = date.toISOString().slice(0, 10); const day = state.days[label];
        Object.keys(day?.visitors || {}).forEach(value => unique.add(value));
        for (const [key, value] of Object.entries(day?.sessions || {})) {
          const previous = sessions.get(key);
          sessions.set(key, { source: previous?.stages.home ? previous.source : value.source, stages: { ...previous?.stages, ...value.stages } });
        }
        return { date: label, users: Object.keys(day?.visitors || {}).length, views: day?.views || 0 };
      });
      const tracked = [...sessions.values()].filter(session => session.stages.home);
      const sources = Object.entries(tracked.reduce((counts, session) => { counts[session.source] = (counts[session.source] || 0) + 1; return counts; }, {})).map(([name, sessions]) => ({ name, sessions })).sort((a, b) => b.sessions - a.sessions);
      const count = type => tracked.filter(session => session.stages[type]).length;
      return { days: points, users: unique.size, views: points.reduce((sum, point) => sum + point.views, 0), sources,
        funnel: { home: tracked.length, demo: count('demo'), formStart: tracked.filter(session => session.stages.form_start || session.stages.proposal_success).length, proposalSuccess: count('proposal_success') },
        detailStartedAt: state.detailStartedAt || null, sampled: false, startedAt: state.startedAt, updatedAt: now().toISOString(), source: 'internal' };
    }); },
  };
}

export function installHomeAnalytics(app, { authMiddleware, adminOnly, productDb, env = process.env }) {
  const store = createHomeAnalytics({ file: env.HOME_ANALYTICS_FILE || join(dirname(env.DB_PATH || 'data/warehouse.db'), 'home-analytics.json') });
  app.post('/api/analytics/home-view', async (req, res) => {
    const origin = req.get('origin');
    const expected = new URL(env.PUBLIC_APP_URL || 'https://open-factory.ru').origin;
    if (origin !== expected) return res.status(403).json({ error: 'Недопустимый источник' });
    const { visitorId, eventId, sessionId, type, source, referrerHost } = req.body || {};
    const valid = value => typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value);
    if (!valid(visitorId) || !valid(eventId)) return res.status(400).json({ error: 'Некорректное событие' });
    if ((sessionId !== undefined && !valid(sessionId)) || (type !== undefined && !stageTypes.includes(type)) || (type && type !== 'home' && !sessionId)) return res.status(400).json({ error: 'Некорректный этап' });
    const cleanSource = typeof source === 'string' && /^[a-z0-9_-]{1,40}$/i.test(source) ? source : undefined;
    const cleanHost = typeof referrerHost === 'string' && /^[a-z0-9.-]{1,253}$/i.test(referrerHost) ? referrerHost : undefined;
    try { await store.record(visitorId, eventId, { sessionId, type, source: cleanSource, referrerHost: cleanHost, ownHost: new URL(expected).hostname }); return res.sendStatus(204); }
    catch { return res.status(503).json({ error: 'Учёт посещений временно недоступен' }); }
  });
  app.get('/api/admin/home-analytics', authMiddleware, adminOnly, async (req, res) => {
    res.set('Cache-Control', 'no-store'); const days = Number(req.query.days ?? 30);
    if (![7, 30, 90].includes(days)) return res.status(400).json({ error: 'Выберите период 7, 30 или 90 дней.' });
    try {
      const report = await store.report(days);
      const from = Date.parse(report.days[0].date + 'T00:00:00+03:00');
      const until = from + days * 86400000;
      // Count completed signups and recorded warehouse actions, excluding automatic events.
      const activity = productDb.prepare(`
        SELECT date(timestamp / 1000, 'unixepoch', '+3 hours') AS date,
               sum(event = 'signup_completed') AS registrations,
               sum(event <> 'signup_completed') AS actions
        FROM product_events
        WHERE timestamp >= ? AND timestamp < ?
          AND event IN ('signup_completed', 'zone_created', 'rack_created', 'item_added',
                        'search_used', 'qr_opened', 'qr_printed', 'qr_downloaded',
                        'warehouse_created', 'warehouse_renamed', 'import_completed')
          AND (event <> 'warehouse_created' OR json_extract(properties, '$.is_default') = 0)
        GROUP BY date
      `).all(from, until);
      const activityByDay = new Map(activity.map(point => [point.date, point]));
      for (const day of report.days) {
        day.registrations = activityByDay.get(day.date)?.registrations ?? 0;
        day.actions = activityByDay.get(day.date)?.actions ?? 0;
      }
      report.registrations = report.days.reduce((sum, day) => sum + day.registrations, 0);
      report.actions = report.days.reduce((sum, day) => sum + day.actions, 0);
      return res.json(report);
    }
    catch { return res.status(503).json({ error: 'Не удалось загрузить отчёт аналитики.' }); }
  });
}
