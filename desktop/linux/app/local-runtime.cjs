const { spawn, execFile } = require('node:child_process');
const { createRequire } = require('node:module');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs/promises');
const { openSync, closeSync } = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { promisify } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');

const run = promisify(execFile);
const login = 'director@local.test';
const httpPort = 3101;
const origin = 'http://127.0.0.1:' + httpPort;
const secret = size => randomBytes(size).toString('hex');
const exists = file => fs.access(file).then(() => true, () => false);

function freePort(port = 0) {
  const listener = net.createServer();
  return new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(port, '127.0.0.1', () => {
      const bound = listener.address().port;
      listener.close(error => error ? reject(error) : resolve(bound));
    });
  });
}

async function call(endpoint, body, token) {
  return fetch(origin + endpoint, {
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: 'Bearer ' + token }),
    },
    signal: AbortSignal.timeout(5000),
    redirect: 'error',
  });
}

async function readSettings(file) {
  if (await exists(file)) return JSON.parse(await fs.readFile(file, 'utf8'));
  const value = { databasePassword: secret(32), jwt: secret(32), adminPassword: secret(24), directorPassword: secret(12), databasePort: await freePort(), initialized: false };
  await writeSettings(file, value);
  return value;
}

async function writeSettings(file, settings) {
  const pending = file + '.pending';
  await fs.writeFile(pending, JSON.stringify(settings), { mode: 0o600 });
  await fs.rename(pending, file);
}

async function waitForApi(child) {
  for (let attempt = 0; attempt < 75; attempt++) {
    if (child.exitCode !== null || child.signalCode !== null) throw Error('Сервер склада завершился. Подробности в server.log.');
    try {
      const response = await call('/api/health');
      if (response.ok) {
        const status = await response.json();
        if (status.details?.database?.engine === 'postgresql' && status.pid === child.pid) return;
      }
    } catch {}
    await delay(600);
  }
  throw Error('Сервер склада не ответил вовремя. Подробности в server.log.');
}

async function createDirector(settings) {
  const loginBody = { login, password: settings.directorPassword };
  let response = await call('/api/auth/login', loginBody);
  if (response.status === 401) {
    const admin = await call('/api/auth/login', { login: 'admin', password: settings.adminPassword });
    if (!admin.ok) throw Error('Не удалось открыть локальную настройку склада.');
    const { token } = await admin.json();
    const company = await call('/api/companies', {
      name: 'Локальный склад', directorLogin: login, directorPassword: settings.directorPassword,
      directorPermissions: ['view_warehouse', 'edit_warehouse', 'manage_employees', 'manage_company', 'view_production', 'edit_production'],
    }, token);
    if (!company.ok) throw Error('Не удалось создать локальный склад.');
    response = await call('/api/auth/login', loginBody);
  }
  if (!response.ok || (await response.json()).user?.role !== 'director') throw Error('Не удалось проверить учётную запись директора.');
}

