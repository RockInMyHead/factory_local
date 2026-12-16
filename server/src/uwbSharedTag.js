// Optional on-machine fanout. Only the owner of the loopback port polls the
// radio. Each peer proves knowledge of a domain-separated pairing key. A
// fresh one-use challenge binds each request, and the reply echoes a second
// nonce chosen by the reader. No HTTP, DNS, redirects or user-selected host.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createConnection, createServer, isIPv4 } from 'node:net';
import { performance } from 'node:perf_hooks';
import { createSignedTag } from './uwbSignedTag.js';

const HOST = '127.0.0.1';
const PERIOD = 70;
const LIMIT = 32 * 1024;
const MAX_DELAY = 500;
const nonce = () => randomBytes(16).toString('hex');
const isNonce = s => /^[a-f0-9]{32}$/.test(s);

// One outstanding request. Both ends wait for a line before transmitting
// again, so a second line or trailing data is a protocol error.
function lines(socket, limit, consume) {
  let buffer = '';
  socket.unref().setNoDelay(true).setTimeout(1000, () => socket.destroy());
  socket.on('error', () => socket.destroy());
  socket.on('data', chunk => {
    if (chunk.length + buffer.length > limit) return socket.destroy();
    buffer += chunk.toString('latin1');
    const end = buffer.indexOf('\n');
    if (end < 0) return;
    const line = buffer.slice(0, end);
    if (end !== buffer.length - 1 || !/^[ -~]+$/.test(line)) return socket.destroy();
    buffer = '';
    try { if (!consume(line)) socket.destroy(); } catch { socket.destroy(); }
  });
}

export function createSharedTag(options, port, openRadio = createSignedTag) {
  const { device, tagId, ip, keyPath } = options;
  if (!Number.isInteger(port) || port < 1 || port > 65535 ||
      typeof device !== 'string' || !/^[0-9A-F]{12}$/.test(device) ||
      !Number.isInteger(tagId) || tagId < 0 || tagId > 255 || !isIPv4(ip) ||
      !/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2[0-9]|3[01])\.)/.test(ip)) {
    throw Error('Invalid shared UWB configuration');
  }
  function pairing() {
    const secret = readFileSync(keyPath, 'utf8').trim();
    if (!/^[\da-fA-F]{64}$/.test(secret)) throw Error('Invalid UWB pairing key');
    return createHmac('sha256', Buffer.from(secret, 'hex'))
      .update('factory-uwb-share-v1|' + [device, tagId, ip, port].join('|')).digest();
  }
  const key = pairing();
  const sign = text => createHmac('sha256', key).update(text).digest('hex');
  function verify(text, signature) {
    return /^[a-f0-9]{64}$/.test(signature) &&
      timingSafeEqual(Buffer.from(sign(text), 'hex'), Buffer.from(signature, 'hex'));
  }

  let closed = false, listener, client, radio, retry, cached, cachedAt;
  const peers = new Set();
  const started = performance.now();

  function serve(socket) {
    if (closed || !radio || socket.remoteAddress !== HOST) return socket.destroy();
    peers.add(socket);
    socket.once('close', () => peers.delete(socket));
    let challenge = nonce();
    socket.write(challenge + '|' + sign('hello|' + challenge) + '\n');
    lines(socket, 128, line => {
      const [id, proof, extra] = line.split('|');
      if (closed || extra !== undefined || !isNonce(id) ||
          !verify('get|' + challenge + '|' + id, proof)) return false;
      challenge = nonce();
      const body = challenge + '|' + JSON.stringify(radio.snapshot());
      if (body.length + 66 > LIMIT || socket.writableLength > LIMIT) return false;
      socket.write(sign('data|' + id + '|' + body) + '|' + body + '\n');
      return true;
    });
  }

  function follow() {
    const socket = client = createConnection({ host: HOST, port });
    let poll, pending, sentAt;
    socket.once('close', () => {
      clearTimeout(poll);
      cached = client = null;
      if (!closed) retry = setTimeout(elect, 150).unref();
    });
    function request(challenge) {
      if (closed || socket.destroyed) return;
      pending = nonce();
      sentAt = performance.now();
      socket.write(pending + '|' + sign('get|' + challenge + '|' + pending) + '\n');
    }
    let hello = true;
    lines(socket, LIMIT, line => {
      if (closed || socket.remoteAddress !== HOST || socket.remotePort !== port) return false;
      if (hello) {
        const [challenge, proof, extra] = line.split('|');
        if (extra !== undefined || !isNonce(challenge) || !verify('hello|' + challenge, proof)) return false;
        hello = false;
        request(challenge);
        return true;
      }
      const body = line.slice(65), challenge = body.slice(0, 32);
      if (!pending || performance.now() - sentAt > MAX_DELAY ||
          line[64] !== '|' || body[32] !== '|' || !isNonce(challenge) ||
          !verify('data|' + pending + '|' + body, line.slice(0, 64))) return false;
      pending = null;
      const snapshot = JSON.parse(body.slice(33));
      if (!['waiting', 'connected', 'disconnected'].includes(snapshot.state) ||
          !Array.isArray(snapshot.recent) || snapshot.recent.length > 10 ||
          (snapshot.state === 'connected') !== !!snapshot.frame ||
          [snapshot.frame, ...snapshot.recent].some(f => f && (f.tag_id !== tagId ||
            !Number.isFinite(f.received_at) || !Array.isArray(f.ranges) || f.ranges.length > 4))) return false;
      cached = snapshot;
      cachedAt = sentAt;
      poll = setTimeout(() => request(challenge), PERIOD).unref();
      return true;
    });
  }

  function elect() {
    if (closed) return;
    const server = listener = createServer(serve);
    server.maxConnections = 8;
    server.on('error', error => {
      if (closed) return;
      if (server.listening) return close();
      listener = null;
      if (error.code === 'EADDRINUSE') follow();
      else close();
    });
    server.listen({ host: HOST, port, exclusive: true }, () => {
      if (closed) return server.close();
      try {
        // A new pairing must not be shared with readers of the old key.
        if (!timingSafeEqual(key, pairing())) return close();
        radio = openRadio(options);
      } catch { close(); }
    });
    server.unref();
  }

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(retry);
    cached = null;
    radio?.close();
    client?.destroy();
    for (const socket of peers) socket.destroy();
    listener?.close();
    key.fill(0);
  }

  elect();
  return {
    snapshot() {
      if (!closed && radio) return radio.snapshot();
      if (!closed && cached && performance.now() - cachedAt < MAX_DELAY) {
        const now = Date.now();
        const age = f => now - f.received_at * 1000;
        if (!cached.frame || (age(cached.frame) >= 0 && age(cached.frame) < 2000)) {
          const recent = cached.recent.filter(f => f && age(f) >= 0 &&
            age(f) + Math.max(...f.ranges.map(r => r.age_ms)) < 1500);
          return structuredClone({ ...cached, recent });
        }
      }
      const waiting = !closed && !cached && performance.now() - started < 2000;
      return { state: waiting ? 'waiting' : 'disconnected', frame: null, recent: [], stats: {} };
    },
    close
  };
}
