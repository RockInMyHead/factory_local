import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import Database from 'better-sqlite3';
import { mkdirSync, existsSync, readdirSync, statSync, mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'fs';
import { basename, dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { tmpdir } from 'os';
import { execFile } from 'child_process';
import dotenv from 'dotenv';
import { randomInt, randomBytes } from 'node:crypto';
import {
  initWarehouseSchema,
  getWarehouseState,
  saveWarehouseState,
  searchItems,
  getMobileItemInfo,
  getPublicItemInfo,
  applyMobileItemAction,
  logPublicAction,
  logEmployeeAction,
  getEmployeeActions,
} from './warehouse.js';
import {
  assessWarehouseWithLlm,
  buildWarehouseContext,
  buildWarehouseHealthContext,
  openaiChat,
  getOpenAiApiKey,
  getDefaultChatModel,
  extractDocumentTextWithProvider,
  transcribeAudioWithProvider,
} from './ai.js';
import { sendVerificationEmail, sendPasswordResetEmail, getSmtpConfig } from './verificationEmail.js';
import { getAgentsData, getAgentChat, addAgentChatMessage, startAgents, initAgentSchema } from './autonomousAgents.js';
import { ensureTelegramBotSchema, reloadTelegramBots, serializeTelegramBot, startTelegramBot } from './telegramBot.js';
import { getOpenClawMemoryStatus, recallOpenClawMemory } from './openclawMemory.js';

dotenv.config();

const __dirname = dirname(fileURLToPath(import.meta.url));
const JWT_SECRET = process.env.JWT_SECRET || 'dev-only-secret-change-me';
const PORT = Number(process.env.PORT) || 3001;
const DEFAULT_COMPANY = process.env.DEFAULT_COMPANY || 'Умный склад';
const AUTH_COOKIE = 'warehouse_auth_token';
const AUTH_COOKIE_MAX_AGE_MS = 10 * 365 * 24 * 60 * 60 * 1000;
const DEFAULT_COMPANY_FEATURES = Object.freeze({
  shelves: true,
  zones: true,
  pallets: true,
  boxes: true,
  items: true,
  coils: true,
  scanner: true,
  navigation: true,
  aiChat: true,
  aiAssessment: true,
  openclawAgent: true,
  oneCIntegration: false,
});

const dataDir = process.env.DB_PATH
  ? dirname(process.env.DB_PATH)
  : join(__dirname, '..', 'data');
mkdirSync(dataDir, { recursive: true });
const dbPath = process.env.DB_PATH || join(dataDir, 'warehouse.db');
const backupDir = process.env.BACKUP_DIR || '/var/backups/smartspace-builder';
const qrPrinterName = process.env.QR_PRINTER_NAME || '';
const db = new Database(dbPath);
initWarehouseSchema(db);
initAgentSchema(db);
ensureTelegramBotSchema(db);
startAgents(db);
void startTelegramBot(db);

db.exec(`
  CREATE TABLE IF NOT EXISTS companies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    login TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('director', 'employee', 'admin')),
    company_id INTEGER REFERENCES companies(id),
    permissions TEXT NOT NULL DEFAULT '[]'
  );
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS ai_chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    user_id INTEGER,
    role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
    content TEXT NOT NULL DEFAULT '',
    attachments_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

/** Компактная миграция: если SQL таблицы не включает 'admin' — пересоздаём. */
function ensureUsersTableSupportsAdmin() {
  try {
    const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get()?.sql || '';
    if (sql.includes("'admin'")) return;

    const users = db.prepare('SELECT * FROM users').all();
    db.exec('DROP TABLE IF EXISTS users');
    db.exec(
      'CREATE TABLE users (' +
      'id INTEGER PRIMARY KEY AUTOINCREMENT,' +
      'login TEXT NOT NULL,' +
      'password_hash TEXT NOT NULL,' +
      'role TEXT NOT NULL CHECK(role IN (\'director\', \'employee\', \'admin\')),' +
      'company_id INTEGER REFERENCES companies(id),' +
      'permissions TEXT NOT NULL DEFAULT \'[]\',' +
      'email_verified INTEGER NOT NULL DEFAULT 1,' +
      'password_plain TEXT NOT NULL DEFAULT \'\',' +
      'verification_code_hash TEXT,' +
      'verification_expires_at INTEGER' +
      ')'
    );
    const insert = db.prepare(
      'INSERT INTO users (id, login, password_hash, role, company_id, permissions, email_verified, password_plain) VALUES (?, ?, ?, ?, ?, ?, 1, ?)',
    );
    const tx = db.transaction(() => {
      for (const u of users) {
        insert.run(u.id, u.login, u.password_hash, u.role, u.company_id, u.permissions || '[]', u.password_plain || '');
      }
    });
    tx();
    console.log('Users table migrated: added admin role');
  } catch (e) {
    console.error('Migration failed (non-fatal):', e.message);
  }
}

ensureUsersTableSupportsAdmin();

function ensureUserEmailColumns() {
  const cols = db.prepare("PRAGMA table_info('users')").all().map((c) => c.name);
  if (!cols.includes('email_verified')) {
    db.exec('ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 1');
  }
  if (!cols.includes('verification_code_hash')) {
    db.exec('ALTER TABLE users ADD COLUMN verification_code_hash TEXT');
  }
  if (!cols.includes('verification_expires_at')) {
    db.exec('ALTER TABLE users ADD COLUMN verification_expires_at INTEGER');
  }
}

ensureUserEmailColumns();

function ensureUserPlainPasswordColumn() {
  const cols = db.prepare("PRAGMA table_info('users')").all().map((c) => c.name);
  if (!cols.includes('password_plain')) {
    db.exec("ALTER TABLE users ADD COLUMN password_plain TEXT NOT NULL DEFAULT ''");
  }
}

ensureUserPlainPasswordColumn();

function ensureCompanyProfileColumns() {
  const cols = db.prepare("PRAGMA table_info('companies')").all().map((c) => c.name);
  if (!cols.includes('profile')) {
    db.exec("ALTER TABLE companies ADD COLUMN profile TEXT NOT NULL DEFAULT ''");
  }
  if (!cols.includes('description')) {
    db.exec("ALTER TABLE companies ADD COLUMN description TEXT NOT NULL DEFAULT ''");
  }
  if (!cols.includes('manager')) {
    db.exec("ALTER TABLE companies ADD COLUMN manager TEXT NOT NULL DEFAULT ''");
  }
  if (!cols.includes('features')) {
    db.exec(`ALTER TABLE companies ADD COLUMN features TEXT NOT NULL DEFAULT '${JSON.stringify(DEFAULT_COMPANY_FEATURES)}'`);
  }
  if (!cols.includes('onec_enabled')) {
    db.exec('ALTER TABLE companies ADD COLUMN onec_enabled INTEGER NOT NULL DEFAULT 0');
  }
  if (!cols.includes('onec_base_url')) {
    db.exec("ALTER TABLE companies ADD COLUMN onec_base_url TEXT NOT NULL DEFAULT ''");
  }
  if (!cols.includes('onec_token')) {
    db.exec("ALTER TABLE companies ADD COLUMN onec_token TEXT NOT NULL DEFAULT ''");
  }
}

ensureCompanyProfileColumns();

function normalizeCompanyFeatures(raw) {
  let parsed = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    parsed = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const json = JSON.parse(raw);
      if (json && typeof json === 'object' && !Array.isArray(json)) parsed = json;
    } catch {}
  }
  return Object.fromEntries(
    Object.entries(DEFAULT_COMPANY_FEATURES).map(([key, defaultValue]) => [key, parsed[key] === undefined ? defaultValue : Boolean(parsed[key])]),
  );
}

function getCompanyFeatures(companyId) {
  if (!companyId) return { ...DEFAULT_COMPANY_FEATURES };
  const row = db.prepare('SELECT features FROM companies WHERE id = ?').get(companyId);
  return normalizeCompanyFeatures(row?.features);
}

function normalizeOneCConfig(row) {
  const features = normalizeCompanyFeatures(row?.features);
  return {
    enabled: Boolean(row?.onec_enabled) && Boolean(features.oneCIntegration),
    baseUrl: String(row?.onec_base_url || '').trim(),
    tokenConfigured: Boolean(String(row?.onec_token || '').trim()),
    tokenMasked: maskSecret(row?.onec_token || ''),
  };
}

function maskSecret(secret) {
  const value = String(secret || '').trim();
  if (!value) return '';
  if (value.length <= 8) return `${value.slice(0, 2)}***`;
  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

function isOneCLikeId(value) {
  return /^[\p{L}\d][\p{L}\d:_./ -]{1,80}$/u.test(String(value || '').trim());
}

function normalizeStoredCompanyFeatures() {
  try {
    const rows = db.prepare('SELECT id, features FROM companies').all();
    const update = db.prepare('UPDATE companies SET features = ? WHERE id = ?');
    const tx = db.transaction(() => {
      for (const row of rows) {
        update.run(JSON.stringify(normalizeCompanyFeatures(row.features)), row.id);
      }
    });
    tx();
  } catch (e) {
    console.error('Company feature normalization failed (non-fatal):', e.message);
  }
}

normalizeStoredCompanyFeatures();

function requireCompanyFeature(featureKey) {
  return (req, res, next) => {
    if (req.user.role === 'admin') return next();
    const features = getCompanyFeatures(req.user.companyId);
    if (!features[featureKey]) {
      return res.status(403).json({ error: 'Функция отключена для этого склада' });
    }
    next();
  };
}

function ensureCompanyScopedUserLogins() {
  try {
    const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get()?.sql || '';
    const hasGlobalLoginUnique = /\blogin\s+TEXT\s+UNIQUE\b/i.test(sql) || /UNIQUE\s*\(\s*login\s*\)/i.test(sql);

    if (hasGlobalLoginUnique) {
      db.exec('PRAGMA foreign_keys = OFF');
      db.exec(`
        CREATE TABLE users_scoped_login_migration (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          login TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK(role IN ('director', 'employee', 'admin')),
          company_id INTEGER REFERENCES companies(id),
          permissions TEXT NOT NULL DEFAULT '[]',
          email_verified INTEGER NOT NULL DEFAULT 1,
          password_plain TEXT NOT NULL DEFAULT '',
          verification_code_hash TEXT,
          verification_expires_at INTEGER
        );

        INSERT INTO users_scoped_login_migration (
          id,
          login,
          password_hash,
          role,
          company_id,
          permissions,
          email_verified,
          password_plain,
          verification_code_hash,
          verification_expires_at
        )
        SELECT
          id,
          login,
          password_hash,
          role,
          company_id,
          COALESCE(permissions, '[]'),
          COALESCE(email_verified, 1),
          COALESCE(password_plain, ''),
          verification_code_hash,
          verification_expires_at
        FROM users;

        DROP TABLE users;
        ALTER TABLE users_scoped_login_migration RENAME TO users;
      `);
      db.exec('PRAGMA foreign_keys = ON');
      console.log('Users table migrated: login uniqueness is scoped by company');
    }

    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_admin_login_unique ON users(login) WHERE role = 'admin'`);
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_company_login_unique ON users(company_id, login) WHERE company_id IS NOT NULL`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_users_login ON users(login)`);
  } catch (e) {
    try {
      db.exec('PRAGMA foreign_keys = ON');
    } catch {}
    console.error('Scoped login migration failed (non-fatal):', e.message);
  }
}

ensureCompanyScopedUserLogins();

function ensurePasswordResetsTable() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS password_resets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      token TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL
    );
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_password_resets_token ON password_resets(token)`);
}

ensurePasswordResetsTable();

function ensureServerEventsTable() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS server_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      level TEXT NOT NULL,
      source TEXT NOT NULL,
      message TEXT NOT NULL,
      details TEXT DEFAULT '',
      actor_id INTEGER,
      actor_login TEXT DEFAULT '',
      company_id INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);
  db.exec('CREATE INDEX IF NOT EXISTS idx_server_events_created ON server_events(created_at)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_server_events_level ON server_events(level)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_server_events_source ON server_events(source)');
}

ensureServerEventsTable();

function scrubLogText(value) {
  return String(value ?? '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***')
    .replace(/bot\d+:[A-Za-z0-9_-]+/gi, 'bot***')
    .replace(/("password"\s*:\s*")[^"]+"/gi, '$1***"')
    .replace(/("token"\s*:\s*")[^"]+"/gi, '$1***"');
}

function serializeLogDetails(details) {
  if (details === undefined || details === null) return '';
  try {
    return scrubLogText(JSON.stringify(details)).slice(0, 6000);
  } catch {
    return scrubLogText(details).slice(0, 6000);
  }
}

function logServerEvent(level, source, message, details = {}, actor = {}) {
  try {
    db.prepare(`
      INSERT INTO server_events (level, source, message, details, actor_id, actor_login, company_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      String(level || 'info'),
      String(source || 'app'),
      scrubLogText(message).slice(0, 1000),
      serializeLogDetails(details),
      actor?.id ?? actor?.sub ?? null,
      actor?.login ? scrubLogText(actor.login).slice(0, 255) : '',
      actor?.companyId ?? actor?.company_id ?? null,
    );
  } catch (e) {
    console.error('Failed to write server event:', e?.message || e);
  }
}

