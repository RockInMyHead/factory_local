import { workerData } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const { port, signal, schema } = workerData;
const namespace = { main: 'public', audit: 'warehouse_audit', memory: 'warehouse_memory' }[schema];
let db;
let transactionOpen = false;
let disconnected = false;
for (const type of [20, 1700]) pg.types.setTypeParser(type, Number);
const generated = new Set();

async function initialize() {
  disconnected = false;
  db = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000, statement_timeout: 45000 });
  db.on('error', () => { disconnected = true; });
  db.on('end', () => { disconnected = true; });
  try { await db.connect(); } catch (error) { disconnected = true; throw error; }
  await db.query('BEGIN');
  try {
    await db.query('SELECT pg_advisory_xact_lock(137159582)');
    await db.query('CREATE SCHEMA IF NOT EXISTS ' + namespace);
    await db.query('SET search_path TO ' + namespace);
    await db.query("SET TIME ZONE 'UTC'");
    await db.query('CREATE TABLE IF NOT EXISTS sclad_migrations (version integer primary key)');
    const migrations = {
      main: [
        ['main.sql'], ['product-state.sql'], ['print-templates.sql'],
        ['virtual-labels.sql'], ['virtual-label-specs.sql'],
        // Migration 3 created either the print table (local) or the height column (GitHub).
        // Reconcile both histories transactionally with idempotent SQL.
        ['tracking-height.sql', 'print-templates.sql'],
      ],
      audit: [['audit.sql']],
      memory: [],
    }[schema];
    const applied = new Set((await db.query('SELECT version FROM sclad_migrations')).rows.map(row => row.version));
    for (const [index, scripts] of migrations.entries()) {
      const version = index + 1;
      if (applied.has(version)) continue;
      for (const script of scripts) {
        await db.query(await readFile(new URL(script, import.meta.url), 'utf8'));
      }
      await db.query('INSERT INTO sclad_migrations VALUES ($1)', [version]);
    }
    const identities = await db.query("SELECT table_name FROM information_schema.columns WHERE table_schema=current_schema() AND column_name='id' AND is_identity='YES'");
    for (const row of identities.rows) generated.add(row.table_name);
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

function convert(source, args, method) {
  let sql = source.trim().replace(/;$/, '');
  const columns = sql.match(/^PRAGMA table_info\(['"]?(\w+)['"]?\)/i);
  if (columns) return { text: 'SELECT column_name AS name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=$1 ORDER BY ordinal_position', values: [columns[1]] };
  sql = sql.replace(/FROM sqlite_master WHERE type\s*=\s*'table' AND name\s*=/ig, 'FROM (SELECT table_name AS name FROM information_schema.tables WHERE table_schema=current_schema()) AS tables WHERE name=')
    .replace(/strftime\('%Y-%m-%dT%H:%M:%fZ',\s*'now'\)/ig, 'to_char(clock_timestamp(), \'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"\')')
    .replace(/strftime\('%Y-%m-%dT%H:%M:%SZ',\s*(\w+)\)/ig, 'to_char($1::timestamp, \'YYYY-MM-DD"T"HH24:MI:SS"Z"\')')
    .replace(/datetime\('now',\s*('[^']+'|\?)\)/ig, "to_char(now() + $1::interval, 'YYYY-MM-DD HH24:MI:SS')")
    .replace(/datetime\(\?,\s*'utc'\)/ig, "to_char(?::timestamptz, 'YYYY-MM-DD HH24:MI:SS')")
    .replace(/json_extract\(properties,\s*'\$\.is_default'\)\s*=\s*0/ig, "(properties::jsonb ->> 'is_default') IN ('0', 'false')")
    .replace(/json_extract\(properties,\s*'\$\.step'\)/ig, "(properties::jsonb ->> 'step')")
    .replace(/date\(timestamp \/ 1000, 'unixepoch', '\+3 hours'\)/ig, "to_char(to_timestamp(timestamp / 1000.0) AT TIME ZONE 'Europe/Moscow', 'YYYY-MM-DD')")
    .replace(/sum\((event\s*(?:<>|=)\s*'signup_completed')\)/ig, 'sum(($1)::integer)')
    .replace(/\bMAX\(0\s*,/ig, 'GREATEST(0,')
    .replace(/\bLIKE\b/ig, /^CREATE\s/i.test(sql) ? 'LIKE' : 'ILIKE')
    .replace(/\bAS (\w+)/ig, (original, alias) => /[a-z][A-Z]/.test(alias) ? 'AS "' + alias + '"' : original);
  if (/^INSERT OR IGNORE/i.test(sql)) sql = sql.replace(/^INSERT OR IGNORE/i, 'INSERT') + ' ON CONFLICT DO NOTHING';
  const table = sql.match(/^INSERT\s+INTO\s+(\w+)/i)?.[1];
  if (method === 'run' && generated.has(table)) sql += ' RETURNING id';
  const values = [];
  const named = args.length === 1 && args[0] && typeof args[0] === 'object' && !Array.isArray(args[0]) ? args[0] : null;
  const positional = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
  sql = sql.replace(/'(?:''|[^'])*'|"(?:""|[^"])*"|\?|@(\w+)/g, (token, key) => {
    if (token !== '?' && !key) return token;
    values.push(key ? named?.[key] : positional[values.length]);
    return '$' + values.length;
  }).replace(/(\$\d+) IS (NOT )?NULL/ig, '$1::text IS $2NULL');
  return { text: sql, values };
}

port.on('message', async ({ method, sql, args }) => {
  let message;
  try {
    let value;
    if (method === 'init') await initialize();
    else {
      if (disconnected) {
        // Never resume a transaction on a different PostgreSQL connection.
        if (transactionOpen) {
          if (sql === 'ROLLBACK') transactionOpen = false;
          throw new Error('PostgreSQL connection lost during transaction');
        }
        await initialize();
      }
      const result = await db.query(convert(sql, args, method));
      if (sql === 'BEGIN') transactionOpen = true;
      if (sql === 'ROLLBACK' || sql === 'COMMIT') transactionOpen = false;
      if (method === 'get') value = result.rows[0];
      if (method === 'all') value = result.rows;
      if (method === 'run') value = { changes: result.rowCount, lastInsertRowid: result.rows[0]?.id };
    }
    message = { value };
  } catch (error) { message = { error: error.message, code: error.code }; }
  port.postMessage(message);
  Atomics.store(signal, 0, 1);
  Atomics.notify(signal, 0);
});
