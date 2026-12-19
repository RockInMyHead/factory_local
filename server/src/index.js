import { localUwbFrame, pollLocalUwb } from './localUwb.js';
import { ensureTrackingHeight, installTrackingPoints } from './trackingPoints.js';
import { installUwbSurvey } from './uwbSurvey.js';
import { installOnecPairing } from './onecPairing.js';
import { installMcp } from "./mcpRoutes.js";
import { attachProductDatabase } from './productDatabase.js';
import { startProductEmails } from './productEmails.js';
import { planImport } from './productImport.js';
import { createProductLifecycle, installProductRoutes } from './productLifecycle.js';
import express from 'express';
import { installHomeAnalytics } from './homeAnalytics.js';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import Database from 'better-sqlite3';
import { PostgresDatabase } from './postgres/database.js';
import { mkdirSync, existsSync, readdirSync, statSync, mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'fs';
import { basename, dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { tmpdir } from 'os';
import { execFile } from 'child_process';
import dotenv from 'dotenv';
import { randomInt, randomBytes, randomUUID } from 'node:crypto';
import {
  initWarehouseSchema,
  getWarehouseState,
  getWarehouseSalesItems,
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
import { ensureTelegramBotSchema, getTelegramBotRuntimeStatus, notifySupportRequestInTelegram, reloadTelegramBots, serializeTelegramBot, startTelegramBot } from './telegramBot.js';
import { notifyNewRegistration, notifyServerError, notifySupportMessage, sendUserBotMessage, startUserBotNotifier } from './telegramNotifier.js';
import { validateProposalRequest } from './proposalRequest.js';
import { getOpenClawMemoryStatus, recallOpenClawMemory } from './openclawMemory.js';
import {
  getAuditEvents,
  getWarehouseMovements,
  importLegacyEmployeeActions,
  openAuditDatabase,
  writeAuditEvent,
  writeWarehouseDiff,
  writeWarehouseMovements,
} from './audit.js';
import {
  createProductionOrderFromDemand,
  createProductionProduct,
  createProductionDemand,
  createExpectedReceipt,
  createMaterialPurchaseOrderFromMrp,
  listMaterialPurchaseOrders,
  updateMaterialPurchaseOrderStatus,
  issueProductionOrderMaterials,
  returnProductionOrderMaterials,
  listProductionStockMovements,
  listExpectedReceipts,
  updateExpectedReceiptStatus,
  deleteProductionDemand,
  deleteProductionProduct,
  createCrpRunForDemand,
  getProductionDemand,
  getProductionOrder,
  getProductionProduct,
  listCrpRuns,
  listProductionOrders,
  listMrpRuns,
  initProductionSchema,
  listProductionDemands,
  listProductionProducts,
  createMrpRunForDemand,
  planDemandFulfillment,
  saveFulfillmentDecision,
  expandSemiFinishedDemands,
  updateProductionDemand,
  updateProductionOrderStatus,
  updateProductionProduct,
} from './production.js';
import { listWorkCenters, saveWorkCenter, listCapacityExceptions, saveCapacityException, deleteCapacityException } from './productionCapacity.js';
import { getOperationActor, updateOrderOperation } from './productionExecution.js';
import { flushProductionAudit } from './productionAudit.js';
import { getFinishedReservation, reserveDemandFinishedStock } from './production.js';
import { listCustomerOrders, getCustomerOrder, createCustomerOrder, updateCustomerOrder, confirmCustomerOrder, cancelCustomerOrder, previewCustomerOrderLines } from './customerOrders.js';
import { requiredPermissionForPath } from './productionPermissions.js';
import { getSupplyState, saveSupplyAllocation, createFinishedPurchase, receiveFinishedPurchase, cancelFinishedPurchase, shipDemand, returnShipment } from './productionSupply.js';
import {listDemandSources,createDemandSource,previewDemandSource,confirmDemandSource,cancelDemandSource} from './productionDemandSources.js';
import {outputState,postOutputBatch,closePartialOrder,correctOutputBatch} from './productionOutput.js';
import {previewGroup,createGroupOrder} from './productionGroups.js';
import {listResources,saveResource,saveResourceException} from './productionResources.js';

dotenv.config();
const postgres = Boolean(process.env.DATABASE_URL);
const SKIP_DB_BOOTSTRAP = postgres || process.env.SKIP_DB_BOOTSTRAP === "true";

const __dirname = dirname(fileURLToPath(import.meta.url));
const JWT_SECRET = process.env.JWT_SECRET || randomBytes(32).toString('hex');
const PORT = Number(process.env.PORT) || 3001;
const listenHost = process.env.HOST || (postgres ? '127.0.0.1' : '0.0.0.0');
const staticDistDir = process.env.STATIC_DIR || join(__dirname, '..', '..', 'dist');
const DEFAULT_COMPANY = process.env.DEFAULT_COMPANY || 'Умный склад';
// Cookie scope is shared by the two local ports. Match the dedicated XYZ client.
const AUTH_COOKIE = process.env.SCLAD_UWB_XYZ_ONLY === '1' ? 'warehouse_xyz_auth_token' : 'warehouse_auth_token';
const AUTH_COOKIE_MAX_AGE_MS = 10 * 365 * 24 * 60 * 60 * 1000;
const ACTIVE_SESSION_TIMEOUT_MS = 2 * 60 * 1000;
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
const auditDbPath = process.env.AUDIT_DB_PATH || join(dataDir, 'warehouse-audit.db');
const backupDir = process.env.BACKUP_DIR || '/var/backups/smartspace-builder';
const qrPrinterName = process.env.QR_PRINTER_NAME || '';
const db = postgres ? new PostgresDatabase() : new Database(dbPath, { fileMustExist: SKIP_DB_BOOTSTRAP });
if (!SKIP_DB_BOOTSTRAP) initWarehouseSchema(db);
const auditDb = postgres ? new PostgresDatabase('audit') : openAuditDatabase(auditDbPath, { skipSchema: SKIP_DB_BOOTSTRAP });
if (!SKIP_DB_BOOTSTRAP) importLegacyEmployeeActions(auditDb, db);
if (!SKIP_DB_BOOTSTRAP) initAgentSchema(db);
if (!SKIP_DB_BOOTSTRAP) ensureTelegramBotSchema(db);
if (!SKIP_DB_BOOTSTRAP) startAgents(db);

if (!SKIP_DB_BOOTSTRAP) db.exec(`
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

  CREATE TABLE IF NOT EXISTS platform_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS ai_chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    user_id INTEGER,
    role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
    content TEXT NOT NULL DEFAULT '',
    attachments_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS warehouse_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id),
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    type TEXT NOT NULL DEFAULT 'manual',
    status TEXT NOT NULL DEFAULT 'open',
    assignee_user_id INTEGER NOT NULL REFERENCES users(id),
    created_by_user_id INTEGER REFERENCES users(id),
    due_at TEXT,
    payload TEXT NOT NULL DEFAULT '{}',
    problem_text TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_warehouse_tasks_company ON warehouse_tasks(company_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_warehouse_tasks_assignee ON warehouse_tasks(assignee_user_id, status, created_at);

  CREATE TABLE IF NOT EXISTS support_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER REFERENCES companies(id),
    user_id INTEGER REFERENCES users(id),
    direction TEXT NOT NULL CHECK(direction IN ('user', 'admin')),
    message TEXT NOT NULL,
    read_by_admin INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_support_messages_company_created ON support_messages(company_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_support_messages_user_created ON support_messages(user_id, created_at);

  CREATE TABLE IF NOT EXISTS proposal_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    contact TEXT NOT NULL,
    company TEXT NOT NULL DEFAULT '',
    needs TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new', 'reviewed')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_proposal_requests_created ON proposal_requests(created_at DESC);

  CREATE TABLE IF NOT EXISTS employee_tracking_points (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id),
    user_id INTEGER REFERENCES users(id),
    tracker_id TEXT NOT NULL DEFAULT '',
    x REAL NOT NULL,
    y REAL,
    z REAL NOT NULL,
    speed REAL NOT NULL DEFAULT 0,
    accuracy REAL NOT NULL DEFAULT 1,
    source TEXT NOT NULL DEFAULT 'tracker',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_employee_tracking_company_created ON employee_tracking_points(company_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_employee_tracking_user_created ON employee_tracking_points(company_id, user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS company_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id),
    user_id INTEGER REFERENCES users(id),
    name TEXT NOT NULL,
    mime_type TEXT NOT NULL DEFAULT '',
    size_bytes INTEGER NOT NULL DEFAULT 0,
    file_base64 TEXT NOT NULL,
    ocr_text TEXT NOT NULL DEFAULT '',
    ocr_status TEXT NOT NULL DEFAULT 'pending' CHECK(ocr_status IN ('pending', 'done', 'error', 'skipped')),
    ocr_error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_company_documents_company_created ON company_documents(company_id, created_at DESC);
`);
if (!SKIP_DB_BOOTSTRAP) ensureTrackingHeight(db);
if (!SKIP_DB_BOOTSTRAP) initProductionSchema(db);

function ensureProductionReady() {
  if (postgres) return;
  initProductionSchema(db);
}

function isDemoAgentEnabled() {
  return db.prepare("SELECT value FROM platform_settings WHERE key = 'demo_agent_enabled'").get()?.value === 'true';
}

const AI_SETTING_KEYS = {
  justRouterApiKey: 'ai.justrouter.api_key',
  justRouterModel: 'ai.justrouter.model',
  ocrOpenRouterApiKey: 'ai.ocr.openrouter_api_key',
  ocrOpenRouterModel: 'ai.ocr.openrouter_model',
  ocrOpenRouterPdfEngine: 'ai.ocr.openrouter_pdf_engine',
};

// An explicit server-side OCR key is an operational override. Do not replace it
// with a stale key saved in platform_settings during startup or a later request.
const serverOcrApiKeyOverride = process.env.OPENROUTER_OCR_API_KEY?.trim() || '';

const DEFAULT_OPENROUTER_OCR_MODEL = 'qwen/qwen3.7-flash';
const LEGACY_OPENROUTER_OCR_MODELS = new Set(['google/gemini-2.5-flash']);

function normalizeOpenRouterOcrModel(value) {
  const model = String(value || '').trim();
  if (!model || LEGACY_OPENROUTER_OCR_MODELS.has(model)) return DEFAULT_OPENROUTER_OCR_MODEL;
  return model;
}

function getPlatformSetting(key) {
  return db.prepare('SELECT value FROM platform_settings WHERE key = ?').get(key)?.value ?? '';
}

function setPlatformSetting(key, value) {
  db.prepare(
    'INSERT INTO platform_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP',
  ).run(key, String(value ?? ''));
}

function maintenanceConfig() {
  let bypassUserIds = [];
  try {
    const parsed = JSON.parse(getPlatformSetting('maintenance.bypass_user_ids') || '[]');
    if (Array.isArray(parsed)) bypassUserIds = parsed.filter((id) => Number.isSafeInteger(id) && id > 0);
  } catch { /* An invalid saved value must never grant access. */ }
  return { enabled: getPlatformSetting('maintenance.enabled') === 'true', bypassUserIds };
}

function maintenanceUser(req) {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : readCookie(req, AUTH_COOKIE);
  if (!token) return null;
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const user = db.prepare('SELECT id, role, active_session_id FROM users WHERE id = ?').get(payload.sub);
    return user && payload.sid && user.active_session_id === payload.sid ? user : null;
  } catch { return null; }
}

function maskAiSecret(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (text.length <= 10) return `${text.slice(0, 2)}••••${text.slice(-2)}`;
  return `${text.slice(0, 6)}••••${text.slice(-4)}`;
}

function classifyLlmProvider(apiKey, model) {
  const key = String(apiKey || '').trim();
  const modelText = String(model || '').trim();
  if (/^sk-or-/i.test(key)) return 'openrouter';
  if (/^sk-/i.test(key) && /deepseek/i.test(modelText)) return 'deepseek';
  return 'justrouter';
}

function applyStoredAiSettings() {
  const justRouterApiKey = getPlatformSetting(AI_SETTING_KEYS.justRouterApiKey).trim();
  const justRouterModel = getPlatformSetting(AI_SETTING_KEYS.justRouterModel).trim();
  const ocrOpenRouterApiKey = getPlatformSetting(AI_SETTING_KEYS.ocrOpenRouterApiKey).trim();
  const ocrOpenRouterModel = normalizeOpenRouterOcrModel(getPlatformSetting(AI_SETTING_KEYS.ocrOpenRouterModel));
  const ocrOpenRouterPdfEngine = getPlatformSetting(AI_SETTING_KEYS.ocrOpenRouterPdfEngine).trim();
  if (justRouterApiKey) process.env.JUSTROUTER_API_KEY = justRouterApiKey;
  if (justRouterModel) process.env.JUSTROUTER_MODEL = justRouterModel;
  if (serverOcrApiKeyOverride) process.env.OPENROUTER_OCR_API_KEY = serverOcrApiKeyOverride;
  else if (ocrOpenRouterApiKey) process.env.OPENROUTER_OCR_API_KEY = ocrOpenRouterApiKey;
  if (ocrOpenRouterModel) process.env.OPENROUTER_OCR_MODEL = ocrOpenRouterModel;
  if (ocrOpenRouterPdfEngine) process.env.OPENROUTER_PDF_ENGINE = ocrOpenRouterPdfEngine;
}

applyStoredAiSettings();

function getSharedAiRuntimeSettings() {
  applyStoredAiSettings();
  return {
    apiKey: getOpenAiApiKey(),
    model: getDefaultChatModel(),
  };
}

function getDocumentOcrRuntimeSettings() {
  applyStoredAiSettings();
  return {
    apiKey: serverOcrApiKeyOverride
      || getPlatformSetting(AI_SETTING_KEYS.ocrOpenRouterApiKey).trim()
      || process.env.OPENROUTER_OCR_API_KEY?.trim()
      || process.env.OPENROUTER_API_KEY?.trim()
      || '',
    model: normalizeOpenRouterOcrModel(
      getPlatformSetting(AI_SETTING_KEYS.ocrOpenRouterModel)
      || process.env.OPENROUTER_OCR_MODEL
      || DEFAULT_OPENROUTER_OCR_MODEL,
    ),
    pdfEngine: getPlatformSetting(AI_SETTING_KEYS.ocrOpenRouterPdfEngine).trim()
      || process.env.OPENROUTER_PDF_ENGINE?.trim()
      || 'mistral-ocr',
  };
}

const demoChatRateLimits = new Map();
function allowDemoChatRequest(ip) {
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  const current = demoChatRateLimits.get(ip);
  if (!current || now - current.startedAt >= windowMs) {
    demoChatRateLimits.set(ip, { startedAt: now, count: 1 });
    return true;
  }
  if (current.count >= 8) return false;
  current.count += 1;
  return true;
}


/** Компактная миграция: если SQL таблицы не включает 'admin' — пересоздаём. */
function ensureUsersTableSupportsAdmin() {
  if (SKIP_DB_BOOTSTRAP) return;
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
  if (SKIP_DB_BOOTSTRAP) return;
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
  if (SKIP_DB_BOOTSTRAP) return;
  const cols = db.prepare("PRAGMA table_info('users')").all().map((c) => c.name);
  if (!cols.includes('password_plain')) {
    db.exec("ALTER TABLE users ADD COLUMN password_plain TEXT NOT NULL DEFAULT ''");
  }
}

ensureUserPlainPasswordColumn();

function ensureUserWarehouseRoleColumn() {
  if (SKIP_DB_BOOTSTRAP) return;
  const cols = db.prepare("PRAGMA table_info('users')").all().map((c) => c.name);
  if (!cols.includes('warehouse_role')) {
    db.exec("ALTER TABLE users ADD COLUMN warehouse_role TEXT NOT NULL DEFAULT ''");
  }
}

ensureUserWarehouseRoleColumn();

function ensureUserHierarchyColumns() {
  if (SKIP_DB_BOOTSTRAP) return;
  const cols = db.prepare("PRAGMA table_info('users')").all().map((c) => c.name);
  if (!cols.includes('created_by_user_id')) {
    db.exec('ALTER TABLE users ADD COLUMN created_by_user_id INTEGER');
  }
  if (!cols.includes('importance_rank')) {
    db.exec('ALTER TABLE users ADD COLUMN importance_rank INTEGER NOT NULL DEFAULT 0');
  }
}

ensureUserHierarchyColumns();

function ensureUserSessionColumn() {
  if (SKIP_DB_BOOTSTRAP) return;
  const cols = db.prepare("PRAGMA table_info('users')").all().map((c) => c.name);
  if (!cols.includes('active_session_id')) {
    db.exec("ALTER TABLE users ADD COLUMN active_session_id TEXT NOT NULL DEFAULT ''");
  }
  if (!cols.includes('active_session_last_seen_at')) {
    db.exec('ALTER TABLE users ADD COLUMN active_session_last_seen_at INTEGER NOT NULL DEFAULT 0');
  }
}

ensureUserSessionColumn();

function normalizeWarehouseRole(value, fallback = '') {
  const text = String(value || '').trim().replace(/\s+/g, ' ');
  return text.slice(0, 80) || fallback;
}

function defaultWarehouseRole(userRole) {
  if (userRole === 'director') return 'Директор склада';
  if (userRole === 'employee') return 'Сотрудник склада';
  return '';
}

function normalizeImportanceRank(value, fallback = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function normalizeOptionalUserId(value) {
  if (value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

function validateCreatorUserId({ creatorId, targetId, companyId }) {
  if (!creatorId) return null;
  if (targetId && Number(creatorId) === Number(targetId)) {
    const error = new Error('Сотрудник не может быть создателем самого себя');
    error.statusCode = 400;
    throw error;
  }
  const creator = db
    .prepare("SELECT id FROM users WHERE id = ? AND company_id = ? AND role IN ('director', 'employee')")
    .get(creatorId, companyId);
  if (!creator) {
    const error = new Error('Создатель не найден в этой компании');
    error.statusCode = 400;
    throw error;
  }
  return creatorId;
}

function getCompanyEmployeeLevels(companyId) {
  const rows = db
    .prepare("SELECT id, created_by_user_id FROM users WHERE company_id = ? AND role IN ('director', 'employee')")
    .all(companyId);
  const byId = new Map(rows.map((row) => [Number(row.id), row]));
  const levels = new Map();

  const resolveLevel = (id, seen = new Set()) => {
    const numericId = Number(id);
    if (levels.has(numericId)) return levels.get(numericId);
    const row = byId.get(numericId);
    if (!row || seen.has(numericId)) {
      levels.set(numericId, 1);
      return 1;
    }

    const parentId = normalizeOptionalUserId(row.created_by_user_id);
    if (!parentId || parentId === numericId || !byId.has(parentId)) {
      levels.set(numericId, 1);
      return 1;
    }

    const level = resolveLevel(parentId, new Set(seen).add(numericId)) + 1;
    levels.set(numericId, level);
    return level;
  };

  rows.forEach((row) => resolveLevel(row.id));
  return levels;
}

function ensureCanReassignEmployeeCreator({ actorId, targetId, creatorId, companyId, actorRole }) {
  if (actorRole === 'admin') return;
  const levels = getCompanyEmployeeLevels(companyId);
  const actorLevel = levels.get(Number(actorId));
  const targetLevel = levels.get(Number(targetId));
  const creatorLevel = creatorId ? levels.get(Number(creatorId)) : null;

  if (!actorLevel || !targetLevel || actorLevel >= targetLevel) {
    const error = new Error('РџРµСЂРµРѕРїСЂРµРґРµР»СЏС‚СЊ РєСѓСЂР°С‚РѕСЂР° РјРѕР¶РµС‚ С‚РѕР»СЊРєРѕ СЃРѕС‚СЂСѓРґРЅРёРє РІС‹С€Рµ РїРѕ РёРµСЂР°СЂС…РёРё');
    error.statusCode = 403;
    throw error;
  }
  if (creatorId && (!creatorLevel || creatorLevel >= targetLevel)) {
    const error = new Error('РќРµР»СЊР·СЏ РЅР°Р·РЅР°С‡РёС‚СЊ РєСѓСЂР°С‚РѕСЂР° РІС‹С€Рµ РІР°С€РµРіРѕ СѓСЂРѕРІРЅСЏ');
    error.statusCode = 403;
    throw error;
  }
}

function sanitizeEmployeeCreatorId({ userId, creatorId, validUserIds }) {
  const normalizedCreatorId = normalizeOptionalUserId(creatorId);
  if (!normalizedCreatorId || Number(normalizedCreatorId) === Number(userId)) return null;
  if (validUserIds && !validUserIds.has(Number(normalizedCreatorId))) return null;
  return normalizedCreatorId;
}



function ensureCompanyProfileColumns() {
  if (SKIP_DB_BOOTSTRAP) return;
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
  if (!cols.includes('promo_code')) {
    db.exec("ALTER TABLE companies ADD COLUMN promo_code TEXT NOT NULL DEFAULT ''");
  }
  if (!cols.includes('free_access_until')) {
    db.exec('ALTER TABLE companies ADD COLUMN free_access_until INTEGER');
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
  if (SKIP_DB_BOOTSTRAP) return;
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
  if (SKIP_DB_BOOTSTRAP) return;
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
ensureUserSessionColumn();

function ensurePasswordResetsTable() {
  if (SKIP_DB_BOOTSTRAP) return;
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
  if (SKIP_DB_BOOTSTRAP) return;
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
if (!SKIP_DB_BOOTSTRAP) startUserBotNotifier(db, auditDb);
if (!SKIP_DB_BOOTSTRAP) void startTelegramBot(db, auditDb);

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
  if (String(level).toLowerCase() === 'error') {
    notifyServerError({ source, message, details, actor });
  }
}

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason instanceof Error ? reason.stack || reason.message : reason);
  logServerEvent('error', 'process', 'Unhandled promise rejection', {
    message: reason instanceof Error ? reason.message : String(reason),
    stack: reason instanceof Error ? reason.stack : undefined,
  });
});

process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error instanceof Error ? error.stack || error.message : error);
  logServerEvent('error', 'process', 'Uncaught exception', {
    message: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });
});

function seedIfEmpty() {
  if (SKIP_DB_BOOTSTRAP) return;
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
  if (SKIP_DB_BOOTSTRAP) return;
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
    return; // Preserve existing administrator credentials on every startup.
  } else {
    db.prepare(
      'INSERT INTO users (login, password_hash, role, company_id, permissions, email_verified) VALUES (?, ?, ?, NULL, ?, 1)',
    ).run(login, hash, 'admin', perms);
  }
  console.log('Администратор admin (глобальный доступ)');
}

ensureAdminPanelUser();
if (postgres && process.env.SCLAD_LOCAL_ADMIN_PASSWORD) {
  const admin = db.prepare("SELECT id FROM users WHERE role='admin' AND login='admin'").get();
  if (!admin) {
    db.prepare('INSERT INTO users (login,password_hash,role,permissions,email_verified) VALUES (?,?,?,?,1)')
      .run('admin', bcrypt.hashSync(process.env.SCLAD_LOCAL_ADMIN_PASSWORD, 10), 'admin',
        JSON.stringify(['manage_company', 'manage_users', 'edit_warehouse', 'manage_employees']));
  }
}
ensureUserSessionColumn();