process.on('unhandledRejection', (reason) => {
  logServerEvent('error', 'process', 'Unhandled promise rejection', {
    message: reason instanceof Error ? reason.message : String(reason),
    stack: reason instanceof Error ? reason.stack : undefined,
  });
});

process.on('uncaughtException', (error) => {
  logServerEvent('error', 'process', 'Uncaught exception', {
    message: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });
});

function seedIfEmpty() {
  const row = db.prepare('SELECT COUNT(*) AS c FROM users').get();
  if (row.c > 0) return;
  const company = db.prepare('INSERT INTO companies (name) VALUES (?)').run(DEFAULT_COMPANY);
  const companyId = company.lastInsertRowid;
  const directorHash = bcrypt.hashSync('director', 10);
  const employeeHash = bcrypt.hashSync('employee', 10);
  db.prepare(
    'INSERT INTO users (login, password_hash, role, company_id, permissions) VALUES (?, ?, ?, ?, ?)',
  ).run('director', directorHash, 'director', companyId, JSON.stringify(['manage_company', 'manage_users']));
  db.prepare(
    'INSERT INTO users (login, password_hash, role, company_id, permissions) VALUES (?, ?, ?, ?, ?)',
  ).run('employee', employeeHash, 'employee', companyId, JSON.stringify(['view_warehouse']));
  console.log('Seeded users: director/director, employee/employee (компания: %s)', DEFAULT_COMPANY);
}

seedIfEmpty();

/** Учётная запись администратора admin — без привязки к компании */
function ensureAdminPanelUser() {
  const login = 'admin';
  const password = process.env.SCLAD_LOCAL_ADMIN_PASSWORD;
  if (!password) return;
  const hash = bcrypt.hashSync(password, 10);
  const perms = JSON.stringify(['manage_company', 'manage_users', 'edit_warehouse', 'manage_employees']);

  // Проверяем, поддерживает ли таблица роль admin
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get()?.sql || '';
  if (!sql.includes("'admin'")) {
    // Таблица не поддерживает admin — пересоздаём со старыми данными
    const users = db.prepare('SELECT * FROM users').all();
    db.exec('DROP TABLE IF EXISTS users');
    db.exec(
      'CREATE TABLE users (' +
      'id INTEGER PRIMARY KEY AUTOINCREMENT,' +
      'login TEXT NOT NULL,' +
      'password_hash TEXT NOT NULL,' +
      'role TEXT NOT NULL CHECK(role IN (\'director\', \'employee\', \'admin\')),' +
      'company_id INTEGER REFERENCES companies(id),' +
      'permissions TEXT NOT NULL DEFAULT \'[]\',' +
      'email_verified INTEGER NOT NULL DEFAULT 1,' +
      'password_plain TEXT NOT NULL DEFAULT \'\',' +
      'verification_code_hash TEXT,' +
      'verification_expires_at INTEGER' +
      ')'
    );
    const insert = db.prepare(
      'INSERT INTO users (id, login, password_hash, role, company_id, permissions, email_verified, password_plain) VALUES (?, ?, ?, ?, ?, ?, 1, ?)',
    );
    const tx = db.transaction(() => {
      for (const u of users) {
        insert.run(u.id, u.login, u.password_hash, u.role, u.company_id, u.permissions || '[]', u.password_plain || '');
      }
    });
    tx();
    console.log('Users table recreated with admin role');
  }

  const row = db.prepare("SELECT id FROM users WHERE login = ? AND role = 'admin'").get(login);
  if (row) {
    db.prepare(
      'UPDATE users SET password_hash = ?, company_id = NULL, permissions = ?, email_verified = 1 WHERE id = ?',
    ).run(hash, perms, row.id);
  } else {
    db.prepare(
      'INSERT INTO users (login, password_hash, role, company_id, permissions, email_verified) VALUES (?, ?, ?, NULL, ?, 1)',
    ).run(login, hash, 'admin', perms);
  }
  console.log('Администратор admin (глобальный доступ)');
}

ensureAdminPanelUser();

// === Таблица ключей активации десктоп-версии ===
db.exec(`
  CREATE TABLE IF NOT EXISTS activation_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    key TEXT NOT NULL UNIQUE,
    is_used INTEGER NOT NULL DEFAULT 0,
    used_at INTEGER,
    created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now') * 1000)
  )
`);
// Проверяем, нужно ли добавить колонку device_id
const actCols = db.prepare("PRAGMA table_info('activation_keys')").all().map((c) => c.name);
if (!actCols.includes('activated_by')) {
  db.exec('ALTER TABLE activation_keys ADD COLUMN activated_by TEXT DEFAULT \'\'');
  db.exec('ALTER TABLE activation_keys ADD COLUMN activated_device TEXT DEFAULT \'\'');
}

const existingUserCols = db.prepare("PRAGMA table_info('users')").all().map((r) => r.name);
if (!existingUserCols.includes('company_id')) {
  db.exec('ALTER TABLE users ADD COLUMN company_id INTEGER REFERENCES companies(id)');
}
if (!existingUserCols.includes('permissions')) {
  db.exec("ALTER TABLE users ADD COLUMN permissions TEXT NOT NULL DEFAULT '[]'");
}

const companyCountRow = db.prepare('SELECT COUNT(*) AS c FROM companies').get();
if (companyCountRow.c === 0) {
  const company = db.prepare('INSERT INTO companies (name) VALUES (?)').run(DEFAULT_COMPANY);
  db.prepare('UPDATE users SET company_id = ? WHERE company_id IS NULL').run(company.lastInsertRowid);
}

const app = express();
app.disable('etag');
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});
app.use((req, res, next) => {
  const startedAt = Date.now();
  res.on('finish', () => {
    if (res.statusCode >= 500) {
      logServerEvent('error', 'http', `${req.method} ${req.originalUrl} returned ${res.statusCode}`, {
        method: req.method,
        path: req.originalUrl,
        statusCode: res.statusCode,
        durationMs: Date.now() - startedAt,
      }, req.user);
    }
  });
  next();
});

function getPublicHealthStatus() {
  const checks = {
    process: 'ok',
    database: 'ok',
  };
  const details = {
    database: {
      sizeBytes: 0,
      modifiedAt: null,
      quickCheck: 'unknown',
    },
    counts: {
      users: 0,
      companies: 0,
      shelves: 0,
      items: 0,
    },
  };

  try {
    db.prepare('SELECT 1 AS ok').get();
    const quickRows = db.pragma('quick_check');
    const quickCheck = quickRows?.[0]?.quick_check || 'unknown';
    details.database.quickCheck = quickCheck;
    if (quickCheck !== 'ok') checks.database = 'degraded';

    const dbStats = statSync(dbPath);
    details.database.sizeBytes = dbStats.size;
    details.database.modifiedAt = dbStats.mtime.toISOString();

    for (const table of Object.keys(details.counts)) {
      details.counts[table] = db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c;
    }
  } catch (e) {
    checks.database = 'down';
    details.database.quickCheck = e?.message || 'database check failed';
  }

  const ok = Object.values(checks).every((status) => status === 'ok');
  return {
    ok,
    status: ok ? 'ok' : 'degraded',
    service: 'smartspace-api',
    now: new Date().toISOString(),
    startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    pid: process.pid,
    nodeVersion: process.version,
    checks,
    details,
  };
}

app.get('/api/health', (req, res) => {
  const health = getPublicHealthStatus();
  res.status(health.ok ? 200 : 503).json(health);
});

function serializeUser(userRow) {
  if (!userRow) return null;
  let permissions = [];
  try {
    permissions = JSON.parse(userRow.permissions || '[]');
  } catch {
    permissions = [];
  }
  return {
    id: userRow.id,
    login: userRow.login,
    role: userRow.role,
    companyId: userRow.company_id ?? null,
    companyName: userRow.company_name || null,
    companyFeatures: normalizeCompanyFeatures(userRow.company_features),
    oneC: normalizeOneCConfig({
      features: userRow.company_features,
      onec_enabled: userRow.company_onec_enabled,
      onec_base_url: userRow.company_onec_base_url,
      onec_token: userRow.company_onec_token,
    }),
    permissions: Array.isArray(permissions) ? permissions : [],
  };
}

function isEmail(s) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s).trim());
}

function issueAuthToken(user) {
  let permissions = [];
  try {
    permissions = JSON.parse(user.permissions || '[]');
  } catch {
    permissions = [];
  }
  return jwt.sign(
    {
      sub: user.id,
      login: user.login,
      role: user.role,
      companyId: user.company_id ?? null,
      permissions: Array.isArray(permissions) ? permissions : [],
    },
    JWT_SECRET,
    { expiresIn: '3650d' },
  );
}

function setAuthCookie(res, token) {
  res.cookie(AUTH_COOKIE, token, {
    maxAge: AUTH_COOKIE_MAX_AGE_MS,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    httpOnly: false,
    path: '/',
  });
}

function readCookie(req, name) {
  const raw = req.headers.cookie;
  if (!raw) return '';
  const prefix = `${name}=`;
  for (const part of raw.split(';')) {
    const cookie = part.trim();
    if (cookie.startsWith(prefix)) return decodeURIComponent(cookie.slice(prefix.length));
  }
  return '';
}

/** Лимит повторной отправки кода: 5 писем за 15 минут на email */
const resendBuckets = new Map();
function getResendState(login) {
  const key = String(login).toLowerCase().trim();
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const max = 5;
  let s = resendBuckets.get(key);
  if (!s || s.resetAt <= now) {
    s = { count: 0, resetAt: now + windowMs };
    resendBuckets.set(key, s);
  }
  if (s.count >= max) return { ok: false };
  return { ok: true, key, s };
}

function commitResend(key, s) {
  s.count += 1;
  resendBuckets.set(key, s);
}

/** Лимит запросов «забыли пароль»: 5 за 15 минут на адрес */
const forgotPasswordBuckets = new Map();
function getForgotPasswordRate(login) {
  const key = String(login).toLowerCase().trim();
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const max = 5;
  let s = forgotPasswordBuckets.get(key);
  if (!s || s.resetAt <= now) {
    s = { count: 0, resetAt: now + windowMs };
    forgotPasswordBuckets.set(key, s);
  }
  if (s.count >= max) return { ok: false };
  return { ok: true, key, s };
}

function commitForgotPassword(key, s) {
  s.count += 1;
  forgotPasswordBuckets.set(key, s);
}

function directorOnly(req, res, next) {
  if (req.user.role !== 'director' && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Нужны права директора' });
  }
  next();
}

function employeeManagerOnly(req, res, next) {
  if (!hasPermissionPayload(req.user, 'manage_employees')) {
    return res.status(403).json({ error: 'Нужны права управления сотрудниками' });
  }
  next();
}

function adminOnly(req, res, next) {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Нужны права администратора' });
  }
  next();
}

const EMPLOYEE_PERMISSIONS = ['view_warehouse', 'edit_warehouse', 'manage_employees'];
function normalizeEmployeePermissions(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((p) => (typeof p === 'string' ? p.trim() : ''))
    .filter((p) => EMPLOYEE_PERMISSIONS.includes(p));
}

function hasPermissionPayload(user, permission) {
  if (!user) return false;
  if (user.role === 'admin' || user.role === 'director') return true;
  return Array.isArray(user.permissions) && user.permissions.includes(permission);
}

function requirePermission(permission) {
  return (req, res, next) => {
    if (!hasPermissionPayload(req.user, permission)) {
      return res.status(403).json({ error: 'Недостаточно прав' });
    }
    next();
  };
}

app.post('/api/auth/login', (req, res) => {
  const { login, password } = req.body || {};
  if (!login || !password) {
    return res.status(400).json({ error: 'Нужны логин и пароль' });
  }
  const candidates = db
    .prepare(
      `SELECT u.*, c.name AS company_name, c.features AS company_features,
              c.onec_enabled AS company_onec_enabled, c.onec_base_url AS company_onec_base_url, c.onec_token AS company_onec_token
       FROM users u
       LEFT JOIN companies c ON u.company_id = c.id
       WHERE u.login = ?
       ORDER BY CASE WHEN u.role = 'admin' THEN 0 ELSE 1 END, u.id ASC`,
    )
    .all(String(login).trim());
  const matched = candidates.filter((candidate) => bcrypt.compareSync(password, candidate.password_hash));
  if (matched.length === 0) {
    return res.status(401).json({ error: 'Неверный логин или пароль' });
  }
  if (matched.length > 1) {
    return res.status(409).json({
      error: 'Найдено несколько аккаунтов с таким логином и паролем. Обратитесь к администратору склада.',
    });
  }
  const user = matched[0];
  if (user.email_verified !== 1) {
    return res.status(403).json({
      error: 'Подтвердите email — введите 6-значный код из письма',
      code: 'EMAIL_NOT_VERIFIED',
    });
  }
  const token = issueAuthToken(user);
  setAuthCookie(res, token);
  res.json({
    token,
    user: serializeUser(user),
  });
});

