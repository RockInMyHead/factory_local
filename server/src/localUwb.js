import { isIPv4 } from 'node:net';

function deviceEndpoint(source) {
  const address = String(source || '').trim();
  const url = new URL(address.includes('://') ? address : 'http://' + address);
  if (!isIPv4(url.hostname) || url.protocol !== 'http:' || url.username || url.password ||
      url.search || url.hash || !['/', '/api/ranges'].includes(url.pathname)) throw new Error('Нужен локальный IPv4-адрес ESP32');
  const [a, b] = url.hostname.split('.').map(Number);
  if (!(a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168))) {
    throw new Error('Нужен локальный IPv4-адрес ESP32');
  }
  return new URL('/api/ranges', url);
}

export async function localUwbFrame(req, res) {
  let endpoint;
  try {
    endpoint = deviceEndpoint(req.query.device);
  } catch {
    return res.status(400).json({ error: 'Введите локальный IP ESP32' });
  }

  try {
    res.set('Cache-Control', 'no-store');
    return res.json(await readFrame(endpoint));
  } catch {
    return res.status(502).json({ error: 'ESP32 не отвечает. Проверьте IP, питание и подключение к Wi-Fi.' });
  }
}

async function readFrame(endpoint) {
  const response = await fetch(endpoint, { signal: AbortSignal.timeout(800), redirect: 'error' });
  if (!response.ok || !response.body) throw new Error('ESP32 unavailable');
  const buffers = [];
  let size = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 64 * 1024) {
      await reader.cancel();
      throw new Error('ESP32 response is too large');
    }
    buffers.push(value);
  }
  const frame = JSON.parse(Buffer.concat(buffers).toString('utf8'));
  if (!frame || !Array.isArray(frame.ranges)) throw new Error('Invalid ESP32 frame');
  if (!Number.isSafeInteger(frame.tag_id) || frame.tag_id < 0 || typeof frame.wifi_connected !== 'boolean') {
    throw new Error('Invalid ESP32 identity or Wi-Fi status');
  }
  const ranges = [...new Map(frame.ranges.filter(row => row &&
    Number.isInteger(row.anchor_id) && row.anchor_id >= 0 &&
    Number.isFinite(row.m) && row.m >= 0 &&
    Number.isFinite(row.age_ms) && row.age_ms >= 0
  ).map(row => [row.anchor_id, { anchor_id: row.anchor_id, m: row.m, age_ms: row.age_ms }])).values()];
  return { tag_id: frame.tag_id, wifi_connected: frame.wifi_connected, ranges, received_at: Date.now() / 1000 };
}

export function pollLocalUwb(source) {
  const endpoint = deviceEndpoint(source);
  let frame = null;
  let state = 'waiting';
  let polling = false;

  async function poll() {
    if (polling) return;
    polling = true;
    try {
      const next = await readFrame(endpoint);
      state = next.wifi_connected ? 'connected' : 'disconnected';
      if (next.wifi_connected || !frame) frame = next;
    } catch {
      state = 'disconnected';
    } finally {
      polling = false;
    }
  }

  void poll();
  setInterval(poll, 1000).unref();
  return (_req, res) => res.set('Cache-Control', 'no-store').json({ state, frame });
}