// === Таблица ключей активации десктоп-версии ===
if (!SKIP_DB_BOOTSTRAP) db.exec(`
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
if (!SKIP_DB_BOOTSTRAP && !actCols.includes('activated_by')) {
  db.exec('ALTER TABLE activation_keys ADD COLUMN activated_by TEXT DEFAULT \'\'');
  db.exec('ALTER TABLE activation_keys ADD COLUMN activated_device TEXT DEFAULT \'\'');
}

if (!SKIP_DB_BOOTSTRAP) db.exec(`
  CREATE TABLE IF NOT EXISTS promo_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    expires_at INTEGER,
    created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now') * 1000),
    updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now') * 1000)
  );
`);

function normalizePromoCode(value) {
  return String(value || '').trim().toUpperCase().replace(/\s+/g, '');
}

function normalizePromoExpiresAt(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const raw = String(value).trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T23:59:59.999Z`) : new Date(raw);
  const time = date.getTime();
  return Number.isFinite(time) ? time : NaN;
}

function serializePromoCode(row) {
  const expiresAt = row?.expires_at == null ? null : Number(row.expires_at);
  return {
    id: row.id,
    code: row.code,
    kind: 'free',
    expiresAt,
    expiresAtDate: expiresAt ? new Date(expiresAt).toISOString().slice(0, 10) : '',
    active: expiresAt == null || expiresAt >= Date.now(),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const existingUserCols = db.prepare("PRAGMA table_info('users')").all().map((r) => r.name);
if (!SKIP_DB_BOOTSTRAP && !existingUserCols.includes('company_id')) {
  db.exec('ALTER TABLE users ADD COLUMN company_id INTEGER REFERENCES companies(id)');
}
if (!SKIP_DB_BOOTSTRAP && !existingUserCols.includes('permissions')) {
  db.exec("ALTER TABLE users ADD COLUMN permissions TEXT NOT NULL DEFAULT '[]'");
}
if (!SKIP_DB_BOOTSTRAP && !existingUserCols.includes('full_name')) {
  db.exec("ALTER TABLE users ADD COLUMN full_name TEXT NOT NULL DEFAULT ''");
}
if (!SKIP_DB_BOOTSTRAP && !existingUserCols.includes('photo_url')) {
  db.exec("ALTER TABLE users ADD COLUMN photo_url TEXT NOT NULL DEFAULT ''");
}
if (!SKIP_DB_BOOTSTRAP && !existingUserCols.includes('work_time_from')) {
  db.exec("ALTER TABLE users ADD COLUMN work_time_from TEXT NOT NULL DEFAULT ''");
}
if (!SKIP_DB_BOOTSTRAP && !existingUserCols.includes('work_time_to')) {
  db.exec("ALTER TABLE users ADD COLUMN work_time_to TEXT NOT NULL DEFAULT ''");
}
if (!SKIP_DB_BOOTSTRAP && !existingUserCols.includes('work_days')) {
  db.exec("ALTER TABLE users ADD COLUMN work_days TEXT NOT NULL DEFAULT '[]'");
}

const companyCountRow = db.prepare('SELECT COUNT(*) AS c FROM companies').get();
if (!SKIP_DB_BOOTSTRAP && companyCountRow.c === 0) {
  const company = db.prepare('INSERT INTO companies (name) VALUES (?)').run(DEFAULT_COMPANY);
  db.prepare('UPDATE users SET company_id = ? WHERE company_id IS NULL').run(company.lastInsertRowid);
}

const app = express();
function deliverProductionAudit() {
  try { flushProductionAudit(db, auditDb); }
  catch (error) { console.error('Production audit delivery will retry:', error instanceof Error ? error.message : 'unknown error'); }
}
const productionAuditTimer = setInterval(deliverProductionAudit, 30000);
productionAuditTimer.unref();
deliverProductionAudit();
app.use('/api/production', (_req, res, next) => {
  res.once('finish', deliverProductionAudit);
  next();
});
app.set('trust proxy', 'loopback');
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
app.get('/api/maintenance', (req, res) => {
  const config = maintenanceConfig();
  const user = maintenanceUser(req);
  res.json({ enabled: config.enabled, bypassed: Boolean(user && (user.role === 'admin' || config.bypassUserIds.includes(user.id))) });
});
app.use('/api', (req, res, next) => {
  const config = maintenanceConfig();
  const authPaths = new Set(['/auth/login', '/auth/logout', '/auth/verify-email', '/auth/resend-verification', '/auth/forgot-password', '/auth/reset-password']);
  if (!config.enabled || req.path === '/maintenance' || req.path === '/health' || authPaths.has(req.path) || (req.path === '/auth/me' && req.method === 'GET')) return next();
  const user = maintenanceUser(req);
  if (user && (user.role === 'admin' || config.bypassUserIds.includes(user.id))) return next();
  return res.status(503).json({ code: 'MAINTENANCE', error: 'Идут технические работы' });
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
    auditDatabase: 'ok',
  };
  const details = {
    database: {
      sizeBytes: 0,
      modifiedAt: null,
      quickCheck: 'unknown',
    },
    auditDatabase: {
      sizeBytes: 0,
      modifiedAt: null,
      quickCheck: 'unknown',
      events: 0,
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
    if (postgres) {
      details.database = { engine: 'postgresql', ...db.prepare('SELECT current_schema() AS schema, current_database() AS database').get() };
    } else {
      const quickRows = db.pragma('quick_check');
      const quickCheck = quickRows?.[0]?.quick_check || 'unknown';
      details.database.quickCheck = quickCheck;
      if (quickCheck !== 'ok') checks.database = 'degraded';

      const dbStats = statSync(dbPath);
      details.database.sizeBytes = dbStats.size;
      details.database.modifiedAt = dbStats.mtime.toISOString();
    }

    for (const table of Object.keys(details.counts)) {
      details.counts[table] = db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c;
    }
  } catch (e) {
    checks.database = 'down';
    details.database.quickCheck = e?.message || 'database check failed';
  }

  try {
    if (postgres) {
      details.auditDatabase = { engine: 'postgresql', ...auditDb.prepare('SELECT current_schema() AS schema, current_database() AS database').get() };
    } else {
      const auditQuickRows = auditDb.pragma('quick_check');
      const auditQuickCheck = auditQuickRows?.[0]?.quick_check || 'unknown';
      details.auditDatabase.quickCheck = auditQuickCheck;
      if (auditQuickCheck !== 'ok') checks.auditDatabase = 'degraded';
      const auditStats = statSync(auditDbPath);
      details.auditDatabase.sizeBytes = auditStats.size;
      details.auditDatabase.modifiedAt = auditStats.mtime.toISOString();
    }
    details.auditDatabase.events = auditDb.prepare('SELECT COUNT(*) AS c FROM audit_events').get().c;
  } catch (e) {
    checks.auditDatabase = 'down';
    details.auditDatabase.quickCheck = e?.message || 'audit database check failed';
  }

  const ok = Object.values(checks).every((status) => status === 'ok');
  details.telegram = getTelegramBotRuntimeStatus();
  return {
    ok,
    status: ok ? 'ok' : 'degraded',
    service: 'smartspace-api',
    localWarehouse, terminalApi: postgres ? 2 : 0,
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

const productDb = attachProductDatabase(db, process.env.PRODUCT_DB_PATH || join(dataDir,'product-state.db'), { postgres });
// factory_local serves the same local edition with or without a packaged dist.
const localWarehouse = true;
const product = createProductLifecycle(productDb, { localWarehouse });
if (!localWarehouse && !SKIP_DB_BOOTSTRAP) startProductEmails(productDb,product);

function serializeUser(userRow) {
  if (!userRow) return null;
  let permissions = [];
  try {
    permissions = JSON.parse(userRow.permissions || '[]');
  } catch {
    permissions = [];
  }
  if (userRow.company_id && userRow.role !== 'admin' && !permissions.includes('view_warehouse')) {
    permissions = ['view_warehouse', ...permissions];
  }
  return {
    id: userRow.id,
    login: userRow.login,
    fullName: userRow.full_name || '',
    displayName: userRow.full_name || userRow.login,
    photoUrl: userRow.photo_url || '',
    workTimeFrom: userRow.work_time_from || '',
    workTimeTo: userRow.work_time_to || '',
    workDays: parsePermissions(userRow.work_days),
    warehouseRole: normalizeWarehouseRole(userRow.warehouse_role, defaultWarehouseRole(userRow.role)),
    importanceRank: normalizeImportanceRank(userRow.importance_rank),
    performanceRating: calculateUserPerformanceRating(userRow),
    role: userRow.role,
    companyId: userRow.company_id ?? null,
    companyName: userRow.company_name || null,
    product: userRow.company_id ? product.status(userRow.company_id) : null,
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

function issueAuthToken(user, sessionId = user.active_session_id || '') {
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
      fullName: user.full_name || '',
      displayName: userDisplayName(user),
      role: user.role,
      companyId: user.company_id ?? null,
      permissions: Array.isArray(permissions) ? permissions : [],
      sid: sessionId,
    },
    JWT_SECRET,
    { expiresIn: '3650d' },
  );
}

function startUserSession(userId) {
  const sessionId = randomUUID();
  db.prepare('UPDATE users SET active_session_id = ?, active_session_last_seen_at = ? WHERE id = ?').run(sessionId, Date.now(), userId);
  return sessionId;
}

function hasFreshActiveSession(user) {
  if (!user?.active_session_id) return false;
  const lastSeenAt = Number(user.active_session_last_seen_at || 0);
  return Number.isFinite(lastSeenAt) && Date.now() - lastSeenAt < ACTIVE_SESSION_TIMEOUT_MS;
}

function touchUserSession(userId, sessionId) {
  db.prepare('UPDATE users SET active_session_last_seen_at = ? WHERE id = ? AND active_session_id = ?').run(Date.now(), userId, sessionId);
}

function clearUserSession(userId, sessionId) {
  db.prepare("UPDATE users SET active_session_id = '', active_session_last_seen_at = 0 WHERE id = ? AND active_session_id = ?").run(userId, sessionId);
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

const EMPLOYEE_PERMISSIONS = [
  'view_warehouse',
  'edit_warehouse',
  'view_production',
  'edit_production',
  'manage_employees',
  'actions',
  'receiving',
  'inventory',
  'scanner',
  'printer',
  'print_constructor',
  'ai_chat',
  'navigation',
];
const RESERVED_EMPLOYEE_LOGINS = new Set(['admin', 'administrator', 'root']);
function isReservedEmployeeLogin(login) {
  return RESERVED_EMPLOYEE_LOGINS.has(String(login || '').trim().toLowerCase());
}
function normalizeEmployeePermissions(raw) {
  if (!Array.isArray(raw)) return [];
  const permissions = raw
    .map((p) => (typeof p === 'string' ? p.trim() : ''))
    .filter((p) => EMPLOYEE_PERMISSIONS.includes(p));
  if (permissions.includes('edit_production') && !permissions.includes('view_production')) permissions.push('view_production');
  return permissions;
}

function constrainEmployeePermissions(raw, actor) {
  const requested = normalizeEmployeePermissions(raw);
  const withBaseline = requested.includes('view_warehouse') ? requested : ['view_warehouse', ...requested];
  if (!actor || actor.role === 'admin' || actor.role === 'director') {
    return [...new Set(withBaseline)];
  }
  const actorPermissions = new Set(Array.isArray(actor.permissions) ? actor.permissions : []);
  actorPermissions.add('view_warehouse');
  return [...new Set(withBaseline.filter((permission) => actorPermissions.has(permission)))];
}

function withWarehouseViewPermission(raw) {
  const permissions = normalizeEmployeePermissions(raw);
  return permissions.includes('view_warehouse') ? permissions : ['view_warehouse', ...permissions];
}

const WORK_DAY_IDS = new Set(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
function normalizeProfileText(value, max = 160) {
  return String(value || '').trim().replace(/\s+/g, ' ').slice(0, max);
}
function normalizeWorkTime(value) {
  const text = String(value || '').trim();
  return /^\d{2}:\d{2}$/.test(text) ? text : '';
}
function normalizeWorkDays(value) {
  return [...new Set((Array.isArray(value) ? value : []).map((day) => String(day || '').trim()).filter((day) => WORK_DAY_IDS.has(day)))];
}
function normalizePhotoUrl(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (!/^data:image\/(png|jpe?g|webp);base64,[a-z0-9+/=\s]+$/i.test(text)) return '';
  return text.length <= 14_000_000 ? text : '';
}
function userDisplayName(row) {
  return row?.full_name || row?.login || '';
}

function calculateUserPerformanceRating(userRow) {
  if (!userRow?.id || !userRow?.company_id) {
    return {
      score: 0,
      label: 'Нет данных',
      actions30d: 0,
      uniqueActionTypes30d: 0,
      lastActionAt: null,
    };
  }
  const stats = db.prepare(`
    SELECT
      COUNT(*) AS actions_count,
      COUNT(DISTINCT action_type) AS unique_action_types,
      MAX(created_at) AS last_action_at
    FROM employee_actions
    WHERE company_id = ?
      AND user_id = ?
      AND created_at >= datetime('now', '-30 day')
  `).get(userRow.company_id, userRow.id) || {};
  const actions = Number(stats.actions_count || 0);
  const uniqueTypes = Number(stats.unique_action_types || 0);
  const activityScore = Math.min(70, actions * 3);
  const varietyScore = Math.min(20, uniqueTypes * 4);
  const recencyScore = stats.last_action_at ? 10 : 0;
  const score = Math.max(0, Math.min(100, Math.round(activityScore + varietyScore + recencyScore)));
  const label = score >= 85 ? 'Отличная' : score >= 65 ? 'Хорошая' : score >= 35 ? 'Средняя' : actions > 0 ? 'Низкая' : 'Нет данных';
  return {
    score,
    label,
    actions30d: actions,
    uniqueActionTypes30d: uniqueTypes,
    lastActionAt: stats.last_action_at || null,
  };
}

function hasPermissionPayload(user, permission) {
  if (!user) return false;
  if (user.role === 'admin' || user.role === 'director') return true;
  return Array.isArray(user.permissions) && user.permissions.includes(permission);
}

function requirePermission(permission) {
  return (req, res, next) => {
    const productionPermission = requiredPermissionForPath(req.path, permission);
    if (!hasPermissionPayload(req.user, productionPermission)) {
      return res.status(403).json({ error: 'Недостаточно прав' });
    }
    next();
  };
}

function safeJsonParse(raw, fallback = {}) {
  try {
    return JSON.parse(raw || '');
  } catch {
    return fallback;
  }
}

function normalizeTask(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    description: row.description || '',
    type: row.type || 'manual',
    status: row.status || 'open',
    assigneeId: row.assignee_user_id,
    assigneeLogin: row.assignee_login || '',
    assigneeName: row.assignee_name || row.assignee_login || '',
    createdByUserId: row.created_by_user_id ?? null,
    createdByLogin: row.created_by_login || '',
    createdByName: row.created_by_name || row.created_by_login || '',
    dueAt: row.due_at || '',
    payload: safeJsonParse(row.payload, {}),
    problemText: row.problem_text || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at || '',
  };
}

function taskBaseQuery(whereSql = '') {
  return `
    SELECT t.*,
           assignee.login AS assignee_login,
           assignee.full_name AS assignee_name,
           creator.login AS created_by_login,
           creator.full_name AS created_by_name
    FROM warehouse_tasks t
    LEFT JOIN users assignee ON assignee.id = t.assignee_user_id
    LEFT JOIN users creator ON creator.id = t.created_by_user_id
    ${whereSql}
  `;
}

function pickTaskAssignee(companyId) {
  const rows = db
    .prepare(
      `SELECT u.id, u.permissions, COUNT(t.id) AS open_tasks
       FROM users u
       LEFT JOIN warehouse_tasks t
         ON t.assignee_user_id = u.id
        AND t.status = 'open'
       WHERE u.company_id = ?
         AND u.role = 'employee'
       GROUP BY u.id
       ORDER BY open_tasks ASC, u.id ASC`,
    )
    .all(companyId);
  const editable = rows.filter((row) => parsePermissions(row.permissions).includes('edit_warehouse'));
  const pool = editable.length > 0 ? editable : rows;
  return pool[0]?.id || null;
}

function normalizeTaskQrValue(value) {
  let text = String(value || '').trim();
  if (!text) return '';
  for (let i = 0; i < 2; i += 1) {
    try {
      const decoded = decodeURIComponent(text);
      if (!decoded || decoded === text) break;
      text = decoded.trim();
    } catch {
      break;
    }
  }
  try {
    const url = new URL(text);
    const publicItemMatch = url.pathname.match(/\/public\/item\/([^/?#]+)/i);
    if (publicItemMatch) return normalizeTaskQrValue(publicItemMatch[1]);
    const queryId = url.searchParams.get('id') || url.searchParams.get('item') || url.searchParams.get('itemId') || url.searchParams.get('sku');
    if (queryId) return normalizeTaskQrValue(queryId);
  } catch {
    /* not a URL */
  }
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object') {
        const id = parsed.id || parsed.itemId || parsed.item_id || parsed.sku || parsed.code || parsed.externalId || parsed.guid || parsed.name;
        if (id) return normalizeTaskQrValue(id);
      }
    } catch {
      /* not JSON */
    }
  }
  return text.toLowerCase();
}

function taskQrMatches(scanValue, expectedValue) {
  const scan = normalizeTaskQrValue(scanValue);
  const expected = normalizeTaskQrValue(expectedValue);
  return Boolean(scan && expected && scan === expected);
}

function getAssignableEmployeeIds(actor, companyId) {
  const rows = db
    .prepare("SELECT id, created_by_user_id FROM users WHERE company_id = ? AND role = 'employee'")
    .all(companyId);
  if (!actor || actor.role === 'admin' || actor.role === 'director') {
    return new Set(rows.map((row) => Number(row.id)));
  }
  const allowed = new Set();
  let changed = true;
  while (changed) {
    changed = false;
    for (const row of rows) {
      const id = Number(row.id);
      if (allowed.has(id)) continue;
      const creatorId = Number(row.created_by_user_id || 0);
      if (creatorId === Number(actor.sub) || allowed.has(creatorId)) {
        allowed.add(id);
        changed = true;
      }
    }
  }
  return allowed;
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
  const sessionId = startUserSession(user.id);
  const token = issueAuthToken({ ...user, active_session_id: sessionId }, sessionId);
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
    const sessionId = startUserSession(fresh.id);
    const token = issueAuthToken({ ...fresh, active_session_id: sessionId }, sessionId);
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
    const { login, password, promoCode } = req.body || {};
    if (!login || !password) {
      return res.status(400).json({ error: 'Email и пароль обязательны' });
    }
    const trimmed = String(login).trim();
    if (!isEmail(trimmed)) {
      return res.status(400).json({ error: 'Укажите корректный email' });
    }
    const normalizedPromoCode = normalizePromoCode(promoCode);
    let promo = null;
    if (normalizedPromoCode) {
      promo = db.prepare('SELECT * FROM promo_codes WHERE code = ?').get(normalizedPromoCode);
      if (!promo) {
        return res.status(400).json({ error: 'Промокод не найден' });
      }
      if (promo.expires_at != null && Number(promo.expires_at) < Date.now()) {
        return res.status(400).json({ error: 'Срок действия промокода истёк' });
      }
    }
    const existing = db.prepare('SELECT id FROM users WHERE login = ?').get(trimmed);
    if (existing) {
      return res.status(409).json({ error: 'Этот email уже занят' });
    }
    // Всегда создаем новую компанию для нового пользователя для изоляции данных
    const companyName = `Склад ${trimmed}`;
    const created = db.prepare('INSERT INTO companies (name) VALUES (?)').run(companyName);
    const company = { id: created.lastInsertRowid, name: companyName };
    if (promo) {
      db.prepare('UPDATE companies SET promo_code = ?, free_access_until = ? WHERE id = ?').run(
        promo.code,
        promo.expires_at == null ? null : Number(promo.expires_at),
        company.id,
      );
    }

    const hash = bcrypt.hashSync(String(password), 10);
    // Новый пользователь — директор своей компании с полными правами
    const result = db
      .prepare(
        `INSERT INTO users (login, password_hash, role, company_id, permissions, email_verified)
         VALUES (?, ?, ?, ?, ?, 1)`,
      )
      .run(trimmed, hash, 'director', company.id, JSON.stringify(['view_warehouse', 'edit_warehouse', 'manage_employees']));
    const newId = result.lastInsertRowid;
    product.enroll({ id: Number(newId), companyId: Number(company.id) }, req.body.marketingConsent === true, req.body.from);
    logServerEvent('info', 'auth.registration', 'Новая регистрация', { needsVerification: false }, {
      id: newId, login: trimmed, companyId: company.id,
    });
    notifyNewRegistration({ login: trimmed, companyId: company.id, companyName, needsVerification: false });
    res.json({
      needsVerification: false,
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
    if (!payload.sid || user.active_session_id !== payload.sid) {
      return res.status(401).json({
        error: 'Вход совершён с другого устройства',
        code: 'SESSION_REPLACED',
      });
    }
    touchUserSession(user.id, payload.sid);
    req.user = {
      ...payload,
      login: user.login,
      role: user.role,
      companyId: user.company_id ?? null,
      permissions: serializeUser(user).permissions,
    };
    req.authToken = token;
    if (product.guard(req, res)) return;
    next();
  } catch {
    res.status(401).json({ error: 'Сессия недействительна' });
  }
}

installProductRoutes(app, { db: productDb, product, authMiddleware, adminOnly, notifyRequest: (request) => {
  void sendUserBotMessage(`Новая заявка #${request.id}\n${request.name}\n${request.contact}\n${request.task}`).catch(console.error);
} });

app.get('/api/demo/config', (_req, res) => res.json({ agentEnabled: isDemoAgentEnabled() }));

installMcp(app, { db, auditDb, authMiddleware, maintenanceConfig, publicUrl: process.env.PUBLIC_APP_URL });
installOnecPairing(app, { db, authMiddleware, requirePermission, gatewaySecret: process.env.OF_1C_PAIRING_SECRET });
app.get('/api/admin/maintenance', authMiddleware, adminOnly, (_req, res) => res.json(maintenanceConfig()));
app.put('/api/admin/maintenance', authMiddleware, adminOnly, (req, res) => {
  const { enabled, bypassUserIds } = req.body || {};
  if (typeof enabled !== 'boolean' || !Array.isArray(bypassUserIds) || bypassUserIds.length > 500 ||
      bypassUserIds.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    return res.status(400).json({ error: 'Некорректные настройки технических работ' });
  }
  const ids = [...new Set(bypassUserIds)];
  const existing = ids.length ? db.prepare(`SELECT id FROM users WHERE id IN (${ids.map(() => '?').join(',')}) AND role != 'admin'`).all(...ids) : [];
  if (existing.length !== ids.length) return res.status(400).json({ error: 'Один из аккаунтов не найден' });
  db.transaction(() => {
    setPlatformSetting('maintenance.bypass_user_ids', JSON.stringify(ids));
    setPlatformSetting('maintenance.enabled', String(enabled));
  })();
  res.json(maintenanceConfig());
});

app.put('/api/admin/demo/config', authMiddleware, adminOnly, (req, res) => {
  const enabled = Boolean(req.body?.agentEnabled);
  db.prepare("INSERT INTO platform_settings (key, value, updated_at) VALUES ('demo_agent_enabled', ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP").run(String(enabled));
  res.json({ agentEnabled: enabled });
});

app.get('/api/admin/ai/settings', authMiddleware, adminOnly, (_req, res) => {
  try {
    const storedKey = getPlatformSetting(AI_SETTING_KEYS.justRouterApiKey).trim();
    const envKey = process.env.JUSTROUTER_API_KEY?.trim() || '';
    const model = getPlatformSetting(AI_SETTING_KEYS.justRouterModel).trim() || process.env.JUSTROUTER_MODEL?.trim() || process.env.DEEPSEEK_MODEL?.trim() || 'deepseek/deepseek-v4-flash';
    const storedOcrKey = getPlatformSetting(AI_SETTING_KEYS.ocrOpenRouterApiKey).trim();
    const envOcrKey = process.env.OPENROUTER_OCR_API_KEY?.trim() || process.env.OPENROUTER_API_KEY?.trim() || '';
    const ocrRuntime = getDocumentOcrRuntimeSettings();
    res.json({
      provider: classifyLlmProvider(storedKey || envKey, model),
      justRouterApiKeyConfigured: Boolean(storedKey || envKey),
      justRouterApiKeyMasked: maskAiSecret(storedKey || envKey),
      justRouterApiKeySource: storedKey ? 'admin' : envKey ? 'env' : 'none',
      justRouterModel: model,
      ocrProvider: 'openrouter',
      ocrOpenRouterApiKeyConfigured: Boolean(storedOcrKey || envOcrKey),
      ocrOpenRouterApiKeyMasked: maskAiSecret(ocrRuntime.apiKey),
      ocrOpenRouterApiKeySource: serverOcrApiKeyOverride ? 'env' : storedOcrKey ? 'admin' : envOcrKey ? 'env' : 'none',
      ocrOpenRouterModel: ocrRuntime.model,
      ocrOpenRouterPdfEngine: ocrRuntime.pdfEngine,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e?.message || 'Не удалось получить настройки ИИ' });
  }
});

app.put('/api/admin/ai/settings', authMiddleware, adminOnly, (req, res) => {
  try {
    const apiKey = String(req.body?.justRouterApiKey || '').trim();
    const model = String(req.body?.justRouterModel || 'deepseek/deepseek-v4-flash').trim();
    const ocrApiKey = String(req.body?.ocrOpenRouterApiKey || '').trim();
    const ocrModel = String(req.body?.ocrOpenRouterModel || 'qwen/qwen3.7-flash').trim();
    const ocrPdfEngine = String(req.body?.ocrOpenRouterPdfEngine || 'mistral-ocr').trim();
    if (!model) return res.status(400).json({ error: 'Укажите модель ИИ' });
    if (!ocrModel) return res.status(400).json({ error: 'Укажите модель OCR' });
    if (!ocrPdfEngine) return res.status(400).json({ error: 'Укажите PDF engine OCR' });

    if (apiKey) setPlatformSetting(AI_SETTING_KEYS.justRouterApiKey, apiKey);
    setPlatformSetting(AI_SETTING_KEYS.justRouterModel, model);
    if (ocrApiKey) setPlatformSetting(AI_SETTING_KEYS.ocrOpenRouterApiKey, ocrApiKey);
    setPlatformSetting(AI_SETTING_KEYS.ocrOpenRouterModel, ocrModel);
    setPlatformSetting(AI_SETTING_KEYS.ocrOpenRouterPdfEngine, ocrPdfEngine);
    applyStoredAiSettings();

    try {
      logServerEvent('info', 'admin.ai.settings.update', 'Обновлены настройки ИИ-провайдера', {
        provider: 'llm+ocr',
        model,
        ocrModel,
        ocrPdfEngine,
        apiKeyChanged: Boolean(apiKey),
        ocrApiKeyChanged: Boolean(ocrApiKey),
      }, req.user);
    } catch (logError) {
      console.error(logError);
    }

    const effectiveKey = process.env.JUSTROUTER_API_KEY?.trim() || '';
    const effectiveOcrKey = process.env.OPENROUTER_OCR_API_KEY?.trim() || process.env.OPENROUTER_API_KEY?.trim() || '';
    const ocrRuntime = getDocumentOcrRuntimeSettings();
    res.json({
      provider: classifyLlmProvider(effectiveKey, model),
      justRouterApiKeyConfigured: Boolean(effectiveKey),
      justRouterApiKeyMasked: maskAiSecret(effectiveKey),
      justRouterApiKeySource: getPlatformSetting(AI_SETTING_KEYS.justRouterApiKey).trim() ? 'admin' : 'env',
      justRouterModel: process.env.JUSTROUTER_MODEL?.trim() || model,
      ocrProvider: 'openrouter',
      ocrOpenRouterApiKeyConfigured: Boolean(effectiveOcrKey),
      ocrOpenRouterApiKeyMasked: maskAiSecret(effectiveOcrKey),
      ocrOpenRouterApiKeySource: serverOcrApiKeyOverride ? 'env' : getPlatformSetting(AI_SETTING_KEYS.ocrOpenRouterApiKey).trim() ? 'admin' : effectiveOcrKey ? 'env' : 'none',
      ocrOpenRouterModel: ocrRuntime.model,
      ocrOpenRouterPdfEngine: ocrRuntime.pdfEngine,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e?.message || 'Не удалось сохранить настройки ИИ' });
  }
});

app.post('/api/admin/ai/test', authMiddleware, adminOnly, async (_req, res) => {
  try {
    const { apiKey, model } = getSharedAiRuntimeSettings();
    if (!apiKey) return res.status(500).json({ error: 'Нет ключа LLM-провайдера' });
    const out = await openaiChat({
      apiKey,
      model,
      messages: [{ role: 'user', content: 'Проверка подключения. Ответь одним словом: OK' }],
      warehouseContext: { diagnostic: true },
    });
    res.json({
      ok: true,
      provider: 'justrouter',
      model,
      reply: out.text || 'OK',
    });
  } catch (e) {
    console.error(e);
    res.status(502).json({ error: e?.message || 'ИИ-провайдер не ответил' });
  }
});

const OCR_TEST_PDF_BASE64 = 'JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCAzMDAgMTIwXSAvUmVzb3VyY2VzIDw8IC9Gb250IDw8IC9GMSA0IDAgUiA+PiA+PiAvQ29udGVudHMgNSAwIFIgPj4KZW5kb2JqCjQgMCBvYmoKPDwgL1R5cGUgL0ZvbnQgL1N1YnR5cGUgL1R5cGUxIC9CYXNlRm9udCAvSGVsdmV0aWNhID4+CmVuZG9iago1IDAgb2JqCjw8IC9MZW5ndGggNDcgPj4Kc3RyZWFtCkJUIC9GMSAyNCBUZiA0MCA2NSBUZCAoT0NSIFRFU1QgT0spIFRqIEVUCmVuZHN0cmVhbQplbmRvYmoKeHJlZgowIDYKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMDA5IDAwMDAwIG4gCjAwMDAwMDAwNTggMDAwMDAgbiAKMDAwMDAwMDExNSAwMDAwMCBuIAowMDAwMDAwMjQxIDAwMDAwIG4gCjAwMDAwMDAzMTEgMDAwMDAgbiAKdHJhaWxlcgo8PCAvU2l6ZSA2IC9Sb290IDEgMCBSID4+CnN0YXJ0eHJlZgo0MDcKJSVFT0YK';

app.post('/api/admin/ocr/test', authMiddleware, adminOnly, async (_req, res) => {
  try {
    const { apiKey, model, pdfEngine } = getDocumentOcrRuntimeSettings();
    if (!apiKey) return res.status(500).json({ error: 'Нет OpenRouter API-ключа для OCR' });
    const text = await extractDocumentTextWithProvider({
      apiKey,
      fileName: 'open-factory-ocr-test.pdf',
      mimeType: 'application/pdf',
      base64: OCR_TEST_PDF_BASE64,
    });
    res.json({
      ok: true,
      provider: 'openrouter',
      model,
      pdfEngine,
      reply: String(text || '').trim().slice(0, 240) || 'OK',
    });
  } catch (e) {
    console.error(e);
    res.status(502).json({ error: e?.message || 'OCR-провайдер не ответил' });
  }
});

app.post('/api/demo/ai/chat', async (req, res) => {
  if (!isDemoAgentEnabled()) return res.status(403).json({ error: 'Демо-агент выключен администратором' });
  if (!allowDemoChatRequest(req.ip || req.socket?.remoteAddress || 'unknown')) return res.status(429).json({ error: 'Слишком много запросов. Попробуйте через 10 минут.' });
  const text = String(req.body?.message || '').trim().slice(0, 2000);
  if (!text) return res.status(400).json({ error: 'Введите сообщение' });
  try {
    const { apiKey, model } = getSharedAiRuntimeSettings();
    if (!apiKey) return res.status(500).json({ error: 'Нет ключа LLM-провайдера' });
    const reply = await openaiChat({ apiKey, model, messages: [{ role: 'user', content: text }], warehouseContext: { demo: true, summary: 'Демо-склад: 8 стеллажей, 24 палеты, 18 коробок, 96 товарных позиций, зоны хранения, упаковки и погрузки.' } });
    res.json({ reply: reply.text });
  } catch (error) {
    res.status(502).json({ error: error?.message || 'ИИ временно недоступен' });
  }
});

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

  const { apiKey, model } = getSharedAiRuntimeSettings();
  if (!apiKey) {
    return res.status(403).json({ error: 'Нет ключа LLM-провайдера' });
  }

  addAgentChatMessage(db, agentId, 'user', text);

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

const proposalAttempts = new Map();

app.post('/api/proposal-requests', (req, res) => {
  const result = validateProposalRequest(req.body);
  if (result.honeypot) return res.status(201).json({ ok: true });
  if (result.error) return res.status(400).json({ error: result.error });

  const clientKey = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const recent = (proposalAttempts.get(clientKey) || []).filter((time) => now - time < 60 * 60_000);
  if (recent.length >= 3) return res.status(429).json({ error: 'Слишком много заявок. Попробуйте позже.' });
  if (proposalAttempts.size > 10000) {
    for (const [key, times] of proposalAttempts) {
      if (times.every((time) => now - time >= 60 * 60_000)) proposalAttempts.delete(key);
    }
  }

  try {
    const { name, contact, company, needs } = result.data;
    const inserted = db.prepare('INSERT INTO proposal_requests (name, contact, company, needs) VALUES (?, ?, ?, ?)')
      .run(name, contact, company, needs);
    proposalAttempts.set(clientKey, [...recent, now]);
    const id = Number(inserted.lastInsertRowid);
    const safeLine = (value, max) => value.replace(/[\r\n]+/g, ' ').slice(0, max);
    void sendUserBotMessage([
      `📩 Новая заявка на персональное предложение #${id}`,
      `Имя: ${safeLine(name, 120)}`,
      `Контакт: ${safeLine(contact, 200)}`,
      `Компания: ${safeLine(company || 'не указана', 160)}`,
      `Задача: ${safeLine(needs || 'не указана', 1800)}`,
    ].join('\n')).then((delivery) => {
      if (!delivery.sent) console.warn('Proposal Telegram notification not configured:', delivery.reason);
    }).catch((error) => console.error('Proposal Telegram notification failed:', error));
    return res.status(201).json({ ok: true, id });
  } catch (error) {
    console.error('Proposal request persistence failed:', error);
    return res.status(500).json({ error: 'Не удалось сохранить заявку. Попробуйте позже.' });
  }
});

installHomeAnalytics(app, { authMiddleware, adminOnly, productDb });
app.get('/api/admin/proposal-requests', authMiddleware, adminOnly, (_req, res) => {
  const requests = db.prepare("SELECT id, name, contact, company, needs, status, strftime('%Y-%m-%dT%H:%M:%SZ', created_at) AS createdAt FROM proposal_requests ORDER BY id DESC LIMIT 500").all();
  res.json({ requests });
});

app.patch('/api/admin/proposal-requests/:id', authMiddleware, adminOnly, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1 || !['new', 'reviewed'].includes(req.body?.status)) {
    return res.status(400).json({ error: 'Некорректный статус заявки' });
  }
  const changed = db.prepare('UPDATE proposal_requests SET status = ? WHERE id = ?').run(req.body.status, id);
  if (!changed.changes) return res.status(404).json({ error: 'Заявка не найдена' });
  return res.json({ ok: true });
});

function serializeSupportMessage(row) {
  return {
    id: row.id,
    companyId: row.company_id ?? null,
    companyName: row.company_name || '',
    userId: row.user_id ?? null,
    userLogin: row.user_login || '',
    userName: row.user_name || row.user_login || '',
    userPhotoUrl: row.user_photo_url || '',
    direction: row.direction,
    message: row.message || '',
    readByAdmin: Boolean(row.read_by_admin),
    createdAt: row.created_at,
  };
}

function getSupportMessageRows(whereSql, params = []) {
  return db
    .prepare(
      `SELECT sm.id, sm.company_id, sm.user_id, sm.direction, sm.message, sm.read_by_admin, sm.created_at,
              c.name AS company_name,
              u.login AS user_login,
              u.full_name AS user_name,
              u.photo_url AS user_photo_url
       FROM support_messages sm
       LEFT JOIN companies c ON c.id = sm.company_id
       LEFT JOIN users u ON u.id = sm.user_id
       ${whereSql}
       ORDER BY sm.created_at ASC, sm.id ASC`,
    )
    .all(...params)
    .map(serializeSupportMessage);
}

app.get('/api/support/messages', authMiddleware, (req, res) => {
  const companyId = req.user.companyId ?? null;
  const messages = getSupportMessageRows('WHERE sm.user_id = ? AND ((sm.company_id IS NULL AND ? IS NULL) OR sm.company_id = ?)', [
    req.user.sub,
    companyId,
    companyId,
  ]);
  res.json({ messages });
});

app.post('/api/support/messages', authMiddleware, (req, res) => {
  const message = String(req.body?.message || '').trim();
  if (!message) return res.status(400).json({ error: 'Напишите сообщение' });
  if (message.length > 2000) return res.status(400).json({ error: 'Сообщение слишком длинное. Максимум 2000 символов.' });

  try {
    const companyId = req.user.companyId ?? null;
    const info = db
      .prepare(
        `SELECT u.login, u.full_name, c.name AS company_name
         FROM users u
         LEFT JOIN companies c ON c.id = u.company_id
         WHERE u.id = ?`,
      )
      .get(req.user.sub);
    const result = db
      .prepare('INSERT INTO support_messages (company_id, user_id, direction, message, read_by_admin) VALUES (?, ?, ?, ?, 0)')
      .run(companyId, req.user.sub, 'user', message);
    const row = getSupportMessageRows('WHERE sm.id = ?', [result.lastInsertRowid])[0];
    notifySupportMessage({
      companyId,
      companyName: info?.company_name || '',
      userLogin: info?.login || req.user.login,
      userName: info?.full_name || info?.login || req.user.login,
      message,
    });
    void notifySupportRequestInTelegram(db, {
      companyId,
      companyName: info?.company_name || '',
      userLogin: info?.login || req.user.login,
      userName: info?.full_name || info?.login || req.user.login,
      message,
    }).catch((error) => {
      logServerEvent('error', 'support.telegram.notify', 'Не удалось отправить обращение в Telegram Monitor', {
        error: error?.message || String(error),
        companyId,
        userId: req.user.sub,
      }, req.user);
    });
    logServerEvent('info', 'support.message.create', 'Новое сообщение в поддержку', {
      companyId,
      userId: req.user.sub,
      messagePreview: message.slice(0, 180),
    }, req.user);
    res.status(201).json({ message: row });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось отправить сообщение' });
  }
});

app.get('/api/admin/support/messages', authMiddleware, adminOnly, (_req, res) => {
  try {
    const messages = getSupportMessageRows('');
    res.json({ messages });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось загрузить сообщения поддержки' });
  }
});

app.post('/api/admin/support/messages/reply', authMiddleware, adminOnly, (req, res) => {
  const userId = Number(req.body?.userId);
  const companyId = req.body?.companyId === null || req.body?.companyId === undefined ? null : Number(req.body.companyId);
  const message = String(req.body?.message || '').trim();
  if (!userId) return res.status(400).json({ error: 'Выберите пользователя' });
  if (!message) return res.status(400).json({ error: 'Напишите ответ' });
  if (message.length > 2000) return res.status(400).json({ error: 'Ответ слишком длинный. Максимум 2000 символов.' });

  try {
    const target = db.prepare('SELECT id, company_id FROM users WHERE id = ?').get(userId);
    if (!target) return res.status(404).json({ error: 'Пользователь не найден' });
    const finalCompanyId = Number.isFinite(companyId) ? companyId : target.company_id ?? null;
    const result = db
      .prepare('INSERT INTO support_messages (company_id, user_id, direction, message, read_by_admin) VALUES (?, ?, ?, ?, 1)')
      .run(finalCompanyId, userId, 'admin', message);
    db.prepare('UPDATE support_messages SET read_by_admin = 1 WHERE user_id = ? AND ((company_id IS NULL AND ? IS NULL) OR company_id = ?)').run(userId, finalCompanyId, finalCompanyId);
    logServerEvent('info', 'support.message.reply', 'Ответ поддержки пользователю', {
      companyId: finalCompanyId,
      userId,
      messagePreview: message.slice(0, 180),
    }, req.user);
    res.status(201).json({ message: getSupportMessageRows('WHERE sm.id = ?', [result.lastInsertRowid])[0] });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось отправить ответ' });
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
  const token = issueAuthToken(user, req.user.sid);
  setAuthCookie(res, token);
  res.json({ token, user: serializeUser(user) });
});

app.post('/api/auth/logout', authMiddleware, (req, res) => {
  clearUserSession(req.user.sub, req.user.sid);
  res.clearCookie(AUTH_COOKIE, { path: '/' });
  res.json({ ok: true });
});

app.put('/api/auth/me', authMiddleware, (req, res) => {
  const { currentPassword, newPassword, photoUrl } = req.body || {};
  const updates = [];
  const params = [];

  if (newPassword !== undefined) {
    if (!newPassword || typeof newPassword !== 'string') {
      return res.status(400).json({ error: 'Новый пароль обязателен' });
    }
    const user = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.sub);
    if (!user || !bcrypt.compareSync(String(currentPassword || ''), user.password_hash)) {
      return res.status(403).json({ error: 'Неверный текущий пароль' });
    }
    updates.push('password_hash = ?');
    params.push(bcrypt.hashSync(newPassword, 10));
  }

  if (photoUrl !== undefined) {
    updates.push('photo_url = ?');
    params.push(normalizePhotoUrl(photoUrl));
  }

  if (!updates.length) {
    return res.status(400).json({ error: 'Нет данных для сохранения' });
  }

  params.push(req.user.sub);
  db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...params);
  const fresh = db
    .prepare(
      `SELECT u.*, c.name AS company_name, c.features AS company_features,
              c.onec_enabled AS company_onec_enabled, c.onec_base_url AS company_onec_base_url, c.onec_token AS company_onec_token
       FROM users u
       LEFT JOIN companies c ON u.company_id = c.id
       WHERE u.id = ?`,
    )
    .get(req.user.sub);
  res.json({ ok: true, user: serializeUser(fresh) });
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
    const company = db.prepare('SELECT id, name, features, onec_enabled, onec_base_url, onec_token FROM companies WHERE id = ?').get(companyId);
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
    writeAuditEvent(auditDb, {
      companyId,
      userId: req.user.sub,
      userLogin: req.user.login,
      source: '1c',
      actionType: 'configuration_update',
      entityType: 'integration',
      entityId: '1c',
      before: {
        enabled: Boolean(company.onec_enabled),
        baseUrl: company.onec_base_url || '',
        tokenConfigured: Boolean(company.onec_token),
      },
      after: { enabled, baseUrl, tokenConfigured: Boolean(token) },
    });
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
  const rawQuantity = raw.quantity ?? raw.stock ?? raw.balance ?? raw.availableQuantity ?? raw.Остаток;
  const quantity = typeof rawQuantity === 'number' ||
    (typeof rawQuantity === 'string' && rawQuantity.trim())
    ? Number(rawQuantity)
    : NaN;
  return {
    id,
    name,
    description: String(raw.description ?? raw.comment ?? raw.Описание ?? '').trim(),
    unit: String(raw.unit ?? raw.uom ?? raw.Единица ?? '').trim(),
    weightKg: Number(raw.weightKg ?? raw.weight ?? raw.Вес ?? 0) || 0,
    quantity: Number.isFinite(quantity) ? quantity : null,
    supplier: normalizeOneCSupplier(raw.supplier ?? raw.vendor ?? raw.provider ?? raw.supplierName ?? raw.Поставщик),
    date: normalizeOneCDate(raw.date ?? raw.updatedAt ?? raw.updated_at ?? raw.createdAt ?? raw.created_at ?? raw.receiptDate ?? raw.deliveryDate ?? raw.Дата),
    barcodes: normalizeOneCBarcodes(raw.barcodes ?? raw.barcode ?? raw.ean13 ?? raw.ean ?? raw.Штрихкоды ?? raw.Штрихкод),
  };
}

function normalizeOneCDate(value) {
  if (value == null || value === '') return '';
  if (typeof value === 'number') {
    const milliseconds = value < 10_000_000_000 ? value * 1000 : value;
    const parsedNumber = new Date(milliseconds);
    return Number.isNaN(parsedNumber.getTime()) ? '' : parsedNumber.toISOString();
  }
  const ruDate = String(value).trim().match(/^(\d{2})\.(\d{2})\.(\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (ruDate) {
    const [, day, month, year, hours = '00', minutes = '00', seconds = '00'] = ruDate;
    const parsedRu = new Date(`${year}-${month}-${day}T${hours}:${minutes}:${seconds}`);
    return Number.isNaN(parsedRu.getTime()) ? '' : parsedRu.toISOString();
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString();
}

function normalizeOneCSupplier(value) {
  if (value == null) return '';
  if (typeof value === 'object') {
    return String(value.name ?? value.title ?? value.description ?? value.Наименование ?? value.id ?? '').trim();
  }
  return String(value).trim();
}

function normalizeOneCBarcodes(value) {
  const rows = Array.isArray(value) ? value : value == null ? [] : [value];
  const result = [];
  for (const row of rows) {
    const code = String(
      row && typeof row === 'object'
        ? row.value ?? row.code ?? row.barcode ?? row.ean13 ?? row.ean ?? ''
        : row,
    ).replace(/\s+/g, '').trim();
    if (!code || result.some((entry) => entry.value === code)) continue;
    const declaredType = row && typeof row === 'object' ? String(row.type ?? row.format ?? '') : '';
    result.push({
      value: code.slice(0, 80),
      type: declaredType.trim() || (/^\d{13}$/.test(code) ? 'EAN13' : /^\d{8}$/.test(code) ? 'EAN8' : 'CODE128'),
    });
  }
  return result.slice(0, 20);
}

async function fetchOneCProducts(company, ids, auditContext = {}) {
  const config = normalizeOneCConfig(company);
  if (!config.enabled || !config.baseUrl) return {};
  const url = new URL(config.baseUrl);
  if (ids.length) url.searchParams.set('ids', ids.join(','));
  const headers = { Accept: 'application/json' };
  const token = String(company.onec_token || '').trim();
  if (token) headers.Authorization = token.toLowerCase().startsWith('bearer ') ? token : `Bearer ${token}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  const requestId = auditContext.requestId || randomUUID();
  const startedAt = Date.now();
  writeAuditEvent(auditDb, {
    ...auditContext,
    companyId: auditContext.companyId || company.id,
    source: '1c', actionType: 'products_request', entityType: 'integration', entityId: '1c',
    requestId, status: 'started', details: { ids, requestedCount: ids.length },
  });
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
    writeAuditEvent(auditDb, {
      ...auditContext,
      companyId: auditContext.companyId || company.id,
      source: '1c', actionType: 'products_response', entityType: 'integration', entityId: '1c',
      requestId, status: 'success', details: { ids, requestedCount: ids.length, receivedCount: Object.keys(result).length, durationMs: Date.now() - startedAt },
    });
    return result;
  } catch (error) {
    writeAuditEvent(auditDb, {
      ...auditContext,
      companyId: auditContext.companyId || company.id,
      source: '1c', actionType: 'products_response', entityType: 'integration', entityId: '1c',
      requestId, status: 'error', details: { ids, requestedCount: ids.length, durationMs: Date.now() - startedAt, error: error instanceof Error ? error.message : String(error) },
    });
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeInventoryKey(value) {
  return String(value || '').trim().toLocaleLowerCase('ru-RU').replace(/[\s_-]+/g, '');
}

function parseActionDetails(details) {
  if (!details) return {};
  if (typeof details === 'object') return details;
  try {
    const parsed = JSON.parse(String(details));
    return parsed && typeof parsed === 'object' ? parsed : { text: String(details) };
  } catch {
    return { text: String(details) };
  }
}

function actionMatchesInventoryItem(action, item) {
  const needles = [item.oneCId, item.name, ...item.itemIds]
    .map(normalizeInventoryKey)
    .filter(Boolean);
  if (needles.length === 0) return false;
  const haystack = normalizeInventoryKey([
    action.target_id || action.entity_id,
    action.target_name || action.entity_name,
    action.onec_id,
    action.details || action.details_json,
  ].filter(Boolean).join(' '));
  return needles.some((needle) => haystack.includes(needle));
}

function mentionsOneC(text) {
  const value = String(text || '').toLocaleLowerCase('ru-RU');
  return value.includes('1с') || value.includes('1c') || value.includes('1 с') || value.includes('1 c');
}

function isOneCImportIntent(text) {
  const value = String(text || '').toLocaleLowerCase('ru-RU');
  if (!mentionsOneC(value)) return false;
  return /перенес|перемест|импорт|загруз|выгруз|добав|созда|закинь|закинуть|на склад|в склад|размест/.test(value);
}

function isOneCCatalogQuestion(text) {
  const value = String(text || '').toLocaleLowerCase('ru-RU');
  if (!mentionsOneC(value) || isOneCImportIntent(value)) return false;
  return /(какие\s+товары|что\s+есть|список\s+товар|каталог|номенклатур|товары\s+есть|есть\s+в\s+1)/.test(value);
}

function isOneCCatalogCountQuestion(text) {
  const value = String(text || '').toLocaleLowerCase('ru-RU');
  if (!mentionsOneC(value) || isOneCImportIntent(value)) return false;
  // «сколько всего товаров в 1С» — размер каталога, не учётный остаток.
  return /(сколько|количеств\w*).{0,40}(товар|позиц|номенклатур|наименован)/.test(value)
    && !/(остат|налич|в\s+наличии|на\s+склад)/.test(value);
}

function isOneCStockQuestion(text) {
  const value = String(text || '').toLocaleLowerCase('ru-RU');
  if (isOneCImportIntent(value) || isOneCCatalogCountQuestion(value)) return false;
  return /(остат|налич|в\s+наличии)/.test(value)
    || (/(сколько|количеств)/.test(value) && !/(товар|позиц|номенклатур|наименован)/.test(value));
}

function matchExtensionCatalogProducts(text, products) {
  const query = String(text || '')
    .toLocaleLowerCase('ru-RU')
    .replace(/1\s*[cс]/gi, ' ')
    .replace(/сколько|всего|остат\w*|количеств\w*|налич\w*|в\s+наличии|товар\w*|шт\.?|штук\w*/g, ' ')
    .replace(/[^\p{L}\p{N}\s-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!query) return { query: '', products: [] };
  const tokens = query.split(' ').filter((token) => token.length >= 2);
  const matched = (products || []).filter((product) => {
    const hay = `${product.name || ''} ${product.code || ''} ${product.article || ''} ${product.id || ''}`.toLocaleLowerCase('ru-RU');
    return tokens.every((token) => hay.includes(token));
  });
  return { query, products: matched };
}

function formatExtensionBalanceLines(balances) {
  return balances.map((row, index) => {
    const quantity = row?.balance?.quantity;
    const unit = row?.balance?.unitName || 'шт.';
    const warehouse = row?.balance?.warehouseName ? ` · ${row.balance.warehouseName}` : '';
    const amount =
      quantity === null || quantity === undefined || quantity === ''
        ? 'количество не указано'
        : `${quantity} ${unit}`;
    return `${index + 1}. ${row.name || row.id}: ${amount}${warehouse}`;
  });
}

function formatExtensionCatalogLines(products) {
  return products.map((product, index) => {
    const code = product.code ? `код ${product.code}` : '';
    const article = product.article ? `арт. ${product.article}` : '';
    const meta = [code, article].filter(Boolean).join(', ');
    return `${index + 1}. ${product.name || product.id}${meta ? ` (${meta})` : ''}`;
  });
}

async function readPairedOneCData(companyId, state, fullCatalog = false) {
  const secret = process.env.OF_1C_PAIRING_SECRET;
  if (!secret || secret.length < 32) return null;
  // Берём активное подключение; если ключи истекли — последнее завершённое (каталог на шлюзе может остаться).
  const pairing = db.prepare(`
    SELECT connection_id FROM onec_pairings
    WHERE company_id = ? AND connection_id IS NOT NULL AND TRIM(connection_id) != ''
    ORDER BY CASE WHEN publisher_hash IS NOT NULL AND credentials_expire_at > ? THEN 0 ELSE 1 END,
             COALESCE(credentials_expire_at, 0) DESC,
             connection_id DESC
    LIMIT 1
  `).get(companyId, Date.now());
  if (!pairing) return null;

  const url = new URL('http://127.0.0.1:3136/internal/balances');
  url.searchParams.set('connectionId', pairing.connection_id);
  if (fullCatalog) url.searchParams.set('catalog', 'all');
  // Без id шлюз вернёт остатки по всем товарам каталога с balance.
  // Если на складе уже есть GUID из 1С — дополнительно уточняем их.
  const ids = new Set((state?.items ?? []).map(item => String(item.oneCId ?? '').trim().toLowerCase())
    .filter(id => /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)));
  for (const id of Array.from(ids).slice(0, 80)) url.searchParams.append('id', id);
  try {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${secret}` },
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

async function buildInventoryReconciliation(company, state, employeeActions, auditContext = {}) {
  const config = normalizeOneCConfig(company);
  const grouped = new Map();
  for (const item of Array.isArray(state?.items) ? state.items : []) {
    const oneCId = String(item.oneCId || '').trim();
    if (!oneCId) continue;
    const key = normalizeInventoryKey(oneCId);
    const current = grouped.get(key) || {
      oneCId,
      name: String(item.name || oneCId),
      warehouseQuantity: 0,
      itemIds: [],
    };
    current.warehouseQuantity += Math.max(0, Number(item.quantity ?? 1) || 0);
    current.itemIds.push(String(item.id || ''));
    grouped.set(key, current);
  }

  const inventoryItems = Array.from(grouped.values()).slice(0, 80);
  if (!config.enabled) {
    const features = normalizeCompanyFeatures(company?.features);
    const paired = process.env.OF_1C_PAIRING_SECRET?.length >= 32 && db.prepare(`
      SELECT 1 FROM onec_pairings
      WHERE company_id = ? AND publisher_hash IS NOT NULL AND credentials_expire_at > ?
      LIMIT 1
    `).get(company.id, Date.now());
    let oneCIntegration;
    if (paired) {
      oneCIntegration = {
        status: 'paired-extension',
        source: 'extension',
        message:
          'Расширение 1С подключено. Каталог и остатки смотри в oneCExtension, если они пришли в выгрузке.',
      };
    } else if (features.oneCIntegration) {
      oneCIntegration = {
        status: 'awaiting_extension',
        source: 'extension',
        message:
          'Модуль 1С включён. В 1С нажмите «Подключить Open Factory», подтвердите в браузере под аккаунтом склада и передайте каталог. URL API в админке для этого не нужен.',
      };
    } else {
      oneCIntegration = {
        status: 'disabled',
        source: 'extension',
        message: 'Интеграция с 1С отключена для компании.',
      };
    }
    return {
      oneCIntegration,
      inventoryReconciliation: [],
    };
  }
  if (!config.baseUrl) {
    return {
      oneCIntegration: { status: 'misconfigured', message: 'Не указан URL интеграции с 1С' },
      inventoryReconciliation: [],
    };
  }
  if (inventoryItems.length === 0) {
    return {
      oneCIntegration: { status: 'no-linked-items', message: 'На складе нет товаров с заполненным oneCId' },
      inventoryReconciliation: [],
    };
  }

  try {
    const products = await fetchOneCProducts(company, inventoryItems.map((item) => item.oneCId), auditContext);
    const productsByKey = new Map();
    for (const [key, product] of Object.entries(products)) {
      productsByKey.set(normalizeInventoryKey(key), product);
      productsByKey.set(normalizeInventoryKey(product?.id), product);
    }
    const rows = inventoryItems.map((item) => {
      const product = productsByKey.get(normalizeInventoryKey(item.oneCId));
      const oneCQuantity = product?.availableQuantity ?? product?.quantity ?? product?.stock;
      const hasOneCQuantity = Number.isFinite(oneCQuantity);
      const relatedActions = employeeActions
        .filter((action) => actionMatchesInventoryItem(action, item))
        .slice(0, 20)
        .map((action) => ({
          user: action.user_login,
          action: action.action_type,
          source: action.source || 'warehouse',
          target: action.target_type || action.entity_type,
          targetId: action.target_id || action.entity_id,
          name: action.target_name || action.entity_name,
          time: action.created_at,
          quantityDelta: action.quantity_delta ?? null,
          details: parseActionDetails(action.details || action.details_json),
        }));
      return {
        oneCId: item.oneCId,
        name: product?.name || item.name,
        oneCQuantity: hasOneCQuantity ? Number(oneCQuantity) : null,
        warehouseQuantity: item.warehouseQuantity,
        difference: hasOneCQuantity ? item.warehouseQuantity - Number(oneCQuantity) : null,
        comparisonStatus: !product ? 'not-found-in-1c' : hasOneCQuantity ? 'compared' : 'quantity-missing-in-1c',
        relatedActions,
      };
    });
    return {
      oneCIntegration: {
        status: 'ok',
        comparedItems: rows.filter((row) => row.comparisonStatus === 'compared').length,
        requestedItems: inventoryItems.length,
      },
      inventoryReconciliation: rows,
    };
  } catch (error) {
    return {
      oneCIntegration: {
        status: 'unavailable',
        message: error instanceof Error ? error.message : String(error),
      },
      inventoryReconciliation: [],
    };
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
    if (!req.query.ids && (!config.enabled || !config.baseUrl)) {
      const extension = await readPairedOneCData(company.id, undefined, true);
      if (Array.isArray(extension?.catalog?.products)) {
        const balances = new Map((extension.balances ?? []).map(row => [row.id, row.balance]));
        const products = Object.fromEntries(extension.catalog.products.map(product => {
          const balance = balances.get(product.id);
          return [product.id, {
            id: product.id,
            name: product.name,
            code: product.code,
            article: product.article,
            unit: balance?.unitName || product.unit?.label,
            unitId: balance?.unitId || product.unit?.id,
            warehouseId: balance?.warehouseId,
            warehouseName: balance?.warehouseName,
            receivedAt: extension.source?.receivedAt,
            stale: extension.source?.stale,
            barcodes: Array.isArray(product.barcodes)
              ? product.barcodes.map(value => ({ value, type: 'CODE128' })) : undefined,
            ...(Number.isFinite(balance?.quantity) ? { quantity: balance.quantity } : {}),
          }];
        }));
        const count = Object.keys(products).length;
        const warning = extension.catalog.total > count
          ? `Показаны ${count} из ${extension.catalog.total} товаров выгрузки 1С`
          : undefined;
        return res.json({ enabled: true, products, total: extension.catalog.total, warning });
      }
    }
    if (!config.enabled) return res.json({ enabled: false, products: {} });
    try {
      const products = await fetchOneCProducts(company, ids, {
        companyId: req.user.companyId,
        userId: req.user.sub,
        userLogin: req.user.login,
        requestId: randomUUID(),
        details: { origin: 'products_api' },
      });
      res.json({ enabled: true, products, total: Object.keys(products).length });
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
    const { name, token, companyId, allowedChatIds, proxyUrl, apiBaseUrl, enabled } = req.body || {};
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
        INSERT INTO openclaw_telegram_bots (name, token, company_id, agent_id, allowed_chat_ids, proxy_url, api_base_url, enabled)
        VALUES (?, ?, ?, 'openclaw', ?, ?, ?, ?)
      `)
      .run(
        trimmedName,
        trimmedToken,
        company.id,
        String(allowedChatIds || '').trim(),
        String(proxyUrl || '').trim(),
        String(apiBaseUrl || '').trim(),
        enabled === false ? 0 : 1,
      );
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
      SET name = ?, token = ?, company_id = ?, allowed_chat_ids = ?, proxy_url = ?, api_base_url = ?, enabled = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(
      String(req.body?.name || bot.name).trim() || bot.name,
      nextToken,
      nextCompanyId,
      String(req.body?.allowedChatIds ?? bot.allowed_chat_ids).trim(),
      String(req.body?.proxyUrl ?? bot.proxy_url).trim(),
      String(req.body?.apiBaseUrl ?? bot.api_base_url).trim(),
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
    let database;
    if (postgres) {
      const stats = db.prepare('SELECT current_database() AS name, pg_database_size(current_database()) AS bytes').get();
      database = { engine: 'postgresql', path: stats.name, sizeBytes: stats.bytes, modifiedAt: null, integrity: 'connected' };
    } else {
      const dbStats = statSync(dbPath);
      const integrityRows = db.pragma('integrity_check');
      const fkRows = db.pragma('foreign_key_check');
      database = {
        path: dbPath, sizeBytes: dbStats.size, modifiedAt: dbStats.mtime.toISOString(),
        integrity: integrityRows?.[0]?.integrity_check || 'unknown',
        foreignKeyErrors: Array.isArray(fkRows) ? fkRows.length : 0,
      };
    }
    res.json({
      now: new Date().toISOString(),
      startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      pid: process.pid,
      nodeVersion: process.version,
      platform: process.platform,
      memory: process.memoryUsage(),
      database,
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

app.get('/api/admin/promo-codes', authMiddleware, adminOnly, (_req, res) => {
  try {
    const codes = db
      .prepare('SELECT * FROM promo_codes ORDER BY CASE WHEN expires_at IS NULL OR expires_at >= ? THEN 0 ELSE 1 END, expires_at IS NULL DESC, expires_at DESC, id DESC')
      .all(Date.now())
      .map(serializePromoCode);
    res.json({ codes });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось получить промокоды' });
  }
});

app.post('/api/admin/promo-codes', authMiddleware, adminOnly, (req, res) => {
  try {
    const code = normalizePromoCode(req.body?.code);
    if (!code) return res.status(400).json({ error: 'Укажите промокод' });
    if (!/^[A-Z0-9_-]{3,40}$/.test(code)) {
      return res.status(400).json({ error: 'Промокод: 3–40 символов, латиница/цифры/_/-' });
    }
    const expiresAt = normalizePromoExpiresAt(req.body?.expiresAt);
    if (Number.isNaN(expiresAt)) return res.status(400).json({ error: 'Некорректная дата окончания' });

    const result = db
      .prepare('INSERT INTO promo_codes (code, expires_at) VALUES (?, ?)')
      .run(code, expiresAt);
    const row = db.prepare('SELECT * FROM promo_codes WHERE id = ?').get(result.lastInsertRowid);
    logServerEvent('info', 'admin.promo.create', `Создан промокод ${code}`, {
      promoCodeId: result.lastInsertRowid,
      code,
      kind: 'free',
      expiresAt,
    }, req.user);
    res.json({ code: serializePromoCode(row) });
  } catch (e) {
    if (String(e?.message || '').includes('UNIQUE')) {
      return res.status(409).json({ error: 'Такой промокод уже есть' });
    }
    console.error(e);
    res.status(500).json({ error: 'Не удалось создать промокод' });
  }
});

app.put('/api/admin/promo-codes/:id', authMiddleware, adminOnly, (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'Некорректный ID промокода' });
    const row = db.prepare('SELECT * FROM promo_codes WHERE id = ?').get(id);
    if (!row) return res.status(404).json({ error: 'Промокод не найден' });
    const expiresAt = normalizePromoExpiresAt(req.body?.expiresAt);
    if (Number.isNaN(expiresAt)) return res.status(400).json({ error: 'Некорректная дата окончания' });
    db.prepare('UPDATE promo_codes SET expires_at = ?, updated_at = ? WHERE id = ?').run(expiresAt, Date.now(), id);
    const updated = db.prepare('SELECT * FROM promo_codes WHERE id = ?').get(id);
    logServerEvent('info', 'admin.promo.update', `Обновлён срок промокода ${row.code}`, {
      promoCodeId: id,
      code: row.code,
      expiresAt,
    }, req.user);
    res.json({ code: serializePromoCode(updated) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось обновить промокод' });
  }
});

app.get('/api/admin/users', authMiddleware, adminOnly, (req, res) => {
  try {
    const rows = db
      .prepare(
        `SELECT u.id, u.login, u.full_name, u.photo_url, u.work_time_from, u.work_time_to, u.work_days, u.role, u.company_id, c.name AS company_name, u.permissions
         FROM users u
         LEFT JOIN companies c ON u.company_id = c.id
         ORDER BY u.id ASC`,
      )
      .all();
    const users = rows.map((r) => ({
      id: r.id,
      login: r.login,
      fullName: r.full_name || '',
      displayName: userDisplayName(r),
      photoUrl: r.photo_url || '',
      workTimeFrom: r.work_time_from || '',
      workTimeTo: r.work_time_to || '',
      workDays: parsePermissions(r.work_days),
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
    const { login, password, companyId, permissions, role, fullName, photoUrl, workTimeFrom, workTimeTo, workDays } = req.body || {};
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
    const profile = {
      fullName: normalizeProfileText(fullName),
      photoUrl: normalizePhotoUrl(photoUrl),
      workTimeFrom: normalizeWorkTime(workTimeFrom),
      workTimeTo: normalizeWorkTime(workTimeTo),
      workDays: normalizeWorkDays(workDays),
    };
    const result = db
      .prepare(
        'INSERT INTO users (login, password_hash, role, company_id, permissions, email_verified, full_name, photo_url, work_time_from, work_time_to, work_days) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)',
      )
      .run(String(login).trim(), hash, userRole, company.id, JSON.stringify(perms), profile.fullName, profile.photoUrl, profile.workTimeFrom, profile.workTimeTo, JSON.stringify(profile.workDays));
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
        fullName: profile.fullName,
        displayName: profile.fullName || trimmed,
        photoUrl: profile.photoUrl,
        workTimeFrom: profile.workTimeFrom,
        workTimeTo: profile.workTimeTo,
        workDays: profile.workDays,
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
    if (e.code === '23503' || e.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
      return res.status(409).json({ error: 'Удаление невозможно: с пользователем связаны задачи или записи склада.' });
    }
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

    const { login, role, password, permissions, fullName, photoUrl, workTimeFrom, workTimeTo, workDays } = req.body || {};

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
    if (fullName !== undefined) {
      updates.push('full_name = ?');
      params.push(normalizeProfileText(fullName));
    }
    if (photoUrl !== undefined) {
      updates.push('photo_url = ?');
      params.push(normalizePhotoUrl(photoUrl));
    }
    if (workTimeFrom !== undefined) {
      updates.push('work_time_from = ?');
      params.push(normalizeWorkTime(workTimeFrom));
    }
    if (workTimeTo !== undefined) {
      updates.push('work_time_to = ?');
      params.push(normalizeWorkTime(workTimeTo));
    }
    if (workDays !== undefined) {
      updates.push('work_days = ?');
      params.push(JSON.stringify(normalizeWorkDays(workDays)));
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'Нет полей для обновления' });
    }

    params.push(targetId);
    db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...params);

    const updated = db
      .prepare(
        `SELECT u.id, u.login, u.full_name, u.photo_url, u.work_time_from, u.work_time_to, u.work_days, u.role, u.company_id, c.name AS company_name, u.permissions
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
        fullName: updated.full_name || '',
        displayName: userDisplayName(updated),
        photoUrl: updated.photo_url || '',
        workTimeFrom: updated.work_time_from || '',
        workTimeTo: updated.work_time_to || '',
        workDays: parsePermissions(updated.work_days),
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
        `SELECT id, login, full_name, photo_url, work_time_from, work_time_to, work_days, role, permissions, password_plain, warehouse_role, created_by_user_id, importance_rank
         FROM users
         WHERE company_id = ? AND role = 'employee'
         ORDER BY login ASC`,
      )
      .all(companyId);

    const validUserIds = new Set(rows.map((r) => Number(r.id)));

    res.json({
      employees: rows.map((r) => ({
        id: r.id,
        login: r.login,
        fullName: r.full_name || '',
        displayName: userDisplayName(r),
        photoUrl: r.photo_url || '',
        workTimeFrom: r.work_time_from || '',
        workTimeTo: r.work_time_to || '',
        workDays: parsePermissions(r.work_days),
        role: r.role,
        warehouseRole: normalizeWarehouseRole(r.warehouse_role, defaultWarehouseRole(r.role)),
        createdByUserId: sanitizeEmployeeCreatorId({
          userId: r.id,
          creatorId: r.created_by_user_id,
          validUserIds,
          isCurrentUser: Number(r.id) === Number(req.user.sub),
        }),
        importanceRank: normalizeImportanceRank(r.importance_rank),
        password: r.password_plain || '',
        permissions: withWarehouseViewPermission(r.permissions),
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

    const { login, password, permissions, warehouseRole, createdByUserId, importanceRank, fullName, photoUrl, workTimeFrom, workTimeTo, workDays } = req.body || {};
    const trimmed = String(login || '').trim();
    const pw = String(password || '');
    if (isReservedEmployeeLogin(trimmed)) {
      return res.status(400).json({ error: 'Этот логин зарезервирован для админки платформы' });
    }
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

    const perms = constrainEmployeePermissions(permissions, req.user);
    const staffRole = normalizeWarehouseRole(warehouseRole, defaultWarehouseRole('employee'));
    const creatorId =
      createdByUserId === undefined
        ? Number(req.user.sub)
        : validateCreatorUserId({
            creatorId: normalizeOptionalUserId(createdByUserId),
            targetId: null,
            companyId,
          });
    const rank = normalizeImportanceRank(importanceRank);
    const profile = {
      fullName: normalizeProfileText(fullName),
      photoUrl: normalizePhotoUrl(photoUrl),
      workTimeFrom: normalizeWorkTime(workTimeFrom),
      workTimeTo: normalizeWorkTime(workTimeTo),
      workDays: normalizeWorkDays(workDays),
    };
    const hash = bcrypt.hashSync(pw, 10);
    const result = db
      .prepare(
        'INSERT INTO users (login, password_hash, role, company_id, permissions, email_verified, password_plain, warehouse_role, created_by_user_id, importance_rank, full_name, photo_url, work_time_from, work_time_to, work_days) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(trimmed, hash, 'employee', companyId, JSON.stringify(perms), pw, staffRole, creatorId, rank, profile.fullName, profile.photoUrl, profile.workTimeFrom, profile.workTimeTo, JSON.stringify(profile.workDays));

    res.json({
      employee: {
        id: result.lastInsertRowid,
        login: trimmed,
        fullName: profile.fullName,
        displayName: profile.fullName || trimmed,
        photoUrl: profile.photoUrl,
        workTimeFrom: profile.workTimeFrom,
        workTimeTo: profile.workTimeTo,
        workDays: profile.workDays,
        role: 'employee',
        warehouseRole: staffRole,
        createdByUserId: creatorId,
        importanceRank: rank,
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
      .prepare("SELECT id, role FROM users WHERE id = ? AND company_id = ? AND (role = 'employee' OR id = ?)")
      .get(targetId, companyId, req.user.sub);
    if (!row) {
      return res.status(404).json({ error: 'Сотрудник не найден' });
    }

    const { password, permissions, warehouseRole, createdByUserId, importanceRank, fullName, photoUrl, workTimeFrom, workTimeTo, workDays } = req.body || {};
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
    if (permissions !== undefined && row.role === 'employee') {
      updates.push('permissions = ?');
      params.push(JSON.stringify(constrainEmployeePermissions(permissions, req.user)));
    }
    if (warehouseRole !== undefined) {
      updates.push('warehouse_role = ?');
      params.push(normalizeWarehouseRole(warehouseRole, defaultWarehouseRole('employee')));
    }
    if (createdByUserId !== undefined) {
      const creatorId = validateCreatorUserId({
        creatorId: normalizeOptionalUserId(createdByUserId),
        targetId,
        companyId,
      });
      ensureCanReassignEmployeeCreator({
        actorId: req.user.sub,
        targetId,
        creatorId,
        companyId,
        actorRole: req.user.role,
      });
      updates.push('created_by_user_id = ?');
      params.push(creatorId);
    }
    if (importanceRank !== undefined) {
      updates.push('importance_rank = ?');
      params.push(normalizeImportanceRank(importanceRank));
    }
    if (fullName !== undefined) {
      updates.push('full_name = ?');
      params.push(normalizeProfileText(fullName));
    }
    if (photoUrl !== undefined) {
      updates.push('photo_url = ?');
      params.push(normalizePhotoUrl(photoUrl));
    }
    if (workTimeFrom !== undefined) {
      updates.push('work_time_from = ?');
      params.push(normalizeWorkTime(workTimeFrom));
    }
    if (workTimeTo !== undefined) {
      updates.push('work_time_to = ?');
      params.push(normalizeWorkTime(workTimeTo));
    }
    if (workDays !== undefined) {
      updates.push('work_days = ?');
      params.push(JSON.stringify(normalizeWorkDays(workDays)));
    }
    if (updates.length === 0) {
      return res.status(400).json({ error: 'Нет полей для обновления' });
    }

    params.push(targetId, companyId);
    db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ? AND company_id = ?`).run(...params);
    const updated = db
      .prepare("SELECT id, login, full_name, photo_url, work_time_from, work_time_to, work_days, role, permissions, password_plain, warehouse_role, created_by_user_id, importance_rank FROM users WHERE id = ? AND company_id = ?")
      .get(targetId, companyId);

    res.json({
      employee: {
        id: updated.id,
        login: updated.login,
        fullName: updated.full_name || '',
        displayName: userDisplayName(updated),
        photoUrl: updated.photo_url || '',
        workTimeFrom: updated.work_time_from || '',
        workTimeTo: updated.work_time_to || '',
        workDays: parsePermissions(updated.work_days),
        role: updated.role,
        warehouseRole: normalizeWarehouseRole(updated.warehouse_role, defaultWarehouseRole(updated.role)),
        createdByUserId: sanitizeEmployeeCreatorId({
          userId: updated.id,
          creatorId: updated.created_by_user_id,
        }),
        importanceRank: normalizeImportanceRank(updated.importance_rank),
        password: updated.password_plain || '',
        permissions: withWarehouseViewPermission(updated.permissions),
      },
    });
  } catch (e) {
    if (e?.statusCode) {
      return res.status(e.statusCode).json({ error: e.message });
    }
    console.error(e);
    res.status(500).json({ error: 'Не удалось обновить сотрудника' });
  }
});

app.get('/api/director/employee-tree', authMiddleware, employeeManagerOnly, (req, res) => {
  try {
    const companyId = req.user.companyId;
    if (!companyId) return res.status(400).json({ error: 'Компания не определена' });

    const rows = db
      .prepare(
        `SELECT id, login, role, permissions, warehouse_role, created_by_user_id, importance_rank
         FROM users
         WHERE company_id = ? AND role IN ('director', 'employee')
         ORDER BY CASE WHEN role = 'director' THEN 0 ELSE 1 END, login ASC`,
      )
      .all(companyId);

    res.json({
      employees: rows.map((r) => ({
        id: r.id,
        login: r.login,
        role: r.role,
        warehouseRole: normalizeWarehouseRole(r.warehouse_role, defaultWarehouseRole(r.role)),
        createdByUserId: sanitizeEmployeeCreatorId({
          userId: r.id,
          creatorId: r.created_by_user_id,
        }),
        importanceRank: normalizeImportanceRank(r.importance_rank),
        permissions: withWarehouseViewPermission(r.permissions),
        isCurrentUser: Number(r.id) === Number(req.user.sub),
      })),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось получить древо сотрудников' });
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
    if (e.code === '23503' || e.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
      return res.status(409).json({ error: 'Удаление невозможно: с пользователем связаны задачи или записи склада.' });
    }
    console.error(e);
    res.status(500).json({ error: 'Не удалось удалить сотрудника' });
  }
});

app.get('/api/tasks', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  const companyId = req.user.companyId;
  if (!companyId) return res.status(400).json({ error: 'Пользователь не привязан к компании' });
  const canManage = hasPermissionPayload(req.user, 'manage_employees');
  const assignedOnly = String(req.query.assignedOnly || '') === '1';
  const where = canManage && !assignedOnly ? 'WHERE t.company_id = ?' : 'WHERE t.company_id = ? AND t.assignee_user_id = ?';
  const params = canManage && !assignedOnly ? [companyId] : [companyId, req.user.sub];
  const rows = db.prepare(`${taskBaseQuery(where)} ORDER BY t.status = 'open' DESC, t.updated_at DESC, t.id DESC`).all(...params);
  res.json({ tasks: rows.map(normalizeTask) });
});

app.post('/api/tasks', authMiddleware, employeeManagerOnly, (req, res) => {
  const companyId = req.user.companyId;
  if (!companyId) return res.status(400).json({ error: 'Пользователь не привязан к компании' });
  const title = String(req.body?.title || '').trim();
  const description = String(req.body?.description || '').trim();
  const dueAt = String(req.body?.dueAt || '').trim() || null;
  const assigneeId = Number(req.body?.assigneeId);
  const requestedType = String(req.body?.type || 'manual').trim();
  const taskType = requestedType === 'move' ? 'move' : 'manual';
  const sourceQrId = String(req.body?.sourceQrId || '').trim();
  const targetQrId = String(req.body?.targetQrId || '').trim();
  const targetLabel = String(req.body?.targetLabel || '').trim();
  if (!title) return res.status(400).json({ error: 'Укажите название задачи' });
  if (!Number.isFinite(assigneeId)) return res.status(400).json({ error: 'Выберите ответственного' });
  if (taskType === 'move' && (!sourceQrId || !targetQrId)) {
    return res.status(400).json({ error: 'Для задачи переноса укажите QR объекта и QR места назначения' });
  }
  const assignableEmployeeIds = getAssignableEmployeeIds(req.user, companyId);
  if (!assignableEmployeeIds.has(assigneeId)) {
    return res.status(403).json({ error: 'Этого сотрудника нельзя назначить исполнителем' });
  }
  const assignee = db.prepare("SELECT id FROM users WHERE id = ? AND company_id = ? AND role = 'employee'").get(assigneeId, companyId);
  if (!assignee) return res.status(400).json({ error: 'Ответственный не найден среди сотрудников компании' });
  const payload = taskType === 'move'
    ? JSON.stringify({
      type: 'warehouse_move',
      source: 'manual_task',
      requiresQrConfirmation: true,
      sourceQrId,
      targetQrId,
      target: {
        qrId: targetQrId,
        label: targetLabel || targetQrId,
      },
    })
    : '{}';
  const finalDescription = taskType === 'move'
    ? [
      description,
      `Для закрытия задачи сотрудник должен отсканировать QR объекта «${sourceQrId}» и QR места назначения «${targetLabel || targetQrId}».`,
    ].filter(Boolean).join('\n\n')
    : description;
  const result = db
    .prepare(
      `INSERT INTO warehouse_tasks (company_id, title, description, type, status, assignee_user_id, created_by_user_id, due_at, payload)
       VALUES (?, ?, ?, ?, 'open', ?, ?, ?, ?)`,
    )
    .run(companyId, title, finalDescription, taskType, assigneeId, req.user.sub, dueAt, payload);
  const row = db.prepare(`${taskBaseQuery('WHERE t.id = ?')}`).get(result.lastInsertRowid);
  res.status(201).json({ task: normalizeTask(row) });
});

app.post('/api/tasks/auto/move', authMiddleware, employeeManagerOnly, (req, res) => {
  const companyId = req.user.companyId;
  if (!companyId) return res.status(400).json({ error: 'Пользователь не привязан к компании' });
  const assigneeId = pickTaskAssignee(companyId);
  if (!assigneeId) return res.status(400).json({ error: 'В компании нет сотрудников для автоматического назначения' });
  const objectName = String(req.body?.objectName || 'объект склада').trim();
  const objectType = String(req.body?.objectType || 'object').trim();
  const target = req.body?.target || {};
  const targetLabel = String(target.label || '').trim();
  const targetQrId = String(target.qrId || '').trim();
  const sourceQrId = String(req.body?.sourceQrId || objectName || req.body?.objectId || '').trim();
  const targetText = Number.isFinite(Number(target.x)) && Number.isFinite(Number(target.z))
    ? `Новая точка: X ${Number(target.x).toFixed(1)}, Z ${Number(target.z).toFixed(1)}.`
    : targetLabel
      ? `Место назначения: ${targetLabel}.`
      : 'Новая точка указана на 3D-сцене.';
  const payload = JSON.stringify({
    type: 'warehouse_move',
    requiresQrConfirmation: Boolean(sourceQrId && targetQrId),
    objectType,
    objectId: String(req.body?.objectId || ''),
    objectName,
    sourceQrId,
    target,
  });
  const result = db
    .prepare(
      `INSERT INTO warehouse_tasks (company_id, title, description, type, status, assignee_user_id, created_by_user_id, payload)
       VALUES (?, ?, ?, 'move', 'open', ?, ?, ?)`,
    )
    .run(
      companyId,
      objectType === 'box' ? `Перенести коробку: ${objectName}` : `Переместить: ${objectName}`,
      objectType === 'box'
        ? `Возьмите коробку «${objectName}»${sourceQrId ? ` с QR «${sourceQrId}»` : ''}. Отнесите в ${targetLabel || 'указанное место на складе'}. Затем отсканируйте QR коробки и QR места назначения, чтобы закрыть задачу.`
        : `Директор изменил расположение объекта на 3D-модели. Проверьте и выполните перенос на складе. ${targetText}`,
      assigneeId,
      req.user.sub,
      payload,
    );
  const row = db.prepare(`${taskBaseQuery('WHERE t.id = ?')}`).get(result.lastInsertRowid);
  res.status(201).json({ task: normalizeTask(row) });
});

app.post('/api/tasks/:id/complete', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  const taskId = Number(req.params.id);
  const companyId = req.user.companyId;
  const row = db.prepare('SELECT * FROM warehouse_tasks WHERE id = ? AND company_id = ?').get(taskId, companyId);
  if (!row) return res.status(404).json({ error: 'Задача не найдена' });
  if (row.assignee_user_id !== req.user.sub) {
    return res.status(403).json({ error: 'Можно закрывать только свои задачи' });
  }
  const payload = safeJsonParse(row.payload, {});
  if (row.type === 'move' && payload?.requiresQrConfirmation) {
    const sourceQrId = payload.sourceQrId || payload.objectName || payload.objectId || '';
    const targetQrId = payload.target?.qrId || payload.targetQrId || '';
    if (!taskQrMatches(req.body?.sourceScan, sourceQrId)) {
      return res.status(400).json({ error: 'Сначала отсканируйте QR нужной коробки' });
    }
    if (!taskQrMatches(req.body?.destinationScan, targetQrId)) {
      return res.status(400).json({ error: 'Отсканируйте QR места назначения' });
    }
  }
  db.prepare("UPDATE warehouse_tasks SET status = 'done', problem_text = '', completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(taskId);
  const updated = db.prepare(`${taskBaseQuery('WHERE t.id = ?')}`).get(taskId);
  res.json({ task: normalizeTask(updated) });
});

app.post('/api/tasks/:id/problem', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  const taskId = Number(req.params.id);
  const companyId = req.user.companyId;
  const row = db.prepare('SELECT * FROM warehouse_tasks WHERE id = ? AND company_id = ?').get(taskId, companyId);
  if (!row) return res.status(404).json({ error: 'Задача не найдена' });
  if (row.assignee_user_id !== req.user.sub) {
    return res.status(403).json({ error: 'Можно отмечать проблему только по своим задачам' });
  }
  const problemText = String(req.body?.problemText || '').trim();
  db.prepare("UPDATE warehouse_tasks SET status = 'problem', problem_text = ?, completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(problemText, taskId);
  const updated = db.prepare(`${taskBaseQuery('WHERE t.id = ?')}`).get(taskId);
  res.json({ task: normalizeTask(updated) });
});

app.post('/api/warehouse/import', authMiddleware, requirePermission('edit_warehouse'), (req,res) => {
  const rows=req.body?.rows,duplicate=req.body?.duplicate;
  if(!Array.isArray(rows)||rows.length>5000||rows.some(r=>!r||typeof r!=='object')||!['skip','update','new'].includes(duplicate))return res.status(400).json({error:'Некорректные строки импорта'});
  try {
    const result=db.transaction(()=>{
      const before=getWarehouseState(db,req.user.companyId);
      const planned=planImport(before,rows,duplicate);
      const status=product.status(req.user.companyId);
      if(status.importRemaining!==null&&planned.ok>status.importRemaining)return {limited:true,remaining:status.importRemaining};
      if(req.body.preview===true)return {preview:true,ok:planned.ok,errors:planned.errors};
      saveWarehouseState(db,req.user.companyId,{...planned.snapshot,clientSavedAt:Date.now()});
      if(status.managed)productDb.prepare('UPDATE product_accounts SET imported_count=imported_count+? WHERE company_id=?').run(planned.ok,req.user.companyId);
      product.recordSnapshot(req.user,before,planned.snapshot,'import');
      product.record(req.user,'import_completed',{rows_ok:planned.ok,rows_error:planned.errors.length});
      return {ok:planned.ok,errors:planned.errors};
    })();
    if(result.limited)return res.status(403).json({code:'TRIAL_IMPORT_LIMIT',error:`В пробном периоде можно загрузить до 100 товаров. Чтобы загрузить все, выберите тариф`,remaining:result.remaining});
    res.json(result);
  }catch(e){console.error(e);res.status(500).json({error:'Не удалось импортировать товары'});}
});

app.get('/api/warehouse/virtual-stock', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  if (!req.user.companyId) return res.status(403).json({ error: 'Выберите склад компании' });
  try {
    const items = getWarehouseSalesItems(db, req.user.companyId)
      .map(({ id, name, oneCId, quantity }) => ({ id, name, oneCId, quantity }));
    res.set('Cache-Control', 'private, no-store');
    res.json({ items });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Не удалось получить остатки для продаж' });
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

if (process.env.SCLAD_UWB_XZ_ONLY !== '1') installUwbSurvey(app, { db, authMiddleware, requirePermission });

app.put('/api/warehouse/state', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  let beforeState = null;
  try {
    if (!req.user.companyId) {
      return res.status(403).json({ error: 'У администратора нет собственного склада. Изменения доступны только в складе компании.' });
    }
    const incomingSavedAt = Math.max(0, Math.floor(Number(req.body?.clientSavedAt) || 0));
    const currentSavedAt = Math.max(
      0,
      Number(
        db.prepare("SELECT value FROM warehouse_meta WHERE company_id = ? AND key = 'client_saved_at'")
          .get(req.user.companyId)?.value,
      ) || 0,
    );
    if (incomingSavedAt > 0 && currentSavedAt > 0 && incomingSavedAt < currentSavedAt) {
      return res.status(409).json({
        error: 'Склад уже сохранён более свежим снимком. Устаревшее сохранение отклонено.',
        code: 'STALE_WAREHOUSE_SNAPSHOT',
        currentSavedAt,
        incomingSavedAt,
      });
    }
    beforeState = getWarehouseState(db, req.user.companyId);
    saveWarehouseState(db, req.user.companyId, req.body || {});
    const afterState = getWarehouseState(db, req.user.companyId);
    const incomingItems=new Map((Array.isArray(req.body.items)?req.body.items:[]).map(i=>[String(i.id),i]));
    product.recordSnapshot(req.user, beforeState, {...afterState,items:afterState.items.map(i=>({...i,oneCId:incomingItems.get(i.id)?.oneCId}))});
    const requestId = randomUUID();
    const actor = {
      companyId: req.user.companyId,
      userId: req.user.sub,
      userLogin: req.user.login,
      requestId,
    };
    const movements = writeWarehouseMovements(auditDb, beforeState, afterState, actor);
    const auditEvents = writeWarehouseDiff(auditDb, beforeState, afterState, actor);
    const label = ({ id, labelId, locationLabelId }) => ({ id, labelId, locationLabelId });
    res.json({ ok: true, auditEvents, movements, revision: afterState.revision,
      labels: { shelves: afterState.shelves.map(label), pallets: afterState.pallets.map(label) } });
  } catch (e) {
    console.error(e);
    writeAuditEvent(auditDb, {
      companyId: req.user?.companyId,
      userId: req.user?.sub,
      userLogin: req.user?.login,
      source: 'warehouse',
      actionType: 'state_save',
      entityType: 'warehouse',
      entityId: String(req.user?.companyId || ''),
      status: 'error',
      before: beforeState
        ? {
            shelves: beforeState.shelves?.length || 0,
            pallets: beforeState.pallets?.length || 0,
            boxes: beforeState.boxes?.length || 0,
            items: beforeState.items?.length || 0,
            floorZones: beforeState.floorZones?.length || 0,
            sceneObjects: beforeState.sceneObjects?.length || 0,
          }
        : null,
      details: { error: e instanceof Error ? e.message : String(e) },
    });
    const conflict = ['PRODUCTION_STOCK_CONFLICT','TIER_CONFLICT','STALE_WAREHOUSE_SNAPSHOT'].includes(e?.code);
    res.status(conflict ? 409 : 500).json({ error: conflict ? e.message : 'Ошибка сохранения склада', code: e?.code });
  }
});

function trackingWindowHours(windowValue) {
  const value = String(windowValue || '1').trim();
  if (value === '7') return 7 * 12;
  if (value === '30') return 30 * 12;
  return 12;
}

function clampNumber(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function trackingTerritories(state) {
  const zones = Array.isArray(state?.floorZones) ? state.floorZones : [];
  return zones.flatMap((zone) => {
    const parts = zone.parts?.length ? zone.parts : [zone];
    return parts.map((part) => ({
      minX: Math.min(Number(part.minX), Number(part.maxX)),
      maxX: Math.max(Number(part.minX), Number(part.maxX)),
      minZ: Math.min(Number(part.minZ), Number(part.maxZ)),
      maxZ: Math.max(Number(part.minZ), Number(part.maxZ)),
    }));
  }).filter((part) => (
    Number.isFinite(part.minX) &&
    Number.isFinite(part.maxX) &&
    Number.isFinite(part.minZ) &&
    Number.isFinite(part.maxZ) &&
    part.maxX - part.minX > 0.4 &&
    part.maxZ - part.minZ > 0.4
  ));
}

function clampToTrackingTerritory(x, z, territories) {
  if (!territories.length) return [x, z];
  const inside = territories.find((part) => x >= part.minX && x <= part.maxX && z >= part.minZ && z <= part.maxZ);
  if (inside) return [x, z];
  let best = null;
  for (const part of territories) {
    const cx = clampNumber(x, part.minX + 0.5, part.maxX - 0.5);
    const cz = clampNumber(z, part.minZ + 0.5, part.maxZ - 0.5);
    const distance = Math.hypot(cx - x, cz - z);
    if (!best || distance < best.distance) best = { x: cx, z: cz, distance };
  }
  return [best.x, best.z];
}

function trackingPlanBounds(state) {
  const territories = trackingTerritories(state);
  const plans = Object.values(state?.warehouse2DPlans || {});
  const plan = plans.find((item) => item.roomId === state.activeRoomId && item.floorIndex === state.activeFloorIndex) || plans[0] || null;
  const fallback = state?.floorPlan
    ? {
        minX: state.floorPlan.centerX - state.floorPlan.width / 2,
        maxX: state.floorPlan.centerX + state.floorPlan.width / 2,
        minZ: state.floorPlan.centerZ - state.floorPlan.depth / 2,
        maxZ: state.floorPlan.centerZ + state.floorPlan.depth / 2,
      }
    : { minX: -20, maxX: 20, minZ: -18, maxZ: 18 };
  const elementPoints = (plan?.elements || []).flatMap((element) => {
    const w = Math.max(0.2, Number(element.width) || 0.2) / 2;
    const d = Math.max(0.2, Number(element.depth) || 0.2) / 2;
    return [[element.x - w, element.z - d], [element.x + w, element.z + d]];
  });
  const shelfPoints = (state?.shelves || []).flatMap((shelf) => {
    const w = Math.max(0.2, Number(shelf.width) || 1.2) / 2;
    const d = Math.max(0.2, Number(shelf.depth) || 0.8) / 2;
    const x = Number(shelf.position?.[0]) || 0;
    const z = Number(shelf.position?.[2]) || 0;
    return [[x - w, z - d], [x + w, z + d]];
  });
  const territoryPoints = territories.flatMap((part) => [[part.minX, part.minZ], [part.maxX, part.maxZ]]);
  const points = (territoryPoints.length ? territoryPoints : [...elementPoints, ...shelfPoints]).filter((point) => Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1])));
  if (!points.length) return fallback;
  return {
    minX: Math.min(...points.map((point) => Number(point[0]))) - 1.2,
    maxX: Math.max(...points.map((point) => Number(point[0]))) + 1.2,
    minZ: Math.min(...points.map((point) => Number(point[1]))) - 1.2,
    maxZ: Math.max(...points.map((point) => Number(point[1]))) + 1.2,
  };
}

function buildTrackingWaypoints(state) {
  const bounds = trackingPlanBounds(state);
  const territories = trackingTerritories(state);
  const width = Math.max(8, bounds.maxX - bounds.minX);
  const depth = Math.max(8, bounds.maxZ - bounds.minZ);
  const waypoints = [];
  const pushPoint = (x, z) => {
    const point = [
      clampNumber(Number(x) || 0, bounds.minX + 0.8, bounds.maxX - 0.8),
      clampNumber(Number(z) || 0, bounds.minZ + 0.8, bounds.maxZ - 0.8),
    ];
    waypoints.push(clampToTrackingTerritory(point[0], point[1], territories));
  };
  const laneAreas = territories.length ? territories : [bounds];
  for (const area of laneAreas) {
    const areaWidth = Math.max(2, area.maxX - area.minX);
    const areaDepth = Math.max(2, area.maxZ - area.minZ);
    const lanesX = [0.18, 0.5, 0.82].map((ratio) => area.minX + areaWidth * ratio);
    const lanesZ = [0.2, 0.5, 0.8].map((ratio) => area.minZ + areaDepth * ratio);
    for (const z of lanesZ) {
      pushPoint(area.minX + areaWidth * 0.12, z);
      pushPoint(area.maxX - areaWidth * 0.12, z);
    }
    for (const x of lanesX) {
      pushPoint(x, area.minZ + areaDepth * 0.14);
      pushPoint(x, area.maxZ - areaDepth * 0.14);
    }
  }
  for (const shelf of (state?.shelves || []).slice(0, 30)) {
    const x = Number(shelf.position?.[0]) || 0;
    const z = Number(shelf.position?.[2]) || 0;
    const margin = Math.max(1.1, Math.max(Number(shelf.width) || 1, Number(shelf.depth) || 1) / 2 + 0.8);
    pushPoint(x - margin, z);
    pushPoint(x + margin, z);
    pushPoint(x, z - margin);
    pushPoint(x, z + margin);
  }
  for (const zone of (state?.floorZones || []).slice(0, 12)) {
    pushPoint((Number(zone.minX) + Number(zone.maxX)) / 2, (Number(zone.minZ) + Number(zone.maxZ)) / 2);
  }
  return waypoints.length ? waypoints : [[bounds.minX, bounds.minZ], [bounds.maxX, bounds.minZ], [bounds.maxX, bounds.maxZ], [bounds.minX, bounds.maxZ]];
}

function formatSqliteDate(date) {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

if (postgres && localWarehouse) {
  const { installTerminalLog, syncPacket } = await import('./terminalSync.js');
  const { startWifi } = await import('../../tsd/wifi.mjs');
  installTerminalLog(db);
  const {destinations}=await import('./labelDevices.js');
  const {printPacket,installLabelPrinting}=await import('./terminalPrint.js');
  installLabelPrinting(app,db,authMiddleware,requirePermission);
  app.get('/api/terminal/printers',authMiddleware,requirePermission('edit_warehouse'),async (req,res)=>{
    res.set('Cache-Control','no-store');
    try {
      const rows=await destinations();
      const titles=Object.fromEntries(rows.filter(r=>r.network).map(r=>[r.name,r.label+' · '+r.network+' · '+r.address]));
      res.json({printers:rows.map(r=>r.name),titles});
    }
    catch {res.json({printers:[],error:'Проверьте подключение принтера к серверу склада'})}
  });
  const { installVirtualLabels, specColumns } = await import('./virtualLabels.js');
  const { labelDetails } = await import('../../shared/virtualLabel.mjs');
  app.post('/api/terminal/labels',authMiddleware,requirePermission('view_warehouse'),(req,res)=>{
    if(!req.user.companyId)return res.sendStatus(403);
    const q=String(req.body?.query||'').trim().slice(0,120).replaceAll('\0','');
    const results=db.prepare(`SELECT code AS id,label_id,name,kind,applied_at,${specColumns} FROM virtual_labels
      WHERE company_id=? AND (strpos(lower(label_id),lower(?))>0 OR strpos(lower(name),lower(?))>0)
      ORDER BY (lower(label_id)=lower(?)) DESC, applied_at IS NULL DESC,created_at DESC,seq LIMIT 60`)
      .all(req.user.companyId,q,q,q);
    res.json({results:results.map(r=>({...r,type:'virtual',details:labelDetails(r).join(' · '),name:r.label_id+' · '+r.name+(r.applied_at?' · наклеено':'')})),count:results.length});
  });
  installVirtualLabels(app,db,authMiddleware,requirePermission);
  const gatewayStatus = process.env.TSD_INTERFACE === 'off' ? () => ({address:'', addresses:[], pin:'', issue:'network'}) : startWifi({
    host: listenHost, port: PORT,
    identityDir: process.env.TSD_DATA_DIR || (process.platform === 'linux' ? join(dataDir,'tsd') : undefined),
  });
  app.get(['/api/terminal/status','/api/warehouse/terminal-status'],authMiddleware,requirePermission('view_warehouse'),(req,res)=>{
    res.set('Cache-Control','no-store');
    const gateway=gatewayStatus();
    try {
    const rows = db.prepare(`SELECT login,kind,code,received_at,receipt::jsonb->>'status' AS status,COALESCE(receipt::jsonb->>'note',receipt::jsonb->>'error') AS note
      FROM terminal_log WHERE company_id=? AND (user_id=? OR ?=1)
      ORDER BY received_at DESC LIMIT 30`).all(req.user.companyId,req.user.sub,
        req.user.permissions.includes('manage_employees') ? 1 : 0);
    res.json({...gateway,rows});
    } catch(e) {
      console.error('ТСД журнал',e.code);
      res.json({...gateway,rows:[],historyError:true});
    }
  });
  app.post('/api/terminal/sync',authMiddleware,requirePermission('view_warehouse'),async (req,res)=>{
    const {packets,owner}=req.body||{};
    if(!req.user.companyId || owner!==req.user.companyId+':'+req.user.sub) return res.status(403).json({error:'Сменился пользователь'});
    if(!Array.isArray(packets)||packets.length>16) return res.status(400).json({error:'Неверный пакет'});
    try {
      const acks=[];
      for(const packet of packets)acks.push(packet?.kind==='print_label'
        ? await printPacket(db,req.user,packet) : syncPacket(db,product,req.user,packet));
      res.json({acks});
    }
    catch(e) {console.error('ТСД',e.message);res.status(503).json({error:'Повторите отправку'});}
  });
}

// Optional signed Wi-Fi receiver for a single local warehouse. The standard
// HTTP source and the tracking API keep their existing contracts.
let signedUwb;
if (listenHost === '127.0.0.1' || process.env.SCLAD_UWB_TAG_URL || process.env.SCLAD_UWB_SIGNED_TAG) {
  const source = process.env.SCLAD_UWB_TAG_URL;
  const signed = process.env.SCLAD_UWB_SIGNED_TAG;
  let ranges = (_req, res) => res.json({ state: 'unconfigured', frame: null });
  if (signed) {
    const { companyId, ...options } = JSON.parse(signed);
    if (!Number.isSafeInteger(companyId) || companyId <= 0 || source) {
      throw new Error('Invalid warehouse or conflicting UWB sources');
    }
    const sharedPort = process.env.SCLAD_UWB_SHARED_PORT;
    if (sharedPort) {
      const { createSharedTag } = await import('./uwbSharedTag.js');
      signedUwb = createSharedTag(options, Number(sharedPort));
    } else {
      const { createSignedTag } = await import('./uwbSignedTag.js');
      signedUwb = createSignedTag(options);
    }
    ranges = (req, res) => {
      res.set('Cache-Control', 'no-store');
      if (Number(req.user.companyId) !== companyId) {
        return res.json({ state: 'unconfigured', frame: null });
      }
      return res.json(signedUwb.snapshot());
    };
  } else if (source) {
    ranges = pollLocalUwb(source);
  }
  app.get('/api/uwb/ranges', authMiddleware, requirePermission('view_warehouse'),
    ranges);
}

if (process.env.SCLAD_BUILTIN_UWB === '1' && process.env.HOST === '127.0.0.1') {
  app.get('/api/uwb/frame', authMiddleware, requirePermission('view_warehouse'), localUwbFrame);
}

installTrackingPoints(app, { db, authMiddleware, requirePermission, trackingWindowHours,
  requireHeight: process.env.SCLAD_UWB_XYZ_ONLY === '1', planarOnly: process.env.SCLAD_UWB_XZ_ONLY === '1' });

app.post('/api/tracking/generate-demo', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  const companyId = req.user.companyId;
  const state = getWarehouseState(db, companyId) || {};
  const waypoints = buildTrackingWaypoints(state);
  const territories = trackingTerritories(state);
  const employeeCount = Math.max(1, Math.min(12, Number(req.body?.employees) || 6));
  const shifts = Math.max(1, Math.min(30, Number(req.body?.shifts) || 30));
  const pointsPerShift = Math.max(18, Math.min(240, Number(req.body?.pointsPerShift) || 52));
  const users = db.prepare(`
    SELECT id, login, full_name
    FROM users
    WHERE company_id = ?
    ORDER BY role = 'director' DESC, id ASC
    LIMIT ?
  `).all(companyId, employeeCount);
  const workers = Array.from({ length: employeeCount }, (_, index) => ({
    userId: users[index]?.id ?? null,
    trackerId: users[index]?.id ? `user:${users[index].id}` : `demo-worker-${index + 1}`,
    waypoint: (index * 3) % waypoints.length,
    x: waypoints[(index * 3) % waypoints.length][0],
    z: waypoints[(index * 3) % waypoints.length][1],
    speed: 0.45 + Math.random() * 0.75,
  }));
  const insert = db.prepare(`
    INSERT INTO employee_tracking_points (company_id, user_id, tracker_id, x, z, speed, accuracy, source, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const now = Date.now();
  const tx = db.transaction(() => {
    db.prepare("DELETE FROM employee_tracking_points WHERE company_id = ? AND source = 'demo-generator'").run(companyId);
    for (let shift = shifts - 1; shift >= 0; shift -= 1) {
      const shiftStartedAt = now - shift * 12 * 60 * 60 * 1000 - 9 * 60 * 60 * 1000;
      for (let pointIndex = 0; pointIndex < pointsPerShift; pointIndex += 1) {
        const createdAt = new Date(shiftStartedAt + pointIndex * (8 * 60 * 60 * 1000 / pointsPerShift));
        for (const worker of workers) {
          if (Math.random() < 0.08) continue;
          const nextWaypoint = (worker.waypoint + 1 + randomInt(0, Math.min(4, waypoints.length))) % waypoints.length;
          const target = waypoints[nextWaypoint];
          const dx = target[0] - worker.x;
          const dz = target[1] - worker.z;
          const distance = Math.hypot(dx, dz);
          if (distance < 0.8 || Math.random() < 0.16) {
            worker.waypoint = nextWaypoint;
          } else {
            const step = Math.min(distance, 0.9 + Math.random() * 1.2);
            worker.x += (dx / distance) * step + (Math.random() - 0.5) * 0.28;
            worker.z += (dz / distance) * step + (Math.random() - 0.5) * 0.28;
          }
          [worker.x, worker.z] = clampToTrackingTerritory(worker.x, worker.z, territories);
          insert.run(
            companyId,
            worker.userId,
            worker.trackerId,
            Number(worker.x.toFixed(3)),
            Number(worker.z.toFixed(3)),
            Number((worker.speed + (Math.random() - 0.5) * 0.25).toFixed(2)),
            Number((0.8 + Math.random() * 1.6).toFixed(2)),
            'demo-generator',
            formatSqliteDate(createdAt),
          );
        }
      }
    }
  });
  tx();
  const total = db.prepare("SELECT COUNT(*) AS count FROM employee_tracking_points WHERE company_id = ? AND source = 'demo-generator'").get(companyId)?.count || 0;
  res.json({ ok: true, employees: employeeCount, shifts, points: Number(total) || 0, waypoints: waypoints.length });
});

app.get('/api/tracking/heatmap', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  const hours = trackingWindowHours(req.query.window);
  const cellSize = Math.max(0.5, Math.min(5, Number(req.query.cellSize) || 1.5));
  const rows = db.prepare(`
    SELECT
      ROUND(x / ?) * ? AS x,
      ROUND(z / ?) * ? AS z,
      COUNT(*) AS value
    FROM employee_tracking_points
    WHERE company_id = ?
      AND source <> 'demo-generator'
      AND created_at >= datetime('now', ?)
    GROUP BY 1, 2
    ORDER BY value DESC
    LIMIT 1500
  `).all(cellSize, cellSize, cellSize, cellSize, req.user.companyId, `-${hours} hours`);
  const max = rows.reduce((value, row) => Math.max(value, Number(row.value) || 0), 0);
  res.json({ cellSize, max, cells: rows.map((row) => ({ x: Number(row.x) || 0, z: Number(row.z) || 0, value: Number(row.value) || 0 })) });
});

const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
const DOCUMENT_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
]);

function normalizeDocumentPayload(body = {}) {
  const name = String(body.name || 'document').trim().replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').slice(0, 180) || 'document';
  const mimeType = String(body.type || body.mimeType || '').trim().toLowerCase();
  const rawBase64 = String(body.base64 || '').trim();
  const base64 = rawBase64.includes(',') ? rawBase64.split(',').pop() : rawBase64;
  if (!DOCUMENT_MIME_TYPES.has(mimeType)) {
    const error = new Error('Поддерживаются только PDF, PNG и JPEG');
    error.statusCode = 400;
    throw error;
  }
  if (!base64 || !/^[a-z0-9+/=\s]+$/i.test(base64)) {
    const error = new Error('Файл не передан или повреждён');
    error.statusCode = 400;
    throw error;
  }
  const buffer = Buffer.from(base64, 'base64');
  if (!buffer.length) {
    const error = new Error('Файл пустой');
    error.statusCode = 400;
    throw error;
  }
  if (buffer.length > MAX_DOCUMENT_BYTES) {
    const error = new Error('Файл слишком большой. Максимум 10 МБ.');
    error.statusCode = 413;
    throw error;
  }
  return { name, mimeType, sizeBytes: buffer.length, base64: base64.replace(/\s+/g, '') };
}

function serializeDocument(row, { includeOcr = true } = {}) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    ocrStatus: row.ocr_status,
    ocrError: row.ocr_error || '',
    ocrText: includeOcr ? row.ocr_text || '' : undefined,
    uploadedBy: row.uploaded_by_name || row.uploaded_by_login || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getDocumentRow(companyId, documentId) {
  return db
    .prepare(
      `SELECT d.*, u.login AS uploaded_by_login, u.full_name AS uploaded_by_name
       FROM company_documents d
       LEFT JOIN users u ON u.id = d.user_id
       WHERE d.company_id = ? AND d.id = ?`,
    )
    .get(companyId, documentId);
}

async function runDocumentOcr(document) {
  const { apiKey } = getDocumentOcrRuntimeSettings();
  if (!apiKey) {
    return { status: 'skipped', text: '', error: 'OCR API не настроен: сохраните OpenRouter API-ключ в OCR-поле админки или задайте OPENROUTER_OCR_API_KEY на сервере' };
  }
  const text = await extractDocumentTextWithProvider({
    apiKey,
    fileName: document.name,
    mimeType: document.mime_type || document.mimeType,
    base64: document.file_base64 || document.base64,
  });
  return { status: 'done', text: String(text || '').trim(), error: '' };
}

app.get('/api/documents', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    const rows = db
      .prepare(
        `SELECT d.id, d.name, d.mime_type, d.size_bytes, d.ocr_text, d.ocr_status, d.ocr_error, d.created_at, d.updated_at,
                u.login AS uploaded_by_login, u.full_name AS uploaded_by_name
         FROM company_documents d
         LEFT JOIN users u ON u.id = d.user_id
         WHERE d.company_id = ?
         ORDER BY d.created_at DESC, d.id DESC
         LIMIT 300`,
      )
      .all(req.user.companyId);
    res.json({ documents: rows.map((row) => serializeDocument(row, { includeOcr: false })) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось загрузить документы' });
  }
});

app.get('/api/documents/:id', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    const row = getDocumentRow(req.user.companyId, Number(req.params.id));
    if (!row) return res.status(404).json({ error: 'Документ не найден' });
    res.json({ document: serializeDocument(row) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось открыть документ' });
  }
});

app.get('/api/documents/:id/download', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    const row = getDocumentRow(req.user.companyId, Number(req.params.id));
    if (!row) return res.status(404).json({ error: 'Документ не найден' });
    const buffer = Buffer.from(row.file_base64, 'base64');
    res.setHeader('Content-Type', row.mime_type || 'application/octet-stream');
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(row.name)}"`);
    res.send(buffer);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось скачать документ' });
  }
});

app.post('/api/documents', authMiddleware, requirePermission('view_warehouse'), async (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    const payload = normalizeDocumentPayload(req.body);
    const result = db
      .prepare(
        `INSERT INTO company_documents (company_id, user_id, name, mime_type, size_bytes, file_base64, ocr_status)
         VALUES (?, ?, ?, ?, ?, ?, 'pending')`,
      )
      .run(req.user.companyId, req.user.sub, payload.name, payload.mimeType, payload.sizeBytes, payload.base64);
    const inserted = getDocumentRow(req.user.companyId, result.lastInsertRowid);

    try {
      const ocr = await runDocumentOcr(inserted);
      db.prepare(
        `UPDATE company_documents
         SET ocr_text = ?, ocr_status = ?, ocr_error = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND company_id = ?`,
      ).run(ocr.text, ocr.status, ocr.error, inserted.id, req.user.companyId);
    } catch (error) {
      db.prepare(
        `UPDATE company_documents
         SET ocr_status = 'error', ocr_error = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND company_id = ?`,
      ).run(error instanceof Error ? error.message : String(error), inserted.id, req.user.companyId);
    }

    const row = getDocumentRow(req.user.companyId, result.lastInsertRowid);
    res.status(201).json({ document: serializeDocument(row) });
  } catch (e) {
    console.error(e);
    res.status(e.statusCode || 500).json({ error: e instanceof Error ? e.message : 'Не удалось загрузить документ' });
  }
});

app.post('/api/documents/:id/ocr', authMiddleware, requirePermission('view_warehouse'), async (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    const row = getDocumentRow(req.user.companyId, Number(req.params.id));
    if (!row) return res.status(404).json({ error: 'Документ не найден' });
    db.prepare("UPDATE company_documents SET ocr_status = 'pending', ocr_error = '', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND company_id = ?").run(row.id, req.user.companyId);
    try {
      const ocr = await runDocumentOcr(row);
      db.prepare(
        `UPDATE company_documents
         SET ocr_text = ?, ocr_status = ?, ocr_error = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND company_id = ?`,
      ).run(ocr.text, ocr.status, ocr.error, row.id, req.user.companyId);
    } catch (error) {
      db.prepare(
        `UPDATE company_documents
         SET ocr_status = 'error', ocr_error = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND company_id = ?`,
      ).run(error instanceof Error ? error.message : String(error), row.id, req.user.companyId);
    }
    res.json({ document: serializeDocument(getDocumentRow(req.user.companyId, row.id)) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e instanceof Error ? e.message : 'Не удалось запустить OCR' });
  }
});

app.patch('/api/documents/:id', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    const row = getDocumentRow(req.user.companyId, Number(req.params.id));
    if (!row) return res.status(404).json({ error: 'Документ не найден' });
    const ocrText = String(req.body?.ocrText || '').slice(0, 200000);
    db.prepare(
      `UPDATE company_documents
       SET ocr_text = ?, ocr_status = 'done', ocr_error = '', updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND company_id = ?`,
    ).run(ocrText, row.id, req.user.companyId);
    res.json({ document: serializeDocument(getDocumentRow(req.user.companyId, row.id)) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось сохранить результат OCR' });
  }
});

app.delete('/api/documents/:id', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    const row = getDocumentRow(req.user.companyId, Number(req.params.id));
    if (!row) return res.status(404).json({ error: 'Документ не найден' });
    db.prepare('DELETE FROM company_documents WHERE id = ? AND company_id = ?').run(row.id, req.user.companyId);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось удалить документ' });
  }
});

function customerOrderResponse(action, status = 200, key = 'order') {
  return (req, res) => {
    try {
      if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
      ensureProductionReady();
      const order = action(req);
      if (!order) return res.status(404).json({ error: 'Клиентский заказ не найден' });
      res.status(status).json({ [key]: order });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось обработать клиентский заказ';
      res.status(message.includes('изменён другим') ? 409 : 400).json({ error: message });
    }
  };
}
app.get('/api/production/customer-orders', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady(); res.json({ orders: listCustomerOrders(db, req.user.companyId, req.query.sourceDocumentId === undefined ? null : Number(req.query.sourceDocumentId)) });
  } catch { res.status(500).json({ error: 'Не удалось загрузить клиентские заказы' }); }
});
app.get('/api/production/customer-orders/:id', authMiddleware, requirePermission('view_warehouse'), customerOrderResponse(req => getCustomerOrder(db, req.user.companyId, Number(req.params.id))));
app.post('/api/production/customer-orders', authMiddleware, requirePermission('edit_warehouse'), customerOrderResponse(req => createCustomerOrder(db, req.user.companyId, req.body || {}), 201));
app.put('/api/production/customer-orders/:id', authMiddleware, requirePermission('edit_warehouse'), customerOrderResponse(req => updateCustomerOrder(db, req.user.companyId, Number(req.params.id), req.body || {})));
app.post('/api/production/customer-orders/:id/confirm', authMiddleware, requirePermission('edit_warehouse'), customerOrderResponse(req => confirmCustomerOrder(db, req.user.companyId, Number(req.params.id), req.body?.version, getOperationActor(db, req.user))));
app.post('/api/production/customer-orders/:id/cancel', authMiddleware, requirePermission('edit_warehouse'), customerOrderResponse(req => cancelCustomerOrder(db, req.user.companyId, Number(req.params.id), req.body?.version)));
app.post('/api/production/customer-orders/:id/ocr-preview', authMiddleware, requirePermission('edit_warehouse'), customerOrderResponse(req => previewCustomerOrderLines(db, req.user.companyId, Number(req.params.id), req.body?.version), 200, 'preview'));

app.get('/api/production/stock-movements', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    ensureProductionReady();
    res.json({ movements: listProductionStockMovements(db, req.user.companyId, req.query.limit) });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Не удалось открыть журнал движений' });
  }
});

app.post('/api/production/orders/:id/issue-materials', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    ensureProductionReady();
    const order = issueProductionOrderMaterials(db, req.user.companyId, Number(req.params.id), req.body || {}, getOperationActor(db, req.user));
    if (!order) return res.status(404).json({ error: 'Заказ не найден' });
    res.json({ order });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Не удалось выдать материалы' });
  }
});

app.post('/api/production/orders/:id/return-materials', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    ensureProductionReady();
    const order = returnProductionOrderMaterials(db, req.user.companyId, Number(req.params.id), req.body || {}, getOperationActor(db, req.user));
    if (!order) return res.status(404).json({ error: 'Заказ не найден' });
    res.json({ order });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Не удалось вернуть материалы' });
  }
});

