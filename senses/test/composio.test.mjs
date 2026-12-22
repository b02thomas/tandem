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

// An approved write whose answer got lost may have been carried out: the card must say so instead of "failed".
const attempt = async (slug, upstream) => {
  const box = composioRoutes({ get: async () => 'fixture-only' }, upstream);
  const { grant } = await box['POST /composio/grant'](null, { body: { slug, account: 'ca_work', card_id: 'c1' } });
  return box['POST /composio/execute'](null, { body: { ...request, slug, grant, arguments: {} } });
};
const lost = [
  async () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); },
  async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); },
  async () => new Response('<html>bad gateway</html>', { status: 502 }),
  async () => new Response('cut off', { status: 200 }),
  async () => Response.json({ successful: false, error: 'Upstream request timed out' }),
  async () => Response.json({ successful: false, error: 'Request timed out (request id 74291)' }),
  async () => Response.json({ successful: false, error: '502 Bad Gateway' }),
  async () => Response.json({ successful: false, error: 'read ECONNRESET' }),
  async () => Response.json({ successful: false, error: 'socket hang up' }),
  // The network went away while the connection was already open.
  async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENETUNREACH', syscall: 'read' } }); },
];
for (const upstream of lost) {
  await assert.rejects(attempt('GMAIL_SEND_EMAIL', upstream), e => e.code === 'outcome_unknown');
}
// Nothing left this Mac, or the provider said no: that is a plain failure and may be repeated.
for (const upstream of [
  async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); },
  async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED', syscall: 'connect' } }); },
  async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED', errors: [{ syscall: 'connect' }, { syscall: 'connect' }] } }); },
  async () => Response.json({ successful: false, error: 'Invalid recipient' }),
  async () => Response.json({ successful: false, error: '429 Too Many Requests' }),
  async () => Response.json({ error: { message: 'Bad arguments' } }, { status: 400 }),
]) {
  await assert.rejects(attempt('GMAIL_SEND_EMAIL', upstream), e => e.code && e.code !== 'outcome_unknown');
}
// A read changes nothing, so its lost answer is no open question.
const slowRead = composioRoutes({ get: async () => 'fixture-only' }, lost[0]);
await assert.rejects(slowRead['POST /composio/execute'](null, { body: request }), e => e.code !== 'outcome_unknown');
// A missing calendar event is no mail in the trash, and only an event that was looked for can be missing.
const gone = async () => Response.json({ successful: false, error: 'Requested entity was not found.' });
const looked = (upstream) => composioRoutes({ get: async () => 'fixture-only' }, upstream)['POST /composio/execute'](null, { body: { ...request, slug: 'OUTLOOK_LIST_EVENTS' } });
await assert.rejects(looked(gone), e => e.code === 'event_not_found' && !/trash/i.test(e.message));
await assert.rejects(attempt('GOOGLECALENDAR_CREATE_EVENT', gone), e => e.code !== 'event_not_found' && !/trash/i.test(e.message));
const noAccount = async () => Response.json({ successful: false, error: 'Connected account not found' });
await assert.rejects(looked(noAccount), e => e.code !== 'event_not_found');
await assert.rejects(attempt('GMAIL_SEND_EMAIL', gone), e => e.code === 'already_trashed');
