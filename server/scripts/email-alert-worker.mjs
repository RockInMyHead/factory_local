// Standalone worker: reads production events; never writes to the application DB.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
const require = createRequire(resolve(process.env.ALERT_SERVER_DIR || process.cwd(), 'package.json'));
const Database = require('better-sqlite3');
const nodemailer = require('nodemailer');
require('dotenv').config({ path: process.env.ALERT_ENV_FILE || '.env.notifications' });
const statePath = process.env.ALERT_STATE_FILE || './email-alert-state.json';
const db = new Database(process.env.ALERT_DB_PATH, { readonly: true, fileMustExist: true });
db.pragma('query_only = ON');
db.pragma('busy_timeout = 1000');
const transport = nodemailer.createTransport({
  host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 465), secure: true,
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  connectionTimeout: 10000, socketTimeout: 15000,
});
const mandatoryRecipients = process.env.ALERT_EMAIL ? [process.env.ALERT_EMAIL] : [];
function alertRecipients() {
  return [
    ...String(process.env.ALERT_EMAIL_TO || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
    ...String(process.env.ALERT_OWNER_EMAILS || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
    ...mandatoryRecipients,
  ].filter((value, index, list) => list.indexOf(value) === index);
}
const redact = value => String(value ?? '')
  .replace(/\b\d{6,}:[A-Za-z0-9_-]{20,}\b/g, '[скрыто]')
  .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1[скрыто]@')
  .replace(/Bearer\s+\S+/gi, 'Bearer [скрыто]')
  .replace(/(["']?(?:password|pass|token|authorization|cookie|secret)["']?\s*[:=]\s*["'])[^"']+/gi, '$1[скрыто]');
let state;
function save() {
  writeFileSync(`${statePath}.tmp`, JSON.stringify(state), { mode: 0o600 });
  renameSync(`${statePath}.tmp`, statePath);
}
if (existsSync(statePath)) state = JSON.parse(readFileSync(statePath, 'utf8'));
else {
  state = {
    proposal: db.prepare('SELECT COALESCE(MAX(id),0) id FROM proposal_requests').get().id,
    event: db.prepare('SELECT COALESCE(MAX(id),0) id FROM server_events').get().id,
  };
  save(); // Start with future events only; do not resend historical personal data.
}
async function send(subject, text) {
  const recipients = alertRecipients();
  if (!recipients.length) throw new Error('No alert recipients configured');
  const result = await transport.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER,
    to: recipients, subject: `Open Factory — ${subject}`, text: redact(text).slice(0, 10000) });
  console.log('Email notification delivered', {
    subject,
    accepted: result.accepted || [],
    rejected: result.rejected || [],
  });
  if (!result.accepted?.length || result.rejected?.length) throw new Error(`SMTP recipient rejected: ${(result.rejected || []).join(', ')}`);
}
function safeEventDetails(raw) {
  if (!raw) return '';
  let details = raw;
  try { details = JSON.parse(raw); } catch {}
  if (!details || typeof details !== 'object') return '';
  const allowed = {};
  for (const key of ['port', 'code', 'message']) {
    if (details[key] !== undefined && details[key] !== null && details[key] !== '') allowed[key] = details[key];
  }
  const text = Object.entries(allowed).map(([key, value]) => `${key}: ${String(value)}`).join('\n');
  return text ? `\nДетали:\n${text}` : '';
}
async function tick() {
  for (const row of db.prepare('SELECT * FROM proposal_requests WHERE id > ? ORDER BY id LIMIT 20').all(state.proposal)) {
    await send(`заявка #${row.id}`, `Имя: ${row.name}\nКонтакт: ${row.contact}\nКомпания: ${row.company}\nЗадача: ${row.needs}\nВремя: ${row.created_at} UTC`);
    state.proposal = row.id; save();
  }
  for (const row of db.prepare("SELECT * FROM server_events WHERE id > ? AND (level = 'error' OR source = 'auth.registration') ORDER BY id LIMIT 20").all(state.event)) {
    const registration = row.source === 'auth.registration';
    // Polling retries are background noise, not a fresh incident each time.
    // Keep them in the site's journal, but do not flood the owner's inbox.
    if (row.source === 'telegram.bot.polling') {
      state.event = row.id; save(); continue;
    }
    state.recentErrors ||= {};
    const key = JSON.stringify([row.source, row.message]);
    const now = Date.now();
    if (!registration && now - (state.recentErrors[key] || 0) < 10 * 60_000) {
      state.event = row.id; save(); continue;
    }
    // Do not email raw request bodies, tokens, stacks or arbitrary details.
    await send(registration ? 'новая регистрация' : 'ошибка системы',
      `Событие #${row.id}\nИсточник: ${row.source}\nСообщение: ${row.message}\nПользователь: ${row.actor_login || '—'}\nВремя: ${row.created_at} UTC${safeEventDetails(row.details)}`);
    if (!registration) state.recentErrors[key] = now;
    for (const [oldKey, time] of Object.entries(state.recentErrors)) {
      if (now - time >= 10 * 60_000) delete state.recentErrors[oldKey];
    }
    state.event = row.id; save();
  }
}
await transport.verify();
console.log('Email notification worker ready; application DB is read-only.');
let stopped = false;
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { stopped = true; });
while (!stopped) {
  try { await tick(); } catch (error) { console.error('Notification delivery failed:', error.code || 'delivery_error'); }
  await new Promise(resolve => setTimeout(resolve, 15000));
}
transport.close(); db.close();
