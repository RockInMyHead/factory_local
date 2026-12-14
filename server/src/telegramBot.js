import fetch from 'node-fetch';
import { HttpsProxyAgent } from 'https-proxy-agent';

const TELEGRAM_API = 'https://api.telegram.org';
const TELEGRAM_RETRY_DELAYS_MS = [700, 1600, 3500];
const MONITOR_POLL_MS = 20_000;
const TELEGRAM_SEND_TIMEOUT_MS = 12_000;
const TELEGRAM_UPDATES_TIMEOUT_MS = 25_000;
const MONITOR_DUPLICATE_THROTTLE_MS = 6 * 60 * 60_000;
const METATRON_ONLY_COMPANY_ID = 2;
const activeBotStops = new Map();
const activeBotConfigs = new Map();
const monitorIntervals = new Map();
const lastDiagnosticAt = new Map();
const monitorDuplicateAt = new Map();
const runtimeStatus = new Map();
let activeDb = null;
let activeAuditDb = null;
const telegramProxyAgents = new Map();

export function ensureTelegramBotSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS openclaw_telegram_bots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      token TEXT NOT NULL,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      agent_id TEXT NOT NULL DEFAULT 'openclaw',
      allowed_chat_ids TEXT NOT NULL DEFAULT '',
      proxy_url TEXT NOT NULL DEFAULT '',
      api_base_url TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      username TEXT DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS openclaw_telegram_monitor_chats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bot_key TEXT NOT NULL,
      chat_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      company_id INTEGER,
      min_level TEXT NOT NULL DEFAULT 'error',
      last_event_id INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(bot_key, chat_id)
    );
  `);
  try { db.prepare("ALTER TABLE openclaw_telegram_bots ADD COLUMN proxy_url TEXT NOT NULL DEFAULT ''").run(); } catch {}
  try { db.prepare("ALTER TABLE openclaw_telegram_bots ADD COLUMN api_base_url TEXT NOT NULL DEFAULT ''").run(); } catch {}
}

export function serializeTelegramBot(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    companyId: row.company_id,
    agentId: row.agent_id,
    allowedChatIds: row.allowed_chat_ids || '',
    proxyConfigured: Boolean(row.proxy_url),
    proxyUrlMasked: maskUrlSecret(row.proxy_url || ''),
    apiBaseUrl: row.api_base_url || '',
    enabled: row.enabled === 1,
    username: row.username || '',
    tokenMasked: maskTelegramToken(row.token),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function maskTelegramToken(token) {
  const value = String(token || '');
  const [id, secret = ''] = value.split(':');
  if (!id || !secret) return value ? '***' : '';
  return `${id}:${secret.slice(0, 4)}***${secret.slice(-4)}`;
}

function maskUrlSecret(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (url.password) url.password = '***';
    if (url.username) url.username = `${url.username.slice(0, 2)}***`;
    return url.toString();
  } catch {
    return raw.replace(/\/\/([^:/?#]+):([^@/?#]+)@/, '//***:***@');
  }
}

function normalizeApiBaseUrl(value) {
  return String(value || '').trim().replace(/\/+$/, '') || TELEGRAM_API;
}

function getTelegramConfig() {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) return null;

  const allowedChatIds = String(process.env.TELEGRAM_ALLOWED_CHAT_IDS || '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);

  return {
    token,
    allowedChatIds: new Set(allowedChatIds),
    companyId: Math.max(1, Number(process.env.TELEGRAM_COMPANY_ID || 1) || 1),
    agentId: process.env.TELEGRAM_AGENT_ID?.trim() || 'openclaw',
    proxyUrl: buildTelegramProxyUrl(),
    apiBaseUrl: normalizeApiBaseUrl(process.env.TELEGRAM_API_BASE_URL || TELEGRAM_API),
  };
}

function buildTelegramProxyUrl() {
  const directUrl = (
    process.env.TELEGRAM_PROXY_URL ||
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    ''
  ).trim();
  if (directUrl) return directUrl;

  const aiProxyEnabled =
    process.env.AI_USE_PROXY === '1' ||
    process.env.AI_USE_PROXY?.toLowerCase() === 'true';
  if (!aiProxyEnabled) return '';

  const host = process.env.AI_PROXY_HOST?.trim();
  const port = process.env.AI_PROXY_PORT?.trim();
  if (!host || !port) return '';
  const user = process.env.AI_PROXY_USER?.trim() || '';
  const pass = process.env.AI_PROXY_PASS?.trim() || '';
  const auth = user && pass ? `${encodeURIComponent(user)}:${encodeURIComponent(pass)}@` : '';
  return `http://${auth}${host}:${port}`;
}

