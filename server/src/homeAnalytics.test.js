import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHomeAnalytics, classifySource } from './homeAnalytics.js';
test('source labels prefer explicit attribution and never retain full referrer', () => {
  assert.equal(classifySource('tg', 'google.com'), 'Telegram');
  assert.equal(classifySource(undefined, 'www.google.com'), 'Google');
  assert.equal(classifySource(undefined, 'evil-google.com'), 'Другие сайты');
  assert.equal(classifySource(undefined, 'open-factory.ru'), 'Прямые / неизвестно');
});
test('funnels deduplicate sessions and keep legacy views unchanged', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'analytics-funnel-test-'));
  try {
    const file = join(dir, 'stats.json');
    const store = createHomeAnalytics({ file });
    await store.record('old', 'legacy');
    await store.record('one', '1', { sessionId: 's1', type: 'demo' });
    await store.record('one', '2', { sessionId: 's1', type: 'home', source: 'tg' });
    await store.record('one', '3', { sessionId: 's1', type: 'home', source: 'google' });
    await store.record('one', '4', { sessionId: 's1', type: 'form_start' });
    await store.record('one', '5', { sessionId: 's1', type: 'proposal_success' });
    await store.record('one', '6', { sessionId: 's1', type: 'proposal_success' });
    await store.record('two', '7', { sessionId: 's2', type: 'home', referrerHost: 'google.com' });
    const report = await store.report(7);
    assert.equal(report.views, 4); assert.equal(report.users, 3);
    assert.deepEqual(report.funnel, { home: 2, demo: 1, formStart: 1, proposalSuccess: 1 });
    assert.equal(report.sources.find(source => source.name === 'Telegram').sessions, 1);
    const raw = await readFile(file, 'utf8'); assert.ok(!raw.includes('google.com')); assert.ok(!raw.includes('s1'));
  } finally { await rm(dir, { recursive: true }); }
});
test('counts unique browsers, deduplicates events, persists and does not store raw IDs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'analytics-test-'));
  try {
    const file = join(dir, 'stats.json'); let date = new Date('2026-10-11T10:00:00Z');
    const store = createHomeAnalytics({ file, now: () => date });
    await Promise.all([store.record('browser-one', 'a'), store.record('browser-one', 'a'), store.record('browser-two', 'b')]);
    date = new Date('2026-10-12T10:00:00Z'); await store.record('browser-one', 'c');
    const report = await store.report(7); assert.equal(report.users, 2); assert.equal(report.views, 3);
    assert.equal(report.days.at(-1).users, 1); assert.equal(report.days.length, 7);
    assert.ok(!(await readFile(file, 'utf8')).includes('browser-one'));
    const restored = createHomeAnalytics({ file, now: () => date }); assert.equal((await restored.report(7)).views, 3);
    date = new Date('2027-03-01T10:00:00Z'); await restored.record('new-browser', 'new');
    assert.equal((await restored.report(90)).views, 1);
  } finally { await rm(dir, { recursive: true }); }
});
test('corrupt storage is not silently overwritten', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'analytics-test-'));
  try {
    const file = join(dir, 'stats.json'); await writeFile(file, 'broken');
    const store = createHomeAnalytics({ file }); await assert.rejects(store.record('browser', 'event'));
    assert.equal(await readFile(file, 'utf8'), 'broken');
  } finally { await rm(dir, { recursive: true }); }
});
