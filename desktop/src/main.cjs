const { app, BrowserWindow, Menu, Tray, nativeImage, shell, dialog } = require('electron');
const { spawn } = require('node:child_process');
const { existsSync, mkdirSync, appendFileSync, writeFileSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { homedir, platform } = require('node:os');
const https = require('node:https');
const http = require('node:http');

const IS_MAC = platform() === 'darwin';
const IS_WIN = platform() === 'win32';
const DATA_DIR = join(homedir(), '.smartspace-builder');
const DB_PATH = join(DATA_DIR, 'warehouse.db');
const LOG_FILE = join(DATA_DIR, 'desktop.log');
const ACTIVATION_FILE = join(DATA_DIR, 'activation.key');
const SERVER_URL = process.env.SERVER_URL || 'https://open-factory.ru';

const MAX_STARTUP_WAIT_MS = 30000;
const PRINT_BRIDGE_PORT = 37931;

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    appendFileSync(LOG_FILE, line + '\n');
  } catch {}
}

let mainWindow = null;
let tray = null;
let serverProcess = null;
let serverReady = false;

function ensureDataDir() {
  mkdirSync(DATA_DIR, { recursive: true });
}

function getServerDir() {
  if (app.isPackaged) {
    return join(process.resourcesPath, 'server-node-modules');
  }
  return join(__dirname, '..', '..', 'server');
}

function getDistDir() {
  if (app.isPackaged) {
    return join(process.resourcesPath, 'dist');
  }
  return join(__dirname, '..', '..', 'dist');
}

// ========== СИСТЕМА АКТИВАЦИИ ==========

function getActivationKey() {
  try {
    if (existsSync(ACTIVATION_FILE)) {
      return readFileSync(ACTIVATION_FILE, 'utf8').trim();
    }
  } catch {}
  return null;
}

function saveActivationKey(key) {
  ensureDataDir();
  writeFileSync(ACTIVATION_FILE, key.trim().toUpperCase(), 'utf8');
  log(`[activation] key saved to ${ACTIVATION_FILE}`);
}

function activateKey(key) {
  return new Promise((resolve, reject) => {
    const cleanKey = String(key).trim().toUpperCase();
    if (!cleanKey) {
      return reject(new Error('Введите ключ активации'));
    }

    const userName = (() => { try { return require('os').userInfo().username; } catch { return 'user'; } })();
    const postData = JSON.stringify({
      key: cleanKey,
      user: `desktop-${userName}`,
      device: `${platform()}-${require('os').arch()}`,
    });

    const url = new URL('/api/desktop/activate', SERVER_URL);
    const options = {
      hostname: url.hostname,
      port: url.port || 443,
      path: url.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData),
      },
      rejectUnauthorized: true,
      timeout: 10000,
    };

    log(`[activation] sending request to ${url.href}`);

    const req = (url.protocol === 'https:' ? https : http).request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        try {
          const data = JSON.parse(body);
          if (res.statusCode === 200 && data.ok) {
            log('[activation] SUCCESS');
            resolve(data);
          } else {
            log(`[activation] FAILED: ${data.error || res.statusCode}`);
            reject(new Error(data.error || 'Ошибка активации'));
          }
        } catch {
          reject(new Error('Ошибка ответа сервера'));
        }
      });
    });

    req.on('error', (err) => {
      log(`[activation] NETWORK ERROR: ${err.message}`);
      reject(new Error('Не удалось подключиться к серверу активации. Проверьте интернет.'));
    });

    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Таймаут подключения к серверу активации'));
    });

    req.write(postData);
    req.end();
  });
}


function showActivationScreen() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  log('[ui] showing activation screen');
  mainWindow.loadFile(join(__dirname, 'activation.html')).catch((err) => {
    log(`[activation] loadFile error: ${err.message}`);
  });
}

function startAppAfterActivation() {
  log('[activation] starting app after activation');
  showLoadingPlaceholder();
  startPrintBridge();
  startServer();
}

