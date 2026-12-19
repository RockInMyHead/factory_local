const { app, BrowserWindow, dialog } = require('electron');
const { join } = require('node:path');
const { appendFile } = require('node:fs/promises');
const { startLocalRuntime } = require('./local-runtime.cjs');

const webOrigin = 'http://127.0.0.1:3101';
const warehouseUrl = new URL('/app', webOrigin).href;
let window;
let startup;
let shuttingDown = false;
const profile = join(app.getPath('appData'), 'openfactory-sklad');
require('node:fs').mkdirSync(profile, { recursive: true, mode: 0o700 });
app.setPath('userData', profile);
app.setPath('sessionData', profile);
const dataDir = join(profile, 'local');

function showStatus(message) {
  if (!window || window.isDestroyed()) return;
  const html = `<!doctype html><html lang="ru"><meta charset="utf-8"><title>Умный склад</title><body style="font:16px system-ui;margin:56px"><h1>Умный склад</h1><p>${message}</p></body></html>`;
  return window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(() => {});
}

function skipHome(url) {
  const { origin, pathname } = new URL(url);
  return origin === webOrigin && pathname === '/';
}

async function openWarehouse() {
  window = new BrowserWindow({
    title: 'Умный склад', width: 1440, height: 960, autoHideMenuBar: true,
    icon: join(process.resourcesPath, 'assets', 'icon.png'),
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, preload: join(__dirname, 'preload.cjs') },
  });
  const contents = window.webContents;
  contents.on('will-navigate', (event, url) => {
    if (!skipHome(url)) return;
    event.preventDefault();
    void contents.loadURL(warehouseUrl);
  });
  contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
    if (isMainFrame && skipHome(url)) void contents.loadURL(warehouseUrl);
  });
  contents.on('dom-ready', () => {
    if (contents.getURL().startsWith(webOrigin + '/')) {
      void contents.insertCSS('[role="dialog"][aria-label="Согласие на использование cookie"] { display:none!important }').catch(() => {});
    }
  });
  await showStatus('Подготовка локального склада…');
  try {
    startup = startLocalRuntime(process.resourcesPath, dataDir, message => { void showStatus(message); });
    const runtime = await startup;
    if (shuttingDown || contents.isDestroyed()) return;
    await contents.loadURL(warehouseUrl);
    if (runtime.credentials) {
      await dialog.showMessageBox(window, {
        type: 'info', title: 'Учётная запись директора', message: 'Локальный склад готов',
        detail: `Логин: ${runtime.login}\nПароль: ${runtime.password}\n\nДанные для входа сохранены в:\n${runtime.credentials}`,
      });
    }
  } catch (error) {
    await appendFile(join(dataDir, 'startup.log'), String(error.stack || error) + '\n').catch(() => {});
    if (!shuttingDown) {
      await showStatus('Не удалось запустить локальный склад.');
      dialog.showErrorBox('Ошибка запуска склада', `${error.message}\n\nЖурналы: ${dataDir}`);
    }
  }
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.whenReady().then(openWarehouse);
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', event => {
    if (shuttingDown || !startup) return;
    event.preventDefault();
    shuttingDown = true;
    void startup.then(runtime => runtime.stop()).catch(() => {}).finally(() => app.quit());
  });
} else {
  app.quit();
}
