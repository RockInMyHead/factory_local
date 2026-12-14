import http from 'node:http';
import https from 'node:https';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, platform, tmpdir } from 'node:os';

const PORT = Number(process.env.QR_PRINT_AGENT_PORT || 37931);
const HTTPS_PORT = Number(process.env.QR_PRINT_AGENT_HTTPS_PORT || 37932);
const PRINTER = process.env.QR_PRINTER_NAME || 'Urovo_K329';
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const DEFAULT_MODEL = process.env.QR_PRINTER_MODEL || 'drv:///sample.drv/zebra.ppd';
const CERT_DIR = process.env.QR_PRINT_AGENT_CERT_DIR || join(homedir(), '.open-factory', 'qr-print-agent');
const CERT_PATH = process.env.QR_PRINT_AGENT_CERT || join(CERT_DIR, 'localhost.crt');
const KEY_PATH = process.env.QR_PRINT_AGENT_KEY || join(CERT_DIR, 'localhost.key');
const IS_WINDOWS = platform() === 'win32';

function send(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  });
  res.end(JSON.stringify(body));
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, args, options, (error, stdout, stderr) => {
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

function runPowerShell(script, options = {}) {
  return run(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { timeout: 15000, ...options },
  );
}

function toArray(value) {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function parsePrinters(stdout) {
  const printers = [];
  let defaultPrinter = '';
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const printerMatch = line.match(/^printer\s+(\S+)\s+/i) || line.match(/^принтер\s+(\S+)\s+/i);
    if (printerMatch) {
      printers.push({
        name: printerMatch[1],
        raw: line,
        isDefault: false,
      });
      continue;
    }
    const defaultMatch = line.match(/system default destination:\s*(\S+)/i) || line.match(/назначение системы по умолчанию:\s*(\S+)/i);
    if (defaultMatch) defaultPrinter = defaultMatch[1];
  }
  return printers.map((printer) => ({
    ...printer,
    isDefault: printer.name === defaultPrinter,
  }));
}

function parseDevices(stdout) {
  return String(stdout || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [kind, ...rest] = line.split(/\s+/);
      const uri = rest.join(' ');
      return {
        kind,
        uri,
        raw: line,
        isUsb: /^direct$/i.test(kind) && /^usb:\/\//i.test(uri),
      };
    });
}

function parseWindowsPrinters(stdout) {
  try {
    const rows = toArray(JSON.parse(String(stdout || '[]')));
    return rows
      .filter((row) => row?.Name)
      .map((row) => ({
        name: String(row.Name),
        raw: [
          row.DriverName ? `driver: ${row.DriverName}` : '',
          row.PortName ? `port: ${row.PortName}` : '',
          row.WorkOffline ? 'offline' : 'ready',
        ].filter(Boolean).join(' · '),
        isDefault: Boolean(row.Default),
      }));
  } catch {
    return [];
  }
}