app.get('/api/production/purchase-orders', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    ensureProductionReady();
    res.json({ orders: listMaterialPurchaseOrders(db, req.user.companyId) });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Не удалось загрузить закупки' });
  }
});

app.post('/api/production/mrp-runs/:id/purchase-orders', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    ensureProductionReady();
    const order = createMaterialPurchaseOrderFromMrp(db, req.user.companyId, Number(req.params.id), req.body || {});
    if (!order) return res.status(404).json({ error: 'MRP не найден' });
    res.status(201).json({ order });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Не удалось создать закупку' });
  }
});

app.put('/api/production/purchase-orders/:id/status', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    ensureProductionReady();
    const order = updateMaterialPurchaseOrderStatus(db, req.user.companyId, Number(req.params.id), req.body?.status, getOperationActor(db, req.user));
    if (!order) return res.status(404).json({ error: 'Закупка не найдена' });
    res.json({ order });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Не удалось обновить закупку' });
  }
});

app.get('/api/production/demands/:id/receipts', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    if (!getProductionDemand(db, req.user.companyId, Number(req.params.id))) return res.status(404).json({ error: 'Потребность не найдена' });
    res.json({ receipts: listExpectedReceipts(db, req.user.companyId, Number(req.params.id)) });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : 'Не удалось загрузить поставки' });
  }
});

