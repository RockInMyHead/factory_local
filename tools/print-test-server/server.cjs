#!/usr/bin/env node

/**
 * Open-Factory Print Bridge — Mock Test Server
 *
 * Полная эмуляция Print Bridge для тестирования печати:
 * - HTTP на порту 37931
 * - Поддерживает все endpoints: /health, /printers, /print, /raw/check, /raw/print
 * - Сохраняет отправленные PNG и TSPL в папку prints/
 * - Содержит встроенный Web UI для тестирования на /
 *
 * Запуск: node server.js
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const url = require('node:url');
const net = require('node:net');

const PORT = 37931;
const PRINTS_DIR = path.join(__dirname, 'prints');
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const DEFAULT_RAW_PORT = 9100;

// --- Инициализация ---
if (!fs.existsSync(PRINTS_DIR)) fs.mkdirSync(PRINTS_DIR, { recursive: true });

const printHistory = [];

function logToServer(...args) {
  const ts = new Date().toLocaleString('ru-RU');
  console.log(`[${ts}]`, ...args);
}

function sendJson(res, code, body) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  });
  res.end(JSON.stringify(body));
}

function sendHtml(res, html) {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

function sendFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.png': 'image/png',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
  }[ext] || 'application/octet-stream';

  try {
    const content = fs.readFileSync(filePath);
    res.writeHead(200, { 'Content-Type': mime, 'Access-Control-Allow-Origin': '*' });
    res.end(content);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Error('Body too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

// --- Моковые принтеры ---
const MOCK_PRINTERS = [
  { name: 'Zebra ZD421', raw: 'driver: ZDesigner Driver · port: USB001 · ready', isDefault: true },
  { name: 'Zebra GK420d', raw: 'driver: ZDesigner Driver · port: USB002 · ready', isDefault: false },
  { name: 'Brother QL-820NWB', raw: 'driver: Brother QL-820NWB · port: 192.168.1.50 · ready', isDefault: false },
  { name: 'TSC TTP-244 Pro', raw: 'driver: TSC TTP-244 · port: LPT1 · ready', isDefault: false },
  { name: 'Xprinter XP-365B', raw: 'driver: Xprinter XP-365B · port: USB003 · ready', isDefault: false },
];

const MOCK_DEVICES = [
  { kind: 'usb', uri: 'usb://0483/5740?sn=123ABC', raw: 'TSC TTP-244 Pro USB', isUsb: true },
  { kind: 'usb', uri: 'usb://0A5F/00A6?sn=456DEF', raw: 'Zebra ZD421 USB', isUsb: true },
  { kind: 'network', uri: 'socket://192.168.1.50:9100', raw: 'Brother QL-820NWB network', isUsb: false },
  { kind: 'network', uri: 'socket://192.168.1.51:9100', raw: 'Zebra ZD421 network', isUsb: false },
];

// --- Сохранение принт-джоба ---
function savePrintJob(type, data, metadata) {
  const id = `print_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const safeTitle = (metadata.title || 'print').replace(/[^a-zA-Z0-9а-яА-Я_-]/g, '_').slice(0, 40);

  const job = {
    id,
    type,
    timestamp: new Date().toISOString(),
    metadata,
    files: {},
  };

  if (type === 'raw') {
    const filePath = path.join(PRINTS_DIR, `${ts}_${safeTitle}_${id}.tspl`);
    fs.writeFileSync(filePath, data, 'utf8');
    job.files.tspl = filePath;
    logToServer(`[RAW] Сохранена TSPL команда (${data.length} байт) -> ${path.basename(filePath)}`);
  }

  if (type === 'image') {
    const base64Data = data.replace(/^data:image\/png;base64,/, '');
    const filePath = path.join(PRINTS_DIR, `${ts}_${safeTitle}_${id}.png`);
    fs.writeFileSync(filePath, Buffer.from(base64Data, 'base64'));
    job.files.png = filePath;
    logToServer(`[PNG] Сохранена этикетка (${base64Data.length} байт) -> ${path.basename(filePath)}`);
  }

  printHistory.push(job);
  if (printHistory.length > 100) printHistory.shift();
  return job;
}

// --- Эндпоинты ---
function handleRequest(req, res) {
  const parsed = new url.URL(req.url || '/', 'http://127.0.0.1');
  const pathname = parsed.pathname;

  // CORS preflight
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }

  // Статика: встроенный тестовый UI
  if (req.method === 'GET' && pathname === '/') {
    return serveTestUI(req, res);
  }
  if (req.method === 'GET' && pathname === '/api/test-data') {
    return handleTestData(req, res);
  }
  if (req.method === 'GET' && pathname === '/api/prints') {
    return sendJson(res, 200, { ok: true, prints: printHistory });
  }
  if (req.method === 'GET' && pathname.startsWith('/prints/')) {
    const fileName = path.basename(pathname);
    const filePath = path.join(PRINTS_DIR, fileName);
    return sendFile(res, filePath);
  }

  // --- Print Bridge API endpoints ---

  // GET /health
  if (req.method === 'GET' && pathname === '/health') {
    return sendJson(res, 200, {
      ok: true,
      app: 'Open-Factory Print Bridge (MOCK)',
      version: '1.0.0-test',
      api: 'ready',
      httpPort: PORT,
      platform: process.platform,
      selectedPrinter: 'Zebra ZD421',
      lastPrint: printHistory.length > 0 ? printHistory[printHistory.length - 1].timestamp : '',
      lastError: '',
      update: 'mock-server',
    });
  }

  // GET /printers
  if (req.method === 'GET' && pathname === '/printers') {
    return sendJson(res, 200, {
      ok: true,
      app: 'desktop',
      platform: process.platform,
      configuredPrinter: 'Zebra ZD421',
      printers: MOCK_PRINTERS,
      devices: MOCK_DEVICES,
    });
  }

  // GET /raw/check?ip=...&port=...
  if (req.method === 'GET' && pathname === '/raw/check') {
    const ip = parsed.searchParams.get('ip') || '';
    const port = Number(parsed.searchParams.get('port') || DEFAULT_RAW_PORT);

    // Пытаемся реально проверить соединение
    const socket = net.createConnection({ host: ip, port, timeout: 3000 });
    const timer = setTimeout(() => {
      socket.destroy();
      sendJson(res, 502, { ok: false, reachable: false, ip, port, error: 'RAW printer is not reachable' });
    }, 3500);

    socket.once('connect', () => {
      clearTimeout(timer);
      socket.end();
      sendJson(res, 200, { ok: true, reachable: true, ip, port });
    });
    socket.once('error', () => {
      clearTimeout(timer);
      sendJson(res, 502, { ok: false, reachable: false, ip, port, error: 'RAW printer is not reachable' });
    });
    return;
  }

  // POST /raw/print
  if (req.method === 'POST' && pathname === '/raw/print') {
    readJson(req).then((body) => {
      const command = body.command || body.raw || body.tspl || '';
      const title = body.title || 'RAW test';

      if (!command) {
        return sendJson(res, 400, { ok: false, error: 'TSPL command is empty' });
      }

      // Пробуем реально отправить на принтер если IP указан
      const ip = body.ip;
      const port = Number(body.port || DEFAULT_RAW_PORT);

      if (ip) {
        const data = Buffer.from(command, 'utf8');
        const socket = net.createConnection({ host: ip, port, timeout: 5000 });
        const timer = setTimeout(() => {
          socket.destroy();
          // Сохраняем даже при таймауте
          const job = savePrintJob('raw', command, { title, ip, port, status: 'timeout' });
          sendJson(res, 502, { ok: false, printer: `${ip}:${port}`, error: 'RAW printer timeout', savedAs: job.id });
        }, 6000);

        socket.once('connect', () => {
          clearTimeout(timer);
          socket.write(data, () => socket.end());
        });
        socket.once('close', (hadError) => {
          if (!hadError) {
            const job = savePrintJob('raw', command, { title, ip, port, status: 'sent' });
            logToServer(`[RAW] TSPL отправлен на ${ip}:${port} (${data.length} байт)`);
            sendJson(res, 200, { ok: true, printer: `${ip}:${port}`, bytes: data.length, savedAs: job.id });
          }
        });
        socket.once('error', (err) => {
          clearTimeout(timer);
          const job = savePrintJob('raw', command, { title, ip, port, status: 'error', error: err.message });
          sendJson(res, 502, { ok: false, printer: `${ip}:${port}`, error: err.message, savedAs: job.id });
        });
      } else {
        // Без IP — просто сохраняем
        const job = savePrintJob('raw', command, { title, status: 'saved' });
        sendJson(res, 200, { ok: true, printer: 'mock-raw-printer', bytes: command.length, savedAs: job.id });
      }
    }).catch((e) => {
      sendJson(res, 400, { ok: false, error: e.message });
    });
    return;
  }

  // POST /print
  if (req.method === 'POST' && pathname === '/print') {
    readJson(req).then((body) => {
      const imageData = body.imageData || '';
      const title = body.title || 'QR label';
      const printer = body.printer || '';

      if (!imageData || !imageData.startsWith('data:image/png;base64,')) {
        return sendJson(res, 400, { error: 'Нужен PNG-макет в imageData (data:image/png;base64,...)' });
      }

      const job = savePrintJob('image', imageData, { title, printer, status: 'saved' });
      logToServer(`[PNG] Изображение отправлено на принтер "${printer || 'default'}" -> ${path.basename(job.files.png)}`);

      sendJson(res, 200, {
        ok: true,
        printer: printer || 'mock-printer',
        output: job.id,
      });
    }).catch((e) => {
      sendJson(res, 500, { error: e.message });
    });
    return;
  }

  // POST /connect
  if (req.method === 'POST' && pathname === '/connect') {
    readJson(req).then((body) => {
      const deviceUri = body.deviceUri || '';
      const printerName = body.printerName || 'Urovo_K329';
      logToServer(`[CONNECT] USB устройство ${deviceUri} -> ${printerName}`);
      sendJson(res, 200, { printer: printerName });
    }).catch((e) => {
      sendJson(res, 500, { error: e.message });
    });
    return;
  }

  // 404
  sendJson(res, 404, { error: 'Not found' });
}

// --- Тестовые данные ---
const TEST_OBJECT_DATA = {
  objectType: 'pallet',
  objectId: 'PAL-001',
  name: 'Подшипники SKF 6205-2RS',
  qrValue: 'https://open-factory.ru/warehouse/item/PAL-001',
  company: 'ООО "ТехСнаб"',
  location: 'Стеллаж A-12, уровень 3',
  dimensions: '1200x800x1200 мм',
  quantity: '24',
  weight: '480 кг',
  contentsCount: '4 коробки',
  printedAt: new Date().toLocaleString('ru-RU'),
};

function handleTestData(req, res) {
  sendJson(res, 200, TEST_OBJECT_DATA);
}

// --- Тестовый UI ---
function serveTestUI(req, res) {
  const indexPath = path.join(PUBLIC_DIR, 'index.html');
  if (fs.existsSync(indexPath)) {
    return sendFile(res, indexPath);
  }

  // Встроенный UI (если нет файла public/index.html)
  sendHtml(res, getBuiltInTestUI());
}

// Встроенный HTML (запасной вариант, если файла нет)
function getBuiltInTestUI() {
  // Этот код будет в public/index.html
  return '<html><body><h1>Print Test Server</h1><p>Установите public/index.html</p></body></html>';
}

// --- Поиск свободного порта ---
function findAvailablePort(startPort, cb) {
  const server = net.createServer();
  server.listen(startPort, '127.0.0.1', () => {
    const port = server.address().port;
    server.close(() => cb(port));
  });
  server.on('error', () => {
    findAvailablePort(startPort + 1, cb);
  });
}

// --- Запуск ---
function start() {
  findAvailablePort(PORT, (port) => {
    http.createServer(handleRequest).listen(port, '127.0.0.1', () => {
      console.log('');
      console.log('╔══════════════════════════════════════════════════╗');
      console.log('║    🖨  Open-Factory Print Bridge — MOCK SERVER   ║');
      console.log('╠══════════════════════════════════════════════════╣');
      console.log(`║  HTTP:  http://127.0.0.1:${port}                    ║`);
      console.log('║                                                  ║');
      console.log('║  Endpoints:                                      ║');
      console.log(`║    GET  /health        — статус сервера           ║`);
      console.log(`║    GET  /printers      — список принтеров         ║`);
      console.log(`║    GET  /raw/check     — проверка RAW принтера   ║`);
      console.log(`║    POST /raw/print     — отправка TSPL           ║`);
      console.log(`║    POST /print         — печать PNG-изображения   ║`);
      console.log(`║    POST /connect       — USB подключение         ║`);
      console.log(`║    GET  /api/test-data — тестовые данные          ║`);
      console.log(`║    GET  /api/prints    — история печати           ║`);
      console.log(`║    GET  /              — тестовый Web UI          ║`);
      console.log('║                                                  ║');
      console.log(`║  Печать сохраняется в: ${path.relative(process.cwd(), PRINTS_DIR)}`);
      console.log('╚══════════════════════════════════════════════════╝');
      console.log('');
    });
  });
}

start();