function parseWindowsDevices(stdout) {
  try {
    const rows = toArray(JSON.parse(String(stdout || '[]')));
    return rows
      .filter((row) => row?.Name || row?.FriendlyName)
      .map((row) => {
        const name = String(row.Name || row.FriendlyName || 'USB device');
        const instanceId = String(row.InstanceId || '');
        const kind = String(row.Class || 'device');
        return {
          kind,
          uri: instanceId || name,
          raw: [name, instanceId].filter(Boolean).join(' · '),
          isUsb: /usb/i.test(instanceId) || /usb/i.test(kind) || /printer/i.test(kind),
        };
      });
  } catch {
    return [];
  }
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Error('Слишком большой макет печати');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

async function writeImageToTemp(imageData) {
  let tempDir = '';
  let filePath = '';
  const image = Buffer.from(imageData.slice('data:image/png;base64,'.length), 'base64');
  if (image.length < 100 || image.length > 5 * 1024 * 1024) {
    throw new Error('Некорректный размер PNG-макета');
  }
  tempDir = mkdtempSync(join(tmpdir(), 'smartspace-local-qr-'));
  filePath = join(tempDir, 'qr-label.png');
  writeFileSync(filePath, image);
  return { tempDir, filePath };
}

function cleanupTemp(tempDir, filePath) {
  if (filePath) {
    try { unlinkSync(filePath); } catch {}
  }
  if (tempDir) {
    try { rmdirSync(tempDir); } catch {}
  }
}

async function handlePrinters(_req, res) {
  try {
    if (IS_WINDOWS) {
      const [printerResult, deviceResult] = await Promise.all([
        runPowerShell(`
          Get-CimInstance Win32_Printer |
            Select-Object Name,Default,DriverName,PortName,WorkOffline |
            ConvertTo-Json -Compress
        `).catch((e) => ({ stdout: `${e.stdout || ''}\n${e.stderr || ''}`, stderr: e.stderr || '' })),
        runPowerShell(`
          Get-PnpDevice -PresentOnly |
            Where-Object { $_.Class -in @('Printer','USB') -or $_.InstanceId -match '^USB' } |
            Select-Object Name,FriendlyName,Class,InstanceId,Status |
            ConvertTo-Json -Compress
        `).catch((e) => ({ stdout: `${e.stdout || ''}\n${e.stderr || ''}`, stderr: e.stderr || '' })),
      ]);
      return send(res, 200, {
        ok: true,
        platform: 'windows',
        configuredPrinter: PRINTER,
        printers: parseWindowsPrinters(printerResult.stdout),
        devices: parseWindowsDevices(deviceResult.stdout),
      });
    }

    const [printerResult, deviceResult] = await Promise.all([
      run('lpstat', ['-p', '-d']).catch((e) => ({ stdout: `${e.stdout || ''}\n${e.stderr || ''}`, stderr: e.stderr || '' })),
      run('lpinfo', ['-v']).catch((e) => ({ stdout: `${e.stdout || ''}\n${e.stderr || ''}`, stderr: e.stderr || '' })),
    ]);
    send(res, 200, {
      ok: true,
      platform: platform(),
      configuredPrinter: PRINTER,
      printers: parsePrinters(printerResult.stdout),
      devices: parseDevices(deviceResult.stdout),
    });
  } catch (e) {
    send(res, 500, { error: e?.message || 'Не удалось просканировать принтеры' });
  }
}

async function handleConnect(req, res) {
  try {
    const body = await readJson(req);
    const deviceUri = String(body.deviceUri || '').trim();
    const printerName = String(body.printerName || PRINTER || 'OpenFactory_QR').replace(/[^\w.-]+/g, '_').slice(0, 64);
    const model = String(body.model || DEFAULT_MODEL).trim();
    if (!deviceUri) return send(res, 400, { error: 'Нужен deviceUri' });

    if (IS_WINDOWS) {
      const printers = parseWindowsPrinters((await runPowerShell(`
        Get-CimInstance Win32_Printer |
          Select-Object Name,Default,DriverName,PortName,WorkOffline |
          ConvertTo-Json -Compress
      `)).stdout);
      const printer = printers.find((item) => item.name === printerName) || printers.find((item) => item.name === deviceUri);
      if (!printer) {
        return send(res, 400, {
          error: 'Windows видит USB-устройство, но принтер ещё не установлен в системе. Добавьте драйвер принтера в Windows, затем нажмите «Сканировать устройства».',
        });
      }
      await run('rundll32.exe', ['printui.dll,PrintUIEntry', '/y', '/n', printer.name], { timeout: 15000 });
      return send(res, 200, { ok: true, printer: printer.name });
    }

    if (!/^usb:\/\//i.test(deviceUri)) return send(res, 400, { error: 'Автоподключение разрешено только для USB-принтера' });

    await run('lpadmin', ['-p', printerName, '-E', '-v', deviceUri, '-m', model], { timeout: 15000 });
    await run('lpoptions', ['-d', printerName], { timeout: 10000 });
    send(res, 200, { ok: true, printer: printerName });
  } catch (e) {
    send(res, 500, {
      error: e?.message || 'Не удалось подключить принтер',
      stdout: e?.stdout || '',
      stderr: e?.stderr || '',
    });
  }
}

async function handlePrint(req, res) {
  let tempDir = '';
  let filePath = '';
  try {
    const body = await readJson(req);
    const imageData = typeof body.imageData === 'string' ? body.imageData : '';
    const title = String(body.title || 'QR').slice(0, 120);
    const printer = String(body.printer || PRINTER).trim() || PRINTER;
    if (!imageData.startsWith('data:image/png;base64,')) {
      return send(res, 400, { error: 'Нужен PNG-макет QR в imageData' });
    }

    const temp = await writeImageToTemp(imageData);
    tempDir = temp.tempDir;
    filePath = temp.filePath;

    const result = IS_WINDOWS
      ? await printImageWindows(filePath, printer)
      : await run(
        'lp',
        [
          '-d',
          printer,
          '-t',
          title,
          '-o',
          'media=Custom.60x30mm',
          '-o',
          'fit-to-page',
          '-o',
          'position=center',
          filePath,
        ],
        { timeout: 15000 },
      );
    send(res, 200, {
      ok: true,
      printer,
      output: String(result.stdout || '').trim(),
    });
  } catch (e) {
    send(res, 500, {
      error: e?.message || 'Не удалось отправить QR на локальный принтер',
      stdout: e?.stdout || '',
      stderr: e?.stderr || '',
    });
  } finally {
    cleanupTemp(tempDir, filePath);
  }
}

async function printImageWindows(filePath, printer) {
  const safePath = String(filePath).replace(/'/g, "''");
  const safePrinter = String(printer || '').replace(/'/g, "''");
  const script = `
    Add-Type -AssemblyName System.Drawing
    $path = '${safePath}'
    $printer = '${safePrinter}'
    $image = [System.Drawing.Image]::FromFile($path)
    try {
      $doc = New-Object System.Drawing.Printing.PrintDocument
      if ($printer) { $doc.PrinterSettings.PrinterName = $printer }
      if (-not $doc.PrinterSettings.IsValid) { throw "Принтер '$printer' недоступен в Windows" }
      $doc.DocumentName = 'Open-Factory QR'
      $doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins 0,0,0,0
      $doc.add_PrintPage({
        param($sender, $event)
        $bounds = $event.MarginBounds
        if ($bounds.Width -le 0 -or $bounds.Height -le 0) { $bounds = $event.PageBounds }
        $event.Graphics.DrawImage($image, $bounds)
        $event.HasMorePages = $false
      })
      $doc.Print()
      Write-Output "sent"
    } finally {
      $image.Dispose()
    }
  `;
  return runPowerShell(script, { timeout: 20000 });
}

function requestHandler(req, res) {
  if (req.method === 'OPTIONS') return send(res, 200, { ok: true });
  if (req.method === 'GET' && req.url === '/health') {
    return send(res, 200, { ok: true, platform: IS_WINDOWS ? 'windows' : platform(), printer: PRINTER, httpPort: PORT, httpsPort: HTTPS_PORT });
  }
  if (req.method === 'GET' && req.url === '/printers') {
    void handlePrinters(req, res);
    return;
  }
  if (req.method === 'POST' && req.url === '/connect') {
    void handleConnect(req, res);
    return;
  }
  if (req.method === 'POST' && req.url === '/print') {
    void handlePrint(req, res);
    return;
  }
  send(res, 404, { error: 'Not found' });
}

const server = http.createServer(requestHandler);

server.listen(PORT, '127.0.0.1', () => {
  console.log(`SmartSpace QR print agent: http://127.0.0.1:${PORT} -> ${PRINTER}`);
});

function ensureCertificate() {
  if (existsSync(CERT_PATH) && existsSync(KEY_PATH)) return true;
  mkdirSync(CERT_DIR, { recursive: true });
  const opensslConfigPath = join(CERT_DIR, 'localhost-openssl.cnf');
  writeFileSync(opensslConfigPath, `
[req]
default_bits = 2048
prompt = no
default_md = sha256
distinguished_name = dn
x509_extensions = v3_req

[dn]
CN = localhost
O = Open-Factory

[v3_req]
subjectAltName = @alt_names
keyUsage = critical, digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth

[alt_names]
DNS.1 = localhost
IP.1 = 127.0.0.1
`);
  try {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-nodes',
        '-newkey',
        'rsa:2048',
        '-keyout',
        KEY_PATH,
        '-out',
        CERT_PATH,
        '-days',
        '825',
        '-config',
        opensslConfigPath,
      ],
      { stdio: 'ignore' },
    );
    return existsSync(CERT_PATH) && existsSync(KEY_PATH);
  } catch (e) {
    console.error(`HTTPS certificate generation failed: ${e?.message || e}`);
    return false;
  }
}

function startHttpsServer() {
  if (!ensureCertificate()) {
    console.warn(`SmartSpace QR print agent HTTPS disabled: certificate not found at ${CERT_PATH}`);
    return;
  }
  try {
    const httpsServer = https.createServer(
      {
        cert: readFileSync(CERT_PATH),
        key: readFileSync(KEY_PATH),
      },
      requestHandler,
    );
    httpsServer.listen(HTTPS_PORT, '127.0.0.1', () => {
      console.log(`SmartSpace QR print agent: https://127.0.0.1:${HTTPS_PORT} -> ${PRINTER}`);
    });
  } catch (e) {
    console.error(`SmartSpace QR print agent HTTPS failed: ${e?.message || e}`);
  }
}

startHttpsServer();