app.post('/api/production/demands/:id/receipts', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    res.status(201).json({ receipt: createExpectedReceipt(db, req.user.companyId, Number(req.params.id), req.body) });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : 'Не удалось добавить поставку' });
  }
});

app.patch('/api/production/receipts/:id/status', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    const receipt = updateExpectedReceiptStatus(db, req.user.companyId, Number(req.params.id), req.body.status, getOperationActor(db, req.user));
    if (!receipt) return res.status(404).json({ error: 'Поставка не найдена' });
    res.json({ receipt });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : 'Не удалось изменить поставку' });
  }
});

app.get('/api/production/capacity', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    res.json({ centers: listWorkCenters(db, req.user.companyId), exceptions: listCapacityExceptions(db, req.user.companyId) });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : 'Не удалось загрузить мощности' });
  }
});

app.put('/api/production/capacity/centers', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    res.json({ center: saveWorkCenter(db, req.user.companyId, req.body) });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : 'Не удалось сохранить рабочий центр' });
  }
});

app.put('/api/production/capacity/exceptions', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    res.json({ exception: saveCapacityException(db, req.user.companyId, req.body) });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : 'Не удалось сохранить исключение календаря' });
  }
});

app.delete('/api/production/capacity/exceptions/:id', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    if (!deleteCapacityException(db, req.user.companyId, Number(req.params.id))) return res.status(404).json({ error: 'Исключение не найдено' });
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : 'Не удалось удалить исключение' });
  }
});

