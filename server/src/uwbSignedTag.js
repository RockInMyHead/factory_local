// ESP32-C3 BenchLan, see the firmware's bench_lan.h. No USB, HTTP or
// discovery fallback: a reply must come from the configured on-link peer.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import dgram from 'node:dgram';
import { readFileSync } from 'node:fs';
import { isIPv4 } from 'node:net';
import os from 'node:os';
import { performance } from 'node:perf_hooks';

const PORT = 41915;
// BenchLan exposes only the latest sweep. Give a 180 ms sweep two chances
// to be read. A slow reply may span one tick, never overlap requests.
const POLL_MS = 90;
const TIMEOUT_MS = 160;
const FAST_TIMEOUT_MS = 80;
const TTL_MS = 2000;
const HISTORY_MS = 1500;
const MAX_SPAN_MS = 155;
const HISTORY_LIMIT = 10;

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
    const [seq, anchor_id, cm, raw, rx10, fp10, q10, age_ms] = row.split(',').map(Number);
    if (!seq || seq > 0xffffffff || cm < 5 || cm > 10000 || raw < 5 || raw > 10000 ||
        age_ms > 2500 || ranges.some(r => r.anchor_id === anchor_id || r.seq === seq)) return null;
    // age_ms dates the raw reading. The median can reflect an older sample.
    const sample = { anchor_id, m: cm / 100, raw_m: raw / 100, age_ms, seq };
    // BenchLan encodes dBm and quality in tenths. Zero is also the firmware
    // sentinel for a missing metric. A missing metric doesn't invalidate m.
    if (rx10 >= -2000 && rx10 < 0) sample.rx = rx10 / 10;
    if (fp10 >= -2000 && fp10 < 0) sample.fp = fp10 / 10;
    if (q10 > 0 && q10 <= 100000) sample.q = q10 / 10;
    ranges.push(sample);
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
  // Retain one sample per anchor across partial or empty sweeps of this boot.
  let samples = new Map();
  const recent = [];
  let latestSeq = 0;
  let quickReplies = 0;
  let lastFullAt = null;
  const stats = {
    polls: 0, replies: 0, invalid: 0, timeouts: 0, socketErrors: 0,
    empty: 0, repeated: 0, partial: 0, full: 0, skippedSeq: 0,
    rttMs: null, maxFullGapMs: 0,
  };

  function remember(now, changed) {
    // seq runs across all four IDs, in acquisition order. A retried 21 can
    // be newer than 24 even though the wire format sorts rows by anchor.
    const rows = frame.ranges;
    if (!rows.length) { ++stats.empty; return; }
    if (!changed) { ++stats.repeated; return; }
    const previous = latestSeq;
    let advanced = 0;
    for (const { seq } of rows) {
      if (!previous || ((seq - previous) | 0) > 0) ++advanced;
      if (!latestSeq || ((seq - latestSeq) | 0) > 0) latestSeq = seq;
    }
    if (previous && advanced) {
      // Firmware skips zero on wrap. This counter measures sequence gaps,
      // not the number of failed UWB exchanges.
      const step = ((latestSeq - previous) >>> 0) - Number(latestSeq < previous);
      stats.skippedSeq += Math.max(0, step - advanced);
    }
    const ages = rows.map(row => row.age_ms);
    const oldest = Math.max(...ages);
    if (changed !== 4 || advanced !== 4 || oldest >= HISTORY_MS ||
        oldest - Math.min(...ages) > MAX_SPAN_MS) {
      ++stats.partial;
      return;
    }
    ++stats.full;
    if (lastFullAt !== null) {
      stats.maxFullGapMs = Math.max(stats.maxFullGapMs, Math.round(now - lastFullAt));
    }
    lastFullAt = now;
    // Never reconstruct a sweep from cached per-anchor measurements.
    recent.push({ frame, expires: now + HISTORY_MS - oldest });
    if (recent.length > HISTORY_LIMIT) recent.shift();
  }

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
    // On a responsive LAN, don't let an isolated loss consume both chances
    // to see a sweep. Restore the longer timeout on loss, jitter or reboot.
    const deadline = quickReplies >= 3 ? FAST_TIMEOUT_MS : TIMEOUT_MS;
    ++stats.polls;
    const timeout = setTimeout(() => finish('timeouts'), deadline).unref();
    function finish(reason) {
      if (pending !== finish) return;
      if (reason) {
        ++stats[reason];
        quickReplies = 0;
      }
      pending = null;
      clearTimeout(timeout);
      try { socket.close(); } catch { /* bind failed */ }
    }
    pending = finish;
    socket.unref();
    socket.on('error', () => finish('socketErrors'));
    socket.on('message', (message, remote) => {
      const now = performance.now();
      if (pending !== finish) return;
      if (now - start >= deadline) return finish('timeouts');
      if (remote.address !== ip || remote.port !== PORT) return;
      const decoded = decode(message, key, device, nonce, tagId);
      if (!decoded) { ++stats.invalid; return; }
      const received_at = Date.now() / 1000;
      const reboot = frame?.boot !== decoded.boot;
      const next = new Map(reboot ? [] : samples);
      let changed = 0;
      for (const row of decoded.ranges) {
        const previous = next.get(row.anchor_id);
        let measuredAt = now - row.age_ms - (now - start) / 2;
        if (previous) {
          // Signed uint32 difference accepts rollover, but not a stale reply.
          const delta = (row.seq - previous.seq) | 0;
          if (delta < 0) { ++stats.invalid; return; }
          if (delta === 0) {
            // A retry can report an older age, but cannot change the
            // measurement or the radio diagnostics of that sequence.
            if (previous.m !== row.m || previous.raw_m !== row.raw_m ||
                previous.rx !== row.rx || previous.fp !== row.fp || previous.q !== row.q) {
              ++stats.invalid;
              return;
            }
            measuredAt = Math.min(measuredAt, previous.measuredAt);
          }
        }
        if (previous?.seq !== row.seq) ++changed;
        row.age_ms = Math.ceil(now - measuredAt);
        next.set(row.anchor_id, { ...row, measuredAt });
      }
      if (reboot) {
        recent.length = 0;
        latestSeq = 0;
        quickReplies = 0;
        lastFullAt = null;
      }
      samples = next;
      frame = { tag_id: tagId, wifi_connected: true, received_at, ...decoded };
      lastAt = now;
      ++stats.replies;
      stats.rttMs = Math.round(now - start);
      quickReplies = now - start <= 50 ? Math.min(3, quickReplies + 1) : 0;
      remember(now, changed);
      finish();
    });
    try {
      socket.bind(0, local, () => {
        if (pending !== finish) return;
        if (performance.now() - start >= deadline) return finish('timeouts');
        try {
          socket.setTTL(1);
          socket.send(request, PORT, ip, error => { if (error) finish('socketErrors'); });
        } catch { finish('socketErrors'); }
      });
    } catch { finish('socketErrors'); }
  }

  const timer = setInterval(poll, POLL_MS).unref();
  poll();
  return {
    snapshot() {
      const now = performance.now();
      const status = { stats: { ...stats }, recent: [], frame: null };
      if (closed || now - lastAt >= TTL_MS) {
        return { ...status, state: 'disconnected' };
      }
      if (!frame) return { ...status, state: 'waiting' };
      return { ...status, state: 'connected', frame: structuredClone(frame),
        recent: structuredClone(recent.filter(item => item.expires > now).map(item => item.frame)) };
    },
    close() {
      closed = true;
      clearInterval(timer);
      pending?.();
      key.fill(0);
      frame = null;
      recent.length = 0;
      samples.clear();
    },
  };
}
