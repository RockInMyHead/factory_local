#!/usr/bin/env node

/**
 * 🖨️  Print Test Utility — быстрая проверка системы печати
 *
 * Использование:
 *   node scripts/test-print.mjs help             — справка
 *   node scripts/test-print.mjs bridge [host]    — проверить Print Bridge
 *   node scripts/test-print.mjs printers [host]  — список принтеров
 *   node scripts/test-print.mjs all [host]       — все проверки
 *   node scripts/test-print.mjs mock [port]      — запустить mock-сервер
 *   node scripts/test-print.mjs unit             — запустить unit-тесты
 */

import http from 'node:http';
import { execSync, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const command = args[0] || 'help';

function fmtOk(msg) {
  console.log(`  \x1b[32m✓\x1b[0m ${msg}`);
}

function fmtWarn(msg) {
  console.log(`  \x1b[33m⚠\x1b[0m ${msg}`);
}

function fmtErr(msg) {
  console.log(`  \x1b[31m✗\x1b[0m ${msg}`);
}

function fmtLabel(label, value) {
  console.log(`  \x1b[90m  ${label}:\x1b[0m ${value}`);
}

// ─── HTTP helper ───

function httpGet(url, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(data) });
        } catch {
          resolve({ status: res.statusCode, data: null, raw: data });
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
  });
}

// ─── 1. Bridge Health ───

async function checkBridge(host) {
  console.log('\n  \x1b[1m🔌 Проверка Print Bridge\x1b[0m');
  console.log(`  \x1b[90m  Хост: ${host}\x1b[0m`);
  console.log('  \x1b[90m' + '─'.repeat(46) + '\x1b[0m');

  try {
    const { status, data } = await httpGet(`http://${host}/health`);
    if (status === 200 && data?.ok) {
      fmtOk(`Агент доступен (v${data.version || '?'})`);
      fmtLabel('Статус', data.api || '?');
      fmtLabel('Платформа', data.platform || '?');
      fmtLabel('Принтер', data.selectedPrinter || 'не выбран');
      fmtLabel('Печатей', data.printsTotal ?? (data.lastPrint ? 'есть' : 'нет'));
      return true;
    }
    fmtWarn(`Агент ответил кодом ${status}: ${JSON.stringify(data).slice(0, 120)}`);
    return false;
  } catch (err) {
    fmtErr(`Агент недоступен: ${err.message.includes('ECONNREFUSED') ? 'подключение отклонено' : err.message}`);
    fmtWarn('Запустите mock-сервер:');
    console.log('    \x1b[33mnode scripts/mock-print-bridge.mjs\x1b[0m');
    return false;
  }
}

// ─── 2. Printers ───

async function listPrinters(host) {
  console.log('\n  \x1b[1m🖨️  Доступные принтеры\x1b[0m');
  console.log(`  \x1b[90m  Хост: ${host}\x1b[0m`);
  console.log('  \x1b[90m' + '─'.repeat(46) + '\x1b[0m');

  try {
    const { status, data } = await httpGet(`http://${host}/printers`);
    if (status === 200 && data?.ok) {
      if (data.printers?.length) {
        fmtOk(`${data.printers.length} принтер(ов) найдено`);
        data.printers.forEach((p, i) => {
          const def = p.isDefault ? ' \x1b[36m[по умолчанию]\x1b[0m' : '';
          console.log(`    ${i + 1}. \x1b[33m${p.name}\x1b[0m${def}`);
        });
      } else {
        fmtWarn('Принтеры не найдены');
      }
      if (data.devices?.length) {
        console.log(`    \x1b[90mUSB-устройства: ${data.devices.length}\x1b[0m`);
      }
      return true;
    }
    fmtErr(`Ошибка: ${data?.error || `HTTP ${status}`}`);
    return false;
  } catch (err) {
    fmtErr(`Не удалось получить список: ${err.message}`);
    return false;
  }
}

// ─── 3. Mock server ───

function startMock(port) {
  const mockPath = path.join(__dirname, 'mock-print-bridge.mjs');
  console.log(`\n  \x1b[1m🚀 Запуск mock-сервера на порту ${port}\x1b[0m\n`);
  const child = spawn('node', [mockPath, `--port=${port}`], {
    stdio: 'inherit',
    cwd: path.resolve(__dirname, '..'),
  });
  child.on('exit', (code) => {
    process.exit(code ?? 0);
  });
}

// ─── 4. Unit tests ───

function runUnitTests() {
  console.log('\n  \x1b[1m🧪 Запуск unit-тестов печати\x1b[0m\n');
  const projectRoot = path.resolve(__dirname, '..');
  try {
    execSync('npx vitest run src/lib/__tests__/', {
      cwd: projectRoot,
      stdio: 'inherit',
    });
  } catch {
    process.exit(1);
  }
}