app.get('/api/production/products', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    res.json({ products: listProductionProducts(db, req.user.companyId) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось загрузить производственные карточки' });
  }
});

app.get('/api/production/products/:id', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    const product = getProductionProduct(db, req.user.companyId, Number(req.params.id));
    if (!product) return res.status(404).json({ error: 'Производственная карточка не найдена' });
    res.json({ product });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось открыть производственную карточку' });
  }
});

app.post('/api/production/products', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    const product = createProductionProduct(db, req.user.companyId, req.body || {});
    res.status(201).json({ product });
  } catch (e) {
    console.error(e);
    res.status(400).json({ error: e instanceof Error ? e.message : 'Не удалось создать производственную карточку' });
  }
});

app.put('/api/production/products/:id', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    const product = updateProductionProduct(db, req.user.companyId, Number(req.params.id), req.body || {});
    if (!product) return res.status(404).json({ error: 'Производственная карточка не найдена' });
    res.json({ product });
  } catch (e) {
    console.error(e);
    res.status(400).json({ error: e instanceof Error ? e.message : 'Не удалось сохранить производственную карточку' });
  }
});

app.delete('/api/production/products/:id', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    const deleted = deleteProductionProduct(db, req.user.companyId, Number(req.params.id));
    if (!deleted) return res.status(404).json({ error: 'Производственная карточка не найдена' });
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось удалить производственную карточку' });
  }
});

