// /auth/*, /keys/* and /events (CONTRACTS §3), with fakes for sidekick's sign-in and key functions, through the real
// HTTP server. The same routes against the real sidekick: test/authapi-sidecar.test.mjs. Run: npm test
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { authRoutes } from '../authapi.mjs';
import { startServer } from '../server.mjs';

const TOKEN = 'cd'.repeat(32);
const calls = [];
const secretStore = new Map();
const events = new EventEmitter();
const logs = [];
let codeWanted = false;
const { server, port } = await startServer({
  token: TOKEN, port: 0, log: (kind, data) => logs.push(JSON.stringify({ kind, data })),
  routes: authRoutes({
    state: () => ({ providers: [{ id: 'openai' }], oauth: [], apikey: [] }),
    oauthProviders: () => ['anthropic', 'openai'],
    login: (p) => { calls.push(['login', p]); return 'l1'; },
    cancel: (id) => calls.push(['cancel', id]),
    code: (text) => { calls.push(['code', text]); return codeWanted; },
    logout: async (p) => { calls.push(['logout', p]); return p === 'openai'; },
    providerKey: {
      owns: (id) => ['openai', 'kimi-code'].includes(id),
      set: async (id, value) => { calls.push(['provider-set', id, value]); if (value === 'sk-test-bad1') throw new Error(`rejected ${value}`); return id !== 'kimi-code'; },
      delete: async (id) => { calls.push(['provider-delete', id]); return true; },
      list: () => [{ id: 'gemini', last4: '5678' }],
    },
    secrets: { set: async (n, v) => secretStore.set(n, v), get: async (n) => secretStore.get(n) ?? null, delete: async (n) => secretStore.delete(n) },
    events,
  }),
});
const url = (p) => `http://127.0.0.1:${port}${p}`;
const post = (p, body) => fetch(url(p), { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

assert.deepEqual(await (await fetch(url('/auth/state'), { headers: { Authorization: `Bearer ${TOKEN}` } })).json(), { providers: [{ id: 'openai' }], oauth: [], apikey: [] });
assert.equal((await fetch(url('/auth/state'))).status, 401);

// Keys: a provider's id goes to the provider path, a listed secret id (composio) to the Keychain store; only the last
// four characters come back.
let r = await post('/keys/set', { id: 'openai', value: 'sk-test-1234' });
assert.deepEqual(await r.json(), { id: 'openai', last4: '1234' });
assert.deepEqual(calls.at(-1), ['provider-set', 'openai', 'sk-test-1234']);
r = await post('/keys/set', { id: 'composio', value: 'ak_test_5678' });
assert.deepEqual(await r.json(), { id: 'composio', last4: '5678' });
assert.equal(secretStore.get('composio'), 'ak_test_5678');
assert.ok(!calls.some(([k, id]) => k === 'provider-set' && id === 'composio'), 'composio never goes to the provider path');
// Never dropped silently: an unknown id, a provider path that refuses the key, a provider that throws (key redacted).
r = await post('/keys/set', { id: 'nope', value: 'sk-test-0000' });
assert.equal(r.status, 400);
assert.equal((await r.json()).error.code, 'unknown_key_id');
assert.ok(!secretStore.has('nope'));
r = await post('/keys/set', { id: 'kimi-code', value: 'sk-test-9999' });
assert.equal(r.status, 400);
assert.equal((await r.json()).error.code, 'key_refused');
r = await post('/keys/set', { id: 'openai', value: 'sk-test-bad1' });
assert.equal(r.status, 502);
const failed = await r.json();
assert.equal(failed.error.code, 'key_failed');
assert.ok(!JSON.stringify(failed).includes('sk-test-bad1'), 'the key is not echoed in an error');
// The fake Keychain can read now (M20), so the stored Composio key shows with its last four.
assert.deepEqual(await (await fetch(url('/keys/list'), { headers: { Authorization: `Bearer ${TOKEN}` } })).json(), [{ id: 'gemini', last4: '5678' }, { id: 'composio', name: 'Composio (BYOK)', logo: null, last4: '5678' }]);
for (const bad of [{}, { id: 'openai' }, { id: 'openai', value: '   ' }, { value: 'x' }]) assert.equal((await post('/keys/set', bad)).status, 400, JSON.stringify(bad));
r = await post('/keys/delete', { id: 'composio' });
assert.deepEqual(await r.json(), { ok: true });
assert.ok(!secretStore.has('composio'));
assert.equal((await post('/keys/delete', { id: 'openai' })).status, 200);
assert.deepEqual(calls.at(-1), ['provider-delete', 'openai']);
assert.equal((await post('/keys/delete', { id: 'nope' })).status, 400);

// M20: Garmin's session tokens are a Keychain secret (name `garmin-tokens`: Keychain names take no underscore). Set
// answers only the last four characters; only the brain reads them back, through /keys/get, which answers nothing else.
const garminTokens = JSON.stringify({ di_token: 'tok-synthetic-abcd', di_refresh_token: 'refresh-synthetic-wxyz' });
r = await post('/keys/set', { id: 'garmin_tokens', value: garminTokens });
assert.deepEqual(await r.json(), { id: 'garmin_tokens', last4: garminTokens.slice(-4) });
assert.equal(secretStore.get('garmin-tokens'), garminTokens);
assert.deepEqual(await (await post('/keys/get', { id: 'garmin_tokens' })).json(), { id: 'garmin_tokens', value: garminTokens });
secretStore.set('composio', 'ak_test_5678');
for (const id of ['composio', 'openai', 'nope']) {
  const refused = await post('/keys/get', { id });
  assert.equal(refused.status, 403, id);
  assert.ok(!(await refused.text()).includes('ak_test_5678'), 'no other key is read back');
}
assert.ok(!(await (await fetch(url('/keys/list'), { headers: { Authorization: `Bearer ${TOKEN}` } })).text()).includes('garmin'), 'the tokens are not a key the owner manages');
assert.equal((await post('/keys/delete', { id: 'garmin_tokens' })).status, 200);
assert.ok(!secretStore.has('garmin-tokens'));
assert.deepEqual(await (await post('/keys/get', { id: 'garmin_tokens' })).json(), { id: 'garmin_tokens', value: null });
secretStore.delete('composio');

// Sign-ins: start (a sign-in provider only), cancel, the pasted code (only while one waits for it), sign out.
assert.deepEqual(await (await post('/auth/login', { provider: 'openai' })).json(), { id: 'l1' });
assert.equal((await post('/auth/login', { provider: 'gemini' })).status, 404, 'Gemini takes a key, not a sign-in');
assert.equal((await post('/auth/cancel', { id: 'l1' })).status, 200);
assert.deepEqual(calls.at(-1), ['cancel', 'l1']);
assert.equal((await post('/auth/code', { code: 'abc#def' })).status, 409, 'no sign-in is waiting for a code');
codeWanted = true;
assert.equal((await post('/auth/code', { code: 'abc#def' })).status, 200);
assert.equal((await post('/auth/logout', { provider: 'openai' })).status, 200);
assert.equal((await post('/auth/logout', { provider: 'nope' })).status, 404);

// /events: auth events as SSE, in order, to every listener; a closed stream stops listening.
const ac = new AbortController();
const stream = await fetch(url('/events'), { headers: { Authorization: `Bearer ${TOKEN}` }, signal: ac.signal });
assert.equal(stream.status, 200);
assert.match(stream.headers.get('content-type'), /^text\/event-stream/);
const reader = stream.body.getReader();
let text = '';
const until = async (pred) => { while (!pred(text)) text += new TextDecoder().decode((await reader.read()).value); };
await until((t) => t.includes(': connected'));
events.emit('auth', { provider: 'openai', id: 'l1', phase: 'browser' });
events.emit('auth', { provider: 'openai', id: 'l1', phase: 'done' });
await until((t) => t.includes('"done"'));
const sent = text.split('\n\n').filter((b) => b.startsWith('event: auth')).map((b) => JSON.parse(b.split('\ndata: ')[1]));
assert.deepEqual(sent.map((e) => e.phase), ['browser', 'done']);
assert.equal(events.listenerCount('auth'), 1);
ac.abort();
for (let i = 0; i < 50 && events.listenerCount('auth'); i++) await new Promise((res) => setTimeout(res, 20));
assert.equal(events.listenerCount('auth'), 0, 'a closed stream stops listening');

assert.ok(!logs.join('\n').match(/sk-test-|ak_test_|tok-synthetic|refresh-synthetic/), 'no key value in the log');
server.close();
console.log('authapi tests: passed');
