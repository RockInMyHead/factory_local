// ESP32-C3 BenchLan, see the firmware's bench_lan.h. No USB, HTTP or
// discovery fallback: a reply must come from the configured on-link peer.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import dgram from 'node:dgram';
import { readFileSync } from 'node:fs';
import { isIPv4 } from 'node:net';
import os from 'node:os';
import { performance } from 'node:perf_hooks';

const PORT = 41915;
const POLL_MS = 350;
const TIMEOUT_MS = 300;
const TTL_MS = 2000;

function privatePrefix(ip) {
  if (!isIPv4(ip)) return 0;
  const [a, b] = ip.split('.').map(Number);
  if (a === 10) return 8;
  if (a === 172 && b >= 16 && b <= 31) return 12;
  if (a === 192 && b === 168) return 16;
  return 0;
}

function number(ip) {
  return ip.split('.').reduce((n, octet) => n * 256 + Number(octet), 0);
}

function localAddress(ip) {
  const peer = number(ip);
  const interfaces = Object.values(os.networkInterfaces()).flat();
  if (interfaces.some(nic => nic?.address === ip)) return null;
  for (const nic of interfaces) {
    if (!nic || nic.internal || nic.family !== 'IPv4' || !isIPv4(nic.netmask)) continue;
    const mask = number(nic.netmask);
    const hosts = 0xffffffff - mask;
    if (hosts < 3 || (hosts & (hosts + 1)) || hosts >= 2 ** (32 - privatePrefix(ip))) continue;
    const local = number(nic.address);
    if ((local & mask) !== (peer & mask)) continue;
    if ((peer & hosts) === 0 || (peer & hosts) === hosts) continue;
    return nic.address;
  }
  return null;
}

function mac(key, body) {
  return createHmac('sha256', key).update(body, 'ascii').digest();
}

function decode(packet, key, device, nonce, tagId) {
  if (packet.length < 110 || packet.length > 400) return null;
  const text = packet.toString('latin1');
  if (!text.startsWith(`UWR1|${device}|${nonce}|${tagId}|`) ||
      !/^[!-~]+$/.test(text) || !/\|[a-f0-9]{64}$/.test(text)) return null;
  const body = text.slice(0, -65);
  if (!timingSafeEqual(mac(key, body), Buffer.from(text.slice(-64), 'hex'))) return null;
  const fields = body.split('|');
  if (fields.length !== 6 || !/^[0-9a-f]{8}$/.test(fields[4])) return null;
  const ranges = [];
  for (const row of fields[5] ? fields[5].split(';') : []) {
    if (!/^\d{1,10},2[1-4],\d{1,5},\d{1,5},-?\d{1,6},-?\d{1,6},-?\d{1,6},\d{1,4}$/.test(row)) return null;
    const [seq, anchor_id, cm, raw, , , , age_ms] = row.split(',').map(Number);
    if (!seq || seq > 0xffffffff || cm < 5 || cm > 10000 || raw < 5 || raw > 10000 ||
        age_ms > 2500 || ranges.some(r => r.anchor_id === anchor_id || r.seq === seq)) return null;
    ranges.push({ anchor_id, m: cm / 100, age_ms, seq });
  }
  return { boot: fields[4], ranges };
}

export function createSignedTag({ device, keyPath, ip, tagId }) {
  if (!privatePrefix(ip) || !/^[0-9A-F]{12}$/.test(device) ||
      !Number.isInteger(tagId) || tagId < 0 || tagId > 255) {
    throw new Error('Invalid UWB device configuration');
  }
  const secret = readFileSync(keyPath, 'utf8').trim();
  if (!/^[a-fA-F0-9]{64}$/.test(secret)) throw new Error('Invalid UWB pairing key');
  const key = Buffer.from(secret, 'hex');
  let closed = false;
  let pending = null;
  let frame = null;
  let lastAt = performance.now();

  function poll() {
    if (closed || pending) return;
    let local;
    try { local = localAddress(ip); } catch { return; }
    if (!local) return;

    const socket = dgram.createSocket('udp4');
    const nonce = randomBytes(8).toString('hex');
    const body = `UWQ1|${device}|${nonce}`;
    const request = body + '|' + mac(key, body).toString('hex');
    const start = performance.now();
    const timeout = setTimeout(finish, TIMEOUT_MS).unref();
    function finish() {
      if (pending !== finish) return;
      pending = null;
      clearTimeout(timeout);
      try { socket.close(); } catch { /* bind failed */ }
    }
    pending = finish;
    socket.unref();
    socket.on('error', finish);
    socket.on('message', (message, remote) => {
      const now = performance.now();
      if (pending !== finish || remote.address !== ip || remote.port !== PORT ||
          now - start >= TIMEOUT_MS) return;
      const decoded = decode(message, key, device, nonce, tagId);
      if (!decoded) return;
      const received_at = Date.now() / 1000;
      for (const row of decoded.ranges) {
        // The firmware returns a short cache. Receiving a repeat sequence
        // cannot rejuvenate the distance even if the new round trip is faster.
        row.age_ms += Math.ceil((now - start) / 2);
        const previous = frame?.boot === decoded.boot &&
          frame.ranges.find(r => r.anchor_id === row.anchor_id);
        if (previous && previous.seq === row.seq) {
          row.age_ms = Math.max(row.age_ms, previous.age_ms + Math.ceil(now - lastAt));
        }
      }
      frame = { tag_id: tagId, wifi_connected: true, received_at, ...decoded };
      lastAt = now;
      finish();
    });
    try {
      socket.bind(0, local, () => {
        if (pending !== finish) return;
        try {
          socket.setTTL(1);
          socket.send(request, PORT, ip, error => { if (error) finish(); });
        } catch { finish(); }
      });
    } catch { finish(); }
  }

  const timer = setInterval(poll, POLL_MS).unref();
  poll();
  return {
    snapshot() {
      if (closed || performance.now() - lastAt >= TTL_MS) {
        return { state: 'disconnected', frame: null };
      }
      if (!frame) return { state: 'waiting', frame: null };
      return { state: 'connected', frame: structuredClone(frame) };
    },
    close() {
      closed = true;
      clearInterval(timer);
      pending?.();
      key.fill(0);
      frame = null;
    },
  };
}