function showLoadingPlaceholder() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  log('[ui] showing loading placeholder');
  const html = `<!DOCTYPE html>
<html lang="ru">
<head><meta charset="utf-8"><title>Умный склад</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    display: flex; align-items: center; justify-content: center;
    min-height: 100vh; background: #0f172a;
    color: #e2e8f0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  }
  .loader { text-align: center; }
  .spinner {
    width: 36px; height: 36px; border: 3px solid rgba(59,130,246,0.2);
    border-top-color: #3b82f6; border-radius: 50%; animation: spin 0.8s linear infinite;
    margin: 0 auto 16px;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  p { font-size: 14px; color: #64748b; }
</style>
</head>
<body>
  <div class="loader">
    <div class="spinner"></div>
    <p>Загрузка...</p>
  </div>
</body>
</html>`;
  mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).catch(() => {});
}

// ========== КОНЕЦ СИСТЕМЫ АКТИВАЦИИ ==========

function startServer() {
  if (serverProcess) return;

  ensureDataDir();
  const serverDir = getServerDir();
  const distDir = getDistDir();
  const serverScript = join(serverDir, 'src', 'index.js');

  let bootloaderPath;
  if (app.isPackaged) {
    bootloaderPath = join(process.resourcesPath, 'bootloader.cjs');
  } else {
    bootloaderPath = join(__dirname, '..', 'bootloader.cjs');
  }

  log(`[start] === SERVER START ===`);
  log(`[start] isPackaged=${app.isPackaged}`);
  log(`[start] serverDir=${serverDir}`);
  log(`[start] serverScript=${serverScript}`);
  log(`[start] bootloader=${bootloaderPath}`);
  log(`[start] distDir=${distDir}`);
  log(`[start] DATA_DIR=${DATA_DIR}`);
  log(`[start] execPath=${process.execPath}`);

  if (!existsSync(serverScript)) {
    const msg = `server script NOT FOUND: ${serverScript}`;
    log(`[ERROR] ${msg}`);
    showError(msg);
    return;
  }

  if (!existsSync(distDir)) {
    const msg = `dist NOT FOUND: ${distDir}`;
    log(`[ERROR] ${msg}`);
    showError(msg);
    return;
  }

  const betterPath = join(serverDir, 'node_modules', 'better-sqlite3', 'build', 'Release', 'better_sqlite3.node');
  log(`[check] better-sqlite3 at: ${betterPath} exists=${existsSync(betterPath)}`);

  try {
    const env = {
      ...process.env,
      NODE_ENV: 'production',
      PORT: '3001',
      DB_PATH,
      STATIC_DIR: distDir,
      NODE_PATH: join(serverDir, 'node_modules'),
    };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.ELECTRON_IS_DEV;

    const args = [bootloaderPath];

    log('[spawn] starting with ELECTRON_RUN_AS_NODE=1...');
    serverProcess = spawn(process.execPath, args, {
      cwd: serverDir,
      env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: false,
    });

    log(`[spawn] PID=${serverProcess.pid}`);

    serverProcess.stdout.on('data', (data) => {
      const text = data.toString();
      text.split('\n').filter(Boolean).forEach(line => {
        log(`[server:stdout] ${line.trim()}`);
      });
      if (text.includes('Сервер запущен') || text.includes('listening') || text.includes('port') || text.includes('3001')) {
        if (!serverReady) {
          serverReady = true;
          log('[server] READY signal received!');
          navigateToApp();
        }
      }
    });

    serverProcess.stderr.on('data', (data) => {
      const text = data.toString();
      text.split('\n').filter(Boolean).forEach(line => {
        log(`[server:stderr] ${line.trim()}`);
      });
    });

    serverProcess.on('error', (err) => {
      log(`[spawn ERROR] ${err.message}`);
      serverProcess = null;
    });

    serverProcess.on('exit', (code, signal) => {
      log(`[spawn EXIT] code=${code} signal=${signal}`);
      serverProcess = null;
      if (!serverReady) {
        showError(`Локальный сервер не запустился. Код выхода: ${code ?? '—'}, сигнал: ${signal ?? '—'}. Откройте лог приложения и отправьте его в поддержку.`);
      }
      serverReady = false;
    });

    waitForServer(MAX_STARTUP_WAIT_MS).then(() => {
      if (!serverReady) {
        serverReady = true;
        navigateToApp();
      }
    }).catch(() => {
      if (!serverReady) {
        showError('Локальный сервер не ответил за 30 секунд. Приложение не будет открывать пустую страницу. Проверьте лог запуска.');
      }
    });

  } catch (err) {
    log(`[spawn EXCEPTION] ${err.message}`);
    log(`[spawn stack] ${err.stack}`);
    showError('Критическая ошибка: ' + err.message);
  }
}