async function startLocalRuntime(resources, dataDir, progress) {
  await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
  const settingsFile = path.join(dataDir, 'settings.json');
  const settings = await readSettings(settingsFile);
  const pgData = path.join(dataDir, 'postgres');
  const pgRoot = '/usr/lib/postgresql';
  const versionFile = path.join(pgData, 'PG_VERSION');
  const major = await exists(versionFile) ? (await fs.readFile(versionFile, 'utf8')).trim()
    : (await fs.readdir(pgRoot)).filter(v => /^\d+$/.test(v)).sort((a,b) => Number(b)-Number(a))[0];
  const pgBin = path.join(pgRoot, major, 'bin');
  if (!await exists(path.join(pgBin, 'initdb'))) throw Error('Требуется пакет postgresql-' + major);
  const node = path.join(resources, 'node');
  const server = path.join(resources, 'warehouse', 'server');
  const log = path.join(dataDir, 'server.log');
  const pgLog = path.join(dataDir, 'postgres.log');
  const pg = (binary, args, timeout = 60000) => run(path.join(pgBin, binary), args,
    { env: process.env, windowsHide: true, timeout, cwd: dataDir });

  try { await freePort(httpPort); } catch { throw Error('Порт 3101 занят. Закройте другую копию склада и запустите приложение снова.'); }
  progress('Подготовка локальной базы…');
  if (!await exists(path.join(pgData, 'PG_VERSION'))) {
    const pending = await fs.mkdtemp(path.join(dataDir, 'postgres-new-'));
    const passwordFile = path.join(dataDir, '.pg-init-password');
    try {
      await fs.writeFile(passwordFile, settings.databasePassword + '\n', { mode: 0o600 });
      await pg('initdb', ['-D', pending, '-U', 'sclad', '--pwfile', passwordFile, '--auth=scram-sha-256', '--encoding=UTF8', '--locale=C']);
      await fs.rename(pending, pgData);
    } finally {
      await fs.rm(passwordFile, { force: true });
      await fs.rm(pending, { force: true, recursive: true });
    }
  }

  let worker;
  let ownsDatabase = false;
  async function stop() {
    if (worker && worker.exitCode === null && worker.signalCode === null) worker.kill();
    if (ownsDatabase) {
      ownsDatabase = false;
      await pg('pg_ctl', ['stop', '-D', pgData, '-m', 'fast', '-w', '-t', '20'], 25000).catch(() => {});
    }
  }

  try {
    const alreadyRunning = await pg('pg_ctl', ['status', '-D', pgData]).then(() => true, () => false);
    ownsDatabase = true;
    if (!alreadyRunning) {
      await pg('pg_ctl', ['start', '-D', pgData, '-l', pgLog, '-o', '-h 127.0.0.1 -c unix_socket_directories= -p ' + settings.databasePort, '-w', '-t', '30']);
    }

    const requireServer = createRequire(path.join(server, 'package.json'));
    const { Client } = requireServer('pg');
    const dbUrl = 'postgresql://sclad:' + settings.databasePassword + '@127.0.0.1:' + settings.databasePort;
    const database = new Client({ connectionString: dbUrl + '/postgres', connectionTimeoutMillis: 3500 });
    await database.connect();
    try {
      const result = await database.query('SELECT 1 FROM pg_database WHERE datname=$1', ['sclad']);
      if (!result.rowCount) await database.query('CREATE DATABASE sclad');
    } finally {
      await database.end();
    }

    progress('Запуск склада…');
    const descriptor = openSync(log, 'a', 0o600);
    try {
      worker = spawn(node, [path.join(server, 'src', 'index.js')], {
        cwd: dataDir, windowsHide: true, stdio: ['ignore', descriptor, descriptor],
        env: {
          ...process.env, SCLAD_LOCAL: '1', TSD_INTERFACE: process.env.TSD_INTERFACE || 'auto',
          TSD_DATA_DIR: path.join(dataDir, 'tsd'), BACKUP_DIR: path.join(dataDir,'backups'),
          HOST: '127.0.0.1', PORT: String(httpPort),
          DATABASE_URL: dbUrl + '/sclad', JWT_SECRET: settings.jwt,
          STATIC_DIR: path.join(resources, 'warehouse', 'dist'), PUBLIC_APP_URL: origin,
          DB_PATH: path.join(dataDir, 'warehouse.db'),
          SCLAD_LOCAL_ADMIN_PASSWORD: settings.adminPassword, SCLAD_BUILTIN_UWB: '1',
        },
      });
    } finally {
      closeSync(descriptor);
    }
    await new Promise((resolve, reject) => {
      worker.once('spawn', resolve);
      worker.once('error', reject);
    });
    await waitForApi(worker);

    let credentials;
    if (!settings.initialized) {
      await createDirector(settings);
      credentials = path.join(dataDir, 'director.txt');
      await fs.writeFile(credentials, 'Логин: ' + login + '\nПароль: ' + settings.directorPassword + '\n', { mode: 0o600 });
      settings.initialized = true;
      await writeSettings(settingsFile, settings);
    }
    return { origin, stop, credentials, login, password: credentials ? settings.directorPassword : undefined };
  } catch (error) {
    await stop();
    throw error;
  }
}

module.exports = { startLocalRuntime };