app.get('/api/production/demands', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    res.json({
      demands: listProductionDemands(db, req.user.companyId, {
        sourceType: req.query.sourceType,
        sourceRef: req.query.sourceRef,
      }),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось загрузить производственные потребности' });
  }
});

app.get('/api/production/demands/:id', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    const demand = getProductionDemand(db, req.user.companyId, Number(req.params.id));
    if (!demand) return res.status(404).json({ error: 'Производственная потребность не найдена' });
    res.json({ demand });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось открыть производственную потребность' });
  }
});

app.get('/api/production/demands/:id/finished-reservation', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    ensureProductionReady();
    if (!getProductionDemand(db, req.user.companyId, Number(req.params.id))) return res.status(404).json({ error: 'Потребность не найдена' });
    res.json({ reservation: getFinishedReservation(db, req.user.companyId, Number(req.params.id)) });
  } catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : 'Не удалось загрузить резерв' }); }
});

app.put('/api/production/demands/:id/finished-reservation', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    ensureProductionReady();
    if (!getProductionDemand(db, req.user.companyId, Number(req.params.id))) return res.status(404).json({ error: 'Потребность не найдена' });
    const reservation = reserveDemandFinishedStock(db, req.user.companyId, Number(req.params.id), req.body?.quantity, getOperationActor(db, req.user));
    res.json({ reservation });
  } catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : 'Не удалось изменить резерв' }); }
});