app.post('/api/auth/verify-email', (req, res) => {
  try {
    const { login, code } = req.body || {};
    if (!login || code === undefined || code === null) {
      return res.status(400).json({ error: 'Нужны email и код' });
    }
    const trimmed = String(login).trim();
    const codeStr = String(code).replace(/\D/g, '').slice(0, 6);
    if (codeStr.length !== 6) {
      return res.status(400).json({ error: 'Код должен содержать 6 цифр' });
    }
    const user = db
      .prepare(
        `SELECT u.*, c.name AS company_name, c.features AS company_features,
                c.onec_enabled AS company_onec_enabled, c.onec_base_url AS company_onec_base_url, c.onec_token AS company_onec_token
         FROM users u
         LEFT JOIN companies c ON u.company_id = c.id
         WHERE u.login = ?`,
      )
      .get(trimmed);
    if (!user) {
      return res.status(400).json({ error: 'Пользователь не найден' });
    }
    if (user.email_verified === 1) {
      return res.status(400).json({ error: 'Email уже подтверждён. Войдите с паролем.' });
    }
    if (!user.verification_code_hash || user.verification_expires_at == null) {
      return res.status(400).json({ error: 'Запросите код повторно на странице входа' });
    }
    if (user.verification_expires_at < Date.now()) {
      return res.status(400).json({ error: 'Срок кода истёк. Запросите новый' });
    }
    if (!bcrypt.compareSync(codeStr, user.verification_code_hash)) {
      return res.status(400).json({ error: 'Неверный код' });
    }
    db.prepare(
      'UPDATE users SET email_verified = 1, verification_code_hash = NULL, verification_expires_at = NULL WHERE id = ?',
    ).run(user.id);
    const fresh = db
      .prepare(
        `SELECT u.*, c.name AS company_name, c.features AS company_features,
                c.onec_enabled AS company_onec_enabled, c.onec_base_url AS company_onec_base_url, c.onec_token AS company_onec_token
         FROM users u
         LEFT JOIN companies c ON u.company_id = c.id
         WHERE u.id = ?`,
      )
      .get(user.id);
    const token = issueAuthToken(fresh);
    setAuthCookie(res, token);
    res.json({ token, user: serializeUser(fresh) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось подтвердить email' });
  }
});

app.post('/api/auth/resend-verification', async (req, res) => {
  try {
    const { login } = req.body || {};
    if (!login) {
      return res.status(400).json({ error: 'Укажите email' });
    }
    const trimmed = String(login).trim();
    if (!isEmail(trimmed)) {
      return res.status(400).json({ error: 'Некорректный email' });
    }
    const rate = getResendState(trimmed);
    if (!rate.ok) {
      return res.status(429).json({ error: 'Слишком много запросов. Подождите до 15 минут.' });
    }
    const user = db
      .prepare('SELECT id, email_verified, verification_code_hash, verification_expires_at FROM users WHERE login = ?')
      .get(trimmed);
    if (!user) {
      return res.status(404).json({ error: 'Пользователь не найден' });
    }
    if (user.email_verified === 1) {
      return res.status(400).json({ error: 'Email уже подтверждён' });
    }
    const prev = {
      verification_code_hash: user.verification_code_hash,
      verification_expires_at: user.verification_expires_at,
    };
    const plainCode = String(randomInt(100000, 1000000));
    const codeHash = bcrypt.hashSync(plainCode, 10);
    const expiresAt = Date.now() + 15 * 60 * 1000;
    db.prepare('UPDATE users SET verification_code_hash = ?, verification_expires_at = ? WHERE id = ?').run(
      codeHash,
      expiresAt,
      user.id,
    );
    try {
      const smtpCfg = getSmtpConfig();
      if (!smtpCfg) {
        db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(user.id);
        console.log(`[DEV] Автоматическая верификация при повторном запросе для ${trimmed} (SMTP не настроен)`);
        commitResend(rate.key, rate.s);
        return res.json({ ok: true, devAutoVerified: true });
      }
      await sendVerificationEmail({ to: trimmed, code: plainCode, login: trimmed });
    } catch (e) {
      console.error(e);
      db.prepare('UPDATE users SET verification_code_hash = ?, verification_expires_at = ? WHERE id = ?').run(
        prev.verification_code_hash,
        prev.verification_expires_at,
        user.id,
      );
      return res.status(500).json({ error: 'Не удалось отправить письмо. Проверьте настройки SMTP.' });
    }
    commitResend(rate.key, rate.s);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось отправить код' });
  }
});

app.post('/api/auth/forgot-password', async (req, res) => {
  try {
    const { login } = req.body || {};
    if (!login || !String(login).trim()) {
      return res.status(400).json({ error: 'Укажите email' });
    }
    const trimmed = String(login).trim();
    const rate = getForgotPasswordRate(trimmed);
    if (!rate.ok) {
      return res.status(429).json({ error: 'Слишком много запросов. Подождите до 15 минут.' });
    }
    const user = db.prepare('SELECT id, login FROM users WHERE login = ?').get(trimmed);
    if (!user) {
      commitForgotPassword(rate.key, rate.s);
      return res.json({ ok: true });
    }
    if (!isEmail(user.login)) {
      commitForgotPassword(rate.key, rate.s);
      return res.json({ ok: true });
    }
    const token = randomBytes(32).toString('hex');
    const expiresAt = Date.now() + 60 * 60 * 1000;
    const appUrl = (process.env.PUBLIC_APP_URL || 'http://localhost:5173').replace(/\/$/, '');
    const resetUrl = `${appUrl}/reset-password?token=${encodeURIComponent(token)}`;
    db.prepare('DELETE FROM password_resets WHERE user_id = ?').run(user.id);
    db.prepare('INSERT INTO password_resets (user_id, token, expires_at) VALUES (?, ?, ?)').run(
      user.id,
      token,
      expiresAt,
    );
    try {
      const smtpCfg = getSmtpConfig();
      if (!smtpCfg) {
        console.log(`[DEV] Сброс пароля (SMTP не настроен). Ссылка: ${resetUrl}`);
        commitForgotPassword(rate.key, rate.s);
        return res.json({ ok: true });
      }
      await sendPasswordResetEmail({ to: user.login, login: user.login, resetUrl });
    } catch (e) {
      console.error(e);
      db.prepare('DELETE FROM password_resets WHERE token = ?').run(token);
      return res.status(500).json({ error: 'Не удалось отправить письмо. Проверьте SMTP.' });
    }
    commitForgotPassword(rate.key, rate.s);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка запроса' });
  }
});

app.post('/api/auth/reset-password', (req, res) => {
  try {
    const { token, newPassword } = req.body || {};
    if (!token || newPassword === undefined || newPassword === null) {
      return res.status(400).json({ error: 'Нужны токен и новый пароль' });
    }
    const pw = String(newPassword);
    if (pw.length < 6) {
      return res.status(400).json({ error: 'Пароль не короче 6 символов' });
    }
    const t = String(token).trim();
    const row = db.prepare('SELECT user_id, expires_at FROM password_resets WHERE token = ?').get(t);
    if (!row || row.expires_at < Date.now()) {
      return res.status(400).json({ error: 'Ссылка недействительна или истекла' });
    }
    const hash = bcrypt.hashSync(pw, 10);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, row.user_id);
    db.prepare('DELETE FROM password_resets WHERE user_id = ?').run(row.user_id);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось сменить пароль' });
  }
});

app.post('/api/register', async (req, res) => {
  try {
    const { login, password } = req.body || {};
    if (!login || !password) {
      return res.status(400).json({ error: 'Email и пароль обязательны' });
    }
    const trimmed = String(login).trim();
    if (!isEmail(trimmed)) {
      return res.status(400).json({ error: 'Укажите корректный email' });
    }
    const existing = db.prepare('SELECT id, email_verified FROM users WHERE login = ?').get(trimmed);
    if (existing) {
      if (existing.email_verified === 0) {
        return res.status(409).json({
          error:
            'Этот email уже зарегистрирован, но не подтверждён. Введите код из письма или запросите повторную отправку.',
          code: 'PENDING_VERIFICATION',
        });
      }
      return res.status(409).json({ error: 'Этот email уже занят' });
    }
    // Всегда создаем новую компанию для нового пользователя для изоляции данных
    const companyName = `Склад ${trimmed}`;
    const created = db.prepare('INSERT INTO companies (name) VALUES (?)').run(companyName);
    const company = { id: created.lastInsertRowid, name: companyName };

    const hash = bcrypt.hashSync(String(password), 10);
    const plainCode = String(randomInt(100000, 1000000));
    const codeHash = bcrypt.hashSync(plainCode, 10);
    const expiresAt = Date.now() + 15 * 60 * 1000;
    
    // Новый пользователь — директор своей компании с полными правами
    const result = db
      .prepare(
        `INSERT INTO users (login, password_hash, role, company_id, permissions, email_verified, verification_code_hash, verification_expires_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
      )
      .run(trimmed, hash, 'director', company.id, JSON.stringify(['view_warehouse', 'edit_warehouse', 'manage_employees']), codeHash, expiresAt);
    const newId = result.lastInsertRowid;
    const smtpCfg = getSmtpConfig();
    if (!smtpCfg) {
      // Если SMTP не настроен, сразу помечаем пользователя как верифицированного
      db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(newId);
      console.log(`[DEV] Автоматическая верификация для ${trimmed} (SMTP не настроен)`);
      return res.json({ needsVerification: false, login: trimmed });
    }
    try {
      await sendVerificationEmail({ to: trimmed, code: plainCode, login: trimmed });
    } catch (e) {
      console.error(e);
      db.prepare('DELETE FROM users WHERE id = ?').run(newId);
      return res.status(500).json({ error: 'Не удалось отправить письмо. Проверьте SMTP или попробуйте позже.' });
    }
    res.json({
      needsVerification: true,
      login: trimmed,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось зарегистрировать' });
  }
});

function authMiddleware(req, res, next) {
  const h = req.headers.authorization;
  const token = h?.startsWith('Bearer ') ? h.slice(7) : readCookie(req, AUTH_COOKIE);
  if (!token) {
    return res.status(401).json({ error: 'Нет доступа' });
  }
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const user = db
      .prepare(
        `SELECT u.*, c.name AS company_name, c.features AS company_features,
                c.onec_enabled AS company_onec_enabled, c.onec_base_url AS company_onec_base_url, c.onec_token AS company_onec_token
         FROM users u
         LEFT JOIN companies c ON u.company_id = c.id
         WHERE u.id = ?`,
      )
      .get(payload.sub);
    if (!user) {
      return res.status(401).json({ error: 'Пользователь не найден' });
    }
    req.user = {
      ...payload,
      login: user.login,
      role: user.role,
      companyId: user.company_id ?? null,
      permissions: serializeUser(user).permissions,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Сессия недействительна' });
  }
}

function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, args, options, (error, stdout, stderr) => {
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

app.post('/api/qr/print', authMiddleware, requirePermission('view_warehouse'), async (req, res) => {
  const imageData = typeof req.body?.imageData === 'string' ? req.body.imageData : '';
  const title = String(req.body?.title || 'QR').slice(0, 120);
  if (!imageData.startsWith('data:image/png;base64,')) {
    return res.status(400).json({ error: 'Нужен PNG-макет QR в imageData' });
  }

  let tempDir = '';
  let filePath = '';
  try {
    const base64 = imageData.slice('data:image/png;base64,'.length);
    const image = Buffer.from(base64, 'base64');
    if (image.length < 100 || image.length > 5 * 1024 * 1024) {
      return res.status(400).json({ error: 'Некорректный размер PNG-макета' });
    }

    tempDir = mkdtempSync(join(tmpdir(), 'smartspace-qr-'));
    filePath = join(tempDir, 'qr-label.png');
    writeFileSync(filePath, image);

    const args = [];
    if (qrPrinterName) args.push('-d', qrPrinterName);
    args.push('-t', title || 'QR');
    args.push('-o', 'fit-to-page');
    args.push(filePath);

    const result = await runCommand('lp', args, { timeout: 15000 });
    logServerEvent('info', 'qr.print', 'QR отправлен на печать', {
      title,
      printer: qrPrinterName || 'default',
      stdout: String(result.stdout || '').trim(),
      stderr: String(result.stderr || '').trim(),
    }, req.user);
    res.json({
      ok: true,
      printer: qrPrinterName || 'default',
      output: String(result.stdout || '').trim(),
    });
  } catch (e) {
    const details = {
      title,
      printer: qrPrinterName || 'default',
      message: e?.message || String(e),
      stderr: e?.stderr || '',
      stdout: e?.stdout || '',
    };
    logServerEvent('error', 'qr.print', 'Не удалось отправить QR на принтер', details, req.user);
    res.status(500).json({
      error: 'Не удалось отправить QR на принтер. Проверьте, что CUPS/lp видит QR-принтер.',
      details,
    });
  } finally {
    if (filePath) {
      try { unlinkSync(filePath); } catch {}
    }
    if (tempDir) {
      try { rmdirSync(tempDir); } catch {}
    }
  }
});

// --- Autonomous Agents Endpoints ---

app.get('/api/agents', authMiddleware, (req, res) => {
  res.json(getAgentsData(db));
});

app.get('/api/agents/:id/chat', authMiddleware, (req, res) => {
  res.json({ messages: getAgentChat(db, req.params.id) });
});

app.get('/api/agents/:id/memory/status', authMiddleware, (req, res) => {
  if (req.params.id !== 'openclaw') return res.status(404).json({ error: 'Память подключена только к OpenClaw' });
  res.json({ memory: getOpenClawMemoryStatus() });
});

app.get('/api/agents/:id/memory/recall', authMiddleware, (req, res) => {
  if (req.params.id !== 'openclaw') return res.status(404).json({ error: 'Память подключена только к OpenClaw' });
  const query = String(req.query.q || '').trim();
  res.json({ memory: recallOpenClawMemory(query || 'warehouse OpenFactory recent') });
});

app.post('/api/agents/:id/chat', authMiddleware, async (req, res) => {
  const { content } = req.body || {};
  const agentId = req.params.id;
  const text = typeof content === 'string' ? content.trim() : '';
  if (!text) {
    return res.status(400).json({ error: 'Нужен текст сообщения' });
  }

  const apiKey = getOpenAiApiKey();
  if (!apiKey) {
    return res.status(403).json({ error: 'Не задан JUSTROUTER_API_KEY, OPENAI_API_KEY или MINIMAX_API_KEY в server/.env' });
  }

  addAgentChatMessage(db, agentId, 'user', text);

  const model = getDefaultChatModel();
  const state = getWarehouseState(db, req.user.companyId);
  const safeState = state || { shelves: [], pallets: [], items: [] };
  const warehouseCtx = buildWarehouseContext(safeState);

  const chatHistory = getAgentChat(db, agentId).slice(-10);
  const memoryContext = agentId === 'openclaw' ? recallOpenClawMemory(text, { maxChars: 4200 }) : '';
  const messages = [
    ...(memoryContext
      ? [
          {
            role: 'system',
            content: `Используй эту долговременную память OpenClaw, если она релевантна вопросу:\n${memoryContext}`,
          },
        ]
      : []),
    ...chatHistory.map((m) => ({ role: m.role, content: m.content })),
  ];

  try {
    const out = await openaiChat({ apiKey, model, messages, warehouseContext: warehouseCtx });
    addAgentChatMessage(db, agentId, 'assistant', out.text);
    res.json({ reply: out.text });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/usage limit exceeded|rate limit|quota/i.test(msg)) {
      const reply = 'ИИ временно недоступен: достигнут лимит провайдера. Попробуйте позже.';
      addAgentChatMessage(db, agentId, 'assistant', reply);
      return res.json({ reply });
    }
    res.status(500).json({ error: msg });
  }
});


app.get('/api/auth/me', authMiddleware, (req, res) => {
  const user = db
    .prepare(
      `SELECT u.*, c.name AS company_name, c.features AS company_features,
              c.onec_enabled AS company_onec_enabled, c.onec_base_url AS company_onec_base_url, c.onec_token AS company_onec_token
       FROM users u
       LEFT JOIN companies c ON u.company_id = c.id
       WHERE u.id = ?`,
    )
    .get(req.user.sub);
  if (!user) return res.status(401).json({ error: 'Пользователь не найден' });
  setAuthCookie(res, issueAuthToken(user));
  res.json({ user: serializeUser(user) });
});

app.put('/api/auth/me', authMiddleware, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!newPassword || typeof newPassword !== 'string') {
    return res.status(400).json({ error: 'Новый пароль обязателен' });
  }
  const user = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.sub);
  if (!user || !bcrypt.compareSync(String(currentPassword || ''), user.password_hash)) {
    return res.status(403).json({ error: 'Неверный текущий пароль' });
  }
  const hash = bcrypt.hashSync(newPassword, 10);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, req.user.sub);
  res.json({ ok: true });
});

function parsePermissions(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((p) => typeof p === 'string') : [];
  } catch {
    return [];
  }
}

function parseMetaArray(value) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getBackupFiles() {
  if (!existsSync(backupDir)) return [];
  return readdirSync(backupDir)
    .filter((name) => /\.(db|sqlite|gz|zip)$/i.test(name))
    .map((name) => {
      const fullPath = join(backupDir, name);
      const stats = statSync(fullPath);
      return {
        name,
        sizeBytes: stats.size,
        modifiedAt: stats.mtime.toISOString(),
        mtimeMs: stats.mtimeMs,
      };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
}

function getLatestBackupInfo() {
  try {
    if (!existsSync(backupDir)) {
      return { directory: backupDir, count: 0, totalSizeBytes: 0, latest: null };
    }
    const files = getBackupFiles();
    return {
      directory: backupDir,
      count: files.length,
      totalSizeBytes: files.reduce((sum, f) => sum + f.sizeBytes, 0),
      latest: files[0] ? { name: files[0].name, sizeBytes: files[0].sizeBytes, modifiedAt: files[0].modifiedAt } : null,
    };
  } catch (e) {
    logServerEvent('error', 'admin.backups', 'Failed to read backup directory', { message: e?.message || String(e) });
    return { directory: backupDir, count: 0, totalSizeBytes: 0, latest: null, error: 'Не удалось прочитать каталог бэкапов' };
  }
}

app.get('/api/companies', authMiddleware, adminOnly, (req, res) => {
  try {
    const rows = db
      .prepare(`
        SELECT c.id AS company_id, c.name AS company_name,
               c.profile AS company_profile, c.description AS company_description, c.manager AS company_manager,
               c.features AS company_features,
               c.onec_enabled AS company_onec_enabled,
               c.onec_base_url AS company_onec_base_url,
               c.onec_token AS company_onec_token,
               u.id AS user_id, u.login AS user_login, u.role AS user_role, u.permissions AS user_permissions
        FROM companies c
        LEFT JOIN users u ON u.company_id = c.id
        ORDER BY c.name, u.role, u.login
      `)
      .all();
    const map = new Map();
    for (const row of rows) {
      if (!map.has(row.company_id)) {
        map.set(row.company_id, {
          id: row.company_id,
          name: row.company_name,
          profile: row.company_profile || '',
          description: row.company_description || '',
          manager: row.company_manager || '',
          features: normalizeCompanyFeatures(row.company_features),
          oneC: normalizeOneCConfig({
            features: row.company_features,
            onec_enabled: row.company_onec_enabled,
            onec_base_url: row.company_onec_base_url,
            onec_token: row.company_onec_token,
          }),
          employees: [],
        });
      }
      if (row.user_id) {
        map.get(row.company_id).employees.push({
          id: row.user_id,
          login: row.user_login,
          role: row.user_role,
          permissions: parsePermissions(row.user_permissions),
        });
      }
    }
    res.json({ companies: Array.from(map.values()) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось получить компании' });
  }
});

app.post('/api/companies', authMiddleware, adminOnly, (req, res) => {
  try {
    const { name, profile, description, manager, features, oneC, directorLogin, directorPassword, directorPermissions } = req.body || {};
    if (!name || typeof name !== 'string') {
      return res.status(400).json({ error: 'Название компании обязательно' });
    }
    const trimmedName = String(name).trim();
    const trimmedProfile = String(profile || '').trim();
    const trimmedDescription = String(description || '').trim();
    const trimmedManager = String(manager || '').trim();
    const normalizedFeatures = normalizeCompanyFeatures(features);
    const oneCEnabled = Boolean(oneC?.enabled) && Boolean(normalizedFeatures.oneCIntegration);
    const oneCBaseUrl = String(oneC?.baseUrl || '').trim();
    const oneCToken = String(oneC?.token || '').trim();
    if (oneCEnabled && !oneCBaseUrl) {
      return res.status(400).json({ error: 'Для включения 1С укажите URL API' });
    }
    const trimmedDirectorLogin = String(directorLogin || '').trim();
    const shouldCreateDirector = Boolean(trimmedDirectorLogin || directorPassword);

    if (shouldCreateDirector && (!trimmedDirectorLogin || !directorPassword)) {
      return res.status(400).json({ error: 'Для директора нужны логин и пароль' });
    }
    if (shouldCreateDirector && String(directorPassword).length < 6) {
      return res.status(400).json({ error: 'Пароль директора должен быть не короче 6 символов' });
    }

    const createCompany = db.transaction(() => {
      const result = db
        .prepare('INSERT INTO companies (name, profile, description, manager, features, onec_enabled, onec_base_url, onec_token) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(trimmedName, trimmedProfile, trimmedDescription, trimmedManager, JSON.stringify(normalizedFeatures), oneCEnabled ? 1 : 0, oneCBaseUrl, oneCToken);
      const company = {
        id: result.lastInsertRowid,
        name: trimmedName,
        profile: trimmedProfile,
        description: trimmedDescription,
        manager: trimmedManager,
        features: normalizedFeatures,
        oneC: {
          enabled: oneCEnabled,
          baseUrl: oneCBaseUrl,
          tokenConfigured: Boolean(oneCToken),
          tokenMasked: maskSecret(oneCToken),
        },
      };
      let director = null;
      if (shouldCreateDirector) {
        const perms = Array.isArray(directorPermissions)
          ? directorPermissions.map((p) => (typeof p === 'string' ? p.trim() : '')).filter(Boolean)
          : ['view_warehouse', 'edit_warehouse', 'manage_employees', 'manage_company'];
        const hash = bcrypt.hashSync(String(directorPassword), 10);
        const userResult = db
          .prepare(
            'INSERT INTO users (login, password_hash, role, company_id, permissions, email_verified) VALUES (?, ?, ?, ?, ?, 1)',
          )
          .run(trimmedDirectorLogin, hash, 'director', company.id, JSON.stringify(perms));
        director = {
          id: userResult.lastInsertRowid,
          login: trimmedDirectorLogin,
          role: 'director',
          companyId: company.id,
          permissions: perms,
        };
      }
      return { company, director };
    });

    const created = createCompany();
    logServerEvent('info', 'admin.company.create', `Создан склад ${trimmedName}`, {
      companyId: created.company.id,
      companyName: trimmedName,
      profile: trimmedProfile,
      manager: trimmedManager,
      features: normalizedFeatures,
      directorLogin: created.director?.login || '',
    }, req.user);
    res.json(created);
  } catch (e) {
    if (String(e?.message || '').includes('idx_users_company_login_unique')) {
      return res.status(409).json({ error: 'Пользователь с таким логином уже есть' });
    }
    console.error(e);
    logServerEvent('error', 'admin.company.create', 'Не удалось создать компанию', { message: e?.message || String(e) }, req.user);
    res.status(500).json({ error: 'Не удалось создать компанию' });
  }
});

app.delete('/api/admin/companies/:id', authMiddleware, adminOnly, async (req, res) => {
  try {
    const companyId = Number(req.params.id);
    if (!Number.isFinite(companyId)) return res.status(400).json({ error: 'Некорректный ID компании' });
    const company = db.prepare('SELECT id, name FROM companies WHERE id = ?').get(companyId);
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });

    const counts = {
      users: db.prepare('SELECT COUNT(*) AS count FROM users WHERE company_id = ?').get(companyId).count,
      shelves: db.prepare('SELECT COUNT(*) AS count FROM shelves WHERE company_id = ?').get(companyId).count,
      pallets: db.prepare('SELECT COUNT(*) AS count FROM pallets WHERE company_id = ?').get(companyId).count,
      boxes: db.prepare('SELECT COUNT(*) AS count FROM boxes WHERE company_id = ?').get(companyId).count,
      items: db.prepare('SELECT COUNT(*) AS count FROM items WHERE company_id = ?').get(companyId).count,
    };

    const tx = db.transaction(() => {
      db.prepare('DELETE FROM openclaw_telegram_bots WHERE company_id = ?').run(companyId);
      db.prepare('DELETE FROM employee_actions WHERE company_id = ?').run(companyId);
      db.prepare('DELETE FROM server_events WHERE company_id = ?').run(companyId);
      db.prepare('DELETE FROM warehouse_meta WHERE company_id = ?').run(companyId);
      db.prepare('DELETE FROM items WHERE company_id = ?').run(companyId);
      db.prepare('DELETE FROM boxes WHERE company_id = ?').run(companyId);
      db.prepare('DELETE FROM pallets WHERE company_id = ?').run(companyId);
      db.prepare('DELETE FROM shelves WHERE company_id = ?').run(companyId);
      db.prepare('DELETE FROM users WHERE company_id = ?').run(companyId);
      db.prepare('DELETE FROM companies WHERE id = ?').run(companyId);
    });
    tx();
    await reloadTelegramBots(db);

    logServerEvent('info', 'admin.company.delete', `Удалён склад ${company.name}`, {
      companyId,
      companyName: company.name,
      counts,
    }, req.user);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    logServerEvent('error', 'admin.company.delete', 'Не удалось удалить склад', { message: e?.message || String(e) }, req.user);
    res.status(500).json({ error: 'Не удалось удалить склад' });
  }
});

app.put('/api/admin/companies/:id/features', authMiddleware, adminOnly, (req, res) => {
  try {
    const companyId = Number(req.params.id);
    if (!Number.isFinite(companyId)) return res.status(400).json({ error: 'Некорректный ID компании' });
    const company = db.prepare('SELECT id, name, features FROM companies WHERE id = ?').get(companyId);
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });

    const features = normalizeCompanyFeatures(req.body?.features);
    if (!features.oneCIntegration) {
      db.prepare('UPDATE companies SET features = ?, onec_enabled = 0 WHERE id = ?').run(JSON.stringify(features), companyId);
    } else {
      db.prepare('UPDATE companies SET features = ? WHERE id = ?').run(JSON.stringify(features), companyId);
    }
    logServerEvent('info', 'admin.company.features.update', `Обновлены функции склада ${company.name}`, {
      companyId,
      companyName: company.name,
      features,
    }, req.user);
    res.json({ company: { ...company, features } });
  } catch (e) {
    console.error(e);
    logServerEvent('error', 'admin.company.features.update', 'Не удалось обновить функции склада', { message: e?.message || String(e) }, req.user);
    res.status(500).json({ error: 'Не удалось обновить функции склада' });
  }
});

app.put('/api/admin/companies/:id/onec', authMiddleware, adminOnly, (req, res) => {
  try {
    const companyId = Number(req.params.id);
    if (!Number.isFinite(companyId)) return res.status(400).json({ error: 'Некорректный ID компании' });
    const company = db.prepare('SELECT id, name, features, onec_token FROM companies WHERE id = ?').get(companyId);
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });

    const features = normalizeCompanyFeatures(company.features);
    const enabled = Boolean(req.body?.enabled) && Boolean(features.oneCIntegration);
    const baseUrl = String(req.body?.baseUrl || '').trim();
    const tokenInput = String(req.body?.token || '').trim();
    const token = tokenInput || String(company.onec_token || '');
    if (enabled && !baseUrl) return res.status(400).json({ error: 'Для включения 1С укажите URL API' });

    db.prepare('UPDATE companies SET onec_enabled = ?, onec_base_url = ?, onec_token = ? WHERE id = ?').run(
      enabled ? 1 : 0,
      baseUrl,
      token,
      companyId,
    );
    logServerEvent('info', 'admin.company.1c.update', `Обновлена интеграция 1С для ${company.name}`, {
      companyId,
      companyName: company.name,
      enabled,
      baseUrl,
      tokenConfigured: Boolean(token),
    }, req.user);
    res.json({
      oneC: {
        enabled,
        baseUrl,
        tokenConfigured: Boolean(token),
        tokenMasked: maskSecret(token),
      },
    });
  } catch (e) {
    console.error(e);
    logServerEvent('error', 'admin.company.1c.update', 'Не удалось обновить интеграцию 1С', { message: e?.message || String(e) }, req.user);
    res.status(500).json({ error: 'Не удалось обновить интеграцию 1С' });
  }
});

function normalizeOneCProduct(raw, fallbackId) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id ?? raw.code ?? raw.sku ?? raw.article ?? raw.ref ?? fallbackId ?? '').trim();
  const name = String(raw.name ?? raw.title ?? raw.description ?? raw.naimenovanie ?? raw.Наименование ?? '').trim();
  if (!id || !name) return null;
  return {
    id,
    name,
    description: String(raw.description ?? raw.comment ?? raw.Описание ?? '').trim(),
    unit: String(raw.unit ?? raw.uom ?? raw.Единица ?? '').trim(),
    weightKg: Number(raw.weightKg ?? raw.weight ?? raw.Вес ?? 0) || 0,
  };
}

async function fetchOneCProducts(company, ids) {
  const config = normalizeOneCConfig(company);
  if (!config.enabled || !config.baseUrl || ids.length === 0) return {};
  const url = new URL(config.baseUrl);
  url.searchParams.set('ids', ids.join(','));
  const headers = { Accept: 'application/json' };
  const token = String(company.onec_token || '').trim();
  if (token) headers.Authorization = token.toLowerCase().startsWith('bearer ') ? token : `Bearer ${token}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    if (!response.ok) throw new Error(`1C HTTP ${response.status}`);
    const payload = await response.json();
    const list = Array.isArray(payload) ? payload : Array.isArray(payload.products) ? payload.products : Array.isArray(payload.items) ? payload.items : [];
    const result = {};
    for (const raw of list) {
      const product = normalizeOneCProduct(raw);
      if (product) result[product.id] = product;
    }
    if (!Array.isArray(payload) && payload.productsById && typeof payload.productsById === 'object') {
      for (const [id, raw] of Object.entries(payload.productsById)) {
        const product = normalizeOneCProduct(raw, id);
        if (product) result[id] = product;
      }
    }
    return result;
  } finally {
    clearTimeout(timer);
  }
}

app.get('/api/integrations/1c/products', authMiddleware, async (req, res) => {
  try {
    const ids = String(req.query.ids || '')
      .split(',')
      .map((id) => id.trim())
      .filter((id) => id && isOneCLikeId(id))
      .slice(0, 80);
    const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(req.user.companyId);
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });
    const config = normalizeOneCConfig(company);
    if (!config.enabled) return res.json({ enabled: false, products: {} });
    try {
      const products = await fetchOneCProducts(company, ids);
      res.json({ enabled: true, products });
    } catch (e) {
      logServerEvent('error', 'integration.1c.lookup', 'Не удалось получить номенклатуру из 1С', {
        companyId: req.user.companyId,
        message: e?.message || String(e),
      }, req.user);
      res.json({ enabled: true, products: {}, warning: '1С временно недоступна' });
    }
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось выполнить запрос к 1С' });
  }
});

app.get('/api/admin/openclaw/telegram-bots', authMiddleware, adminOnly, (req, res) => {
  try {
    ensureTelegramBotSchema(db);
    const bots = db
      .prepare(`
        SELECT b.*, c.name AS company_name
        FROM openclaw_telegram_bots b
        LEFT JOIN companies c ON c.id = b.company_id
        ORDER BY b.id DESC
      `)
      .all()
      .map((row) => ({ ...serializeTelegramBot(row), companyName: row.company_name || '' }));
    res.json({ bots });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось получить Telegram-ботов' });
  }
});

app.post('/api/admin/openclaw/telegram-bots', authMiddleware, adminOnly, async (req, res) => {
  try {
    ensureTelegramBotSchema(db);
    const { name, token, companyId, allowedChatIds, enabled } = req.body || {};
    const trimmedToken = String(token || '').trim();
    const trimmedName = String(name || '').trim() || 'OpenClaw Telegram bot';
    const targetCompanyId = Number(companyId);
    if (!trimmedToken || !/^\d+:[A-Za-z0-9_-]+$/.test(trimmedToken)) {
      return res.status(400).json({ error: 'Укажите корректный Telegram bot token' });
    }
    const company = db.prepare('SELECT id, name FROM companies WHERE id = ?').get(targetCompanyId);
    if (!company) return res.status(400).json({ error: 'Компания не найдена' });
    const result = db
      .prepare(`
        INSERT INTO openclaw_telegram_bots (name, token, company_id, agent_id, allowed_chat_ids, enabled)
        VALUES (?, ?, ?, 'openclaw', ?, ?)
      `)
      .run(trimmedName, trimmedToken, company.id, String(allowedChatIds || '').trim(), enabled === false ? 0 : 1);
    await reloadTelegramBots(db);
    logServerEvent('info', 'admin.openclaw.telegram.create', `Добавлен Telegram-бот OpenClaw ${trimmedName}`, {
      botId: result.lastInsertRowid,
      companyId: company.id,
      companyName: company.name,
      enabled: enabled !== false,
    }, req.user);
    const row = db.prepare('SELECT * FROM openclaw_telegram_bots WHERE id = ?').get(result.lastInsertRowid);
    res.json({ bot: serializeTelegramBot(row) });
  } catch (e) {
    console.error(e);
    logServerEvent('error', 'admin.openclaw.telegram.create', 'Не удалось добавить Telegram-бота OpenClaw', { message: e?.message || String(e) }, req.user);
    res.status(500).json({ error: 'Не удалось добавить Telegram-бота' });
  }
});

app.put('/api/admin/openclaw/telegram-bots/:id', authMiddleware, adminOnly, async (req, res) => {
  try {
    ensureTelegramBotSchema(db);
    const botId = Number(req.params.id);
    const bot = db.prepare('SELECT * FROM openclaw_telegram_bots WHERE id = ?').get(botId);
    if (!bot) return res.status(404).json({ error: 'Бот не найден' });
    const nextToken = String(req.body?.token || '').trim() || bot.token;
    if (!/^\d+:[A-Za-z0-9_-]+$/.test(nextToken)) {
      return res.status(400).json({ error: 'Некорректный Telegram bot token' });
    }
    const nextCompanyId = Number(req.body?.companyId || bot.company_id);
    const company = db.prepare('SELECT id FROM companies WHERE id = ?').get(nextCompanyId);
    if (!company) return res.status(400).json({ error: 'Компания не найдена' });
    db.prepare(`
      UPDATE openclaw_telegram_bots
      SET name = ?, token = ?, company_id = ?, allowed_chat_ids = ?, enabled = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(
      String(req.body?.name || bot.name).trim() || bot.name,
      nextToken,
      nextCompanyId,
      String(req.body?.allowedChatIds ?? bot.allowed_chat_ids).trim(),
      req.body?.enabled === false ? 0 : 1,
      botId,
    );
    await reloadTelegramBots(db);
    const row = db.prepare('SELECT * FROM openclaw_telegram_bots WHERE id = ?').get(botId);
    res.json({ bot: serializeTelegramBot(row) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось обновить Telegram-бота' });
  }
});

app.delete('/api/admin/openclaw/telegram-bots/:id', authMiddleware, adminOnly, async (req, res) => {
  try {
    ensureTelegramBotSchema(db);
    db.prepare('DELETE FROM openclaw_telegram_bots WHERE id = ?').run(Number(req.params.id));
    await reloadTelegramBots(db);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось удалить Telegram-бота' });
  }
});

app.get('/api/admin/warehouses', authMiddleware, adminOnly, (req, res) => {
  try {
    const rows = db
      .prepare(`
        SELECT
          c.id,
          c.name,
          c.profile,
          c.description,
          c.manager,
          c.features,
          c.onec_enabled,
          c.onec_base_url,
          c.onec_token,
          SUM(CASE WHEN u.id IS NOT NULL THEN 1 ELSE 0 END) AS users_count,
          SUM(CASE WHEN u.role = 'director' THEN 1 ELSE 0 END) AS directors_count,
          SUM(CASE WHEN u.role = 'employee' THEN 1 ELSE 0 END) AS employees_count,
          (SELECT COUNT(*) FROM shelves s WHERE s.company_id = c.id) AS shelves_count,
          (SELECT COUNT(*) FROM pallets p WHERE p.company_id = c.id) AS pallets_count,
          (SELECT COUNT(*) FROM boxes b WHERE b.company_id = c.id) AS boxes_count,
          (SELECT COUNT(*) FROM items i WHERE i.company_id = c.id) AS items_count,
          (SELECT COUNT(*) FROM items i WHERE i.company_id = c.id AND i.ground_x IS NOT NULL AND i.ground_z IS NOT NULL) AS floor_items_count,
          (SELECT COUNT(*) FROM boxes b WHERE b.company_id = c.id AND b.ground_x IS NOT NULL AND b.ground_z IS NOT NULL) AS floor_boxes_count,
          (SELECT value FROM warehouse_meta wm WHERE wm.company_id = c.id AND wm.key = 'floor_zones') AS floor_zones_json,
          (SELECT MAX(created_at) FROM employee_actions ea WHERE ea.company_id = c.id) AS last_activity_at
        FROM companies c
        LEFT JOIN users u ON u.company_id = c.id
        GROUP BY c.id, c.name, c.profile, c.description, c.manager, c.features, c.onec_enabled, c.onec_base_url, c.onec_token
        ORDER BY c.id ASC
      `)
      .all();
    res.json({
      warehouses: rows.map((row) => ({
        id: row.id,
        name: row.name,
        profile: row.profile || '',
        description: row.description || '',
        manager: row.manager || '',
        features: normalizeCompanyFeatures(row.features),
        oneC: normalizeOneCConfig(row),
        usersCount: row.users_count || 0,
        directorsCount: row.directors_count || 0,
        employeesCount: row.employees_count || 0,
        shelvesCount: row.shelves_count || 0,
        palletsCount: row.pallets_count || 0,
        boxesCount: row.boxes_count || 0,
        itemsCount: row.items_count || 0,
        floorItemsCount: row.floor_items_count || 0,
        floorBoxesCount: row.floor_boxes_count || 0,
        zonesCount: parseMetaArray(row.floor_zones_json).length,
        lastActivityAt: row.last_activity_at || null,
      })),
    });
  } catch (e) {
    console.error(e);
    logServerEvent('error', 'admin.warehouses', 'Не удалось получить информацию о складах', { message: e?.message || String(e) }, req.user);
    res.status(500).json({ error: 'Не удалось получить информацию о складах' });
  }
});

app.get('/api/admin/companies/:id/warehouse-state', authMiddleware, adminOnly, (req, res) => {
  try {
    const companyId = Number(req.params.id);
    if (!Number.isFinite(companyId)) return res.status(400).json({ error: 'Некорректный ID компании' });
    const company = db.prepare('SELECT id, name, profile, manager FROM companies WHERE id = ?').get(companyId);
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });
    res.json({
      company: {
        id: company.id,
        name: company.name,
        profile: company.profile || '',
        manager: company.manager || '',
      },
      state: getWarehouseState(db, companyId),
    });
  } catch (e) {
    console.error(e);
    logServerEvent('error', 'admin.company.warehouse-state', 'Не удалось получить склад компании', { message: e?.message || String(e) }, req.user);
    res.status(500).json({ error: 'Не удалось получить склад компании' });
  }
});

app.get('/api/admin/activity', authMiddleware, adminOnly, (req, res) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 120, 1), 300);
    const warehouseActions = db
      .prepare(`
        SELECT
          'warehouse' AS kind,
          ea.id,
          ea.created_at AS created_at,
          c.name AS company_name,
          ea.company_id,
          ea.user_login AS actor_login,
          ea.action_type AS action,
          ea.target_type,
          ea.target_id,
          ea.target_name,
          ea.details
        FROM employee_actions ea
        LEFT JOIN companies c ON c.id = ea.company_id
        ORDER BY ea.created_at DESC
        LIMIT ?
      `)
      .all(limit);
    const adminActions = db
      .prepare(`
        SELECT
          'admin' AS kind,
          se.id,
          se.created_at AS created_at,
          c.name AS company_name,
          se.company_id,
          se.actor_login,
          se.source AS action,
          '' AS target_type,
          '' AS target_id,
          se.message AS target_name,
          se.details
        FROM server_events se
        LEFT JOIN companies c ON c.id = se.company_id
        WHERE se.level = 'info' AND se.source LIKE 'admin.%'
        ORDER BY se.created_at DESC
        LIMIT ?
      `)
      .all(limit);
    const actions = [...warehouseActions, ...adminActions]
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .slice(0, limit);
    res.json({ actions });
  } catch (e) {
    console.error(e);
    logServerEvent('error', 'admin.activity', 'Не удалось получить журнал действий', { message: e?.message || String(e) }, req.user);
    res.status(500).json({ error: 'Не удалось получить журнал действий' });
  }
});

app.get('/api/admin/errors', authMiddleware, adminOnly, (req, res) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 120, 1), 300);
    const events = db
      .prepare(`
        SELECT se.*, c.name AS company_name
        FROM server_events se
        LEFT JOIN companies c ON c.id = se.company_id
        WHERE se.level IN ('error', 'warn')
        ORDER BY se.created_at DESC
        LIMIT ?
      `)
      .all(limit);
    res.json({ events });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось получить журнал ошибок' });
  }
});

app.get('/api/admin/server-status', authMiddleware, adminOnly, (req, res) => {
  try {
    const dbStats = statSync(dbPath);
    const integrityRows = db.pragma('integrity_check');
    const fkRows = db.pragma('foreign_key_check');
    res.json({
      now: new Date().toISOString(),
      startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      pid: process.pid,
      nodeVersion: process.version,
      platform: process.platform,
      memory: process.memoryUsage(),
      database: {
        path: dbPath,
        sizeBytes: dbStats.size,
        modifiedAt: dbStats.mtime.toISOString(),
        integrity: integrityRows?.[0]?.integrity_check || 'unknown',
        foreignKeyErrors: Array.isArray(fkRows) ? fkRows.length : 0,
      },
      backups: getLatestBackupInfo(),
    });
  } catch (e) {
    console.error(e);
    logServerEvent('error', 'admin.server-status', 'Не удалось получить состояние сервера', { message: e?.message || String(e) }, req.user);
    res.status(500).json({ error: 'Не удалось получить состояние сервера' });
  }
});

app.get('/api/admin/backups', authMiddleware, adminOnly, (req, res) => {
  try {
    const files = getBackupFiles().map(({ mtimeMs, ...file }) => file);
    res.json({
      directory: backupDir,
      backups: files,
      totalSizeBytes: files.reduce((sum, file) => sum + file.sizeBytes, 0),
    });
  } catch (e) {
    console.error(e);
    logServerEvent('error', 'admin.backups.list', 'Не удалось получить список бэкапов', { message: e?.message || String(e) }, req.user);
    res.status(500).json({ error: 'Не удалось получить список бэкапов' });
  }
});

app.get('/api/admin/backups/:filename', authMiddleware, adminOnly, (req, res) => {
  try {
    const requestedName = String(req.params.filename || '');
    if (!requestedName || requestedName !== basename(requestedName) || !/\.(db|sqlite|gz|zip)$/i.test(requestedName)) {
      return res.status(400).json({ error: 'Некорректное имя файла' });
    }
    const file = getBackupFiles().find((entry) => entry.name === requestedName);
    if (!file) {
      return res.status(404).json({ error: 'Бэкап не найден' });
    }
    logServerEvent('info', 'admin.backup.download', `Скачан бэкап ${requestedName}`, {
      fileName: requestedName,
      sizeBytes: file.sizeBytes,
    }, req.user);
    res.download(join(backupDir, requestedName), requestedName);
  } catch (e) {
    console.error(e);
    logServerEvent('error', 'admin.backup.download', 'Не удалось скачать бэкап', { message: e?.message || String(e) }, req.user);
    res.status(500).json({ error: 'Не удалось скачать бэкап' });
  }
});

app.get('/api/admin/users', authMiddleware, adminOnly, (req, res) => {
  try {
    const rows = db
      .prepare(
        `SELECT u.id, u.login, u.role, u.company_id, c.name AS company_name, u.permissions
         FROM users u
         LEFT JOIN companies c ON u.company_id = c.id
         ORDER BY u.id ASC`,
      )
      .all();
    const users = rows.map((r) => ({
      id: r.id,
      login: r.login,
      role: r.role,
      companyId: r.company_id ?? null,
      companyName: r.company_name ?? null,
      permissions: parsePermissions(r.permissions),
    }));
    res.json({ users });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось получить список пользователей' });
  }
});

app.post('/api/users', authMiddleware, adminOnly, (req, res) => {
  try {
    const { login, password, companyId, permissions, role } = req.body || {};
    if (!login || !password || !companyId) {
      return res.status(400).json({ error: 'Логин, пароль и компания обязательны' });
    }
    const userRole = role === 'director' ? 'director' : 'employee';
    const company = db.prepare('SELECT id FROM companies WHERE id = ?').get(Number(companyId));
    if (!company) {
      return res.status(400).json({ error: 'Компания не найдена' });
    }
    const trimmed = String(login).trim();
    const existing = db.prepare('SELECT id FROM users WHERE login = ? AND company_id = ?').get(trimmed, company.id);
    if (existing) {
      return res.status(409).json({ error: 'Пользователь с таким логином уже есть' });
    }
    const perms = Array.isArray(permissions)
      ? permissions.map((p) => (typeof p === 'string' ? p.trim() : '')).filter(Boolean)
      : userRole === 'director'
        ? ['view_warehouse', 'edit_warehouse', 'manage_employees']
        : ['view_warehouse'];
    const hash = bcrypt.hashSync(password, 10);
    const result = db
      .prepare(
        'INSERT INTO users (login, password_hash, role, company_id, permissions, email_verified) VALUES (?, ?, ?, ?, ?, 1)',
      )
      .run(String(login).trim(), hash, userRole, company.id, JSON.stringify(perms));
    logServerEvent('info', 'admin.user.create', `Создан пользователь ${trimmed}`, {
      targetUserId: result.lastInsertRowid,
      targetLogin: trimmed,
      role: userRole,
      companyId: company.id,
      permissions: perms,
    }, req.user);
    res.json({
      user: {
        id: result.lastInsertRowid,
        login: trimmed,
        role: userRole,
        companyId: company.id,
        permissions: perms,
      },
    });
  } catch (e) {
    if (String(e?.message || '').includes('idx_users_company_login_unique')) {
      return res.status(409).json({ error: 'Пользователь с таким логином уже есть' });
    }
    console.error(e);
    logServerEvent('error', 'admin.user.create', 'Не удалось создать сотрудника', { message: e?.message || String(e) }, req.user);
    res.status(500).json({ error: 'Не удалось создать сотрудника' });
  }
});

// Удалить пользователя (нельзя удалить самого себя)
app.delete('/api/admin/users/:id', authMiddleware, adminOnly, (req, res) => {
  try {
    const targetId = parseInt(req.params.id);
    if (isNaN(targetId)) {
      return res.status(400).json({ error: 'Некорректный ID' });
    }
    if (targetId === req.user.sub) {
      return res.status(400).json({ error: 'Нельзя удалить самого себя' });
    }
    const row = db.prepare('SELECT id, login, role, company_id FROM users WHERE id = ?').get(targetId);
    if (!row) {
      return res.status(404).json({ error: 'Пользователь не найден' });
    }
    db.prepare('DELETE FROM users WHERE id = ?').run(targetId);
    logServerEvent('info', 'admin.user.delete', `Удалён пользователь ${row.login}`, {
      targetUserId: row.id,
      targetLogin: row.login,
      role: row.role,
      companyId: row.company_id,
    }, req.user);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    logServerEvent('error', 'admin.user.delete', 'Не удалось удалить пользователя', { message: e?.message || String(e) }, req.user);
    res.status(500).json({ error: 'Не удалось удалить пользователя' });
  }
});

// Обновить пользователя (логин, роль, права, пароль)
app.put('/api/admin/users/:id', authMiddleware, adminOnly, (req, res) => {
  try {
    const targetId = parseInt(req.params.id);
    if (isNaN(targetId)) {
      return res.status(400).json({ error: 'Некорректный ID' });
    }
    const row = db.prepare('SELECT id, login, role, company_id FROM users WHERE id = ?').get(targetId);
    if (!row) {
      return res.status(404).json({ error: 'Пользователь не найден' });
    }

    const { login, role, password, permissions } = req.body || {};

    if (role && !['director', 'employee'].includes(role)) {
      return res.status(400).json({ error: 'Недопустимая роль. Допустимые: director, employee' });
    }

    const updates = [];
    const params = [];

    if (login !== undefined) {
      const trimmedLogin = String(login || '').trim();
      if (!trimmedLogin) return res.status(400).json({ error: 'Логин не может быть пустым' });
      const existing = row.company_id
        ? db.prepare('SELECT id FROM users WHERE login = ? AND company_id = ? AND id != ?').get(trimmedLogin, row.company_id, targetId)
        : db.prepare("SELECT id FROM users WHERE login = ? AND role = 'admin' AND id != ?").get(trimmedLogin, targetId);
      if (existing) return res.status(409).json({ error: 'Пользователь с таким логином уже есть' });
      updates.push('login = ?');
      params.push(trimmedLogin);
    }
    if (role) {
      updates.push('role = ?');
      params.push(role);
    }
    if (password) {
      const hash = bcrypt.hashSync(password, 10);
      updates.push('password_hash = ?');
      params.push(hash);
    }
    if (permissions !== undefined) {
      const perms = Array.isArray(permissions)
        ? permissions.map((p) => (typeof p === 'string' ? p.trim() : '')).filter(Boolean)
        : [];
      updates.push('permissions = ?');
      params.push(JSON.stringify(perms));
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'Нет полей для обновления' });
    }

    params.push(targetId);
    db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...params);

    const updated = db
      .prepare(
        `SELECT u.id, u.login, u.role, u.company_id, c.name AS company_name, u.permissions
         FROM users u
         LEFT JOIN companies c ON u.company_id = c.id
         WHERE u.id = ?`,
      )
      .get(targetId);

    logServerEvent('info', 'admin.user.update', `Обновлён пользователь ${updated.login}`, {
      targetUserId: updated.id,
      targetLogin: updated.login,
      previousRole: row.role,
      role: updated.role,
      companyId: updated.company_id,
      changedFields: updates.map((field) => field.split(' = ')[0]),
    }, req.user);

    res.json({
      user: {
        id: updated.id,
        login: updated.login,
        role: updated.role,
        companyId: updated.company_id ?? null,
        companyName: updated.company_name ?? null,
        permissions: parsePermissions(updated.permissions),
      },
    });
  } catch (e) {
    if (String(e?.message || '').includes('idx_users_company_login_unique') || String(e?.message || '').includes('idx_users_admin_login_unique')) {
      return res.status(409).json({ error: 'Пользователь с таким логином уже есть' });
    }
    console.error(e);
    logServerEvent('error', 'admin.user.update', 'Не удалось обновить пользователя', { message: e?.message || String(e) }, req.user);
    res.status(500).json({ error: 'Не удалось обновить пользователя' });
  }
});

app.get('/api/director/employees', authMiddleware, employeeManagerOnly, (req, res) => {
  try {
    const companyId = req.user.companyId;
    if (!companyId) return res.status(400).json({ error: 'Компания не определена' });

    const rows = db
      .prepare(
        `SELECT id, login, role, permissions, password_plain
         FROM users
         WHERE company_id = ? AND role = 'employee'
         ORDER BY login ASC`,
      )
      .all(companyId);

    res.json({
      employees: rows.map((r) => ({
        id: r.id,
        login: r.login,
        role: r.role,
        password: r.password_plain || '',
        permissions: parsePermissions(r.permissions),
      })),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось получить сотрудников' });
  }
});

app.post('/api/director/employees', authMiddleware, employeeManagerOnly, (req, res) => {
  try {
    const companyId = req.user.companyId;
    if (!companyId) return res.status(400).json({ error: 'Компания не определена' });

    const { login, password, permissions } = req.body || {};
    const trimmed = String(login || '').trim();
    const pw = String(password || '');
    if (!trimmed || !pw) {
      return res.status(400).json({ error: 'Логин и пароль обязательны' });
    }
    if (pw.length < 6) {
      return res.status(400).json({ error: 'Пароль не короче 6 символов' });
    }
    const existing = db.prepare('SELECT id FROM users WHERE login = ? AND company_id = ?').get(trimmed, companyId);
    if (existing) {
      return res.status(409).json({ error: 'Пользователь с таким логином уже есть' });
    }

    const perms = normalizeEmployeePermissions(permissions);
    const hash = bcrypt.hashSync(pw, 10);
    const result = db
      .prepare(
        'INSERT INTO users (login, password_hash, role, company_id, permissions, email_verified, password_plain) VALUES (?, ?, ?, ?, ?, 1, ?)',
      )
      .run(trimmed, hash, 'employee', companyId, JSON.stringify(perms), pw);

    res.json({
      employee: {
        id: result.lastInsertRowid,
        login: trimmed,
        role: 'employee',
        password: pw,
        permissions: perms,
      },
    });
  } catch (e) {
    if (String(e?.message || '').includes('idx_users_company_login_unique')) {
      return res.status(409).json({ error: 'Пользователь с таким логином уже есть' });
    }
    console.error(e);
    res.status(500).json({ error: 'Не удалось создать сотрудника' });
  }
});

app.put('/api/director/employees/:id', authMiddleware, employeeManagerOnly, (req, res) => {
  try {
    const companyId = req.user.companyId;
    if (!companyId) return res.status(400).json({ error: 'Компания не определена' });

    const targetId = parseInt(req.params.id, 10);
    if (!Number.isFinite(targetId)) {
      return res.status(400).json({ error: 'Некорректный ID' });
    }
    const row = db
      .prepare("SELECT id FROM users WHERE id = ? AND company_id = ? AND role = 'employee'")
      .get(targetId, companyId);
    if (!row) {
      return res.status(404).json({ error: 'Сотрудник не найден' });
    }

    const { password, permissions } = req.body || {};
    const updates = [];
    const params = [];
    if (password) {
      const pw = String(password);
      if (pw.length < 6) {
        return res.status(400).json({ error: 'Пароль не короче 6 символов' });
      }
      updates.push('password_hash = ?', 'password_plain = ?');
      params.push(bcrypt.hashSync(pw, 10), pw);
    }
    if (permissions !== undefined) {
      updates.push('permissions = ?');
      params.push(JSON.stringify(normalizeEmployeePermissions(permissions)));
    }
    if (updates.length === 0) {
      return res.status(400).json({ error: 'Нет полей для обновления' });
    }

    params.push(targetId, companyId);
    db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ? AND company_id = ?`).run(...params);
    const updated = db
      .prepare("SELECT id, login, role, permissions, password_plain FROM users WHERE id = ? AND company_id = ? AND role = 'employee'")
      .get(targetId, companyId);

    res.json({
      employee: {
        id: updated.id,
        login: updated.login,
        role: updated.role,
        password: updated.password_plain || '',
        permissions: parsePermissions(updated.permissions),
      },
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось обновить сотрудника' });
  }
});

app.delete('/api/director/employees/:id', authMiddleware, employeeManagerOnly, (req, res) => {
  try {
    const companyId = req.user.companyId;
    if (!companyId) return res.status(400).json({ error: 'Компания не определена' });

    const targetId = parseInt(req.params.id, 10);
    if (!Number.isFinite(targetId)) {
      return res.status(400).json({ error: 'Некорректный ID' });
    }
    const row = db
      .prepare("SELECT id FROM users WHERE id = ? AND company_id = ? AND role = 'employee'")
      .get(targetId, companyId);
    if (!row) {
      return res.status(404).json({ error: 'Сотрудник не найден' });
    }
    db.prepare("DELETE FROM users WHERE id = ? AND company_id = ? AND role = 'employee'").run(targetId, companyId);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось удалить сотрудника' });
  }
});

app.get('/api/warehouse/state', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) {
      return res.status(403).json({ error: 'У администратора нет собственного склада. Откройте склад компании из админ-панели.' });
    }
    res.json(getWarehouseState(db, req.user.companyId));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка чтения склада' });
  }
});

