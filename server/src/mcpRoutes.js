import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { initMcpSchema, hashSecret, newSecret, pkceChallenge, validRedirect, validateScopes, createConnection,
  issueToken, authenticateMcp, mayReadMovements, READ_SCOPE, MOVEMENT_SCOPE } from './mcpAccess.js';
import { createWarehouseMcp } from './mcpTools.js';

export function installMcp(app, { db, auditDb, authMiddleware, maintenanceConfig, publicUrl }) {
  if (!process.env.DATABASE_URL && process.env.SKIP_DB_BOOTSTRAP !== 'true') initMcpSchema(db);
  const base = new URL(publicUrl || 'http://localhost:8080').origin;
  const originUrl = new URL(base);
  if (originUrl.protocol !== 'https:' && !(originUrl.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(originUrl.hostname))) {
    throw new Error('MCP public URL must use HTTPS (except local development).');
  }
  const issuer = `${base}/api/mcp/oauth`;
  const resource = `${base}/api/mcp`;
  const buckets = new Map();
  function limited(key, max, period) {
    const now = Date.now();
    const b = buckets.get(key);
    if (b && b.until > now) { b.count++; return b.count > max; }
    if (buckets.size > 10000) for (const [k,v] of buckets) if (v.until <= now) buckets.delete(k);
    if (buckets.size > 20000) return true;
    buckets.set(key, { until: now + period, count: 1 }); return false;
  }
  function protect(req, res, next) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.headers.origin && req.headers.origin !== base) return res.status(403).json({ error: 'invalid_origin' });
    if (limited(`ip:${req.ip}`, 300, 60000)) return res.status(429).json({ error: 'rate_limited' });
    next();
  }
  function error(res, code = 'invalid_request', status = 400) { return res.status(status).json({ error: code }); }
  function requestData(input) {
    const { client_id, redirect_uri, response_type, code_challenge, code_challenge_method, state, scope, resource: audience } = input;
    const client = typeof client_id === 'string' && db.prepare('SELECT * FROM mcp_clients WHERE id=?').get(client_id);
    if (!client || !JSON.parse(client.redirects).includes(redirect_uri) || response_type !== 'code' ||
      code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(code_challenge || '') ||
      typeof state !== 'string' || !state || state.length > 2048 || audience !== resource ||
      (scope && (typeof scope !== 'string' || scope.length > 200))) throw new Error('invalid_request');
    return { client_id, redirect_uri, code_challenge, state, scope: scope || READ_SCOPE, resource: audience };
  }
  function pair(connection) {
    return { access_token: issueToken(db, connection.id, 'access', 3600000), token_type: 'Bearer', expires_in: 3600,
      refresh_token: issueToken(db, connection.id, 'refresh', 30 * 86400000), scope: connection.scopes };
  }
  const oauth = {
    issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`,
    registration_endpoint: `${issuer}/register`, revocation_endpoint: `${issuer}/revoke`,
    response_types_supported: ['code'], grant_types_supported: ['authorization_code','refresh_token'],
    code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [READ_SCOPE, MOVEMENT_SCOPE], client_id_metadata_document_supported: false,
  };
  app.get(['/.well-known/oauth-authorization-server/api/mcp/oauth', `${issuer.replace(base,'')}/.well-known/oauth-authorization-server`], (_req,res) => res.json(oauth));
  app.get('/.well-known/oauth-protected-resource/api/mcp', (_req,res) => res.json({ resource, authorization_servers: [issuer], scopes_supported: [READ_SCOPE,MOVEMENT_SCOPE], bearer_methods_supported: ['header'] }));
  app.use('/api/mcp', protect);
  app.use('/api/ai-connections', protect);
  app.post('/api/mcp/oauth/register', (req,res) => {
    if (limited(`dcr:${req.ip}`, 20, 3600000) || db.prepare('SELECT COUNT(*) n FROM mcp_clients').get().n >= 10000) return error(res,'rate_limited',429);
    const { redirect_uris, client_name, token_endpoint_auth_method = 'none' } = req.body || {};
    if (!Array.isArray(redirect_uris) || !redirect_uris.length || redirect_uris.length > 8 ||
      redirect_uris.some(u => typeof u !== 'string' || u.length > 2048 || !validRedirect(u)) || token_endpoint_auth_method !== 'none') return error(res,'invalid_client_metadata');
    const id = newSecret();
    const name = String(client_name || 'AI agent').slice(0,120);
    db.prepare('INSERT INTO mcp_clients (id,name,redirects,created_at) VALUES (?,?,?,?)').run(id,name,JSON.stringify(redirect_uris),Date.now());
    res.status(201).json({ client_id: id, client_name: name, redirect_uris, token_endpoint_auth_method:'none', grant_types:['authorization_code','refresh_token'], response_types:['code'] });
  });
  app.get('/api/mcp/oauth/authorize', (req,res) => {
    try {
      requestData(req.query);
      res.setHeader('Referrer-Policy','no-referrer');
      res.redirect(`${base}/ai-connections?${new URLSearchParams(req.query).toString()}`);
    } catch { error(res); }
  });
  app.post('/api/ai-connections/consent-preview', authMiddleware, (req,res) => {
    try {
      const data = requestData(req.body);
      data.scope = validateScopes(data.scope,req.user);
      const ticket = newSecret();
      db.prepare('DELETE FROM mcp_consents WHERE expires_at < ?').run(Date.now());
      db.prepare('INSERT INTO mcp_consents VALUES (?,?,?,?)').run(hashSecret(ticket),req.user.sub,JSON.stringify(data),Date.now()+300000);
      const client = db.prepare('SELECT name FROM mcp_clients WHERE id=?').get(data.client_id);
      res.json({ ticket, clientName: client.name, callbackOrigin: new URL(data.redirect_uri).origin, scopes: data.scope.split(' ') });
    } catch { error(res,'invalid_request_or_scope'); }
  });
  app.post('/api/ai-connections/consent', authMiddleware, (req,res) => {
    try {
      const result = db.transaction(() => {
        const ticket = db.prepare('SELECT * FROM mcp_consents WHERE hash=? AND user_id=? AND expires_at>?').get(hashSecret(req.body?.ticket || ''),req.user.sub,Date.now());
        if (!ticket) throw new Error('invalid_consent');
        const data = JSON.parse(ticket.request);
        validateScopes(data.scope,req.user);
        db.prepare('DELETE FROM mcp_consents WHERE hash=?').run(ticket.hash);
        const redirect = new URL(data.redirect_uri);
        redirect.searchParams.set('state',data.state);
        if (req.body.allow !== true) { redirect.searchParams.set('error','access_denied'); return redirect.href; }
        const name = db.prepare('SELECT name FROM mcp_clients WHERE id=?').get(data.client_id).name;
        const connection = createConnection(db,req.user,{name,scopes:data.scope,clientId:data.client_id,days:90});
        const code = newSecret();
        db.prepare('INSERT INTO mcp_codes VALUES (?,?,?,?,?,?,?)').run(hashSecret(code),connection.id,data.client_id,data.redirect_uri,data.code_challenge,resource,Date.now()+60000);
        redirect.searchParams.set('code',code); return redirect.href;
      })();
      res.json({ redirect: result });
    } catch { error(res,'invalid_consent'); }
  });
  app.post('/api/mcp/oauth/token', (req,res) => {
    try {
      const body = req.body || {};
      if (body.resource !== resource) return error(res,'invalid_target');
      const result = db.transaction(() => {
        if (body.grant_type === 'authorization_code') {
          const code = db.prepare('SELECT * FROM mcp_codes WHERE hash=?').get(hashSecret(body.code || ''));
          if (!code || code.expires_at <= Date.now() || code.client_id !== body.client_id || code.redirect_uri !== body.redirect_uri ||
            !/^[A-Za-z0-9._~-]{43,128}$/.test(body.code_verifier || '') || pkceChallenge(body.code_verifier) !== code.challenge) throw new Error('invalid_grant');
          const c = db.prepare('SELECT * FROM mcp_connections WHERE id=?').get(code.connection_id);
          if (!c || c.revoked || c.expires_at <= Date.now()) throw new Error('invalid_grant');
          db.prepare('DELETE FROM mcp_codes WHERE hash=?').run(code.hash);
          return pair(c);
        }
        if (body.grant_type === 'refresh_token') {
          const token = db.prepare('SELECT * FROM mcp_tokens WHERE hash=? AND kind=?').get(hashSecret(body.refresh_token || ''),'refresh');
          const c = token && db.prepare('SELECT * FROM mcp_connections WHERE id=?').get(token.connection_id);
          if (!token || !c || c.client_id !== body.client_id || c.revoked || c.expires_at <= Date.now() || token.expires_at <= Date.now()) throw new Error('invalid_grant');
          if (token.consumed) return { replay: c.id };
          const user = db.prepare('SELECT * FROM users WHERE id=?').get(c.user_id);
          if (!user || user.company_id !== c.company_id) throw new Error('invalid_grant');
          validateScopes(c.scopes,user);
          db.prepare('UPDATE mcp_tokens SET consumed=1 WHERE hash=?').run(token.hash);
          return pair(c);
        }
        throw new Error('unsupported_grant_type');
      })();
      if (result.replay) { db.prepare('UPDATE mcp_connections SET revoked=1 WHERE id=?').run(result.replay); return error(res,'invalid_grant'); }
      res.json(result);
    } catch { error(res,'invalid_grant'); }
  });
  app.post('/api/mcp/oauth/revoke', (req,res) => {
    const token = db.prepare('SELECT connection_id FROM mcp_tokens WHERE hash=?').get(hashSecret(req.body?.token || ''));
    if (token) db.prepare('UPDATE mcp_connections SET revoked=1 WHERE id=? AND client_id=?').run(token.connection_id,String(req.body.client_id || ''));
    res.status(200).end();
  });
  app.get('/api/ai-connections', authMiddleware, (req,res) => {
    res.json({ endpoint: resource, movementAccess: mayReadMovements(req.user), connections: db.prepare('SELECT id,name,scopes,created_at,expires_at,last_used_at,revoked FROM mcp_connections WHERE user_id=? ORDER BY created_at DESC LIMIT 100').all(req.user.sub),
      calls: db.prepare('SELECT tool,status,created_at FROM mcp_calls WHERE user_id=? ORDER BY id DESC LIMIT 30').all(req.user.sub) });
  });
  app.post('/api/ai-connections/keys', authMiddleware, (req,res) => {
    try {
      if (limited(`keys:${req.user.sub}`,10,3600000)) return error(res,'rate_limited',429);
      const name = String(req.body?.name || '').trim();
      if (!name || name.length > 120) return error(res);
      const data = db.transaction(() => {
        const connection = createConnection(db,req.user,{name,scopes:req.body?.scopes,days:30});
        return { id: connection.id, token: issueToken(db,connection.id,'access',30*86400000) };
      })();
      res.status(201).json(data);
    } catch { error(res,'invalid_scope'); }
  });
  app.delete('/api/ai-connections/:id', authMiddleware, (req,res) => {
    db.prepare('UPDATE mcp_connections SET revoked=1 WHERE id=? AND user_id=?').run(req.params.id,req.user.sub);
    res.status(204).end();
  });
  app.all('/api/mcp', async (req,res) => {
    const token = String(req.headers.authorization || '').match(/^Bearer ([^\s]+)$/i)?.[1] || '';
    const auth = authenticateMcp(db,token);
    if (!auth) {
      res.setHeader('WWW-Authenticate',`Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/api/mcp"`);
      return error(res,'invalid_token',401);
    }
    if (maintenanceConfig?.().enabled) return error(res,'maintenance',503);
    if (limited(`grant:${auth.grant.id}`,120,60000)) return error(res,'rate_limited',429);
    if (req.method !== 'POST') { res.setHeader('Allow','POST'); return res.status(405).end(); }
    const server = createWarehouseMcp({db,auditDb,token,publicUrl:base});
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { void transport.close(); void server.close(); });
    try { await server.connect(transport); await transport.handleRequest(req,res,req.body); }
    catch { if (!res.headersSent) error(res,'mcp_error',500); }
  });
}
