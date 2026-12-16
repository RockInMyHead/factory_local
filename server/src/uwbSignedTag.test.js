import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import dgram from 'node:dgram';
import os from 'node:os';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { EventEmitter } from 'node:events';
import { performance } from 'node:perf_hooks';
import { createSignedTag } from './uwbSignedTag.js';

// All network and key operations are mocked. These tests run without a tag.
const config = { device: 'ABCDEF123456', ip: '192.168.10.100', tagId: 15, keyPath: 'mock.key' };
const sample = '123,21,332,334,-715,-791,12,100';

function harness(t) {
  const key = randomBytes(32);
  const sign = body => createHmac('sha256', key).update(body).digest('hex');
  const sockets = [];
  let time = 0;
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  t.mock.method(performance, 'now', () => time);
  t.mock.method(os, 'networkInterfaces', () => ({
    wifi: [{ family: 'IPv4', address: '192.168.10.2', netmask: '255.255.255.0', internal: false }],
  }));
  t.mock.method(fs, 'readFileSync', path => {
    assert.equal(path, config.keyPath);
    return key.toString('hex');
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  t.mock.method(dgram, 'createSocket', () => {
    assert.ok(!sockets.length || sockets.at(-1).closed, 'overlapping polls');
    const socket = new EventEmitter();
    socket.closed = false;
    socket.unref = () => {};
    socket.close = () => { socket.closed = true; };
    socket.bind = (port, local, fn) => { socket.local = local; fn(); };
    socket.setTTL = ttl => { socket.ttl = ttl; };
    socket.send = (request, port, address, fn) => {
      socket.request = request;
      socket.peer = { port, address };
      fn(null);
    };
    socket.reply = (row = sample, tag = '15', nonce = socket.request.split('|')[2], boot = '0000cafe') => {
      const body = `UWR1|${config.device}|${nonce}|${tag}|${boot}|${row}`;
      return Buffer.from(body + '|' + sign(body));
    };
    sockets.push(socket);
    return socket;
  });
  return {
    sockets, sign,
    advance(ms) { time += ms; t.mock.timers.tick(ms); },
    // Let a message handler run past its deadline before timer callbacks fire.
    stall(ms) { time += ms; },
  };
}

test('one signed unicast request, checked response, monotonic sample age and expiry', t => {
  const { sockets, sign, advance } = harness(t);
  const tag = createSignedTag(config);
  assert.equal(tag.snapshot().state, 'waiting');
  assert.equal(tag.snapshot().frame, null);
  const first = sockets[0];
  assert.deepEqual(first.peer, { address: config.ip, port: 41915 });
  assert.equal(first.local, '192.168.10.2');
  assert.equal(first.ttl, 1);
  assert.match(first.request, /^UWQ1\|ABCDEF123456\|[a-f0-9]{16}\|[a-f0-9]{64}$/);
  assert.equal(first.request.slice(-64), sign(first.request.slice(0, -65)));
  const valid = first.reply();
  const bad = Buffer.from(valid);
  bad[bad.length - 1] ^= 1;
  first.emit('message', bad, first.peer);
  first.emit('message', valid, { ...first.peer, address: '192.168.10.8' });
  first.emit('message', valid, { ...first.peer, port: 12345 });
  first.emit('message', first.reply(sample, '16'), first.peer);
  first.emit('message', first.reply(sample + ';' + sample), first.peer);
  first.emit('message', first.reply(sample.replace(',21,', ',25,')), first.peer);
  first.emit('message', first.reply(sample.replace(',334,', ',4,')), first.peer);
  first.emit('message', first.reply(sample.replace(',334,', ',10001,')), first.peer);
  assert.equal(tag.snapshot().state, 'waiting');
  advance(20);
  first.emit('message', valid, first.peer);
  assert.equal(first.closed, true);
  const { frame, state } = tag.snapshot();
  assert.equal(state, 'connected');
  assert.equal(frame.boot, '0000cafe');
  assert.equal(frame.tag_id, 15);
  assert.deepEqual(frame.ranges, [{
    anchor_id: 21, seq: 123, m: 3.32, raw_m: 3.34, age_ms: 110, rx: -71.5, fp: -79.1, q: 1.2,
  }]);
  frame.ranges.length = 0;
  assert.equal(tag.snapshot().frame.ranges.length, 1);
  advance(70);
  const second = sockets[1];
  second.emit('message', valid, second.peer);
  assert.equal(second.closed, false); // nonce from previous request
  second.emit('message', second.reply(), second.peer);
  assert.equal(tag.snapshot().frame.ranges[0].age_ms, 180);
  advance(1999);
  assert.equal(tag.snapshot().state, 'connected');
  advance(1);
  assert.equal(tag.snapshot().state, 'disconnected');
  assert.equal(tag.snapshot().frame, null);
  assert.deepEqual(tag.snapshot().recent, []);
  tag.close();
  tag.close();
  const count = sockets.length;
  advance(3000);
  assert.equal(sockets.length, count);
  assert.ok(sockets.every(socket => socket.closed));
});

test('BenchLan radio fields use tenths, unavailable metrics do not discard a valid range', t => {
  const { sockets } = harness(t);
  const tag = createSignedTag(config);
  const socket = sockets[0];
  socket.emit('message', socket.reply(sample.replace('-715', 'NaN')), socket.peer);
  assert.equal(tag.snapshot().state, 'waiting');
  socket.emit('message', socket.reply([
    '471,21,334,335,-804,-911,3651,105',
    '472,22,190,192,0,0,0,80',
    '473,23,145,143,500,-2001,100001,55',
    '474,24,370,372,-700,-930,500,30',
  ].join(';')), socket.peer);
  assert.deepEqual(tag.snapshot().frame.ranges, [
    { anchor_id: 21, seq: 471, m: 3.34, raw_m: 3.35, rx: -80.4, fp: -91.1, q: 365.1, age_ms: 105 },
    { anchor_id: 22, seq: 472, m: 1.9, raw_m: 1.92, age_ms: 80 },
    { anchor_id: 23, seq: 473, m: 1.45, raw_m: 1.43, age_ms: 55 },
    { anchor_id: 24, seq: 474, m: 3.7, raw_m: 3.72, rx: -70, fp: -93, q: 50, age_ms: 30 },
  ]);
  tag.close();
});

test('90 ms polling observes every 180 ms sweep without refreshing repeats', t => {
  const { sockets, advance } = harness(t);
  const tag = createSignedTag(config);
  const seen = new Set();
  for (let i = 0; i <= 20; i++) {
    if (i) {
      advance(89);
      assert.equal(sockets.length, i);
      advance(1);
    }
    assert.equal(sockets.length, i + 1);
    const socket = sockets.at(-1);
    const elapsed = i * 90;
    const seq = 1 + Math.floor(elapsed / 180);
    const age = elapsed % 180;
    socket.emit('message', socket.reply(`${seq},21,330,331,-743,-799,500,${age}`), socket.peer);
    const [range] = tag.snapshot().frame.ranges;
    assert.equal(range.age_ms, age);
    seen.add(range.seq);
  }
  assert.equal(seen.size, 11);
  tag.close();
});

test('a slow poll skips a tick without overlap, expired messages cannot replace a newer reply', t => {
  const { sockets, advance } = harness(t);
  const tag = createSignedTag(config);
  const first = sockets[0];
  advance(90);
  assert.equal(sockets.length, 1);
  advance(70);
  assert.equal(first.closed, true);
  assert.equal(tag.snapshot().stats.timeouts, 1);
  assert.equal(sockets.length, 1);
  advance(20);
  const second = sockets[1];
  first.emit('message', first.reply(), first.peer);
  assert.equal(tag.snapshot().state, 'waiting');
  advance(30);
  second.emit('message', second.reply(), second.peer);
  const original = tag.snapshot();
  assert.equal(original.frame.ranges[0].age_ms, 115);
  first.emit('message', first.reply(sample.replace('123,', '122,')), first.peer);
  assert.deepEqual(tag.snapshot(), original);
  advance(60);
  assert.equal(sockets.length, 3);
  tag.close();
  assert.ok(sockets.at(-1).closed);
});

test('three fast replies permit a prompt retry, a loss restores tolerance for a 120 ms response', t => {
  const { sockets, advance } = harness(t);
  const tag = createSignedTag(config);
  for (let i=0;i<3;i++) {
    const s = sockets.at(-1);
    advance(20);
    s.emit('message', s.reply(), s.peer);
    advance(70);
  }
  const lost = sockets.at(-1);
  advance(80);
  assert.ok(lost.closed);
  assert.equal(tag.snapshot().stats.timeouts, 1);
  advance(10);
  const next = sockets.at(-1);
  assert.equal(sockets.length, 5);
  advance(90);
  assert.equal(sockets.length, 5);
  advance(30);
  next.emit('message', next.reply(), next.peer);
  assert.equal(tag.snapshot().stats.rttMs, 120);
  assert.equal(tag.snapshot().stats.replies, 4);
  tag.close();
});

test('event-loop delay cannot extend the UDP deadline', t => {
  const { sockets, stall } = harness(t);
  const tag = createSignedTag(config);
  const first = sockets[0];
  stall(180);
  first.emit('message', first.reply(), first.peer);
  assert.equal(first.closed, true);
  assert.equal(tag.snapshot().state, 'waiting');
  tag.close();
});

test('empty sweeps preserve age history and an old row rejects the whole batch', t => {
  const { sockets, advance } = harness(t);
  const tag = createSignedTag(config);
  const reply = rows => {
    const s = sockets.at(-1);
    s.emit('message', s.reply(rows), s.peer);
  };
  const other = '124,22,187,190,-701,-770,346,75';
  advance(40);
  reply(sample + ';' + other);
  advance(50);
  reply('');
  assert.deepEqual(tag.snapshot().frame.ranges, []);
  advance(90);
  reply(sample.replace('123,', '126,') + ';' + other.replace('124,', '122,'));
  assert.equal(sockets.at(-1).closed, false);
  reply(sample.replace(',334,', ',335,'));
  assert.equal(sockets.at(-1).closed, false);
  reply(sample.replace(',332,', ',335,'));
  assert.equal(sockets.at(-1).closed, false);
  for (const [value, replacement] of [['-715', '-730'], ['-791', '-801'], [',12,', ',500,'], ['-791', '0']]) {
    reply(sample.replace(value, replacement));
    assert.equal(sockets.at(-1).closed, false);
    assert.deepEqual(tag.snapshot().frame.ranges, []);
  }
  reply(sample);
  assert.equal(tag.snapshot().frame.ranges[0].age_ms, 260);
  advance(90);
  reply(sample.replace('123,', '125,'));
  assert.equal(tag.snapshot().frame.ranges[0].age_ms, 100);
  tag.close();
});

test('uint32 sequence rollover and a new boot can both advance', t => {
  const { sockets, advance } = harness(t);
  const tag = createSignedTag(config);
  for (const [seq, boot] of [[0xffffffff, '0000cafe'], [1, '0000cafe'], [9, '0000cafe'], [1, '0000face']]) {
    const s = sockets.at(-1);
    s.emit('message', s.reply(sample.replace('123,', seq + ','), '15', undefined, boot), s.peer);
    const { frame } = tag.snapshot();
    assert.equal(frame.boot, boot);
    assert.equal(frame.ranges[0].seq, seq);
    assert.equal(frame.ranges[0].age_ms, 100);
    advance(90);
  }
  tag.close();
});

function sweepRows(first, age = 0, order = [0, 1, 2, 3]) {
  return order.map((offset, id) =>
    `${first + offset},${21 + id},332,334,-715,-791,12,${age + (3 - offset) * 25}`).join(';');
}

test('recent holds unique original sweeps through a slow GET, partial and empty responses', t => {
  const { sockets, advance } = harness(t);
  const tag = createSignedTag(config);
  const reply = (rows, boot = '0000cafe') => {
    const s = sockets.at(-1);
    s.emit('message', s.reply(rows, '15', undefined, boot), s.peer);
  };
  reply(sweepRows(1));
  advance(90);
  reply(sweepRows(1, 90));
  advance(90);
  reply(sweepRows(5, 0, [3,0,1,2])); // retry of 21 happened after 24
  advance(90);
  reply('');
  advance(90);
  reply(sweepRows(9).split(';').slice(0, 2).join(';'));
  const snap = tag.snapshot();
  assert.equal(snap.frame.ranges.length, 2);
  assert.deepEqual(snap.recent.map(f => f.ranges[0].seq), [1,8]);
  assert.deepEqual(snap.recent.map(f => f.ranges[0].age_ms), [75,0]);
  assert.deepEqual(snap.stats, { polls: 5, replies: 5, invalid: 0, timeouts: 0, socketErrors: 0,
    empty: 1, repeated: 1, partial: 1, full: 2, skippedSeq: 0, rttMs: 0, maxFullGapMs: 180 });
  snap.recent[0].ranges.length = 0;
  snap.stats.full = 0;
  assert.equal(tag.snapshot().recent[0].ranges.length, 4);
  assert.equal(tag.snapshot().stats.full, 2);
  advance(90);
  reply(sweepRows(15));
  assert.equal(tag.snapshot().stats.skippedSeq, 4);
  advance(90);
  reply(sweepRows(1), '0000face');
  assert.deepEqual(tag.snapshot().recent.map(f => f.boot), ['0000face']);
  assert.equal(tag.snapshot().stats.skippedSeq, 4);
  tag.close();
});

test('history expires by oldest raw measurement even after a repeat and excludes mixed or skewed sets', t => {
  const { sockets, advance, stall } = harness(t);
  const tag = createSignedTag(config);
  const reply = rows => {
    const s = sockets.at(-1);
    s.emit('message', s.reply(rows), s.peer);
  };
  reply(sweepRows(1));
  advance(90);
  reply(sweepRows(1));
  advance(90);
  reply(sweepRows(5).replace(/^5,21/, '1,21'));
  advance(90);
  reply(sweepRows(9).replace(',75;', ',156;'));
  assert.equal(tag.snapshot().stats.partial, 2);
  assert.equal(tag.snapshot().recent.length, 1);
  stall(1154);
  assert.equal(tag.snapshot().recent.length, 1);
  stall(1);
  assert.deepEqual(tag.snapshot().recent, []);
  tag.close();
});

test('sequence gap accounting handles wrap and nominal 180–188 ms sweeps', t => {
  const { sockets, advance } = harness(t);
  const tag = createSignedTag(config);
  let start = 0, idx = 0;
  for (let ms = 0; ms <= 9000; ms += 90) {
    if (ms > 0) advance(90);
    if (ms - start >= 180 + idx % 9) { start += 180 + idx % 9; ++idx; }
    const s = sockets.at(-1);
    s.emit('message', s.reply(sweepRows(idx ? 4 * idx - 3 : 0xfffffffc, ms - start)), s.peer);
    assert.ok(tag.snapshot().recent.length <= 10);
  }
  assert.equal(tag.snapshot().stats.full, idx + 1);
  assert.equal(tag.snapshot().stats.skippedSeq, 0);
  assert.equal(tag.snapshot().stats.replies, 101);
  tag.close();
});

test('only an on-link private host may be polled', t => {
  const { sockets, advance } = harness(t);
  for (const ip of ['example.org', '127.0.0.1', '8.8.8.8', '255.255.255.255']) {
    assert.throws(() => createSignedTag({ ...config, ip }), /Invalid UWB device/);
  }
  for (const ip of ['192.168.10.0', '192.168.10.255', '192.168.10.2', '192.168.20.2']) {
    const tag = createSignedTag({ ...config, ip });
    advance(2000);
    assert.equal(tag.snapshot().state, 'disconnected');
    tag.close();
  }
  assert.equal(sockets.length, 0);
});
