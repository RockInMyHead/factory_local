#!/usr/bin/env node

/**
 * Mock Print Bridge Server
 * 
 * Симулирует работу Open-Factory Print Bridge для тестирования печати
 * без реального принтера. Поддерживает все те же HTTP-эндпоинты.
 * 
 * Запуск: node scripts/mock-print-bridge.mjs
 * Опции:
 *   --port       Порт HTTP (по умолчанию 37931)
 *   --fail       Симулировать отказ агента (все запросы возвращают 503)
 *   --printers   Список виртуальных принтеров через запятую
 *   --slow       Добавить задержку ответа в мс (по умолчанию 0)
 *   --log        Формат лога: json | pretty (по умолчанию pretty)
 *   --save-dir   Сохранять принятые PNG в указанную директорию
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

// --- Парсинг аргументов ---
const args = process.argv.slice(2);
const PORT = parseInt(args.find(a => a.startsWith('--port='))?.split('=')[1] || '37931', 10);
const FAIL_MODE = args.includes('--fail');
const VIRTUAL_PRINTERS = (args.find(a => a.startsWith('--printers='))?.split('=')[1] || 'Zebra GK420t,Brother QL-810W,TSC TTP-244 Pro')
  .split(',').map(s => s.trim()).filter(Boolean);
const SLOW_MS = parseInt(args.find(a => a.startsWith('--slow='))?.split('=')[1] || '0', 10);
const LOG_JSON = args.find(a => a.startsWith('--log='))?.split('=')[1] === 'json';
const SAVE_DIR = args.find(a => a.startsWith('--save-dir='))?.split('=')[1] || null;

let printCount = 0;
const startTime = Date.now();

// --- Вспомогательные функции ---

function timestamp() {
  return new Date().toLocaleString('ru-RU', { hour12: false });
}

function log(method, pathname, status, details = '') {
  if (LOG_JSON) {
    console.log(JSON.stringify({
      ts: timestamp(), method, path: pathname, status,
      details, uptime: Date.now() - startTime,
    }));
  } else {
    const color = status < 300 ? '\x1b[32m' : status < 500 ? '\x1b[33m' : '\x1b[31m';
    console.log(
      `\x1b[90m[${timestamp()}]\x1b[0m ${method.padEnd(6)} ${color}${status}\x1b[0m ${pathname}${details ? ` \x1b[90m← ${details}\x1b[0m` : ''}`
    );
  }
}

function json(res, code, data) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  });
  res.end(JSON.stringify(data));
}

function slow(res, code, data) {
  setTimeout(() => json(res, code, data), SLOW_MS);
}

function parseUrl(req) {
  return new URL(req.url || '/', 'http://127.0.0.1');
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > 8 * 1024 * 1024) {
        req.destroy(new Error('Payload too large'));
        reject(new Error('Payload too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (e) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

// --- Обработчики эндпоинтов ---

function handleHealth(res) {
  slow(res, 200, {
    ok: true,
    app: 'Open-Factory Print Bridge (MOCK)',
    version: '1.0.0-mock',
    api: 'ready',
    httpPort: PORT,
    platform: process.platform,
    selectedPrinter: VIRTUAL_PRINTERS[0] || '',
    lastPrint: printCount > 0 ? new Date().toLocaleString('ru-RU') : '',
    lastError: '',
    printsTotal: printCount,
    uptimeMs: Date.now() - startTime,
  });
}

function handlePrinters(res) {
  const printers = VIRTUAL_PRINTERS.map((name, i) => ({
    name,
    raw: `mock:${name.replace(/\s+/g, '_').toLowerCase()}`,
    isDefault: i === 0,
  }));

  slow(res, 200, {
    ok: true,
    app: 'desktop',
    platform: process.platform,
    configuredPrinter: VIRTUAL_PRINTERS[0] || '',
    printers,
    devices: [
      { kind: 'usb', uri: 'usb://mock/vid_0a5f/pid_1234', raw: 'Mock USB Printer', isUsb: true },
    ],
  });
}

async function handlePrint(req, res) {
  const body = await readJson(req);
  const { imageData, title, printer } = body;

  if (!imageData || typeof imageData !== 'string') {
    return slow(res, 400, { error: 'Missing imageData (base64 PNG)' });
  }

  printCount++;

  // Сохраняем PNG, если указана директория
  if (SAVE_DIR) {
    try {
      fs.mkdirSync(SAVE_DIR, { recursive: true });
      const base64Data = imageData.replace(/^data:image\/png;base64,/, '');
      const filename = `print_${Date.now()}_${printCount}.png`;
      fs.writeFileSync(path.join(SAVE_DIR, filename), Buffer.from(base64Data, 'base64'));
      log('POST', '/print', 200, `"${title || 'QR'}" → "${printer || VIRTUAL_PRINTERS[0] || 'default'}" [SAVED: ${filename}]`);
    } catch (err) {
      log('POST', '/print', 200, `"${title || 'QR'}" → "${printer || 'default'}" [SAVE FAILED: ${err.message}]`);
    }
  } else {
    const sizeKB = Math.round(imageData.length / 1024);
    log('POST', '/print', 200, `"${title || 'QR'}" → "${printer || VIRTUAL_PRINTERS[0] || 'default'}" (${sizeKB} KB, #${printCount})`);
  }

  slow(res, 200, {
    ok: true,
    printer: printer || VIRTUAL_PRINTERS[0] || 'default',
    output: `Mock print #${printCount} completed successfully`,
  });
}

function handleRawCheck(req, res) {
  const url = parseUrl(req);
  const ip = url.searchParams.get('ip') || '';
  const port = parseInt(url.searchParams.get('port') || '9100', 10);

  if (!ip) {
    return slow(res, 400, { ok: false, reachable: false, ip: '', port, error: 'IP is required' });
  }

  log('GET', '/raw/check', 200, `${ip}:${port} → reachable (mock)`);
  slow(res, 200, { ok: true, reachable: true, ip, port });
}

async function handleRawPrint(req, res) {
  const body = await readJson(req);
  const { ip, port, command, title } = body;
  const targetPort = port || 9100;

  if (!ip) {
    return slow(res, 400, { ok: false, error: 'Missing IP address' });
  }
  if (!command) {
    return slow(res, 400, { ok: false, error: 'Missing command (TSPL data)' });
  }

  printCount++;
  const lines = command.split(/\r?\n/).filter(l => l.trim());
  log('POST', '/raw/print', 200, `${ip}:${targetPort} — ${lines.length} TSPL строк (#${printCount})`);

  slow(res, 200, {
    ok: true,
    printer: `${ip}:${targetPort}`,
    bytes: Buffer.byteLength(command, 'utf8'),
    mock: true,
  });
}

function notFound(res) {
  slow(res, 404, { error: 'Not found' });
}

// --- HTTP Server ---

const server = http.createServer((req, res) => {
  const url = parseUrl(req);

  // CORS preflight
  if (req.method === 'OPTIONS') {
    return json(res, 200, { ok: true });
  }

  // Simulate failure mode
  if (FAIL_MODE) {
    log(req.method, url.pathname, 503, 'FAIL MODE');
    return json(res, 503, { error: 'Mock agent is in fail mode' });
  }

  try {
    switch (url.pathname) {
      case '/health':
        handleHealth(res);
        break;
      case '/printers':
        handlePrinters(res);
        break;
      case '/print':
        handlePrint(req, res);
        break;
      case '/raw/check':
        handleRawCheck(req, res);
        break;
      case '/raw/print':
        handleRawPrint(req, res);
        break;
      default:
        log(req.method, url.pathname, 404);
        notFound(res);
    }
  } catch (err) {
    log(req.method, url.pathname, 500, err.message);
    json(res, 500, { error: err.message || 'Internal server error' });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  const border = '\x1b[34m' + '═'.repeat(58) + '\x1b[0m';
  console.log(`
${border}
\x1b[1;36m  🔧 Open-Factory Print Bridge (MOCK)
\x1b[0m
  \x1b[90m  Адрес:\x1b[0m       http://127.0.0.1:${PORT}
  \x1b[90m  Принтеры:\x1b[0m    ${VIRTUAL_PRINTERS.join(', ')}
  \x1b[90m  Режим:\x1b[0m       ${FAIL_MODE ? '\x1b[31mFAIL (все запросы отклоняются)\x1b[0m' : '\x1b[32mWORKING\x1b[0m'}
  \x1b[90m  Задержка:\x1b[0m    ${SLOW_MS > 0 ? `${SLOW_MS} мс` : 'нет'}
  \x1b[90m  Сохр. PNG:\x1b[0m   ${SAVE_DIR || 'нет'}
${border}

  \x1b[90m  Доступные эндпоинты:\x1b[0m
    \x1b[33mGET\x1b[0m  /health        — статус агента
    \x1b[33mGET\x1b[0m  /printers      — список принтеров
    \x1b[33mGET\x1b[0m  /raw/check     — проверка RAW-принтера (?ip=&port=)
    \x1b[33mPOST\x1b[0m /print         — печать PNG-изображения
    \x1b[33mPOST\x1b[0m /raw/print     — отправка TSPL-команды

  \x1b[90m  Примеры:\x1b[0m
    curl http://127.0.0.1:${PORT}/health
    curl http://127.0.0.1:${PORT}/printers
    curl -X POST http://127.0.0.1:${PORT}/print \\
      -H 'Content-Type: application/json' \\
      -d '{"imageData":"data:image/png;base64,...","title":"Тест"}'
${border}
`);
});