app.get('/api/production/demands/:id/fulfillment-plan', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    const plan = planDemandFulfillment(db, req.user.companyId, Number(req.params.id));
    if (!plan) return res.status(404).json({ error: 'Производственная потребность не найдена' });
    res.json({ plan });
  } catch (e) {
    console.error(e);
    res.status(400).json({ error: e instanceof Error ? e.message : 'Не удалось рассчитать обеспечение потребности' });
  }
});

function supplyResponse(action) {
  return (req,res) => {
    try {
      if(!req.user.companyId) return res.status(400).json({error:'Компания не определена'});
      ensureProductionReady();
      const state=action(req);
      if(!state)return res.status(404).json({error:'Потребность не найдена'});
      res.json({state});
    }catch(error){
      const message=error instanceof Error?error.message:'Не удалось выполнить операцию обеспечения';
      res.status(/изменил|обновите|устарел/.test(message)?409:400).json({error:message});
    }
  };
}
app.get('/api/production/demands/:id/supply',authMiddleware,requirePermission('view_warehouse'),supplyResponse(req=>getSupplyState(db,req.user.companyId,Number(req.params.id))));
app.get('/api/production/orders/:id/output',authMiddleware,requirePermission('view_warehouse'),supplyResponse(req=>outputState(db,req.user.companyId,Number(req.params.id))));
app.get('/api/production/resources',authMiddleware,requirePermission('view_warehouse'),supplyResponse(req=>listResources(db,req.user.companyId)));
app.post('/api/production/resources',authMiddleware,requirePermission('edit_warehouse'),supplyResponse(req=>saveResource(db,req.user.companyId,req.body||{})));
app.post('/api/production/resources/exceptions',authMiddleware,requirePermission('edit_warehouse'),supplyResponse(req=>saveResourceException(db,req.user.companyId,req.body||{})));
app.post('/api/production/group-orders/preview',authMiddleware,requirePermission('view_warehouse'),supplyResponse(req=>previewGroup(db,req.user.companyId,req.body||{})));
app.post('/api/production/group-orders',authMiddleware,requirePermission('edit_warehouse'),supplyResponse(req=>createGroupOrder(db,req.user.companyId,req.body||{},getOperationActor(db,req.user))));
for(const[action,handler]of Object.entries({batch:postOutputBatch,close:closePartialOrder,correct:correctOutputBatch})){
 app.post(`/api/production/orders/:id/output/${action}`,authMiddleware,requirePermission('edit_warehouse'),supplyResponse(req=>handler(db,req.user.companyId,Number(req.params.id),req.body||{},getOperationActor(db,req.user))));
}
app.get('/api/production/demand-sources',authMiddleware,requirePermission('view_warehouse'),supplyResponse(req=>({sources:listDemandSources(db,req.user.companyId)})));
app.post('/api/production/demand-sources',authMiddleware,requirePermission('edit_warehouse'),supplyResponse(req=>createDemandSource(db,req.user.companyId,req.body||{},getOperationActor(db,req.user))));
app.get('/api/production/demand-sources/:id/preview',authMiddleware,requirePermission('view_warehouse'),supplyResponse(req=>previewDemandSource(db,req.user.companyId,Number(req.params.id))));
app.post('/api/production/demand-sources/:id/confirm',authMiddleware,requirePermission('edit_warehouse'),supplyResponse(req=>confirmDemandSource(db,req.user.companyId,Number(req.params.id),req.body||{},getOperationActor(db,req.user))));
app.post('/api/production/demand-sources/:id/cancel',authMiddleware,requirePermission('edit_warehouse'),supplyResponse(req=>cancelDemandSource(db,req.user.companyId,Number(req.params.id),req.body||{})));
for(const [action,handler] of Object.entries({allocation:saveSupplyAllocation,'purchase':createFinishedPurchase,'receive':receiveFinishedPurchase,'cancel-purchase':cancelFinishedPurchase,ship:shipDemand,'return':returnShipment})){
  app.post(`/api/production/demands/:id/supply/${action}`,authMiddleware,requirePermission('edit_warehouse'),
    supplyResponse(req=>handler(db,req.user.companyId,Number(req.params.id),req.body||{},getOperationActor(db,req.user))));
}

app.post('/api/production/demands/:id/fulfillment-decision', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    const plan = saveFulfillmentDecision(db, req.user.companyId, Number(req.params.id), req.body || {}, getOperationActor(db, req.user));
    if (!plan) return res.status(404).json({ error: 'Производственная потребность не найдена' });
    res.json({ plan });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Не удалось сохранить решение диспетчера';
    res.status(message.includes('изменились') ? 409 : 400).json({ error: message });
  }
});

app.post('/api/production/demands/:id/expand-components', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    const result = expandSemiFinishedDemands(db, req.user.companyId, Number(req.params.id));
    if (!result) return res.status(404).json({ error: 'Производственная потребность не найдена' });
    res.json(result);
  } catch (e) {
    console.error(e);
    res.status(400).json({ error: e instanceof Error ? e.message : 'Не удалось разузловать полуфабрикаты' });
  }
});

app.get('/api/production/demands/:id/mrp-runs', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    res.json({ runs: listMrpRuns(db, req.user.companyId, Number(req.params.id)) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось загрузить MRP-расчёты' });
  }
});

app.post('/api/production/demands/:id/mrp-runs', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    const run = createMrpRunForDemand(db, req.user.companyId, Number(req.params.id));
    if (!run) return res.status(404).json({ error: 'Производственная потребность не найдена' });
    res.status(201).json({ run });
  } catch (e) {
    console.error(e);
    res.status(400).json({ error: e instanceof Error ? e.message : 'Не удалось сформировать MRP' });
  }
});

app.get('/api/production/demands/:id/crp-runs', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    res.json({ runs: listCrpRuns(db, req.user.companyId, Number(req.params.id)) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось загрузить CRP-расчёты' });
  }
});

app.post('/api/production/demands/:id/crp-runs', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    const run = createCrpRunForDemand(db, req.user.companyId, Number(req.params.id), req.body || {});
    if (!run) return res.status(404).json({ error: 'Производственная потребность не найдена' });
    res.status(201).json({ run });
  } catch (e) {
    console.error(e);
    res.status(400).json({ error: e instanceof Error ? e.message : 'Не удалось сформировать CRP' });
  }
});

app.get('/api/production/demands/:id/production-orders', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    res.json({ orders: listProductionOrders(db, req.user.companyId, Number(req.params.id)) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось загрузить производственные заказы' });
  }
});

app.post('/api/production/demands/:id/production-orders', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    const order = createProductionOrderFromDemand(db, req.user.companyId, Number(req.params.id), getOperationActor(db, req.user));
    if (!order) return res.status(404).json({ error: 'Производственная потребность не найдена' });
    res.status(201).json({ order });
  } catch (e) {
    console.error(e);
    res.status(400).json({ error: e instanceof Error ? e.message : 'Не удалось создать производственный заказ' });
  }
});

app.get('/api/production/orders', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    res.json({ orders: listProductionOrders(db, req.user.companyId) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось загрузить производственные заказы' });
  }
});

app.put('/api/production/orders/:orderId/operations/:operationId/status', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    const operation = updateOrderOperation(db, req.user.companyId, Number(req.params.orderId), Number(req.params.operationId), req.body || {}, getOperationActor(db, req.user));
    if (!operation) return res.status(404).json({ error: 'Заказ или операция не найдены' });
    res.json({ order: getProductionOrder(db, req.user.companyId, Number(req.params.orderId)) });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : 'Не удалось изменить операцию' });
  }
});

app.put('/api/production/orders/:id/status', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    const order = updateProductionOrderStatus(db, req.user.companyId, Number(req.params.id), req.body?.status, getOperationActor(db, req.user));
    if (!order) return res.status(404).json({ error: 'Производственный заказ не найден' });
    res.json({ order });
  } catch (e) {
    console.error(e);
    res.status(400).json({ error: e instanceof Error ? e.message : 'Не удалось обновить производственный заказ' });
  }
});

app.post('/api/production/demands', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    const demand = createProductionDemand(db, req.user.companyId, req.body || {});
    res.status(201).json({ demand });
  } catch (e) {
    console.error(e);
    res.status(400).json({ error: e instanceof Error ? e.message : 'Не удалось создать производственную потребность' });
  }
});

app.put('/api/production/demands/:id', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    const demand = updateProductionDemand(db, req.user.companyId, Number(req.params.id), req.body || {});
    if (!demand) return res.status(404).json({ error: 'Производственная потребность не найдена' });
    res.json({ demand });
  } catch (e) {
    console.error(e);
    res.status(400).json({ error: e instanceof Error ? e.message : 'Не удалось сохранить производственную потребность' });
  }
});

app.delete('/api/production/demands/:id', authMiddleware, requirePermission('edit_warehouse'), (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    ensureProductionReady();
    const deleted = deleteProductionDemand(db, req.user.companyId, Number(req.params.id));
    if (!deleted) return res.status(404).json({ error: 'Производственная потребность не найдена' });
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(400).json({ error: e instanceof Error ? e.message : 'Не удалось удалить производственную потребность' });
  }
});

app.get('/api/warehouse/items/search', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    const q = req.query.q;
    // We might want to filter search by companyId too
    const results=searchItems(db,q,req.user.companyId);
    if(String(q||'').trim())product.record(req.user,'search_used',{has_result:results.length>0});
    res.json({results});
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
    writeAuditEvent(auditDb, {
      companyId,
      userId,
      userLogin,
      source: 'warehouse_client_event',
      actionType,
      entityType: targetType,
      entityId: targetId || '',
      entityName: targetName || '',
      oneCId: parseActionDetails(details)?.oneCId || '',
      details: parseActionDetails(details),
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

    const rows = getAuditEvents(auditDb, companyId, { limit: userId ? 2000 : limit });
    const actions = rows
      .filter((row) => !userId || Number(row.user_id) === userId)
      .slice(0, limit)
      .map((row) => ({
        id: row.id,
        company_id: row.company_id,
        user_id: row.user_id,
        user_login: row.user_login || 'system',
        action_type: row.action_type,
        target_type: row.entity_type,
        target_id: row.entity_id,
        target_name: row.entity_name,
        details: row.details_json || '',
        source: row.source,
        onec_id: row.onec_id,
        quantity_delta: row.quantity_delta,
        status: row.status,
        created_at: row.created_at,
      }));
    res.json({ actions });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка получения истории' });
  }
});

app.get('/api/director/audit-events', authMiddleware, employeeManagerOnly, (req, res) => {
  try {
    const companyId = req.user.companyId;
    if (!companyId) return res.status(400).json({ error: 'Компания не определена' });
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 300, 1), 2000);
    const events = getAuditEvents(auditDb, companyId, {
      limit,
      oneCId: String(req.query.oneCId || '').trim(),
      entityId: String(req.query.entityId || '').trim(),
      source: String(req.query.source || '').trim(),
    }).map((row) => ({
      id: row.id,
      eventId: row.event_id,
      companyId: row.company_id,
      userId: row.user_id,
      userLogin: row.user_login || 'system',
      source: row.source,
      actionType: row.action_type,
      entityType: row.entity_type,
      entityId: row.entity_id,
      entityName: row.entity_name,
      oneCId: row.onec_id,
      quantityDelta: row.quantity_delta,
      status: row.status,
      requestId: row.request_id,
      before: row.before_json ? parseActionDetails(row.before_json) : null,
      after: row.after_json ? parseActionDetails(row.after_json) : null,
      details: row.details_json ? parseActionDetails(row.details_json) : null,
      createdAt: row.created_at,
    }));
    res.json({ events });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка получения журнала аудита' });
  }
});

// История одной палеты доступна пользователям, которые видят склад.
// Возвращаем только безопасный минимум полей по конкретному объекту компании.
app.get('/api/warehouse/pallet-history/:palletId', authMiddleware, requirePermission('view_warehouse'), (req, res) => {
  try {
    const companyId = req.user.companyId;
    if (!companyId) return res.status(400).json({ error: 'Компания не определена' });
    const palletId = String(req.params.palletId || '').trim();
    if (!palletId || palletId.length > 300) return res.status(400).json({ error: 'Некорректный идентификатор палеты' });
    const events = getAuditEvents(auditDb, companyId, { limit: 200, entityId: palletId })
      .filter((row) => row.entity_type === 'pallet')
      .map((row) => ({
        id: row.id,
        actionType: row.action_type,
        userLogin: row.user_login || 'system',
        entityName: row.entity_name,
        status: row.status,
        createdAt: row.created_at,
      }));
    res.json({ events });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка получения истории палеты' });
  }
});

function movementFilters(query) {
  const type = ['receipt', 'shipment', 'transfer'].includes(String(query.type || '')) ? String(query.type) : '';
  const from = /^\d{4}-\d{2}-\d{2}$/.test(String(query.from || '')) ? `${query.from}T00:00:00.000Z` : '';
  const toDate = /^\d{4}-\d{2}-\d{2}$/.test(String(query.to || '')) ? new Date(`${query.to}T00:00:00.000Z`) : null;
  if (toDate) toDate.setUTCDate(toDate.getUTCDate() + 1);
  return { type, search: String(query.search || '').trim(), from, to: toDate?.toISOString() || '' };
}

function serializeMovement(row) {
  return {
    id: row.id, eventId: row.event_id, userId: row.user_id, userLogin: row.user_login || 'system',
    type: row.movement_type, itemId: row.item_id, itemName: row.item_name, oneCId: row.onec_id,
    quantity: row.quantity, fromLocation: row.from_location, toLocation: row.to_location,
    from: row.from_json ? parseActionDetails(row.from_json) : null,
    to: row.to_json ? parseActionDetails(row.to_json) : null,
    requestId: row.request_id, createdAt: row.created_at,
  };
}