// ─── 5. TSPL preview (no import needed) ───

function showTsplPreview() {
  const { buildTsplLabel } = (() => {
    // Inline-версия для CLI
    function escapeTsplText(value) {
      return String(value || '').replace(/"/g, "'").replace(/[\r\n\t]+/g, ' ').trim();
    }
    function buildTsplLabel(input) {
      const title = escapeTsplText(input.title).slice(0, 28);
      const subtitle = escapeTsplText(input.subtitle).slice(0, 30);
      const qrValue = escapeTsplText(input.qrValue).slice(0, 700);
      const footer = escapeTsplText(input.footer).slice(0, 32);
      return [
        'SIZE 60 mm,30 mm',
        'GAP 2 mm,0 mm',
        'DENSITY 8',
        'SPEED 3',
        'DIRECTION 1',
        'CLS',
        'BOX 12,12,468,228,2',
        `TEXT 28,32,"3",0,1,1,"${title}"`,
        `TEXT 28,78,"2",0,1,1,"${subtitle}"`,
        `QRCODE 316,34,L,4,A,0,"${qrValue}"`,
        `TEXT 28,186,"1",0,1,1,"${footer}"`,
        'PRINT 1',
        '',
      ].join('\r\n');
    }
    return { buildTsplLabel };
  })();

  console.log('\n  \x1b[1m📄 TSPL-метка (60×30 мм)\x1b[0m');
  console.log('  \x1b[90m' + '─'.repeat(46) + '\x1b[0m');

  const label = buildTsplLabel({
    title: 'Товар A-001',
    subtitle: 'QR',
    qrValue: 'https://open-factory.ru/items/A001',
    footer: 'open-factory.ru',
  });

  fmtOk(`Сгенерировано ${label.length} байт, ${label.split('\r\n').length} строк`);
  console.log('');
  label.split('\r\n').forEach(line => console.log(`  \x1b[90m│\x1b[0m ${line}`));
  console.log('');
}

// ─── Help ───

function showHelp() {
  console.log(`
\x1b[1;36m═══════════════════════════════════════
  🖨️  Print Test Utility
═══════════════════════════════════════\x1b[0m

  \x1b[90mПроверка связи с Print Bridge:\x1b[0m
    \x1b[33mnode scripts/test-print.mjs bridge [host]\x1b[0m
    \x1b[90m→ проверяет /health на http://host/ (по умолч. 127.0.0.1:37931)\x1b[0m

  \x1b[90mСписок принтеров:\x1b[0m
    \x1b[33mnode scripts/test-print.mjs printers [host]\x1b[0m

  \x1b[90mПолная проверка:\x1b[0m
    \x1b[33mnode scripts/test-print.mjs all [host]\x1b[0m

  \x1b[90mMock-сервер (без реального принтера):\x1b[0m
    \x1b[33mnode scripts/mock-print-bridge.mjs\x1b[0m
    \x1b[33mnode scripts/mock-print-bridge.mjs --port=37931 --slow=500\x1b[0m
    \x1b[33mnode scripts/mock-print-bridge.mjs --fail\x1b[0m
    \x1b[33mnode scripts/mock-print-bridge.mjs --printers="Zebra GK420t,Brother QL-810W"\x1b[0m
    \x1b[33mnode scripts/mock-print-bridge.mjs --save-dir=./test-prints\x1b[0m

  \x1b[90mUnit-тесты (vitest):\x1b[0m
    \x1b[33mnode scripts/test-print.mjs unit\x1b[0m
    \x1b[33mnpm run test:print\x1b[0m

  \x1b[90mПревью TSPL:\x1b[0m
    \x1b[33mnode scripts/test-print.mjs tspl\x1b[0m
`);
}

// ─── Main ───

async function main() {
  const host = args[1] || '127.0.0.1:37931';

  switch (command) {
    case 'tspl':
      showTsplPreview();
      break;

    case 'bridge':
      await checkBridge(host);
      break;

    case 'printers':
      await listPrinters(host);
      break;

    case 'all':
      console.log('\n\x1b[1;36m═══════════════════════════════════════');
      console.log('  🖨️  Полная проверка системы печати');
      console.log('═══════════════════════════════════════\x1b[0m');
      showTsplPreview();
      await checkBridge(host);
      await listPrinters(host);
      break;

    case 'mock':
      startMock(args[1] || '37931');
      break;

    case 'unit':
      runUnitTests();
      break;

    default:
      showHelp();
  }
}

main().catch((err) => {
  console.error('\x1b[31mОшибка:\x1b[0m', err.message);
  process.exit(1);
});