app.put('/api/warehouse/state', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) {
      return res.status(403).json({ error: 'У администратора нет собственного склада. Изменения доступны только в складе компании.' });
    }
    saveWarehouseState(db, req.user.companyId, req.body || {});
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка сохранения склада' });
  }
});

app.get('/api/warehouse/items/search', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    const q = req.query.q;
    // We might want to filter search by companyId too
    res.json({ results: searchItems(db, q, req.user.companyId) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка поиска' });
  }
});

// --- Employee Action Endpoints ---
// Сотрудники могут добавлять/убирать палеты, коробки и товары.
// Каждое действие логируется в employee_actions.

app.post('/api/employee/actions', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    const userId = req.user.sub;
    const userLogin = req.user.login;
    const companyId = req.user.companyId;

    if (!companyId) {
      return res.status(400).json({ error: 'Компания не определена' });
    }

    const { actionType, targetType, targetId, targetName, details } = req.body || {};

    if (!actionType || !targetType) {
      return res.status(400).json({ error: 'actionType и targetType обязательны' });
    }

    const validActions = ['add', 'remove', 'update'];
    const validTargets = ['pallet', 'box', 'item', 'shelf'];

    if (!validActions.includes(actionType)) {
      return res.status(400).json({ error: `Недопустимый actionType. Допустимые: ${validActions.join(', ')}` });
    }
    if (!validTargets.includes(targetType)) {
      return res.status(400).json({ error: `Недопустимый targetType. Допустимые: ${validTargets.join(', ')}` });
    }

    logEmployeeAction(db, {
      companyId,
      userId,
      userLogin,
      actionType,
      targetType,
      targetId: targetId || '',
      targetName: targetName || '',
      details: details || '',
    });

    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка логирования действия' });
  }
});

