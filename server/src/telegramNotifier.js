import fetch from 'node-fetch';
import { HttpsProxyAgent } from 'https-proxy-agent';
import nodemailer from 'nodemailer';
import { getSmtpConfig } from './verificationEmail.js';

const API_ROOT = 'https://api.telegram.org';
const TELEGRAM_RETRY_DELAYS_MS = [700, 1600, 3500];
const TELEGRAM_SEND_TIMEOUT_MS = 12_000;
const MANDATORY_ALERT_EMAILS = process.env.ALERT_EMAIL ? [process.env.ALERT_EMAIL] : [];
const recentErrors = new Map();
let mainDb;
let auditDb;
let timer;
let lastReportDate = '';
let telegramProxyAgent = undefined;
let emailTransporter = undefined;

function getConfig() {
  const token = String(process.env.TELEGRAM_ALERT_BOT_TOKEN || '').trim();
  const chatIds = String(process.env.TELEGRAM_ALERT_CHAT_IDS || process.env.TELEGRAM_ALERT_CHAT_ID || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  return {
    token, chatIds,
    enabled: Boolean(token && chatIds.length),
    timezone: String(process.env.TELEGRAM_REPORT_TIMEZONE || 'Europe/Moscow').trim(),
    reportTime: String(process.env.TELEGRAM_REPORT_TIME || '20:00').trim(),
    reportWindowMinutes: Math.max(1, Math.min(180, Number(process.env.TELEGRAM_REPORT_WINDOW_MINUTES || 30) || 30)),
  };
}

function clean(value, max = 3900) {
  return String(value ?? '')
    .replace(/\b\d{6,}:[A-Za-z0-9_-]{20,}\b/g, '***')
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1***@')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***')
    .replace(/bot\d+:[A-Za-z0-9_-]+/gi, 'bot***')
    .replace(/(["']?(?:password|token|authorization|cookie|secret)["']?\s*[:=]\s*["'])[^"']+/gi, '$1***')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .slice(0, max).trim();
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

function getTelegramProxyAgent() {
  if (telegramProxyAgent !== undefined) return telegramProxyAgent;
  const proxyUrl = buildTelegramProxyUrl();
  telegramProxyAgent = proxyUrl ? new HttpsProxyAgent(proxyUrl) : null;
  return telegramProxyAgent;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryDelay(error, attemptIndex) {
  const message = error instanceof Error ? error.message : String(error || '');
  const retryAfter = message.match(/retry after (\d+)/i)?.[1];
  if (retryAfter) return Math.max(1000, Number(retryAfter) * 1000);
  if (/ECONNRESET|EAI_AGAIN|ETIMEDOUT|network|socket|timeout|HTTP 5\d\d/i.test(message)) {
    return TELEGRAM_RETRY_DELAYS_MS[attemptIndex] ?? 0;
  }
  return 0;
}

function safeDetails(details) {
  if (!details || typeof details !== 'object') return clean(details, 900);
  const result = {};
  for (const [key, value] of Object.entries(details)) {
    result[key] = /password|token|authorization|cookie|secret/i.test(key) ? '***' : value;
  }
  try { return clean(JSON.stringify(result), 1200); } catch { return '[детали недоступны]'; }
}

function alertEmailRecipients({ onlyMandatory = false } = {}) {
  const configured = onlyMandatory
    ? []
    : String(process.env.SERVER_ERROR_EMAIL_TO || process.env.ALERT_EMAIL_TO || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
  const owners = String(process.env.ALERT_OWNER_EMAILS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  return [...configured, ...owners, ...MANDATORY_ALERT_EMAILS]
    .filter((value, index, list) => value && list.indexOf(value) === index);
}

function getEmailTransporter() {
  if (emailTransporter !== undefined) return emailTransporter;
  const cfg = getSmtpConfig();
  emailTransporter = cfg
    ? nodemailer.createTransport({
        host: cfg.host,
        port: cfg.port,
        secure: cfg.secure,
        auth: cfg.auth,
        connectionTimeout: 10_000,
        socketTimeout: 15_000,
      })
    : null;
  return emailTransporter;
}

async function sendAlertEmail({ subject, text, onlyMandatory = false }) {
  const transport = getEmailTransporter();
  if (!transport) return { sent: false, reason: 'smtp_not_configured' };
  const recipients = alertEmailRecipients({ onlyMandatory });
  if (!recipients.length) return { sent: false, reason: 'no_recipients' };
  const result = await transport.sendMail({
    from: process.env.MAIL_FROM || process.env.SMTP_USER || 'noreply@localhost',
    to: recipients,
    subject: `Open Factory — ${subject}`,
    text: clean(text, 10000),
  });
  console.log('Email alert delivered', {
    subject,
    accepted: result.accepted || [],
    rejected: result.rejected || [],
  });
  if (!result.accepted?.length || result.rejected?.length) {
    throw new Error(`SMTP rejected recipients: ${(result.rejected || []).join(', ')}`);
  }
  return { sent: true, recipients: result.accepted?.length || recipients.length };
}

function sendAlertEmailInBackground(payload) {
  void sendAlertEmail(payload).catch((error) => console.error('Email alert failed:', clean(error?.message || error, 300)));
}

export async function sendUserBotMessage(text) {
  const cfg = getConfig();
  if (!cfg.enabled) return { sent: false, reason: 'not_configured' };
  const results = await Promise.allSettled(cfg.chatIds.map(async (chatId) => {
    let lastError = null;
    for (let attempt = 0; attempt <= TELEGRAM_RETRY_DELAYS_MS.length; attempt += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), TELEGRAM_SEND_TIMEOUT_MS);
      try {
        const response = await fetch(`${API_ROOT}/bot${cfg.token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: chatId, text: clean(text), disable_web_page_preview: true }),
          agent: getTelegramProxyAgent() || undefined,
          signal: controller.signal,
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || payload.ok === false) throw new Error(clean(payload.description || `Telegram HTTP ${response.status}`, 300));
        return chatId;
      } catch (error) {
        lastError = error;
        const delay = retryDelay(error, attempt);
        if (!delay || attempt >= TELEGRAM_RETRY_DELAYS_MS.length) break;
        await wait(delay);
      } finally {
        clearTimeout(timeout);
      }
    }
    throw lastError;
  }));
  const failed = results.filter((result) => result.status === 'rejected');
  if (failed.length) throw new Error(`${failed.length} из ${cfg.chatIds.length} получателей не получили сообщение: ${clean(failed[0].reason?.message || failed[0].reason, 220)}`);
  return { sent: true, recipients: cfg.chatIds.length };
}

export async function sendUserBotTestMessages() {
  await sendUserBotMessage([
    '🧪 Проверка Open Factory',
    'Локальный сервер подключён к Telegram.',
    'Кириллица отображается корректно.',
  ].join('\n'));
  await sendUserBotMessage([
    '🚨 ТЕСТ: ошибка Open Factory',
    'Источник: local.telegram.test',
    'Сообщение: демонстрационная ошибка — реального сбоя нет.',
    'Детали: пароли, токены и cookies автоматически скрываются.',
  ].join('\n'));
  await sendUserBotMessage([
    '📊 ТЕСТ: краткий отчёт Open Factory',
    'Новые регистрации: 0',
    'Ошибки сервера: 0',
    'Действия со складом и 1С: 0',
    'Неуспешные действия аудита: 0',
    'Это демонстрация формата. Реальный отчёт придёт в 20:00.',
  ].join('\n'));
}

function sendInBackground(text) {
  void sendUserBotMessage(text).catch((error) => console.error('Telegram UserBot notification failed:', clean(error?.message || error, 300)));
}

export function notifyNewRegistration({ login, companyId, companyName, needsVerification }) {
  sendInBackground([
    '👤 Новая регистрация',
    `Пользователь: ${clean(login, 200)}`,
    `Склад: ${clean(companyName, 250)} (ID ${Number(companyId) || '—'})`,
    `Подтверждение email: ${needsVerification ? 'ожидается' : 'не требуется'}`,
    `Время: ${new Date().toLocaleString('ru-RU', { timeZone: getConfig().timezone })}`,
  ].join('\n'));
}

export function notifyServerError({ source, message, details, actor }) {
  const key = `${source}|${message}`;
  const now = Date.now();
  if (now - (recentErrors.get(key) || 0) < 60_000) return;
  recentErrors.set(key, now);
  for (const [oldKey, timestamp] of recentErrors) if (now - timestamp > 300_000) recentErrors.delete(oldKey);
  const text = [
    '🚨 Ошибка Open Factory',
    `Источник: ${clean(source, 120)}`,
    `Сообщение: ${clean(message, 700)}`,
    actor?.login ? `Пользователь: ${clean(actor.login, 200)}` : '',
    details && Object.keys(details).length ? `Детали: ${safeDetails(details)}` : '',
    `Время: ${new Date().toLocaleString('ru-RU', { timeZone: getConfig().timezone })}`,
  ].filter(Boolean).join('\n');
  sendInBackground(text);
  sendAlertEmailInBackground({ subject: 'ошибка системы', text, onlyMandatory: true });
}

export function notifySupportMessage({ companyId, companyName, userLogin, userName, message }) {
  sendInBackground([
    '💬 Новый вопрос в поддержку OpenFactory',
    `Склад: ${clean(companyName || 'не указан', 250)}${companyId ? ` (#${Number(companyId)})` : ''}`,
    `Пользователь: ${clean(userName || userLogin || 'не указан', 250)}`,
    `Время: ${new Date().toLocaleString('ru-RU', { timeZone: getConfig().timezone })}`,
    '',
    clean(message, 1800),
  ].join('\n'));
}

function zonedParts(timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date());
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

function minutesOfDay(hour, minute) {
  return Math.max(0, Math.min(23, Number(hour) || 0)) * 60 + Math.max(0, Math.min(59, Number(minute) || 0));
}

function parseReportTime(value) {
  const match = String(value || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return { hour: 20, minute: 0 };
  return {
    hour: Math.max(0, Math.min(23, Number(match[1]) || 0)),
    minute: Math.max(0, Math.min(59, Number(match[2]) || 0)),
  };
}

function isReportDue(parts, cfg) {
  const scheduled = parseReportTime(cfg.reportTime);
  const nowMinutes = minutesOfDay(parts.hour, parts.minute);
  const scheduledMinutes = minutesOfDay(scheduled.hour, scheduled.minute);
  return nowMinutes >= scheduledMinutes && nowMinutes < scheduledMinutes + cfg.reportWindowMinutes;
}

function dailyReport() {
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const registrations = mainDb.prepare("SELECT COUNT(*) count FROM server_events WHERE source = 'auth.registration' AND created_at >= datetime(?, 'utc')").get(since)?.count || 0;
  const errors = mainDb.prepare("SELECT COUNT(*) count FROM server_events WHERE level = 'error' AND created_at >= datetime(?, 'utc')").get(since)?.count || 0;
  const top = mainDb.prepare("SELECT source, COUNT(*) count FROM server_events WHERE level = 'error' AND created_at >= datetime(?, 'utc') GROUP BY source ORDER BY count DESC LIMIT 3").all(since);
  const users = mainDb.prepare("SELECT COUNT(*) count FROM users WHERE role != 'admin'").get()?.count || 0;
  const companies = mainDb.prepare('SELECT COUNT(*) count FROM companies').get()?.count || 0;
  const actions = auditDb.prepare('SELECT COUNT(*) count FROM audit_events WHERE created_at >= ?').get(since)?.count || 0;
  const failed = auditDb.prepare("SELECT COUNT(*) count FROM audit_events WHERE created_at >= ? AND status NOT IN ('success', 'ok')").get(since)?.count || 0;
  return [
    '📊 Краткий отчёт Open Factory за 24 часа',
    `Новые регистрации: ${registrations}`,
    `Ошибки сервера: ${errors}`,
    `Действия со складом и 1С: ${actions}`,
    `Неуспешные действия аудита: ${failed}`,
    `Всего пользователей: ${users}`,
    `Всего складов: ${companies}`,
    top.length ? `Источники ошибок: ${top.map((row) => `${row.source} — ${row.count}`).join(', ')}` : 'Источники ошибок: нет',
  ].join('\n');
}

async function reportTick() {
  const cfg = getConfig();
  if (!cfg.enabled || !mainDb || !auditDb) return;
  const parts = zonedParts(cfg.timezone);
  const dateKey = `${parts.year}-${parts.month}-${parts.day}`;
  if (!isReportDue(parts, cfg) || lastReportDate === dateKey) return;
  try {
    await sendUserBotMessage(dailyReport());
    lastReportDate = dateKey;
  }
  catch (error) {
    console.error('Telegram UserBot daily report failed:', clean(error?.message || error, 300));
  }
}

export function startUserBotNotifier(db, separateAuditDb) {
  mainDb = db;
  auditDb = separateAuditDb;
  if (!getConfig().enabled) {
    console.log('Telegram UserBot notifications disabled: token or chat ID is not configured');
    return () => {};
  }
  timer = setInterval(() => void reportTick(), 30_000);
  timer.unref?.();
  void reportTick();
  sendInBackground(`✅ UserBot Open Factory подключён. Регистрации, ошибки и отчёт в ${getConfig().reportTime} включены.`);
  return () => { if (timer) clearInterval(timer); timer = null; };
}
