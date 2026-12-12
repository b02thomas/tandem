// Senses' HTTP server for the brain (CONTRACTS §3): bearer token, /health, and /v1/models built from the sign-in
// state. Run: npm test
import assert from 'node:assert/strict';
import { modelList } from '../providers.mjs';
import { startServer, takeToken } from '../server.mjs';

const TOKEN = 'ef'.repeat(32);
const logs = [];
const { server, port } = await startServer({
  token: TOKEN, port: 0, log: (kind, data) => logs.push(JSON.stringify({ kind, data })),
  routes: {
    'GET /health': () => ({ ok: true }),
    'GET /v1/models': () => ({ object: 'list', data: [{ id: 'openai:gpt-test' }] }),
    'POST /echo': (_req, { body }) => ({ got: body }),
  },
});
const url = (p) => `http://127.0.0.1:${port}${p}`;
const auth = { Authorization: `Bearer ${TOKEN}` };

// Without the token, or with a wrong one: 401, and nothing about the routes is told.
for (const headers of [{}, { Authorization: 'Bearer nope' }, { Authorization: TOKEN }, { Authorization: `Bearer ${TOKEN}x` }]) {
  const r = await fetch(url('/health'), { headers });
  assert.equal(r.status, 401, JSON.stringify(headers));
}
assert.equal((await fetch(url('/v1/models'))).status, 401);

let r = await fetch(url('/health'), { headers: auth });
assert.equal(r.status, 200);
assert.deepEqual(await r.json(), { ok: true });

r = await fetch(url('/nowhere'), { headers: auth });
assert.equal(r.status, 404);
r = await fetch(url('/health'), { method: 'POST', headers: auth });
assert.equal(r.status, 404, 'routes are per method');

r = await fetch(url('/echo'), { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ a: 1 }) });
assert.deepEqual(await r.json(), { got: { a: 1 } });
r = await fetch(url('/echo'), { method: 'POST', headers: auth, body: '{not json' });
assert.equal(r.status, 400, 'a body that is not JSON is the caller\'s error');

assert.ok(!logs.join('\n').includes(TOKEN), 'the token never reaches the log');
// Only 127.0.0.1: not reachable from other machines.
assert.equal(server.address().address, '127.0.0.1');
server.close();

// The model list, from a fake sign-in state: what can run now, as provider:model.
const models = {
  anthropic: [{ id: 'claude-a', name: 'Claude A', supportsImages: true, contextWindow: 200000 }],
  openai: [{ id: 'gpt-x', name: 'GPT X', supportsImages: true, contextWindow: 400000 }],
  gemini: [{ id: 'gem-1', name: 'Gemini 1', supportsImages: true, contextWindow: 1000000 }],
};
const list = (routes) => modelList({ providers: Object.keys(models), runnable: (p) => models[p], routes });

// Claude signed in with the subscription only: its models are listed for the claude-code harness, not for /v1/chat.
let l = list((p) => (p === 'anthropic' ? ['claude'] : p === 'openai' ? ['openai'] : []));
assert.deepEqual(l.map((m) => m.id), ['claude:claude-a', 'openai:gpt-x']);
assert.equal(l[0].harnessOnly, 'claude-code');
assert.equal(l[1].harnessOnly, undefined, 'an API model is served by the gateway');
assert.deepEqual(l[1], { id: 'openai:gpt-x', name: 'GPT X', provider: 'openai', vision: true, tools: true, contextWindow: 400000 });

// With an Anthropic key as well, the same models are also offered through the gateway.
l = list((p) => (p === 'anthropic' ? ['claude', 'anthropic'] : []));
assert.deepEqual(l.map((m) => [m.id, m.harnessOnly ?? null]), [['claude:claude-a', 'claude-code'], ['anthropic:claude-a', null]]);

// Nothing signed in: an empty list, not an error.
assert.deepEqual(list(() => []), []);

// The token is read once and leaves the environment, so children started later don't inherit it.
const env = { TANDEM_TOKEN: TOKEN, PATH: '/bin' };
assert.equal(takeToken(env), TOKEN);
assert.deepEqual(env, { PATH: '/bin' });
assert.equal(takeToken({}), '', 'no token: nothing to serve');

console.log('server tests: passed');
