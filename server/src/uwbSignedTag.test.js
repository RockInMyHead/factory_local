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
    socket.reply = (row = sample, tag = '15', nonce = socket.request.split('|')[2]) => {
      const body = `UWR1|${config.device}|${nonce}|${tag}|0000cafe|${row}`;
      return Buffer.from(body + '|' + sign(body));
    };
    sockets.push(socket);
    return socket;
  });
  return {
    sockets, sign,
    advance(ms) { time += ms; t.mock.timers.tick(ms); },
  };
}

test('one signed unicast request, checked response, monotonic sample age and expiry', t => {
  const { sockets, sign, advance } = harness(t);
  const tag = createSignedTag(config);
  assert.deepEqual(tag.snapshot(), { state: 'waiting', frame: null });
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
  assert.equal(tag.snapshot().state, 'waiting');
  advance(20);
  first.emit('message', valid, first.peer);
  assert.equal(first.closed, true);
  const { frame, state } = tag.snapshot();
  assert.equal(state, 'connected');
  assert.equal(frame.boot, '0000cafe');
  assert.equal(frame.tag_id, 15);
  assert.deepEqual(frame.ranges, [{ anchor_id: 21, seq: 123, m: 3.32, age_ms: 110 }]);
  frame.ranges.length = 0;
  assert.equal(tag.snapshot().frame.ranges.length, 1);
  advance(330);
  const second = sockets[1];
  second.emit('message', valid, second.peer);
  assert.equal(second.closed, false); // nonce from previous request
  second.emit('message', second.reply(), second.peer);
  assert.equal(tag.snapshot().frame.ranges[0].age_ms, 440);
  advance(1999);
  assert.equal(tag.snapshot().state, 'connected');
  advance(1);
  assert.deepEqual(tag.snapshot(), { state: 'disconnected', frame: null });
  tag.close();
  tag.close();
  const count = sockets.length;
  advance(3000);
  assert.equal(sockets.length, count);
  assert.ok(sockets.every(socket => socket.closed));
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
