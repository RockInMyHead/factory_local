const LOCAL_PRINTER_AGENT_HTTP = 'http://127.0.0.1:37931';
const LOCAL_PRINTER_AGENT_HTTPS = 'https://localhost:37932';
export const RAW_PRINTER_IP_STORAGE_KEY = 'openfactory_raw_printer_ip';
export const RAW_PRINTER_PORT_STORAGE_KEY = 'openfactory_raw_printer_port';
export const LOCAL_PRINTER_NAME_STORAGE_KEY = 'openfactory_local_printer_name';
const LOCAL_AGENT_UNAVAILABLE_MESSAGE =
  'Локальный агент печати недоступен на этом компьютере. Установите и запустите Open-Factory Print Bridge для Windows, macOS или Linux, затем нажмите «Сканировать устройства» ещё раз. Если вы открыли сайт на телефоне или другом компьютере, USB-принтер, подключённый к Mac/ПК/Linux, отсюда не виден.';
const LOCAL_AGENT_HTTPS_BLOCKED_MESSAGE =
  'Защищённый локальный агент печати не отвечает. Принтер может быть подключён, но браузер видит его только через локальный агент HTTPS. Установите Open-Factory Print Bridge для Windows, macOS или Linux, разрешите сертификат localhost и нажмите «Сканировать устройства».';

export type LocalPrinter = {
  name: string;
  raw?: string;
  isDefault?: boolean;
};

export type LocalPrinterDevice = {
  kind: string;
  uri: string;
  raw?: string;
  isUsb?: boolean;
};

export type LocalPrinterScanResult = {
  ok: boolean;
  platform?: string;
  configuredPrinter?: string;
  printers: LocalPrinter[];
  devices: LocalPrinterDevice[];
};

export type RawPrinterCheckResult = {
  ok: boolean;
  reachable?: boolean;
  ip: string;
  port: number;
};

export type PrinterPageSize = {
  widthMm: number;
  heightMm: number;
};

export function isLocalPrinterScanBlockedByBrowser(): boolean {
  return false;
}

export function getLocalPrinterBrowserBlockMessage(): string {
  return LOCAL_AGENT_HTTPS_BLOCKED_MESSAGE;
}

async function fetchAgent(
  path: string,
  init: RequestInit = {},
  timeoutMs = 4500,
): Promise<Response> {
  const urls: string[] = [];

  if (typeof window !== 'undefined' && window.location.protocol === 'https:') {
    urls.push(`${LOCAL_PRINTER_AGENT_HTTPS}${path}`);
    urls.push(`${LOCAL_PRINTER_AGENT_HTTP}${path}`);
  } else {
    urls.push(`${LOCAL_PRINTER_AGENT_HTTP}${path}`);
    urls.push(`${LOCAL_PRINTER_AGENT_HTTPS}${path}`);
  }

  let lastError: unknown = null;
  for (const url of urls) {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), timeoutMs);
      init.signal = controller.signal;
      const res = await fetch(url, { ...init, signal: controller.signal });
      window.clearTimeout(timer);
      return res;
    } catch (e) {
      window.clearTimeout(undefined as unknown as number);
      lastError = e;
    }
  }
  throw lastError;
}

export async function scanLocalPrinters(): Promise<LocalPrinterScanResult> {
  try {
    const res = await fetchAgent('/printers', { method: 'GET' });
    const data = (await res.json().catch(() => ({}))) as Partial<LocalPrinterScanResult> & { error?: string };
    if (!res.ok) throw new Error(data.error || 'Не удалось просканировать принтеры');
    return {
      ok: Boolean(data.ok),
      platform: data.platform || '',
      configuredPrinter: data.configuredPrinter || '',
      printers: Array.isArray(data.printers) ? data.printers : [],
      devices: Array.isArray(data.devices) ? data.devices : [],
    };
  } catch (e) {
    throw normalizeLocalPrinterError(e);
  }
}

export async function connectLocalUsbPrinter(deviceUri: string, printerName = 'Urovo_K329'): Promise<{ printer: string }> {
  try {
    const res = await fetchAgent('/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceUri, printerName }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; printer?: string };
    if (!res.ok) throw new Error(data.error || 'Не удалось подключить принтер');
    return { printer: data.printer || printerName };
  } catch (e) {
    throw normalizeLocalPrinterError(e);
  }
}

export async function printLocalPrinterImage(
  imageData: string,
  title: string,
  printer?: string,
  pageSize?: PrinterPageSize,
): Promise<{ printer: string; output?: string }> {
  try {
    const res = await fetchAgent('/print', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageData,
        title,
        printer,
        paperWidthMm: pageSize?.widthMm,
        paperHeightMm: pageSize?.heightMm,
      }),
    }, 12000);
    const data = (await res.json().catch(() => ({}))) as { error?: string; printer?: string; output?: string };
    if (!res.ok) throw new Error(data.error || 'Не удалось отправить тестовую печать');
    return { printer: data.printer || printer || '', output: data.output };
  } catch (e) {
    throw normalizeLocalPrinterError(e);
  }
}