function waitForServer(timeoutMs) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    function check() {
      const req = http.get('http://127.0.0.1:3001/', (res) => resolve(true));
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) reject(new Error('timeout'));
        else setTimeout(check, 500);
      });
      req.setTimeout(2000, () => { req.destroy(); });
    }
    setTimeout(check, 1000);
  });
}

function navigateToApp() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    log('[navigate] loading http://127.0.0.1:3001');
    mainWindow.loadURL('http://127.0.0.1:3001').catch((err) => {
      log(`[navigate ERROR] ${err.message}`);
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.loadURL('http://127.0.0.1:3001').catch(() => {});
        }
      }, 2000);
    });
  }
}

function showError(message) {
  log(`[showError] ${message}`);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.loadURL(`data:text/html;charset=utf-8,
      <html>
      <body style="display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#fef2f2;font-family:sans-serif;color:#991b1b;">
        <div style="text-align:center;max-width:520px;padding:40px;">
          <div style="width:64px;height:64px;border-radius:50%;background:#fee2e2;display:flex;align-items:center;justify-content:center;margin:0 auto 16px;font-size:32px;">!</div>
          <h2 style="margin:0 0 8px;font-size:20px;">Ошибка запуска</h2>
          <p style="font-size:13px;line-height:1.6;color:#7f1d1d;word-break:break-all;">${escapeHtml(message)}</p>
          <p style="font-size:11px;color:#924040;margin-top:20px;background:#fef2f2;padding:12px;border-radius:8px;">Подробнее в логе:<br><code style="font-size:10px;">${escapeHtml(LOG_FILE)}</code></p>
          <button onclick="window.location.href='http://127.0.0.1:3001'" style="margin-top:16px;padding:8px 24px;border-radius:8px;border:1px solid #991b1b;background:white;color:#991b1b;cursor:pointer;font-size:13px;">Повторить</button>
        </div>
      </body>
      </html>`
    ).catch(() => {});
  }
}