// История действий сотрудников (только директор)
app.get('/api/director/employee-actions', authMiddleware, employeeManagerOnly, (req, res) => {
  try {
    const companyId = req.user.companyId;
    if (!companyId) {
      return res.status(400).json({ error: 'Компания не определена' });
    }

    const limit = Math.min(Math.max(parseInt(req.query.limit) || 100, 1), 500);
    const userId = req.query.userId ? parseInt(req.query.userId) : undefined;

    const actions = getEmployeeActions(db, companyId, { limit, userId });
    res.json({ actions });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка получения истории' });
  }
});

function findMobileObjectCompany(code, excludeCompanyId) {
  const companies = db
    .prepare('SELECT id, name FROM companies WHERE id != ? ORDER BY id ASC')
    .all(excludeCompanyId ?? -1);
  for (const company of companies) {
    try {
      if (getMobileItemInfo(db, company.id, code)) return company;
    } catch {
      // Диагностика не должна ломать основной ответ.
    }
  }
  return null;
}

app.get('/api/mobile/item/:code', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    const requestedCompanyId = req.query.companyId ? Number(req.query.companyId) : null;
    if (requestedCompanyId && requestedCompanyId !== req.user.companyId) {
      const company = db.prepare('SELECT id, name FROM companies WHERE id = ?').get(requestedCompanyId);
      return res.status(403).json({
        error: company
          ? `QR относится к складу "${company.name}". Вы вошли в другой склад.`
          : 'QR относится к другому складу. Войдите пользователем нужной компании.',
      });
    }
    const data = getMobileItemInfo(db, req.user.companyId, req.params.code);
    if (!data) {
      const otherCompany = findMobileObjectCompany(req.params.code, req.user.companyId);
      if (otherCompany) {
        return res.status(403).json({
          error: `Объект найден в складе "${otherCompany.name}", но вы вошли в другой склад.`,
        });
      }
      return res.status(404).json({ error: 'Объект не найден в вашем складе. Проверьте, что QR сохранён после задания ID из 1С.' });
    }
    res.json(data);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось загрузить товар' });
  }
});