export async function checkRawNetworkPrinter(ip: string, port = 9100): Promise<RawPrinterCheckResult> {
  try {
    const path = `/raw/check?ip=${encodeURIComponent(ip)}&port=${encodeURIComponent(String(port))}`;
    const res = await fetchAgent(path, { method: 'GET' }, 5000);
    const data = (await res.json().catch(() => ({}))) as Partial<RawPrinterCheckResult> & { error?: string };
    if (!res.ok || !data.ok) throw new Error(data.error || 'RAW printer is not reachable');
    return {
      ok: Boolean(data.ok),
      reachable: Boolean(data.reachable ?? data.ok),
      ip: data.ip || ip,
      port: Number(data.port || port),
    };
  } catch (e) {
    throw normalizeLocalPrinterError(e);
  }
}

export async function printRawNetworkTspl(
  ip: string,
  command: string,
  title = 'Open-Factory RAW test',
  port = 9100,
): Promise<{ ok: boolean; printer: string; bytes?: number }> {
  try {
    const res = await fetchAgent('/raw/print', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip, port, command, title }),
    }, 12000);
    const data = (await res.json().catch(() => ({}))) as { error?: string; ok?: boolean; printer?: string; bytes?: number };
    if (!res.ok || !data.ok) throw new Error(data.error || 'RAW print failed');
    return { ok: true, printer: data.printer || `${ip}:${port}`, bytes: data.bytes };
  } catch (e) {
    throw normalizeLocalPrinterError(e);
  }
}

export function renderOpenFactoryTestLabel(): string {
  const scale = 3;
  const width = 600;
  const height = 300;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas недоступен для подготовки печати');

  ctx.scale(scale, scale);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = '#020617';
  roundRect(ctx, 22, 34, 88, 88, 18);
  ctx.fill();

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 5;
  drawIsometricBox(ctx, 66, 84, 34);

  ctx.fillStyle = '#020617';
  ctx.font = '900 42px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText('Open-Factory.ru', 132, 68);

  ctx.fillStyle = '#334155';
  ctx.font = '800 24px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText('Тестовая печать', 132, 108);

  ctx.strokeStyle = '#020617';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(22, 150);
  ctx.lineTo(578, 150);
  ctx.stroke();

  ctx.fillStyle = '#020617';
  ctx.font = '900 30px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText('Принтер подключён', 22, 198);

  ctx.fillStyle = '#475569';
  ctx.font = '700 20px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText('Этикетка 60 x 30 мм', 22, 230);

  ctx.fillStyle = '#020617';
  ctx.font = '700 18px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.fillText(new Date().toLocaleString('ru-RU'), 22, 266);

  ctx.fillStyle = '#64748b';
  ctx.font = '800 18px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.fillText('open-factory.ru', 390, 266);

  return canvas.toDataURL('image/png');
}

function drawIsometricBox(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number) {
  const h = size * 0.58;
  ctx.beginPath();
  ctx.moveTo(cx, cy - size);
  ctx.lineTo(cx + size, cy - h);
  ctx.lineTo(cx, cy);
  ctx.lineTo(cx - size, cy - h);
  ctx.closePath();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(cx - size, cy - h);
  ctx.lineTo(cx, cy);
  ctx.lineTo(cx, cy + size);
  ctx.lineTo(cx - size, cy + h);
  ctx.closePath();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(cx + size, cy - h);
  ctx.lineTo(cx, cy);
  ctx.lineTo(cx, cy + size);
  ctx.lineTo(cx + size, cy + h);
  ctx.closePath();
  ctx.stroke();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function normalizeLocalPrinterError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error || '');
  if (
    !message ||
    /load failed|failed to fetch|networkerror|abort|the operation was aborted|cancelled|cors|blocked|certificate|ssl|tls|not allowed/i.test(message)
  ) {
    if (typeof window !== 'undefined' && window.location.protocol === 'https:') {
      return new Error(LOCAL_AGENT_HTTPS_BLOCKED_MESSAGE);
    }
    return new Error(LOCAL_AGENT_UNAVAILABLE_MESSAGE);
  }
  return error instanceof Error ? error : new Error(message);
}