function escapeHtml(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function stopServer() {
  if (serverProcess) {
    log('[stop] killing server');
    try {
      if (IS_WIN) {
        spawn('taskkill', ['/pid', String(serverProcess.pid), '/f', '/t']);
      } else {
        serverProcess.kill('SIGTERM');
        setTimeout(() => { try { serverProcess.kill('SIGKILL'); } catch {} }, 3000);
      }
    } catch {}
    serverProcess = null;
    serverReady = false;
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: 'Умный склад — Open Factory',
    icon: join(__dirname, '..', 'assets', 'icon.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: join(__dirname, 'preload.cjs'),
    },
    show: false,
  });

  mainWindow.once('ready-to-show', () => { mainWindow.show(); });

  mainWindow.on('close', (event) => {
    if (!app.isQuiting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    log(`[window] did-fail-load code=${errorCode} url=${validatedURL} description=${errorDescription}`);
    if (validatedURL.startsWith('http://127.0.0.1:3001')) {
      showError(`Не удалось открыть локальный склад: ${errorDescription || errorCode}. Сервер может быть ещё не запущен или упал при старте.`);
    }
  });
}

function createMenu() {
  const template = [
    {
      label: 'Умный склад',
      submenu: [
        { role: 'about', label: 'О программе' },
        { type: 'separator' },
        { role: 'hide', label: 'Скрыть' },
        { role: 'hideOthers', label: 'Скрыть остальные' },
        { type: 'separator' },
        { role: 'quit', label: 'Выход' },
      ],
    },
    {
      label: 'Правка',
      submenu: [
        { role: 'undo', label: 'Отменить' },
        { role: 'redo', label: 'Повторить' },
        { type: 'separator' },
        { role: 'cut', label: 'Вырезать' },
        { role: 'copy', label: 'Копировать' },
        { role: 'paste', label: 'Вставить' },
        { role: 'selectAll', label: 'Выделить всё' },
      ],
    },
    {
      label: 'Вид',
      submenu: [
        { role: 'reload', label: 'Обновить' },
        { role: 'forceReload', label: 'Обновить (сброс кэша)' },
        { role: 'toggleDevTools', label: 'Инструменты разработчика' },
        { type: 'separator' },
        { role: 'resetZoom', label: 'Сбросить масштаб' },
        { role: 'zoomIn', label: 'Увеличить' },
        { role: 'zoomOut', label: 'Уменьшить' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Полный экран' },
      ],
    },
    {
      label: 'Окно',
      submenu: [
        { role: 'minimize', label: 'Свернуть' },
        { role: 'zoom', label: 'Развернуть' },
        ...(IS_MAC ? [
          { type: 'separator' },
          { role: 'front', label: 'Поверх всех окон' },
        ] : [
          { role: 'close', label: 'Закрыть' },
        ]),
      ],
    },
    {
      label: 'Помощь',
      submenu: [
        { label: 'Открыть Open-Factory', click: () => shell.openExternal('https://open-factory.ru/') },
        {
          label: 'О приложении',
          click: () => {
            dialog.showMessageBox(mainWindow, {
              type: 'info', title: 'О Умный склад',
              message: `Умный склад v${app.getVersion()}`,
              detail: 'Автономная десктоп-версия системы управления складом.\nРаботает полностью оффлайн.',
            });
          },
        },
        { label: 'Открыть лог', click: () => { shell.openPath(LOG_FILE); } },
      ],
    },
  ];

  if (!IS_MAC) {
    template.unshift({
      label: 'Файл', submenu: [
        {
          label: 'О программе',
          click: () => {
            dialog.showMessageBox(mainWindow, {
              type: 'info', title: 'О Умный склад',
              message: `Умный склад v${app.getVersion()}`,
              detail: 'Автономная десктоп-версия системы управления складом.\nРаботает полностью оффлайн.',
            });
          },
        },
        { type: 'separator' }, { role: 'quit', label: 'Выход' },
      ],
    });
  }

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createTray() {
  const iconSize = IS_MAC ? 22 : 32;
  try {
    const iconPath = join(__dirname, '..', 'assets', 'tray.png');
    let icon;
    if (existsSync(iconPath)) {
      icon = nativeImage.createFromPath(iconPath);
    } else {
      icon = nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAPElEQVR4AWP4//8/AyWYYXAZAAkYGJgYkQwYGBg+M4CBgQGJAzExMRqYgYGBgQGJATEaQZqBqAaGowEAb8gD+fE35gQAAAAASUVORK5CYII=');
    }
    tray = new Tray(icon.resize({ width: iconSize, height: iconSize }));
    tray.setToolTip('Умный склад — Open Factory');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Открыть', click: () => { mainWindow.show(); mainWindow.focus(); } },
      { type: 'separator' },
      { label: 'Выход', click: () => { app.isQuiting = true; app.quit(); } },
    ]));
    tray.on('double-click', () => { mainWindow.show(); mainWindow.focus(); });
  } catch {}
}

function setupAutoLaunch() {
  app.setLoginItemSettings({ openAtLogin: true, openAsHidden: true });
}

// ========== ВСТРОЕННЫЙ АГЕНТ ПЕЧАТИ (Print Bridge эмулятор) ==========
// Эмулирует Print Bridge на localhost:37931 — системная печать из десктопа.

let printBridgeServer = null;

function sendBridgeJson(res, statusCode, payload) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function readBridgeJson(req, maxBytes = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (Buffer.byteLength(body) > maxBytes) {
        reject(new Error('Слишком большой запрос печати'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error('Некорректный JSON'));
      }
    });
    req.on('error', reject);
  });
}

