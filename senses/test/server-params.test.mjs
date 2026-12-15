// The senses HTTP server must resolve `:name` route segments and hand handlers `params` and `query` over real HTTP.
// Composio's status/disconnect routes (`GET /composio/link/:id`, `DELETE /composio/accounts/:id`) answered 404 in the
// app because the server only matched exact paths, while unit tests called the handlers directly and stayed green.
import assert from 'node:assert/strict';
import { startServer } from '../server.mjs';
import { composioRoutes } from '../composio.mjs';

const token = 'test-token';
const call = (port, method, path) => fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { authorization: `Bearer ${token}` } })
  .then(async (r) => ({ status: r.status, body: await r.json() }));

// 1. Generic router: exact routes keep priority, `:name` segments resolve, query is passed, unknown paths stay 404.
{
  const { server, port } = await startServer({ token, routes: {
    'GET /x/list': () => ({ exact: true }),
    'GET /x/:id': (_req, { params }) => ({ id: params?.id }),
    'DELETE /x/:id': (_req, { params }) => ({ deleted: params?.id }),
    'GET /y': (_req, { query }) => ({ user: query?.get?.('user_id') ?? null }),
  } });
  try {
    assert.deepEqual((await call(port, 'GET', '/x/list')).body, { exact: true });
    assert.deepEqual((await call(port, 'GET', '/x/ca_abc-1')).body, { id: 'ca_abc-1' });
    assert.deepEqual((await call(port, 'GET', '/x/a%20b')).body, { id: 'a b' });
    assert.deepEqual((await call(port, 'DELETE', '/x/ca_abc-1')).body, { deleted: 'ca_abc-1' });
    assert.deepEqual((await call(port, 'GET', '/y?user_id=u1')).body, { user: 'u1' });
    assert.equal((await call(port, 'GET', '/x/a/b')).status, 404);
    assert.equal((await call(port, 'POST', '/x/ca_abc-1')).status, 404);
    assert.equal((await call(port, 'GET', '/z')).status, 404);
  } finally { server.close(); }
}

// 2. Composio routes over real HTTP: link -> status ACTIVE -> accounts filtered by user -> disconnect.
{
  const seen = [];
  const routes = composioRoutes({ get: async () => 'ak_test_key' }, async (url, opts) => {
    seen.push({ url, method: opts?.method || 'GET' });
    if (url.includes('/auth_configs?toolkit_slug=outlook')) return Response.json({ items: [{ id: 'ac_outlook_1', status: 'ENABLED' }] });
    if (url.endsWith('/connected_accounts/link')) return Response.json({ connected_account_id: 'ca_out_1', redirect_url: 'https://backend.composio.dev/oauth/outlook' });
    if (url.includes('/connected_accounts?user_ids=')) return Response.json({ items: [{ id: 'ca_out_1', toolkit: { slug: 'outlook' }, status: 'ACTIVE', alias: 'Primary' }] });
    if (url.includes('/connected_accounts/ca_out_1')) return opts?.method === 'DELETE' ? Response.json({ deleted: true }) : Response.json({ id: 'ca_out_1', status: 'ACTIVE' });
    if (url.includes('/tools?toolkit_slug=outlook')) return Response.json({ items: [{ slug: 'OUTLOOK_LIST_MESSAGES', name: 'List' }] });
    return Response.json({}, { status: 404 });
  });
  const { server, port } = await startServer({ token, routes });
  try {
    const status = await call(port, 'GET', '/composio/link/ca_out_1');
    assert.equal(status.status, 200, JSON.stringify(status.body));
    assert.deepEqual(status.body, { status: 'ACTIVE', connected_account_id: 'ca_out_1' });

    const accounts = await call(port, 'GET', '/composio/accounts?user_id=u1');
    assert.equal(accounts.status, 200);
    assert.ok(seen.some((s) => s.url.includes('/connected_accounts?user_ids=u1')), 'accounts must be filtered by this installation');
    assert.equal(accounts.body.accounts[0].alias, 'Primary');

    const tools = await call(port, 'GET', '/composio/tools?toolkit=outlook');
    assert.equal(tools.status, 200);

    const disc = await call(port, 'DELETE', '/composio/accounts/ca_out_1');
    assert.deepEqual(disc.body, { disconnected: true, id: 'ca_out_1' });
  } finally { server.close(); }
}

// 3. "Alias already in use": an ACTIVE account with that alias is adopted; an unfinished one is removed and the link retried.
for (const holder of ['ACTIVE', 'INITIATED']) {
  const seen = [];
  let links = 0;
  const routes = composioRoutes({ get: async () => 'ak_test_key' }, async (url, opts) => {
    seen.push({ url, method: opts?.method || 'GET' });
    if (url.includes('/auth_configs?toolkit_slug=outlook')) return Response.json({ items: [{ id: 'ac_outlook_1', status: 'ENABLED' }] });
    if (url.endsWith('/connected_accounts/link')) {
      links += 1;
      if (links === 1) return Response.json({ error: { message: 'Alias "Primary" is already in use by another connection for this entity' } }, { status: 400 });
      return Response.json({ connected_account_id: 'ca_new', redirect_url: 'https://backend.composio.dev/oauth/outlook' });
    }
    if (url.includes('/connected_accounts?user_ids=u1')) {
      return Response.json({ items: [
        { id: 'ca_old', toolkit: { slug: 'outlook' }, status: holder, alias: 'Primary' },
        { id: 'ca_gmail', toolkit: { slug: 'gmail' }, status: 'INITIATED', alias: 'Primary' },
      ] });
    }
    if (url.includes('/connected_accounts/ca_old') && opts?.method === 'DELETE') return Response.json({ deleted: true });
    return Response.json({}, { status: 404 });
  });
  const out = await routes['POST /composio/link'](null, { body: { toolkit: 'outlook', alias: 'Primary', user_id: 'u1' } });
  const deletes = seen.filter((s) => s.method === 'DELETE').map((s) => s.url.split('/').pop());
  if (holder === 'ACTIVE') {
    assert.deepEqual({ already: out.already_connected, id: out.connected_account_id, links }, { already: true, id: 'ca_old', links: 1 });
    assert.deepEqual(deletes, [], 'a finished account is never deleted');
  } else {
    assert.deepEqual({ id: out.request_id, links }, { id: 'ca_new', links: 2 });
    assert.deepEqual(deletes, ['ca_old'], 'only the stale account of this toolkit is removed');
  }
}

// 4. Any other link failure still surfaces as link_failed, without touching accounts.
{
  const seen = [];
  const routes = composioRoutes({ get: async () => 'ak_test_key' }, async (url, opts) => {
    seen.push({ url, method: opts?.method || 'GET' });
    if (url.includes('/auth_configs?toolkit_slug=outlook')) return Response.json({ items: [{ id: 'ac_outlook_1', status: 'ENABLED' }] });
    return Response.json({ error: { message: 'Invalid API key' } }, { status: 401 });
  });
  await assert.rejects(routes['POST /composio/link'](null, { body: { toolkit: 'outlook', alias: 'Primary', user_id: 'u1' } }), { code: 'link_failed' });
  assert.ok(!seen.some((s) => s.url.includes('/connected_accounts?')), 'no account listing on unrelated errors');
}

console.log('server-params: ok');