app.post('/api/mobile/item/:code/action', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    const requestedCompanyId = req.query.companyId ? Number(req.query.companyId) : null;
    if (requestedCompanyId && requestedCompanyId !== req.user.companyId) {
      const company = db.prepare('SELECT id, name FROM companies WHERE id = ?').get(requestedCompanyId);
      return res.status(403).json({
        error: company
          ? `QR относится к складу "${company.name}". Вы вошли в другой склад.`
          : 'QR относится к другому складу. Войдите пользователем нужной компании.',
      });
    }
    const actionType = String(req.body?.actionType || '');
    if (!['add_one', 'remove_one', 'move'].includes(actionType)) {
      return res.status(400).json({ error: 'Неизвестное действие' });
    }
    const data = applyMobileItemAction(db, req.user.companyId, req.params.code, actionType, req.user.login, req.body || {});
    if (!data) return res.status(404).json({ error: 'Объект не найден в вашем складе' });
    logEmployeeAction(db, {
      companyId: req.user.companyId,
      userId: req.user.sub,
      userLogin: req.user.login,
      actionType: `mobile_${actionType}`,
      targetType: 'item',
      targetId: data.item?.id || req.params.code,
      targetName: data.item?.name || req.params.code,
      details: JSON.stringify({
        source: 'qr_mobile',
        groundX: req.body?.groundX ?? null,
        groundZ: req.body?.groundZ ?? null,
        note: req.body?.note ? String(req.body.note).slice(0, 300) : '',
      }),
    });
    res.json(data);
  } catch (e) {
    console.error(e);
    res.status(400).json({ error: e instanceof Error ? e.message : 'Не удалось выполнить действие' });
  }
});

