const { app, BrowserWindow } = require('electron');
const { join } = require('node:path');

const webOrigin = new URL(process.env.SCLAD_SERVER_URL || 'http://127.0.0.1:3101').origin;
const warehouseUrl = new URL('/app', webOrigin).href;
const cookieBannerStyle = '[role="dialog"][aria-label="Согласие на использование cookie"] { display: none !important; }';
let mainWindow;

function isHomePage(url) {
  const { origin, pathname } = new URL(url);
  return origin === webOrigin && pathname === '/';
}

function openWarehouse() {
  mainWindow = new BrowserWindow({
    title: 'Умный склад',
    icon: join(__dirname, '..', 'assets', 'icon.png'),
    width: 1440,
    height: 960,
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: join(__dirname, 'preload.cjs'),
    },
  });

  const contents = mainWindow.webContents;
  let retry;
  let starting = false;
  let launched = false;
  async function loadWarehouse() {
    if (starting || contents.isDestroyed()) return;
    clearTimeout(retry);
    starting = true;
    try {
      const response = await fetch(webOrigin + '/api/health', { signal: AbortSignal.timeout(3000) });
      const health = await response.json();
      if (!response.ok || !health.ok || health.service !== 'smartspace-api') throw Error('Warehouse is starting');
      await contents.loadURL(warehouseUrl);
    } catch (error) {
      if (contents.isDestroyed() || error.code === 'ERR_ABORTED') return;
      console.error('[desktop]', error.cause?.code || error.message);
      if (!launched && webOrigin === 'http://127.0.0.1:3101' && process.platform === 'darwin' && !app.isPackaged && error.cause?.code === 'ECONNREFUSED') {
        const script = join(__dirname, '../../scripts/start-local.sh');
        if (require('node:fs').existsSync(script) && require('node:fs').existsSync(join(__dirname, '../../.env.local'))) {
          launched = true;
          const child = require('node:child_process').spawn('/bin/sh', [script], {
            detached: true, stdio: 'ignore',
            env: { ...process.env, PATH: '/opt/homebrew/bin:/usr/local/bin:' + process.env.PATH },
          });
          child.on('error', err => console.error('[desktop]', err.message));
          child.unref();
        }
      }
      const url = contents.getURL();
      if (!url || url === 'about:blank' || url.startsWith('chrome-error:')) {
        const page = '<meta charset="utf-8"><title>Умный склад</title><p style="font:18px system-ui;text-align:center;margin:20vh auto">Подключаемся к складу…<br>Повторяем попытку каждые 2 секунды.</p>';
        await contents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page)).catch(() => {});
      }
      if (!contents.isDestroyed()) retry = setTimeout(loadWarehouse, 2000);
    } finally {
      starting = false;
    }
  }
  contents.on('did-finish-load', async () => {
    if (new URL(contents.getURL()).origin !== webOrigin) return;
    clearTimeout(retry);
    const ready = await contents.executeJavaScript(`new Promise(resolve => {
      let remaining = 100;
      const timer = setInterval(() => {
        const visible = !!document.querySelector('#root input, #root button, #root canvas');
        if (visible || --remaining === 0) {
          clearInterval(timer);
          resolve({ path: location.pathname, visible });
        }
      }, 100);
    })`).catch(() => null);
    if (ready) console.log('[desktop] UI', ready);
  });
  contents.on('did-fail-load', (_event, code, _message, url, mainFrame) => {
    if (mainFrame && code !== -3 && !starting && url.startsWith(webOrigin + '/')) {
      clearTimeout(retry);
      retry = setTimeout(loadWarehouse, 2000);
    }
  });
  contents.once('destroyed', () => clearTimeout(retry));

  contents.on('will-navigate', (event, url) => {
    if (!isHomePage(url)) return;
    event.preventDefault();
    loadWarehouse();
  });

  contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
    if (isMainFrame && isHomePage(url)) loadWarehouse();
  });

  contents.on('did-navigate', (_event, url, statusCode) => {
    const { origin, pathname } = new URL(url);
    if (origin === webOrigin) console.log(`[desktop] ${origin}${pathname} HTTP ${statusCode}`);
  });

  contents.on('dom-ready', () => {
    if (new URL(contents.getURL()).origin !== webOrigin) return;
    contents.insertCSS(cookieBannerStyle).catch((error) => {
      if (!contents.isDestroyed()) console.error(`[desktop] ${error.message}`);
    });
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  loadWarehouse();
}

app.whenReady().then(() => {
  openWarehouse();
  app.on('activate', () => {
    if (!mainWindow) openWarehouse();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