app.get('/api/director/warehouse-movements', authMiddleware, employeeManagerOnly, (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    const rows = getWarehouseMovements(auditDb, req.user.companyId, {
      ...movementFilters(req.query),
      limit: Math.min(Math.max(Number(req.query.limit) || 1000, 1), 10000),
    });
    res.json({ movements: rows.map(serializeMovement) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка получения движений склада' });
  }
});

function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

app.get('/api/director/warehouse-movements.csv', authMiddleware, employeeManagerOnly, (req, res) => {
  try {
    if (!req.user.companyId) return res.status(400).json({ error: 'Компания не определена' });
    const rows = getWarehouseMovements(auditDb, req.user.companyId, { ...movementFilters(req.query), limit: 10000 });
    const typeLabels = { receipt: 'Приход', shipment: 'Расход', transfer: 'Перемещение' };
    const header = ['Дата и время', 'Операция', 'Товар', 'ID товара на складе', 'ID товара в 1С', 'Количество, шт.', 'Откуда', 'Куда', 'Сотрудник'];
    const lines = [header, ...rows.map((row) => [
      row.created_at, typeLabels[row.movement_type] || row.movement_type, row.item_name, row.item_id,
      row.onec_id, row.quantity, row.from_location, row.to_location, row.user_login || 'system',
    ])].map((cells) => cells.map(csvCell).join(';'));
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="warehouse-movements-${stamp}.csv"`);
    res.send(`\uFEFF${lines.join('\r\n')}`);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка выгрузки движений склада' });
  }
});

function getMonthRange(monthInput) {
  const now = new Date();
  const raw = typeof monthInput === 'string' ? monthInput.trim() : '';
  const match = raw.match(/^(\d{4})-(\d{2})$/);
  const year = match ? Number(match[1]) : now.getFullYear();
  const month = match ? Number(match[2]) - 1 : now.getMonth();
  const start = new Date(Date.UTC(year, month, 1, 0, 0, 0));
  const end = new Date(Date.UTC(year, month + 1, 1, 0, 0, 0));
  const toSqlDateTime = (date) => date.toISOString().slice(0, 19).replace('T', ' ');
  return {
    month: `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}`,
    startIso: start.toISOString(),
    endIso: end.toISOString(),
    startSql: toSqlDateTime(start),
    endSql: toSqlDateTime(end),
  };
}

function summarizeEmployeeActions(actions) {
  const byAction = {};
  const byTarget = {};
  const activeDays = new Set();
  for (const action of actions) {
    byAction[action.action_type] = (byAction[action.action_type] || 0) + 1;
    byTarget[action.target_type] = (byTarget[action.target_type] || 0) + 1;
    if (action.created_at) activeDays.add(String(action.created_at).slice(0, 10));
  }
  return {
    totalActions: actions.length,
    activeDays: activeDays.size,
    byAction,
    byTarget,
    recent: actions.slice(0, 12).map((a) => ({
      at: a.created_at,
      action: a.action_type,
      target: a.target_type,
      name: a.target_name || a.target_id || '',
      details: a.details || '',
    })),
  };
}

function buildFallbackEmployeeScore(summary) {
  const activityScore = Math.min(45, summary.totalActions * 3);
  const regularityScore = Math.min(25, summary.activeDays * 4);
  const varietyScore = Math.min(20, Object.keys(summary.byTarget).length * 5 + Object.keys(summary.byAction).length * 3);
  const baseScore = summary.totalActions > 0 ? 10 : 0;
  return Math.max(0, Math.min(100, Math.round(baseScore + activityScore + regularityScore + varietyScore)));
}

async function buildEmployeeAiReport({ apiKey, model, employee, summary, month }) {
  const fallbackScore = buildFallbackEmployeeScore(summary);
  if (!apiKey) {
    return {
      score: fallbackScore,
      report: summary.totalActions
        ? `Расчетная оценка за ${month}: ${fallbackScore}/100. Действий: ${summary.totalActions}, активных дней: ${summary.activeDays}. Подключите LLM-провайдера, чтобы получить подробный управленческий отчет.`
        : `Расчетная оценка за ${month}: 0/100. За месяц не найдено действий сотрудника.`,
      source: 'fallback',
    };
  }

  const prompt = [
    `Оцени работу сотрудника склада за месяц по 100-балльной шкале.`,
    `Сотрудник: ${employee.login}`,
    `Месяц: ${month}`,
    `Метрики: ${JSON.stringify(summary)}`,
    `Верни строго JSON без Markdown: {"score": число 0-100, "report": "короткий отчет на русском 3-5 предложений", "strengths": ["..."], "risks": ["..."]}.`,
  ].join('\n');

  const out = await openaiChat({
    apiKey,
    model,
    messages: [{ role: 'user', content: prompt }],
    warehouseContext: {},
  });
  const text = String(out.text || '').trim();
  const jsonText = text.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```$/i, '').trim();
  try {
    const parsed = JSON.parse(jsonText);
    const score = Math.max(0, Math.min(100, Math.round(Number(parsed.score) || fallbackScore)));
    const report = String(parsed.report || '').trim() || `Оценка сотрудника: ${score}/100.`;
    return {
      score,
      report,
      strengths: Array.isArray(parsed.strengths) ? parsed.strengths.map(String).slice(0, 5) : [],
      risks: Array.isArray(parsed.risks) ? parsed.risks.map(String).slice(0, 5) : [],
      source: 'llm',
    };
  } catch {
    return {
      score: fallbackScore,
      report: text || `Расчетная оценка за ${month}: ${fallbackScore}/100.`,
      source: 'llm-text',
    };
  }
}

function buildDirectorWarehouseRisks(state, reconciliation) {
  const items = Array.isArray(state?.items) ? state.items : [];
  const pallets = Array.isArray(state?.pallets) ? state.pallets : [];
  const boxes = Array.isArray(state?.boxes) ? state.boxes : [];
  const discrepancies = reconciliation.inventoryReconciliation?.filter(
    (row) => row.comparisonStatus === 'compared' && row.difference !== 0,
  ) || [];
  return [
    {
      id: 'onec_discrepancies',
      severity: discrepancies.length > 0 ? 'critical' : 'ok',
      title: 'Расхождения с 1С',
      count: discrepancies.length,
      description: discrepancies.length > 0 ? 'Учётный и фактический остатки не совпадают' : 'Проверенные остатки совпадают',
    },
    {
      id: 'missing_onec',
      severity: items.some((item) => !String(item.oneCId || '').trim()) ? 'warning' : 'ok',
      title: 'Нет связи с 1С',
      count: items.filter((item) => !String(item.oneCId || '').trim()).length,
      description: 'Товары без заполненного oneCId нельзя автоматически сверить',
    },
    {
      id: 'missing_weight',
      severity: items.some((item) => Number(item.weightKg || 0) <= 0) ? 'warning' : 'ok',
      title: 'Не указан вес',
      count: items.filter((item) => Number(item.weightKg || 0) <= 0).length,
      description: 'Без веса невозможно точно контролировать нагрузку полок',
    },
    {
      id: 'damaged',
      severity: pallets.some((item) => item.condition === 'damaged') || boxes.some((item) => item.condition === 'damaged') ? 'critical' : 'ok',
      title: 'Повреждённые объекты',
      count: pallets.filter((item) => item.condition === 'damaged').length + boxes.filter((item) => item.condition === 'damaged').length,
      description: 'Повреждённые палеты и коробки требуют проверки',
    },
    {
      id: 'unplaced',
      severity: items.some((item) => !item.palletId && !item.boxId && !item.shelfId && !Array.isArray(item.groundPosition)) ? 'warning' : 'ok',
      title: 'Не размещено',
      count: items.filter((item) => !item.palletId && !item.boxId && !item.shelfId && !Array.isArray(item.groundPosition)).length,
      description: 'Товары без определённого физического местоположения',
    },
  ];
}

app.get('/api/director/warehouse-dashboard', authMiddleware, employeeManagerOnly, async (req, res) => {
  try {
    const companyId = req.user.companyId;
    if (!companyId) return res.status(400).json({ error: 'Компания не определена' });
    const state = getWarehouseState(db, companyId) || { shelves: [], pallets: [], boxes: [], items: [] };
    const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId);
    if (!company) return res.status(404).json({ error: 'Компания не найдена' });
    const auditRows = getAuditEvents(auditDb, companyId, { limit: 500 });
    const reconciliation = await buildInventoryReconciliation(company, state, auditRows, {
      companyId,
      userId: req.user.sub,
      userLogin: req.user.login,
      requestId: randomUUID(),
      details: { origin: 'director_dashboard' },
    });
    const quantity = state.items.reduce((sum, item) => sum + Math.max(0, Number(item.quantity ?? 1) || 0), 0);
    const compared = reconciliation.inventoryReconciliation.filter((row) => row.comparisonStatus === 'compared');
    const discrepancies = compared
      .filter((row) => row.difference !== 0)
      .sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference));
    const linkedCards = state.items.filter((item) => String(item.oneCId || '').trim());
    const linkedPositions = new Set(linkedCards.map((item) => normalizeInventoryKey(item.oneCId))).size;
    const deficitUnits = discrepancies.reduce((sum, row) => sum + Math.max(0, -Number(row.difference || 0)), 0);
    const surplusUnits = discrepancies.reduce((sum, row) => sum + Math.max(0, Number(row.difference || 0)), 0);
    const recentEvents = getAuditEvents(auditDb, companyId, { limit: 16 }).map((row) => ({
      id: row.event_id,
      source: row.source,
      actionType: row.action_type,
      entityType: row.entity_type,
      entityId: row.entity_id,
      entityName: row.entity_name,
      oneCId: row.onec_id,
      quantityDelta: row.quantity_delta,
      status: row.status,
      userLogin: row.user_login || 'system',
      createdAt: row.created_at,
    }));
    res.json({
      generatedAt: new Date().toISOString(),
      summary: {
        quantity,
        itemCards: state.items.length,
        shelves: state.shelves.length,
        pallets: state.pallets.length,
        boxes: state.boxes.length,
        linkedToOneC: linkedPositions,
        linkedCardsToOneC: linkedCards.length,
        actionsToday: auditRows.filter((row) => String(row.created_at).slice(0, 10) === new Date().toISOString().slice(0, 10)).length,
      },
      oneC: {
        ...reconciliation.oneCIntegration,
        matched: compared.filter((row) => row.difference === 0).length,
        discrepancies: discrepancies.length,
        deficit: discrepancies.filter((row) => row.difference < 0).length,
        surplus: discrepancies.filter((row) => row.difference > 0).length,
        deficitUnits,
        surplusUnits,
      },
      discrepancies: discrepancies.slice(0, 30),
      risks: buildDirectorWarehouseRisks(state, reconciliation),
      recentEvents,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось собрать дашборд склада' });
  }
});

app.get('/api/director/employee-dashboard', authMiddleware, employeeManagerOnly, async (req, res) => {
  try {
    const companyId = req.user.companyId;
    if (!companyId) return res.status(400).json({ error: 'Компания не определена' });

    const range = getMonthRange(req.query.month);
    let users = db
      .prepare(
        `SELECT id, login, full_name, photo_url, work_time_from, work_time_to, work_days, role, permissions, password_plain, warehouse_role
         FROM users
         WHERE company_id = ? AND role = 'employee'
         ORDER BY login ASC`,
      )
      .all(companyId);

    const currentUser = db
      .prepare(
        `SELECT id, login, full_name, photo_url, work_time_from, work_time_to, work_days, role, permissions, password_plain, warehouse_role
         FROM users
         WHERE id = ? AND company_id = ? AND role IN ('director', 'employee')`,
      )
      .get(req.user.sub, companyId);
    if (currentUser && !users.some((user) => Number(user.id) === Number(currentUser.id))) {
      users = [currentUser, ...users];
    }

    const actionsByUser = getAuditEvents(auditDb, companyId, { limit: 2000 })
      .filter((action) => {
        const timestamp = Date.parse(action.created_at);
        return Number.isFinite(timestamp) && timestamp >= Date.parse(range.startIso) && timestamp < Date.parse(range.endIso);
      })
      .map((action) => ({
        ...action,
        target_type: action.entity_type,
        target_id: action.entity_id,
        target_name: action.entity_name,
        details: action.details_json || '',
      }))
      .reduce((map, action) => {
        const key = Number(action.user_id);
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(action);
        return map;
      }, new Map());

    const shouldAssess = req.query.assess === '1';
    const apiKey = shouldAssess ? getOpenAiApiKey() : '';
    const model = getDefaultChatModel();
    const employees = [];
    for (const user of users) {
      const actions = actionsByUser.get(Number(user.id)) || [];
      const summary = summarizeEmployeeActions(actions);
      const assessment = shouldAssess
        ? await buildEmployeeAiReport({ apiKey, model, employee: user, summary, month: range.month })
        : { score: buildFallbackEmployeeScore(summary), report: '', source: 'metrics' };
      employees.push({
        id: user.id,
        login: user.login,
        fullName: user.full_name || '',
        displayName: userDisplayName(user),
        photoUrl: user.photo_url || '',
        workTimeFrom: user.work_time_from || '',
        workTimeTo: user.work_time_to || '',
        workDays: parsePermissions(user.work_days),
        role: user.role,
        warehouseRole: normalizeWarehouseRole(user.warehouse_role, defaultWarehouseRole(user.role)),
        password: user.password_plain || '',
        permissions: parsePermissions(user.permissions),
        metrics: summary,
        assessment,
      });
    }

    res.json({ month: range.month, employees });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось собрать дашборд сотрудников' });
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
    const beforeState = getWarehouseState(db, req.user.companyId);
    const data = applyMobileItemAction(db, req.user.companyId, req.params.code, actionType, req.user.login, req.body || {});
    if (!data) return res.status(404).json({ error: 'Объект не найден в вашем складе' });
    product.recordSnapshot(req.user,beforeState,getWarehouseState(db,req.user.companyId),'manual','mobile');
    const movementRequestId = randomUUID();
    writeWarehouseMovements(auditDb, beforeState, getWarehouseState(db, req.user.companyId), {
      companyId: req.user.companyId,
      userId: req.user.sub,
      userLogin: req.user.login,
      requestId: movementRequestId,
    });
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
        oneCId: data.item?.oneCId || '',
        quantity: Number(data.item?.quantity ?? 0),
        groundX: req.body?.groundX ?? null,
        groundZ: req.body?.groundZ ?? null,
        note: req.body?.note ? String(req.body.note).slice(0, 300) : '',
      }),
    });
    writeAuditEvent(auditDb, {
      companyId: req.user.companyId,
      userId: req.user.sub,
      userLogin: req.user.login,
      source: 'warehouse_mobile',
      actionType,
      entityType: 'item',
      entityId: data.item?.id || req.params.code,
      entityName: data.item?.name || req.params.code,
      oneCId: data.item?.oneCId || '',
      requestId: movementRequestId,
      quantityDelta: actionType === 'add_one' ? 1 : actionType === 'remove_one' ? -1 : null,
      after: data.item || null,
      details: {
        qrCode: req.params.code,
        groundX: req.body?.groundX ?? null,
        groundZ: req.body?.groundZ ?? null,
        note: req.body?.note ? String(req.body.note).slice(0, 300) : '',
      },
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
    const beforeItem = db.prepare(`
      SELECT id, company_id, name, onec_id, quantity
      FROM items
      WHERE id = ?
      ORDER BY company_id ASC
      LIMIT 1
    `).get(req.params.id);
    if(beforeItem?.company_id && product.status(beforeItem.company_id).readonly) {
      product.record({id:0,companyId:beforeItem.company_id},'readonly_blocked_action',{action:'public_item_action'},null,'mobile');
      return res.status(403).json({code:'TRIAL_EXPIRED',error:'Пробный период закончился. Данные сохранены, выберите тариф, чтобы продолжить'});
    }
    const beforeState = beforeItem?.company_id ? getWarehouseState(db, beforeItem.company_id) : null;
    logPublicAction(db, req.params.id, actionType, userName, delta || 0, beforeItem?.company_id);
    const afterItem = beforeItem
      ? db.prepare(`
          SELECT id, company_id, name, onec_id, quantity
          FROM items
          WHERE company_id = ? AND id = ?
        `).get(beforeItem.company_id, req.params.id)
      : null;
    const movementRequestId = randomUUID();
    if (beforeState && beforeItem?.company_id) {
      writeWarehouseMovements(auditDb, beforeState, getWarehouseState(db, beforeItem.company_id), {
        companyId: beforeItem.company_id,
        userLogin: String(userName).slice(0, 200),
        requestId: movementRequestId,
      });
    }
    writeAuditEvent(auditDb, {
      companyId: beforeItem?.company_id,
      userLogin: String(userName).slice(0, 200),
      source: 'warehouse_public_qr',
      actionType: String(actionType || 'unknown'),
      entityType: 'item',
      entityId: req.params.id,
      entityName: beforeItem?.name || afterItem?.name || '',
      oneCId: beforeItem?.onec_id || afterItem?.onec_id || '',
      requestId: movementRequestId,
      quantityDelta: actionType === 'update_qty' ? Number(delta || 0) : actionType === 'remove' ? -Number(beforeItem?.quantity || 0) : null,
      before: beforeItem || null,
      after: afterItem || null,
      details: { publicQr: true },
    });
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(e?.code==='PRODUCTION_STOCK_CONFLICT'?409:500).json({ error:e?.code==='PRODUCTION_STOCK_CONFLICT'?e.message:'Ошибка выполнения действия',code:e?.code });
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
    .map((row) => {
      let attachments = [];
      try {
        const parsed = JSON.parse(row.attachments_json || '[]');
        attachments = Array.isArray(parsed) ? parsed : [];
      } catch {
        attachments = [];
      }
      return {
        id: row.id,
        role: row.role,
        content: row.content || '',
        attachments,
        createdAt: row.created_at,
      };
    });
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
    const { apiKey, model } = getSharedAiRuntimeSettings();
    if (!apiKey) return res.status(500).json({ error: 'Нет ключа LLM-провайдера' });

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

    // Для расследования расхождений берём более глубокую историю и сверяем факт с 1С.
    const employeeActions = companyId ? getAuditEvents(auditDb, companyId, { limit: 500 }) : [];
    const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId);
    const reconciliation = company
      ? await buildInventoryReconciliation(company, state || { items: [] }, employeeActions, {
          companyId,
          userId: req.user.sub,
          userLogin: req.user.login,
          requestId: randomUUID(),
          details: { origin: 'ai_chat_reconciliation' },
        })
      : {
          oneCIntegration: { status: 'misconfigured', message: 'Компания не найдена' },
          inventoryReconciliation: [],
        };
    const oneCExtension = company ? await readPairedOneCData(companyId, state) : null;
    const extensionCatalog = oneCExtension?.catalog;
    const extensionProducts = Array.isArray(extensionCatalog?.products) ? extensionCatalog.products : [];
    const extensionBalances = Array.isArray(oneCExtension?.balances) ? oneCExtension.balances : [];
    const balancesAvailable =
      Boolean(oneCExtension?.stockAvailable) || extensionBalances.length > 0;
    // Если каталог уже пришёл из расширения — не оставляем status disabled/paired-no-stock,
    // иначе модель повторяет старый отказ «интеграция отключена».
    let oneCIntegration = reconciliation.oneCIntegration || {};
    if (extensionProducts.length > 0) {
      oneCIntegration = {
        status: 'ok',
        source: 'extension',
        productCount: Number(extensionCatalog?.total ?? extensionProducts.length) || extensionProducts.length,
        balancesAvailable,
        message: balancesAvailable
          ? 'Каталог и остатки 1С получены из расширения. На вопросы о количестве отвечай по oneCExtension.balances.'
          : 'Каталог 1С получен из расширения. Остатки в этой выгрузке не пришли — скажи об этом прямо, не выдумывай числа.',
      };
    }

    // Детерминированные ответы по расширению 1С: без галлюцинаций LLM.
    if (extensionProducts.length > 0 && isOneCImportIntent(userText)) {
      const total = Number(extensionCatalog?.total ?? extensionProducts.length) || extensionProducts.length;
      const lines = formatExtensionCatalogLines(extensionProducts);
      const reply = [
        'Понял: нужно завести товары из 1С на склад Open Factory.',
        `Сейчас из расширения доступно ${total} позиций каталога:`,
        ...lines,
        total > extensionProducts.length ? `Показаны ${extensionProducts.length} из ${total}.` : '',
        'Автоматом «перекинуть всё на карту склада» чат пока не делает: расширение передаёт справочник, а размещение на стеллажах/палетах делается в интерфейсе склада.',
        'Как сделать сейчас:',
        '1. Откройте склад и добавьте товар на нужную палету/пол/коробку.',
        '2. В карточке товара укажите ID из 1С (GUID) или название из каталога выше.',
        '3. Либо меню склада → «Номенклатура 1С» / «Импорт товаров».',
        'Если нужно массовое создание всех позиций каталога на складе одной кнопкой — это отдельная доработка, могу сделать следующей задачей.',
      ]
        .filter(Boolean)
        .join('\n');
      saveAiChatMessage({
        companyId,
        userId: req.user.sub,
        role: 'assistant',
        content: reply,
      });
      return res.json({ reply, messages: getAiChatHistory(companyId) });
    }

    if (extensionProducts.length > 0 && isOneCCatalogCountQuestion(userText)) {
      const total = Number(extensionCatalog?.total ?? extensionProducts.length) || extensionProducts.length;
      const stale = Boolean(oneCExtension?.source?.stale);
      const lines = formatExtensionCatalogLines(extensionProducts);
      const reply = [
        stale
          ? `По последней выгрузке расширения в каталоге 1С ${total} товар(ов):`
          : `В каталоге 1С из расширения ${total} товар(ов):`,
        ...lines,
        total > extensionProducts.length ? `Показаны ${extensionProducts.length} из ${total}.` : '',
        balancesAvailable
          ? 'Это число позиций справочника. Чтобы узнать остаток конкретной позиции, спросите например: «сколько болтов в 1С?».'
          : 'Это число позиций справочника. Учётные остатки в этой выгрузке не пришли — их можно обновить из формы расширения в 1С.',
      ]
        .filter(Boolean)
        .join('\n');
      saveAiChatMessage({
        companyId,
        userId: req.user.sub,
        role: 'assistant',
        content: reply,
      });
      return res.json({ reply, messages: getAiChatHistory(companyId) });
    }

    {
      const catalogMatch = matchExtensionCatalogProducts(userText, extensionProducts);
      const stockAboutExtension =
        extensionProducts.length > 0
        && isOneCStockQuestion(userText)
        && (mentionsOneC(userText) || catalogMatch.products.length > 0);
      if (stockAboutExtension) {
        const matchedBalances = extensionBalances.filter((row) => {
          const hay = `${row.name || ''} ${row.id || ''}`.toLocaleLowerCase('ru-RU');
          return !catalogMatch.query
            || catalogMatch.query.split(' ').every((token) => token.length < 2 || hay.includes(token));
        });
        const stale = Boolean(oneCExtension?.source?.stale);
        let reply;
        if (!balancesAvailable) {
          const focus = catalogMatch.products.length
            ? formatExtensionCatalogLines(catalogMatch.products)
            : formatExtensionCatalogLines(extensionProducts).slice(0, 10);
          reply = [
            catalogMatch.products.length === 1
              ? `${catalogMatch.products[0].name} есть в каталоге 1С, но количество в этой выгрузке не пришло.`
              : 'В каталоге 1С позиции вижу, но количества в этой выгрузке расширения не пришли.',
            'Расширение умеет передавать остатки: в его настройках укажите регистр/склад остатков и снова передайте каталог.',
            stale ? 'Текущая выгрузка старше часа — откройте форму в 1С и снова нажмите передачу каталога.' : 'В форме расширения: Настройки → источник остатков → Передать каталог.',
            ...focus,
          ]
            .filter(Boolean)
            .join('\n');
        } else if (matchedBalances.length === 0) {
          reply = catalogMatch.query
            ? `По запросу «${catalogMatch.query}» в остатках 1С из расширения позиций не нашёл.`
            : 'В выгрузке расширения остатки есть, но подходящих позиций не нашёл.';
        } else {
          const lines = formatExtensionBalanceLines(matchedBalances.slice(0, 20));
          reply = [
            stale ? 'По последней выгрузке расширения 1С:' : 'По данным расширения 1С:',
            ...lines,
            matchedBalances.length > 20 ? `Показаны 20 из ${matchedBalances.length}.` : '',
          ]
            .filter(Boolean)
            .join('\n');
        }
        saveAiChatMessage({
          companyId,
          userId: req.user.sub,
          role: 'assistant',
          content: reply,
        });
        return res.json({ reply, messages: getAiChatHistory(companyId) });
      }
    }

    if (extensionProducts.length > 0 && isOneCCatalogQuestion(userText)) {
      const total = Number(extensionCatalog?.total ?? extensionProducts.length) || extensionProducts.length;
      const stale = Boolean(oneCExtension?.source?.stale);
      const lines = formatExtensionCatalogLines(extensionProducts);
      const reply = [
        stale
          ? `По последней выгрузке расширения 1С в каталоге ${total} товар(ов):`
          : `В каталоге 1С из расширения ${total} товар(ов):`,
        ...lines,
        total > extensionProducts.length ? `Показаны ${extensionProducts.length} из ${total}.` : '',
        balancesAvailable
          ? 'Остатки тоже есть в выгрузке — спросите, например: «сколько болтов в 1С?».'
          : 'Это справочник из 1С. Чтобы разместить их на складе, напишите «перенести товары из 1С на склад» — подскажу шаги.',
      ]
        .filter(Boolean)
        .join('\n');
      saveAiChatMessage({
        companyId,
        userId: req.user.sub,
        role: 'assistant',
        content: reply,
      });
      return res.json({ reply, messages: getAiChatHistory(companyId) });
    }

    const enhancedCtx = {
      ...ctx,
      inventoryReconciliation: reconciliation.inventoryReconciliation || [],
      oneCIntegration,
      oneCExtension,
      employeeActions: employeeActions.slice(0, 100).map((a) => ({
        user: a.user_login,
        source: a.source,
        action: a.action_type,
        target: a.target_type || a.entity_type,
        targetId: a.target_id || a.entity_id,
        name: a.target_name || a.entity_name,
        oneCId: a.onec_id || '',
        quantityDelta: a.quantity_delta ?? null,
        status: a.status,
        time: a.created_at,
        details: parseActionDetails(a.details || a.details_json),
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
    const { apiKey, model } = getSharedAiRuntimeSettings();
    if (!apiKey) return res.status(500).json({ error: 'Нет ключа LLM-провайдера' });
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
const staticIndex = join(staticDistDir, 'index.html');
if (existsSync(staticIndex)) {
  app.use((req,res,next)=>{
    if (/^\/(app|account|admin|api|employees|tasks|receiving|inventory|reset-password)(\/|$)/.test(req.path)) res.setHeader('X-Robots-Tag','noindex, nofollow');
    next();
  });
  if (localWarehouse) app.get(['/pricing','/pricing/index.html','/app/pricing'], (_req,res)=>res.redirect('/app'));
  app.use(express.static(staticDistDir));
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path.startsWith('/api')) return next();
    res.sendFile(staticIndex);
  });
}

const httpServer = app.listen(PORT, listenHost, () => {
  console.log(`Сервер http://${listenHost}:${PORT}${existsSync(staticIndex) ? ' (+ статика из dist)' : ''}`);
});

if (signedUwb) httpServer.once('close', () => signedUwb.close());
httpServer.on('error', (error) => {
  console.error('HTTP server failed:', error instanceof Error ? error.stack || error.message : error);
  logServerEvent('error', 'server.listen', 'HTTP server failed to start', {
    port: PORT,
    message: error instanceof Error ? error.message : String(error),
    code: error && typeof error === 'object' && 'code' in error ? error.code : undefined,
    stack: error instanceof Error ? error.stack : undefined,
  });
  process.exitCode = 1;
  setTimeout(() => process.exit(1), 50);
});