// --- Public Endpoints for QR Interactions ---

app.get('/api/public/item/:id', (req, res) => {
  try {
    const item = getPublicItemInfo(db, req.params.id);
    if (!item) return res.status(404).json({ error: 'Товар не найден' });
    res.json(item);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

app.post('/api/public/item/:id/action', (req, res) => {
  try {
    const { actionType, userName, delta } = req.body;
    if (!userName) return res.status(400).json({ error: 'Введите имя' });
    
    logPublicAction(db, req.params.id, actionType, userName, delta || 0);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка выполнения действия' });
  }
});

function getAiChatHistory(companyId, limit = 80) {
  if (!companyId) return [];
  return db
    .prepare(
      `SELECT id, role, content, attachments_json, created_at
       FROM ai_chat_messages
       WHERE company_id = ?
       ORDER BY id DESC
       LIMIT ?`,
    )
    .all(companyId, Math.max(1, Math.min(Number(limit) || 80, 200)))
    .reverse()
    .map((row) => ({
      id: row.id,
      role: row.role,
      content: row.content || '',
      attachments: JSON.parse(row.attachments_json || '[]'),
      createdAt: row.created_at,
    }));
}

function stripAiAttachmentPayload(attachments = []) {
  return attachments.map((file) => ({
    name: String(file?.name || 'file').slice(0, 180),
    type: String(file?.type || ''),
    size: Number(file?.size || 0),
    kind: String(file?.kind || 'file'),
  }));
}

function saveAiChatMessage({ companyId, userId, role, content, attachments = [] }) {
  if (!companyId || !role) return null;
  const meta = stripAiAttachmentPayload(attachments);
  const result = db
    .prepare(
      `INSERT INTO ai_chat_messages (company_id, user_id, role, content, attachments_json)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(companyId, userId || null, role, String(content || ''), JSON.stringify(meta));
  return result.lastInsertRowid;
}

async function buildAiAttachmentContext(attachments, apiKey) {
  if (!Array.isArray(attachments) || attachments.length === 0) return { context: '', meta: [] };
  const chunks = [];
  const meta = [];
  for (const file of attachments.slice(0, 6)) {
    const name = String(file?.name || 'file').slice(0, 180);
    const type = String(file?.type || '');
    const kind = String(file?.kind || '');
    const base64 = String(file?.base64 || '');
    const size = Number(file?.size || 0);
    meta.push({ name, type, kind: kind || 'file', size });
    if (!base64) continue;

    try {
      if (kind === 'audio' || type.startsWith('audio/') || /\.(webm|mp3|m4a|wav|ogg)$/i.test(name)) {
        const text = await transcribeAudioWithProvider({ apiKey, fileName: name, mimeType: type, base64 });
        chunks.push(`Голосовое сообщение ${name}:\n${text}`);
      } else if (type === 'application/pdf' || type.includes('word') || /\.(pdf|docx?|rtf)$/i.test(name)) {
        const text = await extractDocumentTextWithProvider({ apiKey, fileName: name, mimeType: type, base64 });
        chunks.push(`Документ ${name}:\n${text}`);
      } else {
        chunks.push(`Файл ${name}: тип ${type || 'не указан'}, размер ${size} байт. OCR для этого типа не запускался.`);
      }
    } catch (error) {
      chunks.push(`Файл ${name}: не удалось обработать через провайдера. ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { context: chunks.join('\n\n').slice(0, 12000), meta };
}

app.get('/api/ai/chat/history', authMiddleware, (req, res) => {
  try {
    if (!getCompanyFeatures(req.user.companyId).aiChat) {
      return res.status(403).json({ error: 'ИИ отключён для этого склада' });
    }
    res.json({ messages: getAiChatHistory(req.user.companyId) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e instanceof Error ? e.message : 'Ошибка истории ИИ' });
  }
});

app.delete('/api/ai/chat/history', authMiddleware, (req, res) => {
  try {
    if (!getCompanyFeatures(req.user.companyId).aiChat) {
      return res.status(403).json({ error: 'ИИ отключён для этого склада' });
    }
    db.prepare('DELETE FROM ai_chat_messages WHERE company_id = ?').run(req.user.companyId);
    res.json({ ok: true, messages: [] });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e instanceof Error ? e.message : 'Ошибка очистки истории ИИ' });
  }
});

app.post('/api/ai/chat', authMiddleware, async (req, res) => {
  try {
    if (!getCompanyFeatures(req.user.companyId).aiChat) {
      return res.status(403).json({ error: 'ИИ отключён для этого склада' });
    }
    const apiKey = getOpenAiApiKey();
    if (!apiKey) return res.status(500).json({ error: 'Нет ключа LLM-провайдера' });
    const model = getDefaultChatModel();

    const { messages, content, attachments } = req.body || {};
    const companyId = req.user.companyId;
    const attachmentData = await buildAiAttachmentContext(attachments, apiKey);
    const userText = String(
      content || (Array.isArray(messages) ? messages[messages.length - 1]?.content : '') || '',
    ).slice(0, 6000);
    const userContent = [userText, attachmentData.context ? `Контекст вложений:\n${attachmentData.context}` : '']
      .filter(Boolean)
      .join('\n\n');

    if (userContent.trim()) {
      saveAiChatMessage({
        companyId,
        userId: req.user.sub,
        role: 'user',
        content: userText || 'Вложение без текста',
        attachments: attachmentData.meta,
      });
    }

    const storedMessages = getAiChatHistory(companyId, 24)
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
      .map((m) => ({ role: m.role, content: String(m.content || '').slice(0, 4000) }));
    const safeMessages = storedMessages.length > 0
      ? storedMessages
      : Array.isArray(messages)
        ? messages
            .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
            .slice(-12)
            .map((m) => ({ role: m.role, content: String(m.content || '').slice(0, 4000) }))
        : [];

    if (attachmentData.context && safeMessages.length > 0) {
      safeMessages[safeMessages.length - 1] = {
        ...safeMessages[safeMessages.length - 1],
        content: userContent,
      };
    }

    if (safeMessages.length === 0) return res.status(400).json({ error: 'Нет сообщений' });

    const state = getWarehouseState(db, companyId);
    const ctx = buildWarehouseContext(state || { shelves: [], pallets: [], items: [] });

    // Добавляем историю действий сотрудников в контекст ИИ (последние 30 записей)
    const employeeActions = companyId ? getEmployeeActions(db, companyId, { limit: 30 }) : [];
    const enhancedCtx = {
      ...ctx,
      employeeActions: employeeActions.map((a) => ({
        user: a.user_login,
        action: a.action_type,
        target: a.target_type,
        name: a.target_name,
        time: a.created_at,
        details: a.details,
      })),
    };

    const out = await openaiChat({ apiKey, model, messages: safeMessages, warehouseContext: enhancedCtx });
    saveAiChatMessage({
      companyId,
      userId: req.user.sub,
      role: 'assistant',
      content: out.text,
    });
    res.json({ reply: out.text, messages: getAiChatHistory(companyId) });
  } catch (e) {
    console.error(e);
    const msg = e instanceof Error ? e.message : 'Ошибка ИИ';
    if (/usage limit exceeded|rate limit|quota/i.test(msg)) {
      return res.json({
        reply: 'ИИ временно недоступен: достигнут лимит провайдера. Попробуйте позже.',
      });
    }
    res.status(500).json({ error: msg });
  }
});

app.post('/api/ai/warehouse-assessment', authMiddleware, requirePermission('view_warehouse'), async (req, res) => {
  try {
    if (!getCompanyFeatures(req.user.companyId).aiAssessment) {
      return res.status(403).json({ error: 'Оценка склада отключена для этого склада' });
    }
    const apiKey = getOpenAiApiKey();
    if (!apiKey) return res.status(500).json({ error: 'Нет ключа LLM-провайдера' });
    const model = getDefaultChatModel();
    const companyId = req.user.companyId;
    if (!companyId) return res.status(400).json({ error: 'Компания не определена' });

    const state = getWarehouseState(db, companyId) || { shelves: [], pallets: [], boxes: [], items: [], floorZones: [] };
    const employeeActions = getEmployeeActions(db, companyId, { limit: 30 });
    const warehouseContext = buildWarehouseHealthContext(state, employeeActions);
    const out = await assessWarehouseWithLlm({ apiKey, model, warehouseContext });

    res.json({
      assessment: out.assessment,
      summary: warehouseContext.summary,
      health: warehouseContext.warehouseHealth,
    });
  } catch (e) {
    console.error(e);
    const msg = e instanceof Error ? e.message : 'Ошибка ИИ';
    if (/usage limit exceeded|rate limit|quota/i.test(msg)) {
      return res.json({
        assessment: 'ИИ временно недоступен: достигнут лимит провайдера. Попробуйте позже.',
      });
    }
    res.status(500).json({ error: msg });
  }
});

// === API для активации десктоп-версии ===

// Админ: сгенерировать новый ключ активации
app.post('/api/admin/activation-key', authMiddleware, adminOnly, (req, res) => {
  try {
    const key = randomBytes(8).toString('hex').toUpperCase();
    db.prepare('INSERT INTO activation_keys (key) VALUES (?)').run(key);
    const row = db.prepare('SELECT * FROM activation_keys WHERE key = ?').get(key);
    res.json({ key: row.key, id: row.id, created_at: row.created_at });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось создать ключ' });
  }
});

// Админ: сгенерировать несколько ключей
app.post('/api/admin/activation-keys', authMiddleware, adminOnly, (req, res) => {
  try {
    const count = Math.min(Math.max(Number(req.body?.count) || 1, 1), 50);
    const keys = [];
    const insert = db.prepare('INSERT INTO activation_keys (key) VALUES (?)');
    const tx = db.transaction(() => {
      for (let i = 0; i < count; i++) {
        const key = randomBytes(8).toString('hex').toUpperCase();
        insert.run(key);
        keys.push(key);
      }
    });
    tx();
    res.json({ keys, count });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось создать ключи' });
  }
});

// Админ: статистика активаций
app.get('/api/admin/activation-stats', authMiddleware, adminOnly, (req, res) => {
  try {
    const total = db.prepare('SELECT COUNT(*) AS c FROM activation_keys').get().c;
    const used = db.prepare('SELECT COUNT(*) AS c FROM activation_keys WHERE is_used = 1').get().c;
    const unused = db.prepare('SELECT COUNT(*) AS c FROM activation_keys WHERE is_used = 0').get().c;
    const recentActivations = db
      .prepare('SELECT * FROM activation_keys WHERE is_used = 1 ORDER BY used_at DESC LIMIT 20')
      .all();
    const recentKeys = db
      .prepare('SELECT * FROM activation_keys ORDER BY created_at DESC LIMIT 20')
      .all();
    res.json({ total, used, unused, recentActivations, recentKeys });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось получить статистику' });
  }
});

// Десктоп: активация по ключу (публичный, без авторизации)
app.post('/api/desktop/activate', (req, res) => {
  try {
    const { key } = req.body || {};
    if (!key || typeof key !== 'string') {
      return res.status(400).json({ error: 'Укажите ключ активации' });
    }
    const cleanKey = String(key).trim().toUpperCase();
    const row = db.prepare('SELECT * FROM activation_keys WHERE key = ?').get(cleanKey);
    if (!row) {
      return res.status(404).json({ error: 'Неверный ключ активации', code: 'INVALID_KEY' });
    }
    if (row.is_used === 1) {
      return res.status(409).json({ error: 'Этот ключ уже использован', code: 'ALREADY_USED' });
    }
    db.prepare(
      'UPDATE activation_keys SET is_used = 1, used_at = ?, activated_by = ?, activated_device = ? WHERE id = ?',
    ).run(
      Date.now(),
      req.body?.user || 'desktop-user',
      req.body?.device || 'windows-desktop',
      row.id,
    );
    res.json({ ok: true, message: 'Ключ активирован' });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка активации' });
  }
});

// Публичный: генерация ключа для скачивания с сайта (без авторизации)
app.post('/api/desktop/generate-key', (req, res) => {
  try {
    const key = randomBytes(8).toString('hex').toUpperCase();
    db.prepare('INSERT INTO activation_keys (key) VALUES (?)').run(key);
    const row = db.prepare('SELECT id, key, created_at FROM activation_keys WHERE key = ?').get(key);
    res.json({ key: row.key });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось сгенерировать ключ' });
  }
});

/** Сборка Vite: ../dist относительно server/src → корень репозитория smartspace-builder */
/* Позволяет переопределить через STATIC_DIR (для десктоп-версии) */
const staticDistDir = process.env.STATIC_DIR || join(__dirname, '..', '..', 'dist');
const staticIndex = join(staticDistDir, 'index.html');
if (existsSync(staticIndex)) {
  app.use(express.static(staticDistDir));
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path.startsWith('/api')) return next();
    res.sendFile(staticIndex);
  });
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Сервер http://0.0.0.0:${PORT}${existsSync(staticIndex) ? ' (+ статика из dist)' : ''}`);
});