function getTelegramProxyAgent(proxyUrl = buildTelegramProxyUrl()) {
  const url = String(proxyUrl || '').trim();
  if (!url) return null;
  if (!telegramProxyAgents.has(url)) telegramProxyAgents.set(url, new HttpsProxyAgent(url));
  return telegramProxyAgents.get(url);
}

function parseAllowedChatIds(raw) {
  return new Set(
    String(raw || '')
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean),
  );
}

function companyOpenClawEnabled(db, companyId) {
  try {
    const raw = db.prepare('SELECT features FROM companies WHERE id = ?').get(companyId)?.features;
    if (!raw) return true;
    const features = JSON.parse(raw);
    return features.openclawAgent !== false;
  } catch {
    return true;
  }
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getTelegramRetryDelay(error, attemptIndex) {
  const message = error instanceof Error ? error.message : String(error || '');
  const retryAfter = message.match(/retry after (\d+)/i)?.[1];
  if (retryAfter) return Math.max(1000, Number(retryAfter) * 1000);
  if (/ECONNRESET|EAI_AGAIN|ETIMEDOUT|network|socket|timeout|HTTP 5\d\d/i.test(message)) {
    return TELEGRAM_RETRY_DELAYS_MS[attemptIndex] ?? 0;
  }
  return 0;
}

async function telegramRequest(configOrToken, method, body) {
  const token = typeof configOrToken === 'string' ? configOrToken : configOrToken?.token;
  const apiBaseUrl = normalizeApiBaseUrl(typeof configOrToken === 'string' ? process.env.TELEGRAM_API_BASE_URL : configOrToken?.apiBaseUrl);
  const proxyUrl = typeof configOrToken === 'string' ? buildTelegramProxyUrl() : (configOrToken?.proxyUrl || buildTelegramProxyUrl());
  let lastError = null;
  for (let attempt = 0; attempt <= TELEGRAM_RETRY_DELAYS_MS.length; attempt += 1) {
    const controller = new AbortController();
    const timeoutMs = method === 'getUpdates' ? TELEGRAM_UPDATES_TIMEOUT_MS : TELEGRAM_SEND_TIMEOUT_MS;
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${apiBaseUrl}/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        agent: getTelegramProxyAgent(proxyUrl) || undefined,
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) {
        throw new Error(data?.description || `Telegram HTTP ${res.status}`);
      }
      return data.result;
    } catch (e) {
      lastError = e;
      const delay = getTelegramRetryDelay(e, attempt);
      if (!delay || attempt >= TELEGRAM_RETRY_DELAYS_MS.length) break;
      console.warn(`Telegram ${method} retry ${attempt + 1}:`, safeTelegramError(e));
      await wait(delay);
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastError;
}

function safeTelegramError(error) {
  const parts = [
    error instanceof Error ? error.message : String(error || 'Unknown Telegram error'),
    error?.code ? `code=${error.code}` : '',
    error?.type ? `type=${error.type}` : '',
    error?.cause?.code ? `cause=${error.cause.code}` : '',
  ].filter(Boolean);
  const raw = parts.join(' ');
  return raw.replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot***');
}

function sanitizeTelegramText(raw) {
  return String(raw || '')
    .replace(/\*\*([^*\n][\s\S]*?[^*\n])\*\*/g, '$1')
    .replace(/__([^_\n][\s\S]*?[^_\n])__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

async function sendTelegramMessage(config, chatId, text) {
  return telegramRequest(config, 'sendMessage', {
    chat_id: chatId,
    text: sanitizeTelegramText(text).slice(0, 3900),
  });
}

function safeJson(raw, fallback = {}) {
  if (!raw) return fallback;
  try { return JSON.parse(raw); } catch { return fallback; }
}

function shortText(value, max = 700) {
  return String(value ?? '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***')
    .replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot***')
    .replace(/(["']?(?:password|token|authorization|cookie|secret)["']?\s*[:=]\s*["'])[^"']+/gi, '$1***')
    .slice(0, max)
    .trim();
}

function writeTelegramDiagnostic(db, config, level, source, message, details = {}, throttleMs = 0) {
  try {
    const key = `${config?.id || 'bot'}:${source}:${message}`;
    const now = Date.now();
    if (throttleMs > 0 && now - (lastDiagnosticAt.get(key) || 0) < throttleMs) return;
    lastDiagnosticAt.set(key, now);

    db.prepare(`
      INSERT INTO server_events (level, source, message, details, company_id)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      String(level || 'info'),
      String(source || 'telegram.bot'),
      shortText(message, 1000),
      shortText(JSON.stringify({
        botId: config?.dbId || config?.id || null,
        botName: config?.name || '',
        ...details,
      }), 6000),
      Number(config?.companyId) || null,
    );
  } catch (error) {
    console.error('Telegram diagnostic write failed:', safeTelegramError(error));
  }
}

function updateRuntimeStatus(config, patch) {
  const key = config?.id || 'unknown';
  const prev = runtimeStatus.get(key) || {
    id: key,
    name: config?.name || '',
    dbId: config?.dbId || null,
    ready: false,
    startedAt: null,
    username: '',
    lastPollAt: null,
    lastUpdateAt: null,
    lastMessageAt: null,
    lastErrorAt: null,
    lastError: '',
  };
  runtimeStatus.set(key, {
    ...prev,
    name: config?.name || prev.name || '',
    dbId: config?.dbId || prev.dbId || null,
    ...patch,
  });
}

export function getTelegramBotRuntimeStatus() {
  const proxyEnabled = Boolean(buildTelegramProxyUrl());
  return {
    activeBots: activeBotStops.size,
    monitorIntervals: monitorIntervals.size,
    proxyMode: proxyEnabled ? 'proxy' : 'direct',
    bots: Array.from(runtimeStatus.values()).map((bot) => ({
      id: bot.id,
      name: bot.name,
      dbId: bot.dbId,
      ready: Boolean(bot.ready),
      startedAt: bot.startedAt || null,
      username: bot.username || '',
      lastPollAt: bot.lastPollAt || null,
      lastUpdateAt: bot.lastUpdateAt || null,
      lastMessageAt: bot.lastMessageAt || null,
      lastErrorAt: bot.lastErrorAt || null,
      lastError: shortText(bot.lastError || '', 300),
    })),
  };
}

function parseMonitorArgs(text) {
  const parts = String(text || '').trim().split(/\s+/).slice(1);
  let companyId = null;
  let limit = 8;
  for (const part of parts) {
    if (/^all$/i.test(part)) {
      companyId = null;
      continue;
    }
    if (/^\d+$/.test(part)) {
      const n = Number(part);
      if (companyId === null && n > 0) companyId = n;
      else limit = n;
    }
    const limitMatch = part.match(/^limit=(\d+)$/i);
    if (limitMatch) limit = Number(limitMatch[1]);
  }
  return { companyId, limit: Math.max(1, Math.min(20, Number(limit) || 8)) };
}

function formatWhen(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' });
}

function getCompanyName(db, companyId) {
  if (!companyId) return 'все склады';
  return db.prepare('SELECT name FROM companies WHERE id = ?').get(companyId)?.name || `склад ${companyId}`;
}

function getDefaultMonitorCompanyId(db, config) {
  const metatron = db.prepare('SELECT id FROM companies WHERE id = ?').get(METATRON_ONLY_COMPANY_ID);
  if (metatron?.id) return METATRON_ONLY_COMPANY_ID;
  const byName = db.prepare("SELECT id FROM companies WHERE lower(name) LIKE '%метатрон%' ORDER BY id ASC LIMIT 1").get();
  return byName?.id ? Number(byName.id) : METATRON_ONLY_COMPANY_ID;
}

function getDefaultMonitorCompanyName(db, config) {
  const companyId = getDefaultMonitorCompanyId(db, config);
  return companyId ? `${getCompanyName(db, companyId)} (#${companyId})` : 'текущий склад';
}

function buildMonitorHelpText(db, config) {
  const companyName = getDefaultMonitorCompanyName(db, config);
  return [
    '🛠 OpenFactory Monitor',
    'Бот для создателей сервиса подключён.',
    '',
    `Сейчас бот настроен только на склад: ${companyName}.`,
    'Сюда будут приходить критичные ошибки и логи этого склада.',
    '',
    'Общее:',
    '/status — сводка платформы за 24 часа',
    '',
    'Логи и ошибки:',
    `/errors — последние ошибки склада ${companyName}`,
    `/logs — последние события склада ${companyName}`,
    '',
    'Автоуведомления:',
    `/filter — закрепить автоошибки за складом ${companyName}`,
    '/unsubscribe — выключить автоуведомления в этом чате',
    '',
    '/warehouses и /audit временно отключены, чтобы бот не шумел лишними складами.',
  ].join('\n');
}

function upsertMonitorChat(db, config, message) {
  const chatId = String(message.chat.id);
  const title = shortText(message.chat.title || message.chat.username || message.chat.first_name || message.chat.type || '', 200);
  const defaultCompanyId = getDefaultMonitorCompanyId(db, config);
  const existing = db
    .prepare('SELECT * FROM openclaw_telegram_monitor_chats WHERE bot_key = ? AND chat_id = ?')
    .get(config.id, chatId);
  const maxEventId = db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM server_events').get()?.id || 0;
  if (existing) {
    db.prepare(`
      UPDATE openclaw_telegram_monitor_chats
      SET title = ?, enabled = 1, company_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE bot_key = ? AND chat_id = ?
    `).run(title, defaultCompanyId, config.id, chatId);
    return db.prepare('SELECT * FROM openclaw_telegram_monitor_chats WHERE bot_key = ? AND chat_id = ?').get(config.id, chatId);
  }
  db.prepare(`
    INSERT INTO openclaw_telegram_monitor_chats (bot_key, chat_id, title, enabled, company_id, min_level, last_event_id)
    VALUES (?, ?, ?, 1, ?, 'error', ?)
  `).run(config.id, chatId, title, defaultCompanyId, maxEventId);
  return db.prepare('SELECT * FROM openclaw_telegram_monitor_chats WHERE bot_key = ? AND chat_id = ?').get(config.id, chatId);
}

function setMonitorFilter(db, config, chatId, companyId) {
  db.prepare(`
    UPDATE openclaw_telegram_monitor_chats
    SET company_id = ?, enabled = 1, updated_at = CURRENT_TIMESTAMP
    WHERE bot_key = ? AND chat_id = ?
  `).run(companyId, config.id, String(chatId));
}

function unsubscribeMonitorChat(db, config, chatId) {
  db.prepare(`
    UPDATE openclaw_telegram_monitor_chats
    SET enabled = 0, updated_at = CURRENT_TIMESTAMP
    WHERE bot_key = ? AND chat_id = ?
  `).run(config.id, String(chatId));
}

function formatServerEvent(db, row) {
  const company = row.company_id ? `${getCompanyName(db, row.company_id)} (#${row.company_id})` : 'платформа';
  const details = shortText(row.details || '', 420);
  return [
    `${row.level === 'error' ? '🚨' : '•'} #${row.id} [${String(row.level).toUpperCase()}] ${row.source}`,
    `Склад: ${company}`,
    `Сообщение: ${shortText(row.message, 360)}`,
    row.actor_login ? `Пользователь: ${shortText(row.actor_login, 120)}` : '',
    details ? `Детали: ${details}` : '',
    `Время: ${formatWhen(row.created_at)}`,
  ].filter(Boolean).join('\n');
}

function formatWarehouseAction(db, row) {
  const company = row.company_id ? `${getCompanyName(db, row.company_id)} (#${row.company_id})` : 'склад';
  const target = [row.target_type, row.target_name || row.target_id].filter(Boolean).join(' ');
  const details = shortText(row.details || '', 360);
  return [
    `📦 #${row.id} ${row.action}`,
    `Склад: ${company}`,
    row.actor_login ? `Пользователь: ${shortText(row.actor_login, 120)}` : '',
    target ? `Объект: ${shortText(target, 180)}` : '',
    details ? `Детали: ${details}` : '',
    `Время: ${formatWhen(row.created_at)}`,
  ].filter(Boolean).join('\n');
}

function formatWarehouseLogRow(db, row) {
  if (row.log_kind === 'audit_event') {
    return formatAuditEvent({
      id: row.id,
      action_type: row.action,
      entity_type: row.target_type,
      entity_name: row.target_name || row.target_id,
      user_login: row.actor_login,
      status: row.status,
      details_json: row.details,
      created_at: row.created_at,
    });
  }
  return row.log_kind === 'warehouse_action' ? formatWarehouseAction(db, row) : formatServerEvent(db, row);
}

function buildWarehouseLogsText(db, auditDb, { companyId = null, limit = 8 } = {}) {
  if (!companyId) return 'Склад для логов не найден.';
  const safeLimit = Math.max(1, Math.min(20, Number(limit) || 8));
  const auditRows = auditDb ? auditDb.prepare(`
    SELECT
      'audit_event' AS log_kind,
      id,
      created_at,
      company_id,
      user_login AS actor_login,
      action_type AS action,
      entity_type AS target_type,
      entity_id AS target_id,
      entity_name AS target_name,
      details_json AS details,
      status,
      NULL AS level,
      NULL AS source,
      NULL AS message
    FROM audit_events
    WHERE company_id = ?
    ORDER BY created_at DESC, id DESC
    LIMIT ?
  `).all(companyId, safeLimit) : [];
  const actions = db.prepare(`
    SELECT
      'warehouse_action' AS log_kind,
      id,
      created_at,
      company_id,
      user_login AS actor_login,
      action_type AS action,
      target_type,
      target_id,
      target_name,
      details,
      NULL AS status,
      NULL AS level,
      NULL AS source,
      NULL AS message
    FROM employee_actions
    WHERE company_id = ?
    ORDER BY created_at DESC, id DESC
    LIMIT ?
  `).all(companyId, safeLimit);
  const serverLogs = db.prepare(`
    SELECT
      'server_event' AS log_kind,
      id,
      created_at,
      company_id,
      actor_login,
      NULL AS action,
      NULL AS target_type,
      NULL AS target_id,
      NULL AS target_name,
      details,
      NULL AS status,
      level,
      source,
      message
    FROM server_events
    WHERE company_id = ?
      AND source NOT LIKE 'telegram.bot.%'
    ORDER BY created_at DESC, id DESC
    LIMIT ?
  `).all(companyId, safeLimit);
  const rows = [...auditRows, ...actions, ...serverLogs]
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || Number(b.id) - Number(a.id))
    .slice(0, safeLimit);
  if (!rows.length) return `📜 Последние логи: записей нет (${getCompanyName(db, companyId)}).`;
  return [
    `📜 Последние логи: ${getCompanyName(db, companyId)} (#${companyId})`,
    '',
    ...rows.map((row) => formatWarehouseLogRow(db, row)),
  ].join('\n\n');
}

function buildServerEventsText(db, { level = '', companyId = null, limit = 8 } = {}) {
  const clauses = [];
  const params = [];
  if (level) {
    clauses.push('level = ?');
    params.push(level);
  }
  if (companyId) {
    clauses.push('company_id = ?');
    params.push(companyId);
  }
  clauses.push("source NOT LIKE 'telegram.bot.%'");
  params.push(limit);
  const rows = db.prepare(`
    SELECT * FROM server_events
    ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
    ORDER BY id DESC
    LIMIT ?
  `).all(...params);
  const title = level === 'error' ? 'Последние ошибки' : 'Последние логи';
  if (!rows.length) return `${title}: записей нет (${getCompanyName(db, companyId)}).`;
  return [
    `${level === 'error' ? '🚨' : '📜'} ${title}: ${getCompanyName(db, companyId)}`,
    '',
    ...rows.map((row) => formatServerEvent(db, row)),
  ].join('\n\n');
}

function buildWarehousesText(db) {
  const rows = db.prepare(`
    SELECT
      c.id,
      c.name,
      COUNT(DISTINCT u.id) AS users_count,
      (SELECT COUNT(*) FROM shelves s WHERE s.company_id = c.id) AS shelves_count,
      (SELECT COUNT(*) FROM items i WHERE i.company_id = c.id) AS items_count,
      (SELECT MAX(created_at) FROM server_events se WHERE se.company_id = c.id) AS last_event_at
    FROM companies c
    LEFT JOIN users u ON u.company_id = c.id
    GROUP BY c.id, c.name
    ORDER BY c.id ASC
  `).all();
  if (!rows.length) return 'Складов нет.';
  return [
    '🏭 Склады OpenFactory:',
    '',
    ...rows.map((row) => [
      `#${row.id} ${row.name}`,
      `пользователи: ${row.users_count || 0}, стеллажи: ${row.shelves_count || 0}, товары: ${row.items_count || 0}`,
      row.last_event_at ? `последний лог: ${formatWhen(row.last_event_at)}` : 'логов пока нет',
    ].join('\n')),
  ].join('\n\n');
}

function buildPlatformStatusText(db, auditDb) {
  const companyId = getDefaultMonitorCompanyId(db, null);
  const companyName = getCompanyName(db, companyId);
  const users = db.prepare("SELECT COUNT(*) count FROM users WHERE role != 'admin' AND company_id = ?").get(companyId)?.count || 0;
  const shelves = db.prepare('SELECT COUNT(*) count FROM shelves WHERE company_id = ?').get(companyId)?.count || 0;
  const items = db.prepare('SELECT COUNT(*) count FROM items WHERE company_id = ?').get(companyId)?.count || 0;
  const errors24 = db.prepare(`
    SELECT COUNT(*) count
    FROM server_events
    WHERE level = 'error'
      AND company_id = ?
      AND source NOT LIKE 'telegram.bot.%'
      AND created_at >= datetime('now', '-1 day')
  `).get(companyId)?.count || 0;
  const logs24 = db.prepare(`
    SELECT COUNT(*) count
    FROM (
      SELECT created_at FROM server_events
      WHERE company_id = ?
        AND source NOT LIKE 'telegram.bot.%'
        AND created_at >= datetime('now', '-1 day')
      UNION ALL
      SELECT created_at FROM employee_actions
      WHERE company_id = ?
        AND created_at >= datetime('now', '-1 day')
    )
  `).get(companyId, companyId)?.count || 0;
  const audit24 = auditDb
    ? auditDb.prepare("SELECT COUNT(*) count FROM audit_events WHERE company_id = ? AND created_at >= datetime('now', '-1 day')").get(companyId)?.count || 0
    : 0;
  const top = db.prepare(`
    SELECT source, COUNT(*) count
    FROM server_events
    WHERE level = 'error'
      AND company_id = ?
      AND source NOT LIKE 'telegram.bot.%'
      AND created_at >= datetime('now', '-1 day')
    GROUP BY source
    ORDER BY count DESC
    LIMIT 5
  `).all(companyId);
  return [
    `📊 Статус OpenFactory: ${companyName} (#${companyId})`,
    `Пользователей: ${users}`,
    `Стеллажей: ${shelves}`,
    `Товаров: ${items}`,
    `Логов за 24ч: ${logs24}`,
    `Ошибок за 24ч: ${errors24}`,
    `Audit-событий за 24ч: ${audit24}`,
    top.length ? `Топ ошибок: ${top.map((row) => `${row.source} — ${row.count}`).join(', ')}` : 'Топ ошибок: нет',
  ].join('\n');
}

function formatAuditEvent(row) {
  const details = shortText(row.details_json || '', 260);
  return [
    `• #${row.id} ${row.action_type} ${row.entity_type || ''}`,
    row.entity_name ? `Объект: ${shortText(row.entity_name, 120)}` : '',
    row.user_login ? `Пользователь: ${shortText(row.user_login, 120)}` : '',
    row.status && row.status !== 'success' ? `Статус: ${row.status}` : '',
    details ? `Детали: ${details}` : '',
    `Время: ${formatWhen(row.created_at)}`,
  ].filter(Boolean).join('\n');
}

function buildAuditText(db, auditDb, { companyId, limit = 8 }) {
  if (!auditDb) return 'Audit DB недоступна.';
  if (!companyId) return 'Укажите склад: /audit 3';
  const rows = auditDb.prepare(`
    SELECT * FROM audit_events
    WHERE company_id = ?
    ORDER BY created_at DESC, id DESC
    LIMIT ?
  `).all(companyId, limit);
  if (!rows.length) return `Audit: событий нет для ${getCompanyName(db, companyId)}.`;
  return [
    `🧾 Audit: ${getCompanyName(db, companyId)} (#${companyId})`,
    '',
    ...rows.map(formatAuditEvent),
  ].join('\n\n');
}

function eventDuplicateSignature(row) {
  const details = safeJson(row.details, {});
  const detailsMessage = typeof details?.message === 'string' ? details.message : '';
  return [
    row.company_id || 'platform',
    row.level || '',
    row.source || '',
    row.message || '',
    detailsMessage,
  ].join('|').replace(/\s+/g, ' ').slice(0, 900);
}

function shouldSkipDuplicateMonitorEvent(chatId, row) {
  const signature = eventDuplicateSignature(row);
  if (!signature.trim()) return false;
  const key = `${chatId}:${signature}`;
  const now = Date.now();
  const lastAt = monitorDuplicateAt.get(key) || 0;
  if (now - lastAt < MONITOR_DUPLICATE_THROTTLE_MS) return true;
  monitorDuplicateAt.set(key, now);
  for (const [oldKey, timestamp] of monitorDuplicateAt) {
    if (now - timestamp > MONITOR_DUPLICATE_THROTTLE_MS) monitorDuplicateAt.delete(oldKey);
  }
  return false;
}

async function sendNewMonitorErrors(db, config) {
  if (!config.telegramReady) return;
  const chats = db.prepare(`
    SELECT * FROM openclaw_telegram_monitor_chats
    WHERE bot_key = ? AND enabled = 1
  `).all(config.id);
  for (const chat of chats) {
    const effectiveCompanyId = getDefaultMonitorCompanyId(db, config);
    const params = [Number(chat.last_event_id) || 0];
    const clauses = ['id > ?', "level = 'error'", "source NOT LIKE 'telegram.bot.%'"];
    if (effectiveCompanyId) {
      clauses.push('company_id = ?');
      params.push(effectiveCompanyId);
    }
    const rows = db.prepare(`
      SELECT * FROM server_events
      WHERE ${clauses.join(' AND ')}
      ORDER BY id ASC
      LIMIT 5
    `).all(...params);
    if (!rows.length) continue;
    let sentUntilId = Number(chat.last_event_id) || 0;
    for (const row of rows) {
      if (shouldSkipDuplicateMonitorEvent(chat.chat_id, row)) {
        sentUntilId = row.id;
        continue;
      }
      try {
        await sendTelegramMessage(config, chat.chat_id, formatServerEvent(db, row));
        sentUntilId = row.id;
      } catch (error) {
        // Do not advance last_event_id on Telegram delivery failures.
        // A transient Telegram/API timeout must not mark unsent errors as delivered.
        throw error;
      }
    }
    db.prepare(`
      UPDATE openclaw_telegram_monitor_chats
      SET last_event_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(sentUntilId, chat.id);
  }
}

function isAllowedChat(config, chatId) {
  return config.allowedChatIds.size === 0 || config.allowedChatIds.has(String(chatId));
}

async function handleTelegramMessage(db, config, message) {
  const chatId = message?.chat?.id;
  const text = String(message?.text || '').trim();
  if (!chatId || !text) return;

  if (!isAllowedChat(config, chatId)) {
    await sendTelegramMessage(config, chatId, 'Этот Telegram-чат не разрешён для агента OpenFactory.');
    return;
  }

  const command = text.split(/\s+/)[0].split('@')[0].toLowerCase();

  if (command === '/start' || command === '/help') {
    upsertMonitorChat(db, config, message);
    await sendTelegramMessage(config, chatId, buildMonitorHelpText(db, config));
    return;
  }

  if (command === '/subscribe') {
    upsertMonitorChat(db, config, message);
    await sendTelegramMessage(config, chatId, '✅ Чат подписан на новые ошибки OpenFactory.');
    return;
  }

  if (command === '/unsubscribe') {
    unsubscribeMonitorChat(db, config, chatId);
    await sendTelegramMessage(config, chatId, '🔕 Автоошибки в этом чате выключены. Команды /logs и /errors продолжат работать.');
    return;
  }

  if (command === '/filter') {
    upsertMonitorChat(db, config, message);
    const companyId = getDefaultMonitorCompanyId(db, config);
    setMonitorFilter(db, config, chatId, companyId);
    await sendTelegramMessage(config, chatId, `✅ Фильтр автоошибок закреплён за складом ${getDefaultMonitorCompanyName(db, config)}.`);
    return;
  }

  if (command === '/warehouses' || command === '/warehouse') {
    await sendTelegramMessage(config, chatId, `Команда временно отключена. Сейчас бот показывает только склад ${getDefaultMonitorCompanyName(db, config)}.`);
    return;
  }

  if (command === '/status') {
    await sendTelegramMessage(config, chatId, buildPlatformStatusText(db, activeAuditDb));
    return;
  }

  if (command === '/logs') {
    const args = parseMonitorArgs(text);
    await sendTelegramMessage(config, chatId, buildWarehouseLogsText(db, activeAuditDb, { companyId: getDefaultMonitorCompanyId(db, config), limit: args.limit }));
    return;
  }

  if (command === '/errors') {
    const args = parseMonitorArgs(text);
    await sendTelegramMessage(config, chatId, buildServerEventsText(db, { level: 'error', companyId: getDefaultMonitorCompanyId(db, config), limit: args.limit }));
    return;
  }

  if (command === '/audit') {
    await sendTelegramMessage(config, chatId, `Команда /audit временно отключена. Используй /logs или /errors — они уже смотрят склад ${getDefaultMonitorCompanyName(db, config)}.`);
    return;
  }

  if (command === '/ping') {
    await sendTelegramMessage(config, chatId, 'pong: OpenFactory Monitor получает сообщения');
    return;
  }

  await sendTelegramMessage(config, chatId, `Не понял команду: ${text}\n\n${buildMonitorHelpText(db, config)}`);
}

export async function startTelegramBot(db, auditDb = null) {
  activeDb = db;
  activeAuditDb = auditDb;
  ensureTelegramBotSchema(db);
  await reloadTelegramBots(db);
  return () => stopAllTelegramBots();
}

export async function reloadTelegramBots(db = activeDb) {
  if (!db) return;
  ensureTelegramBotSchema(db);
  stopAllTelegramBots();

  const configs = [];
  const envConfig = getTelegramConfig();
  if (envConfig) configs.push({ ...envConfig, id: 'env', name: 'ENV Telegram bot' });

  const rows = db.prepare('SELECT * FROM openclaw_telegram_bots WHERE enabled = 1 ORDER BY id ASC').all();
  for (const row of rows) {
    configs.push({
      id: `db:${row.id}`,
      name: row.name,
      token: row.token,
      allowedChatIds: parseAllowedChatIds(row.allowed_chat_ids),
      companyId: Math.max(1, Number(row.company_id) || 1),
      agentId: row.agent_id || 'openclaw',
      proxyUrl: String(row.proxy_url || '').trim() || buildTelegramProxyUrl(),
      apiBaseUrl: normalizeApiBaseUrl(row.api_base_url || process.env.TELEGRAM_API_BASE_URL || TELEGRAM_API),
      dbId: row.id,
    });
  }

  if (configs.length === 0) {
    console.log('Telegram bots disabled: no active bot configs');
    return;
  }

  for (const config of configs) {
    writeTelegramDiagnostic(db, config, 'info', 'telegram.bot.reload', 'Telegram bot config loaded', {
      allowedChats: config.allowedChatIds?.size || 0,
    });
  }

  for (const config of configs) {
    void startTelegramBotConfig(db, config);
  }
}

function stopAllTelegramBots() {
  for (const stop of activeBotStops.values()) stop();
  activeBotStops.clear();
  activeBotConfigs.clear();
  for (const interval of monitorIntervals.values()) clearInterval(interval);
  monitorIntervals.clear();
  for (const [key, status] of runtimeStatus) runtimeStatus.set(key, { ...status, ready: false });
}

export async function notifySupportRequestInTelegram(db = activeDb, payload = {}) {
  if (!db) return { sent: 0 };
  ensureTelegramBotSchema(db);
  const companyId = payload.companyId ? Number(payload.companyId) : null;
  const lines = [
    '💬 Новое обращение в поддержку',
    `Склад: ${shortText(payload.companyName || getCompanyName(db, companyId), 180)}${companyId ? ` (#${companyId})` : ''}`,
    `Пользователь: ${shortText(payload.userName || payload.userLogin || 'не указан', 180)}`,
    `Время: ${new Date().toLocaleString('ru-RU')}`,
    '',
    shortText(payload.message, 1600),
  ];
  let sent = 0;
  for (const config of activeBotConfigs.values()) {
    if (!config.telegramReady) continue;
    const rows = db.prepare(`
      SELECT chat_id
      FROM openclaw_telegram_monitor_chats
      WHERE bot_key = ?
        AND enabled = 1
    `).all(config.id);
    for (const row of rows) {
      await sendTelegramMessage(config, row.chat_id, lines.join('\n'));
      sent += 1;
    }
  }
  return { sent };
}

async function startTelegramBotConfig(db, config) {
  let offset = 0;
  let stopped = false;
  activeBotConfigs.set(config.id, config);
  updateRuntimeStatus(config, { ready: false, startedAt: new Date().toISOString(), lastError: '' });
  activeBotStops.set(config.id, () => {
    stopped = true;
  });

  try {
    await telegramRequest(config, 'deleteWebhook', { drop_pending_updates: false });
    const me = await telegramRequest(config, 'getMe', {});
    const username = me.username || me.first_name || 'bot';
    config.telegramReady = true;
    updateRuntimeStatus(config, { ready: true, username, lastError: '' });
    if (config.dbId) {
      db.prepare("UPDATE openclaw_telegram_bots SET username = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(username, config.dbId);
    }
    console.log(`Telegram bot enabled: @${username}`);
    writeTelegramDiagnostic(db, config, 'info', 'telegram.bot.init', `Telegram bot enabled: @${username}`, { username });
  } catch (e) {
    config.telegramReady = false;
    updateRuntimeStatus(config, { ready: false, lastErrorAt: new Date().toISOString(), lastError: safeTelegramError(e) });
    console.error('Telegram bot init failed:', safeTelegramError(e));
    writeTelegramDiagnostic(db, config, 'error', 'telegram.bot.init', 'Telegram bot init failed', {
      error: safeTelegramError(e),
    }, 60_000);
  }

  const loop = async () => {
    while (!stopped) {
      try {
        const updates = await telegramRequest(config, 'getUpdates', {
          offset,
          timeout: 10,
          allowed_updates: ['message'],
        });
        config.telegramReady = true;
        updateRuntimeStatus(config, { ready: true, lastPollAt: new Date().toISOString(), lastError: '' });

        for (const update of updates) {
          updateRuntimeStatus(config, { lastUpdateAt: new Date().toISOString() });
          try {
            if (update.message) {
              updateRuntimeStatus(config, { lastMessageAt: new Date().toISOString() });
              await handleTelegramMessage(db, config, update.message);
            }
          } catch (e) {
            console.error('Telegram message handling failed:', safeTelegramError(e));
            writeTelegramDiagnostic(db, config, 'error', 'telegram.bot.message', 'Telegram message handling failed', {
              error: safeTelegramError(e),
            }, 30_000);
          } finally {
            offset = Math.max(offset, Number(update.update_id) + 1);
          }
        }
      } catch (e) {
        config.telegramReady = false;
        updateRuntimeStatus(config, { ready: false, lastErrorAt: new Date().toISOString(), lastError: safeTelegramError(e) });
        console.error('Telegram polling failed:', safeTelegramError(e));
        writeTelegramDiagnostic(db, config, 'error', 'telegram.bot.polling', 'Telegram polling failed', {
          error: safeTelegramError(e),
        }, 60_000);
        await new Promise((resolve) => setTimeout(resolve, 5000));
      }
    }
  };

  void loop();

  const monitorTimer = setInterval(() => {
    void sendNewMonitorErrors(db, config).catch((error) => {
      console.error('Telegram monitor notification failed:', safeTelegramError(error));
      writeTelegramDiagnostic(db, config, 'error', 'telegram.bot.monitor', 'Telegram monitor notification failed', {
        error: safeTelegramError(error),
      }, 60_000);
    });
  }, MONITOR_POLL_MS);
  monitorTimer.unref?.();
  monitorIntervals.set(config.id, monitorTimer);
}