async function listSystemPrinters() {
  const sourceWindow = mainWindow && !mainWindow.isDestroyed() ? mainWindow : BrowserWindow.getAllWindows()[0];
  if (!sourceWindow?.webContents?.getPrintersAsync) return [];
  const printers = await sourceWindow.webContents.getPrintersAsync();
  return printers.map((printer) => ({
    name: printer.name,
    displayName: printer.displayName || printer.name,
    isDefault: Boolean(printer.isDefault),
    status: printer.status,
    raw: printer.description || printer.status || 'готов',
  })).filter((printer) => printer.name);
}

function listUsbDevicesFallback() {
  const os = require('os');
  const { execFileSync } = require('child_process');
  const devices = [];

  try {
    if (os.platform() === 'win32') {
      const script = [
        "$items = Get-CimInstance -ClassName Win32_PnPEntity |",
        "Where-Object { $_.ConfigManagerErrorCode -eq 0 -and ($_.Name -match 'printer|print|label|thermal|urovo|zebra|brother|usb|com|lpt') } |",
        "Select-Object Name, DeviceID, Manufacturer;",
        "$items | ConvertTo-Json -Compress",
      ].join(' ');
      const out = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], {
        timeout: 7000,
        encoding: 'utf8',
        windowsHide: true,
      }).trim();
      if (out && out !== 'null') {
        const parsed = JSON.parse(out);
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        return arr.filter(Boolean).slice(0, 30).map((device) => ({
          kind: /COM/i.test(device.Name || '') ? 'COM' : 'USB',
          uri: device.DeviceID || device.Name || '',
          raw: [device.Name, device.Manufacturer].filter(Boolean).join(' · '),
          isUsb: true,
        })).filter((device) => device.uri);
      }
    }

    if (os.platform() === 'darwin' || os.platform() === 'linux') {
      const command = os.platform() === 'darwin' ? 'ioreg' : 'lpinfo';
      const args = os.platform() === 'darwin'
        ? ['-p', 'IOUSB', '-l', '-w', '0']
        : ['-v'];
      const out = execFileSync(command, args, { timeout: 5000, encoding: 'utf8' });
      if (out.trim()) {
        devices.push({ kind: 'USB', uri: 'usb:auto', raw: 'USB-устройства доступны в системе', isUsb: true });
      }
    }
  } catch (err) {
    log(`[print-bridge] usb fallback error: ${err.message}`);
  }

  return devices;
}

