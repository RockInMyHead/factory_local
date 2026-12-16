import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, createConnection } from 'node:net';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHmac, randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { createSharedTag } from '../src/uwbSharedTag.js';

const host = '127.0.0.1';
async function waitFor(condition) {
  const end = Date.now() + 4000;
  while (!condition()) {
    assert.ok(Date.now() < end, 'loopback timeout');
    await sleep(15);
  }
}

async function setup(t) {
  const tmp = mkdtempSync(join(tmpdir(), 'shared-uwb-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const files = ['first', 'second'].map(name => {
    const file = join(tmp, name);
    writeFileSync(file, randomBytes(32).toString('hex'));
    return file;
  });
  const testPort = createServer();
  testPort.listen(0, host);
  await once(testPort, 'listening');
  const port = testPort.address().port;
  await new Promise(resolve => testPort.close(resolve));
  const options = { device: 'ABCDEF123456', ip: '192.168.10.100', tagId: 15, keyPath: files[0] };
  const counts = { opened: 0, closed: 0 };
  let data;
  function open() {
    counts.opened++;
    let snapshot = () => ({ state: 'waiting', frame: null, recent: [], stats: {} });
    data = (m, delay = 0) => {
      const frame = {
        tag_id: 15, received_at: (Date.now() - delay) / 1000, boot: '12345678', wifi_connected: true,
        ranges: [21, 22, 23, 24].map((anchor_id, i) => ({ anchor_id, age_ms: 10, seq: i+1, m })),
      };
      snapshot = () => ({ state: 'connected', frame, recent: [frame], stats: { replies: 1 } });
    };
    return { snapshot: () => structuredClone(snapshot()), close: () => counts.closed++ };
  }
  const peers = [];
  t.after(() => peers.forEach(p => p.close()));
  function add(patch) {
    const peer = createSharedTag({ ...options, ...patch }, port, open);
    peers.push(peer);
    return peer;
  }
  return { port, add, files, counts, put: (...args) => data(...args) };
}

test('loopback readers share exactly one radio and lose cached data at owner exit', async t => {
  const { add, counts, put } = await setup(t);
  const a = add();
  await waitFor(() => counts.opened === 1);
  put(1.11);
  const b = add(), c = add();
  await waitFor(() => [b, c].every(p => p.snapshot().frame));
  assert.deepEqual(b.snapshot(), a.snapshot());
  const copy = c.snapshot();
  copy.frame.ranges[0].m = -1;
  assert.equal(c.snapshot().frame.ranges[0].m, 1.11);
  assert.equal(counts.opened, 1);
  put(2.22, 1550);
  await waitFor(() => b.snapshot().frame?.ranges[0].m === 2.22);
  assert.deepEqual(b.snapshot().recent, []);
  put(3.33, 2100);
  await waitFor(() => b.snapshot().state === 'disconnected');
  assert.equal(b.snapshot().frame, null);
  put(4.44);
  await waitFor(() => [b,c].every(p => p.snapshot().frame?.ranges[0].m === 4.44));
  a.close();
  assert.equal(a.snapshot().frame, null);
  await waitFor(() => counts.opened === 2);
  assert.equal(counts.closed, 1);
  for (const p of [b,c]) assert.equal(p.snapshot().frame, null);
  put(5.55);
  await waitFor(() => [b,c].every(p => p.snapshot().frame?.ranges[0].m === 5.55));
  assert.equal(counts.opened, 2);
  b.close(); c.close();
  assert.equal(counts.closed, 2);
});

test('wrong pairing, tag, device or peer address get no measurements; invalid client sees only a challenge', async t => {
  const { add, counts, put, files, port } = await setup(t);
  const a = add();
  await waitFor(() => counts.opened === 1);
  put(7.891);
  const peers = [add({keyPath:files[1]}), add({device:'ABCDEF000000'}), add({tagId:16}), add({ip:'192.168.10.101'})];
  const raw = createConnection({ port, host });
  let response = '';
  raw.on('data', chunk => {
    response += chunk;
    raw.write('0'.repeat(32) + '|' + '0'.repeat(64) + '\n');
  });
  await once(raw, 'close');
  assert.match(response, /^[0-9a-f]{32}\|[0-9a-f]{64}\n$/);
  for (let n=0; n<12; ++n) {
    await sleep(25);
    for (const p of peers) {
      assert.equal(p.snapshot().frame, null);
      assert.deepEqual(p.snapshot().recent, []);
    }
  }
  assert.equal(counts.opened, 1);
  assert.equal(a.snapshot().frame.ranges[0].m, 7.891);
});

test('a foreign listener cannot provide a fabricated snapshot or redirect a follower', async t => {
  const { port, add, counts } = await setup(t);
  let accepts = 0, bytes = 0;
  const server = createServer(socket => {
    accepts++;
    socket.on('data', b => bytes += b.length);
    socket.on('error', () => socket.destroy());
    socket.end('HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1/\r\n\r\n');
  });
  t.after(() => server.close());
  server.listen(port, host);
  await once(server,'listening');
  const peer = add();
  await waitFor(() => accepts > 1);
  assert.equal(bytes, 0);
  assert.equal(peer.snapshot().frame, null);
  assert.equal(counts.opened, 0);
  peer.close();
  peer.close();
  assert.equal(peer.snapshot().state, 'disconnected');
});

test('close before bind and during a failed election never starts a second radio', async t => {
  const { add, counts } = await setup(t);
  const cancelled = add();
  cancelled.close();
  const owner = add();
  await waitFor(() => counts.opened === 1);
  const follower = add();
  follower.close();
  owner.close();
  await sleep(350);
  assert.deepEqual(counts, { opened: 1, closed: 1 });
});

test('a signed but replayed response for a different nonce cannot refresh the cached snapshot', async t => {
  const { port, files, add } = await setup(t);
  const key = createHmac('sha256', Buffer.from(readFileSync(files[0], 'utf8'), 'hex'))
    .update('factory-uwb-share-v1|ABCDEF123456|15|192.168.10.100|' + port).digest();
  const sign = text => createHmac('sha256', key).update(text).digest('hex');
  let first = true;
  const server = createServer(socket => {
    socket.on('error', () => socket.destroy());
    if (!first) return socket.destroy();
    first = false;
    const challenge = randomBytes(16).toString('hex');
    socket.write(challenge + '|' + sign('hello|' + challenge) + '\n');
    let response;
    socket.setEncoding('ascii').on('data', line => {
      const id = line.split('|')[0];
      if (!response) {
        const frame = { tag_id:15, received_at:Date.now()/1000, ranges:[] };
        const body = randomBytes(16).toString('hex') + '|' +
          JSON.stringify({ state:'connected', frame, recent:[], stats:{} });
        response = sign('data|' + id + '|' + body) + '|' + body + '\n';
      }
      socket.write(response);
    });
  });
  t.after(() => server.close());
  server.listen(port, host);
  await once(server, 'listening');
  const peer = add();
  await waitFor(() => peer.snapshot().frame);
  await waitFor(() => !peer.snapshot().frame);
  peer.close();
});
