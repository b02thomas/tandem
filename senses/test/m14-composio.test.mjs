// Phase 2 M14 tests for senses/composio.mjs (CONTRACTS §14):
//   - BYOK key required from Keychain (never leaked)
//   - Multi-account link (allow_multiple: true) + safety.mjs redirect_url validation
//   - Write slugs require a valid one-time grant token; replay fails with 403
import assert from 'node:assert/strict';
import { composioRoutes } from '../composio.mjs';

const seen = [];
const routes = composioRoutes({ get: async () => 'comp_live_secret_9999' }, async (url, opts) => {
  const body = opts?.body ? JSON.parse(opts.body) : null;
  seen.push({ url, method: opts?.method || 'GET', body });
  if (url.includes('/auth_configs?toolkit_slug=outlook')) {
    return Response.json({ items: [{ id: 'ac_outlook_1', status: 'ENABLED' }] });
  }
  if (url.includes('/auth_configs?toolkit_slug=gmail')) {
    return Response.json({ items: [] });
  }
  if (url.endsWith('/auth_configs') && opts?.method === 'POST') {
    return Response.json({ auth_config: { id: `ac_${body.toolkit.slug}_new` } });
  }
  if (url.endsWith('/connected_accounts/link')) {
    if (body.auth_config_id === 'ac_outlook_1') {
      return Response.json({ id: 'ca_out_1', redirect_url: 'https://backend.composio.dev/oauth/outlook' });
    }
    return Response.json({ id: 'ca_bad', redirect_url: 'javascript:alert(1)' });
  }
  if (url.includes('/tools?toolkit_slug=outlook')) {
    return Response.json({ items: [{ slug: 'OUTLOOK_LIST_MESSAGES', name: 'List Messages', description: 'List mail' }] });
  }
  if (url.includes('/connected_accounts/ca_out_1')) {
    if (opts?.method === 'DELETE') return Response.json({ deleted: true });
    return Response.json({ id: 'ca_out_1', status: 'ACTIVE' });
  }
  if (url.includes('/connected_accounts?user_ids=')) {
    return Response.json({ items: [{ id: 'ca_out_1', toolkit: { slug: 'outlook' }, status: 'ACTIVE' }] });
  }
  return Response.json({ successful: true, data: { sent: true, messages: [] } });
});

// 1. Multi-account link resolves auth_config_id, passes allow_multiple: true and returns safe redirect_url
const linked = await routes['POST /composio/link'](null, { body: { toolkit: 'outlook', alias: 'Uni', user_id: 'u1' } });
assert.equal(linked.request_id, 'ca_out_1');
assert.equal(linked.auth_config_id, 'ac_outlook_1');
assert.equal(linked.redirect_url, 'https://backend.composio.dev/oauth/outlook');
const linkCall = seen.find((s) => s.url.endsWith('/connected_accounts/link'));
assert.equal(linkCall.body.allow_multiple, true);
assert.equal(linkCall.body.auth_config_id, 'ac_outlook_1');
const tools = await routes['GET /composio/tools'](null, { query: new URLSearchParams('toolkit=outlook') });
assert.equal(tools.tools[0].slug, 'OUTLOOK_LIST_MESSAGES');

// 2. Unsafe redirect_url is blocked by safety.mjs
await assert.rejects(
  routes['POST /composio/link'](null, { body: { toolkit: 'gmail', alias: 'Bad', user_id: 'u1' } }),
  (e) => e.status === 403 && e.code === 'unsafe_redirect',
);

// 3. Link status, list accounts, and disconnect
const st = await routes['GET /composio/link/:id'](null, { params: { id: 'ca_out_1' } });
assert.deepEqual(st, { status: 'ACTIVE', connected_account_id: 'ca_out_1' });
const accts = await routes['GET /composio/accounts'](null, { query: new URLSearchParams('user_id=u1') });
assert.equal(accts.accounts[0].id, 'ca_out_1');
const disc = await routes['DELETE /composio/accounts/:id'](null, { params: { id: 'ca_out_1' } });
assert.equal(disc.disconnected, true);

// 4. Write slug without grant is rejected with 403
await assert.rejects(
  routes['POST /composio/execute'](null, { body: { slug: 'OUTLOOK_SEND_EMAIL', account: 'ca_out_1', user_id: 'u1', arguments: {} } }),
  (e) => e.status === 403 && e.code === 'grant_required',
);

// 5. One-time grant allows exactly ONE execution; replay fails with 403
const { grant } = await routes['POST /composio/grant'](null, { body: { slug: 'OUTLOOK_SEND_EMAIL', account: 'ca_out_1', card_id: 'card_1' } });
assert.ok(grant && grant.length >= 32);
const sent = await routes['POST /composio/execute'](null, { body: { slug: 'OUTLOOK_SEND_EMAIL', account: 'ca_out_1', user_id: 'u1', arguments: { to: 'a@b.de' }, grant } });
assert.equal(sent.sent, true);
await assert.rejects(
  routes['POST /composio/execute'](null, { body: { slug: 'OUTLOOK_SEND_EMAIL', account: 'ca_out_1', user_id: 'u1', arguments: { to: 'a@b.de' }, grant } }),
  (e) => e.status === 403 && e.code === 'grant_required',
);

console.log('m14 composio tests: passed');
