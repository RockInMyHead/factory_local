const { app, BrowserWindow } = require('electron');
const { join } = require('node:path');

const webOrigin = 'http://127.0.0.1:3101';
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
  const loadWarehouse = () => {
    contents.loadURL(warehouseUrl).catch((error) => {
      if (error.code === 'ERR_ABORTED' || contents.isDestroyed()) return;
      console.error(`[desktop] ${error.message}`);
      const offline = '<meta charset="utf-8"><title>Умный склад</title><p>Локальный сервер склада недоступен. Проверьте, что он запущен, и откройте приложение снова.</p>';
      contents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(offline)}`).catch(() => {});
    });
  };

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
