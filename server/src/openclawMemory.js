import Database from 'better-sqlite3';
import { PostgresDatabase } from './postgres/database.js';
import { existsSync, mkdirSync, writeFileSync } from 'fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '..', 'data');
const defaultMemoryDir = join(dataDir, 'openclaw-memory');

const memoryDir = process.env.OPENCLAW_MEMORY_DIR || defaultMemoryDir;
const memoryDbPath = process.env.OPENCLAW_MEMORY_DB || join(memoryDir, 'memory.db');
const memoryVaultPath = process.env.OPENCLAW_MEMORY_VAULT || join(memoryDir, 'vault');

const MAX_CHUNK_CHARS = 5000;
const RECALL_LIMIT = 6;

let memoryDb = null;
let memoryFtsAvailable = false;

function nowIso() {
  return new Date().toISOString();
}

function sha256(text) {
  return createHash('sha256').update(String(text || '')).digest('hex');
}

function idFrom(seed) {
  return sha256(seed).slice(0, 32);
}

function safeName(name) {
  return String(name || 'untitled')
    .toLowerCase()
    .replace(/[^a-z0-9а-яё_-]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96) || 'untitled';
}

function tokenEstimate(text) {
  return Math.ceil(String(text || '').length / 4);
}

function redactSensitive(text) {
  return String(text || '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/bot\d+:[A-Za-z0-9_-]+/gi, 'bot[REDACTED]')
    .replace(/(password\s*[:=]\s*['"]?)[^'"\n,}]+/gi, '$1[REDACTED]')
    .replace(/(token\s*[:=]\s*['"]?)[A-Za-z0-9._~+/=-]{16,}/gi, '$1[REDACTED]')
    .replace(/(api[_-]?key\s*[:=]\s*['"]?)[A-Za-z0-9._~+/=-]{16,}/gi, '$1[REDACTED]');
}

function ensureVaultDirs() {
  for (const dir of [
    memoryDir,
    memoryVaultPath,
    join(memoryVaultPath, '.obsidian'),
    join(memoryVaultPath, 'chunks'),
    join(memoryVaultPath, 'sources'),
    join(memoryVaultPath, 'summaries'),
    join(memoryVaultPath, 'notes'),
  ]) {
    mkdirSync(dir, { recursive: true });
  }

  const appConfigPath = join(memoryVaultPath, '.obsidian', 'app.json');
  if (!existsSync(appConfigPath)) {
    writeFileSync(appConfigPath, JSON.stringify({ alwaysUpdateLinks: true, livePreview: true }, null, 2), 'utf-8');
  }
}

function buildFtsQuery(raw) {
  const tokens = String(raw || '')
    .replace(/['"]/g, '')
    .replace(/[-.+*^$(){}|[\]\\?!@~`#:/]/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length >= 2 && !/^\d+$/.test(word))
    .slice(0, 8);
  return tokens.length ? tokens.map((word) => `${word}*`).join(' OR ') : '';
}

function splitChunks(text) {
  const paragraphs = String(text || '').split(/\n{2,}/);
  const chunks = [];
  let current = [];
  let len = 0;

  for (const paragraph of paragraphs) {
    const part = paragraph.trim();
    if (!part) continue;
    if (len + part.length > MAX_CHUNK_CHARS && current.length) {
      chunks.push(current.join('\n\n'));
      current = [part];
      len = part.length;
    } else {
      current.push(part);
      len += part.length;
    }
  }
  if (current.length) chunks.push(current.join('\n\n'));
  return chunks.slice(0, 8);
}

export function initOpenClawMemory() {
  ensureVaultDirs();
  memoryDb = process.env.DATABASE_URL ? new PostgresDatabase('memory') : new Database(memoryDbPath);
  if (!process.env.DATABASE_URL) {
    memoryDb.pragma('journal_mode = WAL');
    memoryDb.pragma('foreign_keys = ON');
  }
  memoryDb.exec(`
    CREATE TABLE IF NOT EXISTS memory_sources (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      agent TEXT NOT NULL,
      source_ref TEXT DEFAULT '',
      metadata TEXT DEFAULT '{}',
      content_hash TEXT NOT NULL,
      markdown_path TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS memory_chunks (
      id TEXT PRIMARY KEY,
      source_id TEXT NOT NULL REFERENCES memory_sources(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      markdown_path TEXT DEFAULT '',
      token_estimate INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS memory_events (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  if (!process.env.DATABASE_URL) try {
    memoryDb.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS memory_chunks_fts USING fts5(
        title,
        content,
        content='memory_chunks',
        content_rowid='rowid',
        tokenize='porter unicode61'
      );

      CREATE TRIGGER IF NOT EXISTS memory_chunks_ai AFTER INSERT ON memory_chunks BEGIN
        INSERT INTO memory_chunks_fts(rowid, title, content) VALUES (new.rowid, new.title, new.content);
      END;

      CREATE TRIGGER IF NOT EXISTS memory_chunks_ad AFTER DELETE ON memory_chunks BEGIN
        INSERT INTO memory_chunks_fts(memory_chunks_fts, rowid, title, content) VALUES('delete', old.rowid, old.title, old.content);
      END;

      CREATE TRIGGER IF NOT EXISTS memory_chunks_au AFTER UPDATE ON memory_chunks BEGIN
        INSERT INTO memory_chunks_fts(memory_chunks_fts, rowid, title, content) VALUES('delete', old.rowid, old.title, old.content);
        INSERT INTO memory_chunks_fts(rowid, title, content) VALUES (new.rowid, new.title, new.content);
      END;
    `);
    memoryFtsAvailable = true;
  } catch {
    memoryFtsAvailable = false;
  }

  return { dbPath: memoryDbPath, vaultPath: memoryVaultPath, fts: memoryFtsAvailable };
}

export function getOpenClawMemoryStatus() {
  if (!memoryDb) initOpenClawMemory();
  const sources = memoryDb.prepare('SELECT COUNT(*) AS count FROM memory_sources').get().count;
  const chunks = memoryDb.prepare('SELECT COUNT(*) AS count FROM memory_chunks').get().count;
  return { dbPath: memoryDbPath, vaultPath: memoryVaultPath, sources, chunks, fts: memoryFtsAvailable };
}

export function rememberOpenClawMemory({ kind = 'event', title = 'OpenClaw memory', agent = 'openclaw', sourceRef = '', content = '', metadata = {} }) {
  if (!memoryDb) initOpenClawMemory();
  const cleanContent = redactSensitive(content).trim();
  if (!cleanContent) return null;

  const createdAt = nowIso();
  const contentHash = sha256(cleanContent);
  const sourceId = idFrom(`${kind}:${agent}:${sourceRef}:${title}:${contentHash}`);
  const baseName = safeName(title);
  const sourcePath = join(memoryVaultPath, 'sources', `${baseName}-${sourceId.slice(0, 8)}.md`);
  const chunks = splitChunks(cleanContent);

  const tx = memoryDb.transaction(() => {
    memoryDb.prepare('DELETE FROM memory_sources WHERE id = ?').run(sourceId);
    memoryDb.prepare(`
      INSERT INTO memory_sources (id, kind, title, agent, source_ref, metadata, content_hash, markdown_path, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(sourceId, kind, title, agent, sourceRef, JSON.stringify(metadata || {}), contentHash, sourcePath, createdAt, createdAt);

    const sourceLinks = [];
    for (let index = 0; index < chunks.length; index += 1) {
      const chunk = chunks[index];
      const chunkId = idFrom(`${sourceId}:${index}:${sha256(chunk)}`);
      const chunkDir = join(memoryVaultPath, 'chunks', chunkId.slice(0, 2));
      mkdirSync(chunkDir, { recursive: true });
      const chunkPath = join(chunkDir, `${baseName}-part-${index + 1}.md`);
      const chunkTitle = `${title} - part ${index + 1}`;
      writeFileSync(
        chunkPath,
        [
          '---',
          `id: ${chunkId}`,
          `source_id: ${sourceId}`,
          `kind: ${kind}`,
          `agent: ${agent}`,
          `created_at: ${createdAt}`,
          '---',
          '',
          `# ${chunkTitle}`,
          '',
          chunk,
          '',
          `Source: [[../../sources/${baseName}-${sourceId.slice(0, 8)}|${title}]]`,
          '',
        ].join('\n'),
        'utf-8',
      );
      sourceLinks.push(`- [[../chunks/${chunkId.slice(0, 2)}/${baseName}-part-${index + 1}|Part ${index + 1}]]`);
      memoryDb.prepare(`
        INSERT INTO memory_chunks (id, source_id, title, content, markdown_path, token_estimate, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(chunkId, sourceId, chunkTitle, chunk, chunkPath, tokenEstimate(chunk), createdAt, createdAt);
    }

    writeFileSync(
      sourcePath,
      [
        '---',
        `id: ${sourceId}`,
        `kind: ${kind}`,
        `agent: ${agent}`,
        `source_ref: ${sourceRef}`,
        `created_at: ${createdAt}`,
        '---',
        '',
        `# ${title}`,
        '',
        `- Kind: ${kind}`,
        `- Agent: ${agent}`,
        `- Chunks: ${chunks.length}`,
        '',
        '## Chunks',
        '',
        sourceLinks.join('\n'),
        '',
      ].join('\n'),
      'utf-8',
    );
  });

  tx();
  return { sourceId, chunks: chunks.length };
}

export function recallOpenClawMemory(query, { limit = RECALL_LIMIT, maxChars = 4500 } = {}) {
  if (!memoryDb) initOpenClawMemory();
  const q = String(query || '').trim();
  if (!q) return '';

  let rows = [];
  if (memoryFtsAvailable) {
    const ftsQuery = buildFtsQuery(q);
    if (ftsQuery) {
      try {
        rows = memoryDb.prepare(`
          SELECT c.title, c.content, c.markdown_path, s.kind, s.agent
          FROM memory_chunks c
          JOIN memory_chunks_fts fts ON c.rowid = fts.rowid
          JOIN memory_sources s ON s.id = c.source_id
          WHERE memory_chunks_fts MATCH ?
          ORDER BY rank
          LIMIT ?
        `).all(ftsQuery, limit);
      } catch {
        rows = [];
      }
    }
  }

  if (!rows.length) {
    const like = `%${q}%`;
    rows = memoryDb.prepare(`
      SELECT c.title, c.content, c.markdown_path, s.kind, s.agent
      FROM memory_chunks c
      JOIN memory_sources s ON s.id = c.source_id
      WHERE c.title LIKE ? OR c.content LIKE ?
      ORDER BY c.created_at DESC
      LIMIT ?
    `).all(like, like, limit);
  }

  if (!rows.length) return '';
  const lines = ['<memory_context>', '## Relevant OpenClaw Memory', ''];
  let used = 0;
  for (const row of rows) {
    const excerpt = String(row.content || '').slice(0, Math.max(300, Math.min(1200, maxChars - used)));
    if (!excerpt) continue;
    lines.push(`### ${row.title}`);
    lines.push(excerpt);
    lines.push(`provenance: ${row.kind}/${row.agent}${row.markdown_path ? ` (${row.markdown_path})` : ''}`);
    lines.push('');
    used += excerpt.length;
    if (used >= maxChars) break;
  }
  lines.push('</memory_context>');
  return lines.join('\n');
}