function printImageWithElectron({ imageData, title, printer }) {
  return new Promise((resolve, reject) => {
    if (!imageData || !String(imageData).startsWith('data:image/png;base64,')) {
      reject(new Error('Нужен PNG-макет для печати'));
      return;
    }

    const printWindow = new BrowserWindow({
      width: 640,
      height: 360,
      show: false,
      webPreferences: {
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true,
      },
    });

    const cleanup = () => {
      setTimeout(() => {
        try {
          if (!printWindow.isDestroyed()) printWindow.close();
        } catch {}
      }, 500);
    };

    printWindow.webContents.on('did-fail-load', (_event, code, description) => {
      cleanup();
      reject(new Error(`Не удалось подготовить печать: ${description || code}`));
    });

    printWindow.webContents.once('did-finish-load', () => {
      const options = {
        silent: true,
        printBackground: true,
        margins: { marginType: 'none' },
        pageSize: { width: 60000, height: 30000 }, // microns: 60 x 30 mm
      };
      if (printer) options.deviceName = printer;

      printWindow.webContents.print(options, (success, failureReason) => {
        cleanup();
        if (!success) {
          reject(new Error(failureReason || 'Системная печать отклонена'));
          return;
        }
        resolve({ ok: true, printer: printer || 'default' });
      });
    });

    const safeTitle = escapeHtml(title || 'Open-Factory QR');
    const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>${safeTitle}</title>
<style>
  @page { size: 60mm 30mm; margin: 0; }
  html, body { width: 60mm; height: 30mm; margin: 0; padding: 0; overflow: hidden; background: white; }
  body { display: grid; place-items: center; }
  img { display: block; width: 60mm; height: 30mm; object-fit: contain; }
</style></head><body><img src="${imageData}" alt="${safeTitle}"></body></html>`;
    printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).catch((err) => {
      cleanup();
      reject(err);
    });
  });
}

function startPrintBridge() {
  if (printBridgeServer) return;
  try {
    const http = require('http');
    printBridgeServer = http.createServer(async (req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

      if (url.pathname === '/printers' && req.method === 'GET') {
        log('[print-bridge] GET /printers');
        const os = require('os');
        let printers = [];
        let devices = [];
        let platform = `${os.platform()}-${os.arch()}`;
        try {
          printers = await listSystemPrinters();
          devices = listUsbDevicesFallback();
        } catch (e) {
          log(`[print-bridge] scan printers error: ${e.message}`);
        }
        log(`[print-bridge] found ${printers.length} printers, ${devices.length} USB devices`);
        printers.forEach((p) => log(`[print-bridge]   printer: ${p.name}${p.isDefault ? ' (default)' : ''}`));
        devices.forEach((d) => log(`[print-bridge]   device: ${d.uri} (${d.raw})`));
        sendBridgeJson(res, 200, {
          ok: true,
          platform,
          printers,
          devices,
          configuredPrinter: printers.find((p) => p.isDefault)?.name || printers[0]?.name || '',
        });
        return;
      }

      if (url.pathname === '/connect' && req.method === 'POST') {
        const data = await readBridgeJson(req).catch(() => ({}));
        log(`[print-bridge] POST /connect printer=${data.printerName || ''} device=${data.deviceUri || ''}`);
        sendBridgeJson(res, 200, { ok: true, printer: data.printerName || data.deviceUri || 'System_Printer' });
        return;
      }

      if (url.pathname === '/print' && req.method === 'POST') {
        try {
          const data = await readBridgeJson(req);
          log(`[print-bridge] POST /print printer=${data.printer || 'default'} title=${data.title || ''}`);
          const result = await printImageWithElectron({
            imageData: data.imageData,
            title: data.title,
            printer: data.printer,
          });
          sendBridgeJson(res, 200, result);
        } catch (e) {
          log(`[print-bridge] /print error: ${e.message}`);
          sendBridgeJson(res, 500, { ok: false, error: e.message });
        }
        return;
      }

      res.writeHead(404);
      res.end('Not Found');
    });

    printBridgeServer.listen(PRINT_BRIDGE_PORT, '127.0.0.1', () => {
      log(`[print-bridge] server listening on http://127.0.0.1:${PRINT_BRIDGE_PORT}`);
    });

    printBridgeServer.on('error', (err) => {
      log(`[print-bridge] ERROR: ${err.message}`);
      if (err.code === 'EADDRINUSE') {
        log('[print-bridge] port 37931 already in use, Print Bridge might be running externally');
        printBridgeServer = null;
      }
    });
  } catch (err) {
    log(`[print-bridge] failed to start: ${err.message}`);
  }
}

function stopPrintBridge() {
  if (printBridgeServer) {
    try { printBridgeServer.close(); } catch {}
    printBridgeServer = null;
    log('[print-bridge] stopped');
  }
}

// ========== ТОЧКА ВХОДА ==========
app.whenReady().then(() => {
  log('[app] === STARTED ===');
  log(`[app] version=${app.getVersion()}, isPackaged=${app.isPackaged}, platform=${platform()}`);
  log(`[app] resourcesPath=${process.resourcesPath}`);
  log(`[app] execPath=${process.execPath}`);

  setupAutoLaunch();
  createMenu();
  createTray();

  // Регистрируем IPC-обработчики ДО создания окна (нужно для preload)
  const { ipcMain } = require('electron');

  ipcMain.handle('activate-key', async (_event, key) => {
    try {
      const result = await activateKey(key);
      saveActivationKey(key);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.on('start-app', () => {
    startAppAfterActivation();
  });

  createWindow();

  // Проверяем, есть ли сохранённый ключ активации
  const savedKey = getActivationKey();
  if (savedKey) {
    log(`[activation] found saved key: ${savedKey}`);
    showLoadingPlaceholder();
    startPrintBridge();
    startServer();
  } else {
    log('[activation] no saved key, showing activation screen');
    showActivationScreen();
  }
});

app.on('window-all-closed', () => {});
app.on('before-quit', () => { app.isQuiting = true; stopPrintBridge(); stopServer(); });
app.on('activate', () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } });
