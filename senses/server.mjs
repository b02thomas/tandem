// Senses' HTTP server for the brain (CONTRACTS §3): 127.0.0.1 only, every request with the launch token. Routes are
// data ('METHOD /path' -> handler), so sidekick.mjs wires in what it knows and the tests wire in fakes.
// A handler gets (req, { body, url, res }) and returns a value to send as JSON, or takes over `res` itself (streams)
// and returns undefined. Throw an HttpError for a status other than 500.
import { timingSafeEqual } from 'node:crypto';
import http from 'node:http';

export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

const MAX_BODY = 32 * 1024 * 1024; // screenshots travel in chat requests

const tokenOk = (header, token) => {
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const given = Buffer.from(header.slice(7)), want = Buffer.from(token);
  return given.length === want.length && timingSafeEqual(given, want);
};

export const sendJson = (res, status, value) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(value));
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new HttpError(413, 'too_large', 'The request is too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** Finds the handler for `method path`: an exact route first, else one whose `:name` segments capture the path's
 * segments (same count, same literal segments). Returns `{ handler, params }` or null. */
export function matchRoute(routes, method, pathname) {
  const exact = routes[`${method} ${pathname}`];
  if (exact) return { handler: exact, params: {} };
  const parts = pathname.split('/');
  for (const [key, handler] of Object.entries(routes)) {
    const space = key.indexOf(' ');
    if (key.slice(0, space) !== method || !key.includes('/:')) continue;
    const pattern = key.slice(space + 1).split('/');
    if (pattern.length !== parts.length) continue;
    const params = {};
    const ok = pattern.every((seg, i) => {
      if (!seg.startsWith(':')) return seg === parts[i];
      if (!parts[i]) return false;
      try { params[seg.slice(1)] = decodeURIComponent(parts[i]); } catch { return false; }
      return true;
    });
    if (ok) return { handler, params };
  }
  return null;
}

export function createServer({ token, routes, log = () => {} }) {
  if (!token) throw new Error('senses server: no token');
  return http.createServer(async (req, res) => {
    if (!tokenOk(req.headers.authorization, token)) return sendJson(res, 401, { error: { code: 'unauthorized', message: 'Unauthorized' } });
    const url = new URL(req.url, 'http://127.0.0.1');
    const match = matchRoute(routes, req.method, url.pathname);
    if (!match) return sendJson(res, 404, { error: { code: 'not_found', message: `No ${req.method} ${url.pathname}` } });
    const { handler, params } = match;
    try {
      const text = req.method === 'GET' || req.method === 'HEAD' ? '' : await readBody(req);
      let body = null;
      if (text) {
        try { body = JSON.parse(text); } catch { throw new HttpError(400, 'bad_json', 'The body is not JSON'); }
      }
      const out = await handler(req, { body, url, res, params, query: url.searchParams });
      if (out !== undefined && !res.headersSent) sendJson(res, 200, out);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) log('server_error', { route: `${req.method} ${url.pathname}`, error: e?.message });
      if (!res.headersSent) sendJson(res, status, { error: { code: e?.code ?? 'internal', message: e?.message ?? 'Internal error', ...(e?.extra ?? {}) } });
      else res.end();
    }
  });
}

/** Listens on 127.0.0.1:`port` (0: any free port); resolves with the server and the port it got. */
export function startServer({ token, port, routes, log }) {
  const server = createServer({ token, routes, log });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(Number(port) || 0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

/** Reads the launch token once and removes it from `env`, so no process started from here (Claude Code, Codex, a
 * background agent, a shell command) inherits it and can call senses or the brain behind the app's back. */
export function takeToken(env = process.env) {
  const token = env.TANDEM_TOKEN || '';
  delete env.TANDEM_TOKEN;
  return token;
}
