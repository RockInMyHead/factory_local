import { createHash, randomBytes } from 'node:crypto';

export const hashSecret = value => createHash('sha256').update(String(value)).digest('hex');
export const newSecret = () => randomBytes(32).toString('base64url');
export const pkceChallenge = value => createHash('sha256').update(value).digest('base64url');
export const READ_SCOPE = 'warehouse:read';
export const MOVEMENT_SCOPE = 'movements:read';

export function initMcpSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS mcp_clients (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, redirects TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mcp_connections (
      id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, company_id INTEGER NOT NULL,
      name TEXT NOT NULL, client_id TEXT, scopes TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, last_used_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS mcp_tokens (
      hash TEXT PRIMARY KEY, connection_id TEXT NOT NULL, kind TEXT NOT NULL,
      expires_at INTEGER NOT NULL, consumed INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS mcp_codes (
      hash TEXT PRIMARY KEY, connection_id TEXT NOT NULL, client_id TEXT NOT NULL,
      redirect_uri TEXT NOT NULL, challenge TEXT NOT NULL, resource TEXT NOT NULL, expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mcp_consents (
      hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, request TEXT NOT NULL, expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mcp_calls (
      id INTEGER PRIMARY KEY AUTOINCREMENT, connection_id TEXT NOT NULL, user_id INTEGER NOT NULL,
      company_id INTEGER NOT NULL, tool TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS mcp_calls_user ON mcp_calls(user_id, id);
  `);
}

export function mayRead(user) {
  let permissions = [];
  try { permissions = typeof user.permissions === 'string' ? JSON.parse(user.permissions) : user.permissions; } catch {}
  return Boolean(user.company_id ?? user.companyId) &&
    (['director', 'admin', 'employee'].includes(user.role) || permissions?.includes('view_warehouse'));
}

export function mayReadMovements(user) {
  let permissions = [];
  try { permissions = typeof user.permissions === 'string' ? JSON.parse(user.permissions) : user.permissions; } catch {}
  return mayRead(user) && (['director', 'admin'].includes(user.role) || permissions?.includes('manage_employees'));
}

export function validateScopes(value, user) {
  const scopes = [...new Set(String(value || READ_SCOPE).split(/\s+/).filter(Boolean))];
  if (!scopes.includes(READ_SCOPE) || scopes.some(s => ![READ_SCOPE, MOVEMENT_SCOPE].includes(s)) ||
      !mayRead(user) || (scopes.includes(MOVEMENT_SCOPE) && !mayReadMovements(user))) {
    throw new Error('invalid_scope');
  }
  return scopes.join(' ');
}

export function validRedirect(value) {
  try {
    const url = new URL(value);
    return !url.hash && !url.username && !url.password &&
      (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)));
  } catch { return false; }
}

export function createConnection(db, user, { name, scopes, clientId = null, days = 30 }) {
  const id = newSecret();
  const now = Date.now();
  db.prepare('INSERT INTO mcp_connections (id,user_id,company_id,name,client_id,scopes,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(id, user.id ?? user.sub, user.company_id ?? user.companyId, name, clientId, validateScopes(scopes, user), now, now + days * 86400000);
  return db.prepare('SELECT * FROM mcp_connections WHERE id=?').get(id);
}

export function issueToken(db, connectionId, kind, ttl) {
  const token = `of_mcp_${newSecret()}`;
  db.prepare('INSERT INTO mcp_tokens (hash,connection_id,kind,expires_at) VALUES (?,?,?,?)')
    .run(hashSecret(token), connectionId, kind, Date.now() + ttl);
  return token;
}

export function authenticateMcp(db, rawToken) {
  if (!rawToken || rawToken.length > 300) return null;
  const grant = db.prepare(`SELECT c.*, t.expires_at token_expires, t.consumed FROM mcp_tokens t
    JOIN mcp_connections c ON c.id=t.connection_id WHERE t.hash=? AND t.kind='access'`).get(hashSecret(rawToken));
  if (!grant || grant.revoked || grant.consumed || grant.expires_at <= Date.now() || grant.token_expires <= Date.now()) return null;
  const user = db.prepare('SELECT id,role,permissions,company_id FROM users WHERE id=?').get(grant.user_id);
  if (!user || user.company_id !== grant.company_id || !mayRead(user)) return null;
  db.prepare('UPDATE mcp_connections SET last_used_at=? WHERE id=?').run(Date.now(), grant.id);
  return { grant, user };
}
