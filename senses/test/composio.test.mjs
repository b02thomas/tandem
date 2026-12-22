import assert from 'node:assert/strict';
import { composioRoutes } from '../composio.mjs';

const request = { slug: 'GMAIL_FETCH_EMAILS', account: 'ca_work', user_id: 'install-1' };
let calls = 0;
const routes = composioRoutes({ get: async () => 'fixture-only' }, async (url, opts) => {
  calls++;
  assert.equal(url, 'https://backend.composio.dev/api/v3.1/tools/execute/GMAIL_FETCH_EMAILS');
  const body = JSON.parse(opts.body);
  assert.equal(body.connected_account_id, 'ca_work');
  assert.equal(body.user_id, 'install-1');
  assert.equal(body.version, '20261208_00');
  assert.deepEqual(body.arguments.label_ids, ['INBOX']);
  assert.equal(body.arguments.page_token, 'page-2');
  assert.equal(body.arguments.include_payload, false);
  return Response.json({ successful: true, data: { messages: [] } });
});
const execute = body => routes['POST /composio/execute'](null, { body });
for (const slug of ['GMAIL_SEND_EMAIL', 'GMAIL_DELETE_MESSAGE', 'unknown', 'constructor']) {
  await assert.rejects(execute({ ...request, slug }), e => e.status === 403);
}
assert.equal(calls, 0);
assert.deepEqual(await execute({ ...request, arguments: { page_token: 'page-2' } }), { messages: [] });
assert.equal(calls, 1);
const noKey = composioRoutes({ get: async () => null }, () => assert.fail('unexpected request'));
await assert.rejects(noKey['POST /composio/execute'](null, { body: request }), e => e.code === 'missing_key');
const failed = composioRoutes({ get: async () => 'fixture-only' }, async () =>
  Response.json({ successful: false, error: 'private upstream detail' }));
await assert.rejects(failed['POST /composio/execute'](null, { body: request }),
  e => e.code === 'mail_fetch_failed' && !e.message.includes('private upstream detail'));

// A Gmail search must reach Gmail: without its query the answer is simply the newest inbox mail.
let searched;
const search = composioRoutes({ get: async () => 'fixture-only' }, async (_url, opts) => {
  searched = JSON.parse(opts.body).arguments;
  return Response.json({ successful: true, data: { messages: [] } });
});
await search['POST /composio/execute'](null, { body: { ...request, arguments: { query: 'before:1798000000', max_results: 5 } } });
assert.equal(searched.query, 'before:1798000000');
await search['POST /composio/execute'](null, { body: { ...request, arguments: { query: { $ne: 1 } } } });
assert.equal('query' in searched, false);
