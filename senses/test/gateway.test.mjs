// POST /v1/chat/completions (CONTRACTS §3): OpenAI requests in, gg-ai underneath, OpenAI JSON or SSE out. Driven
// through the real HTTP server with gg-ai's fake provider. Run: npm test
import assert from 'node:assert/strict';
import { ProviderError, palsuText, palsuThinking, palsuToolCall, registerPalsuProvider, stream } from '@kenkaiiii/gg-ai';
import { chatRoute, toChunks, toGgRequest } from '../gateway.mjs';
import { startServer } from '../server.mjs';

const TOKEN = 'ab'.repeat(32);
const palsu = registerPalsuProvider();
const seen = [];
const usages = [];
const asOpenAI = (u) => ({ prompt_tokens: u.inputTokens, completion_tokens: u.outputTokens, total_tokens: u.inputTokens + u.outputTokens });
const creds = [];
const models = [
  { id: 'palsu:test', provider: 'palsu' },
  { id: 'claude:claude-a', provider: 'claude', harnessOnly: 'claude-code' },
];
const logs = [];
const { server, port } = await startServer({
  token: TOKEN, port: 0, log: (kind, data) => logs.push({ kind, data }),
  routes: {
    'POST /v1/chat/completions': chatRoute({
      models: async () => models,
      credentials: async (provider, model) => { creds.push([provider, model]); return { accessToken: 'sk-test-1234' }; },
      stream: (o) => { seen.push(o); const s = stream(o); s.response.then((x) => usages.push(x.usage), () => {}); return s; },
      log: (kind, data) => logs.push({ kind, data }),
    }),
  },
});
const post = (body, headers = {}) => fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
  method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
});
const sse = async (r) => (await r.text()).split('\n\n').filter(Boolean).map((b) => b.replace(/^data: /, '')).map((d) => (d === '[DONE]' ? d : JSON.parse(d)));
const weather = { type: 'function', function: { name: 'get_weather', description: 'Weather for a city', parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } } };

// Streaming, a tool call: one tool_calls delta with id, name and the arguments, then finish_reason "tool_calls".
palsu.appendResponses(palsuToolCall('get_weather', { city: 'Berlin' }, 'call_1'));
let r = await post({ model: 'palsu:test', stream: true, stream_options: { include_usage: true }, tools: [weather], messages: [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Weather in Berlin?' }] });
assert.equal(r.status, 200);
assert.match(r.headers.get('content-type'), /^text\/event-stream/);
let chunks = await sse(r);
assert.equal(chunks.at(-1), '[DONE]');
const body = chunks.slice(0, -1);
assert.ok(body.every((c) => c.object === 'chat.completion.chunk' && c.model === 'palsu:test' && c.id === body[0].id));
assert.equal(body[0].choices[0].delta.role, 'assistant', 'the first chunk names the role');
const calls = body.flatMap((c) => c.choices?.[0]?.delta?.tool_calls ?? []);
assert.deepEqual(calls, [{ index: 0, id: 'call_1', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Berlin"}' } }]);
assert.equal(body.find((c) => c.choices?.[0]?.finish_reason).choices[0].finish_reason, 'tool_calls');
assert.deepEqual(body.at(-1).choices, [], 'usage comes last, with no choices');
assert.deepEqual(body.at(-1).usage, asOpenAI(usages.at(-1)), 'the provider\'s own token counts');
// What the provider got: the model without its route, the key from credentials, the tool's own JSON Schema.
let o = seen.at(-1);
assert.equal(o.provider, 'palsu');
assert.equal(o.model, 'test');
assert.equal(o.apiKey, 'sk-test-1234');
assert.deepEqual(creds.at(-1), ['palsu', 'test']);
assert.deepEqual(o.tools.map((t) => [t.name, t.description, t.rawInputSchema]), [['get_weather', 'Weather for a city', weather.function.parameters]]);
assert.deepEqual(o.messages, [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Weather in Berlin?' }]);
assert.ok(o.signal instanceof AbortSignal, 'a client that goes away stops the provider call');

// The tool's result goes back, the model answers in text: content deltas, then "stop"; no usage unless asked.
palsu.appendResponses(palsuThinking('Sunny, so say so.', 'Sunny in Berlin.'));
r = await post({ model: 'palsu:test', stream: true, tools: [weather], messages: [
  { role: 'user', content: 'Weather in Berlin?' },
  { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Berlin"}' } }] },
  { role: 'tool', tool_call_id: 'call_1', content: '22°C, sunny' },
] });
chunks = (await sse(r)).slice(0, -1);
assert.equal(chunks.map((c) => c.choices[0].delta.content ?? '').join(''), 'Sunny in Berlin.');
assert.equal(chunks.at(-1).choices[0].finish_reason, 'stop');
assert.ok(chunks.every((c) => !c.usage));
assert.ok(chunks.every((c) => !JSON.stringify(c).includes('Sunny, so say')), 'thinking is not sent as content');
o = seen.at(-1);
assert.deepEqual(o.messages.slice(1), [
  { role: 'assistant', content: [{ type: 'tool_call', id: 'call_1', name: 'get_weather', args: { city: 'Berlin' } }] },
  { role: 'tool', content: [{ type: 'tool_result', toolCallId: 'call_1', content: '22°C, sunny' }] },
]);

// Not streaming: one chat.completion with the text, or with tool_calls.
palsu.appendResponses(palsuText('Hello!'));
r = await post({ model: 'palsu:test', messages: [{ role: 'user', content: 'Hi' }] });
let j = await r.json();
assert.equal(j.object, 'chat.completion');
assert.deepEqual(j.choices, [{ index: 0, message: { role: 'assistant', content: 'Hello!' }, finish_reason: 'stop' }]);
assert.deepEqual(j.usage, asOpenAI(usages.at(-1)));
palsu.appendResponses(palsuToolCall('get_weather', { city: 'Paris' }, 'call_2'));
j = await (await post({ model: 'palsu:test', tools: [weather], messages: [{ role: 'user', content: 'Paris?' }] })).json();
assert.deepEqual(j.choices[0].message, { role: 'assistant', content: null, tool_calls: [{ id: 'call_2', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Paris"}' } }] });
assert.equal(j.choices[0].finish_reason, 'tool_calls');

// Request options carried over: tool_choice, max tokens, temperature, stop; an image as a data URL.
palsu.appendResponses(palsuText('ok'));
await (await post({
  model: 'palsu:test', tools: [weather], tool_choice: { type: 'function', function: { name: 'get_weather' } },
  max_completion_tokens: 50, temperature: 0.2, stop: 'END',
  messages: [{ role: 'user', content: [{ type: 'text', text: 'What is this?' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } }] }],
})).json();
o = seen.at(-1);
assert.deepEqual([o.toolChoice, o.maxTokens, o.temperature, o.stop], [{ name: 'get_weather' }, 50, 0.2, ['END']]);
assert.deepEqual(o.messages[0].content, [{ type: 'text', text: 'What is this?' }, { type: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' }]);

// Refusals, all before any provider call: a harness-only model, a model that can't run now, a bad request.
const before = seen.length;
r = await post({ model: 'claude:claude-a', stream: true, messages: [{ role: 'user', content: 'hi' }] });
assert.equal(r.status, 400);
assert.deepEqual((await r.json()).error, { code: 'use_harness', message: 'claude:claude-a runs only in the claude-code harness', harness: 'claude-code' });
r = await post({ model: 'openai:gpt-x', messages: [{ role: 'user', content: 'hi' }] });
assert.equal(r.status, 404);
assert.equal((await r.json()).error.code, 'model_not_found');
for (const bad of [
  {},
  { model: 'palsu:test' },
  { model: 'palsu:test', messages: [{ role: 'wizard', content: 'x' }] },
  { model: 'palsu:test', messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://example.com/a.png' } }] }] },
  { model: 'palsu:test', messages: [{ role: 'assistant', tool_calls: [{ id: 'c', type: 'function', function: { name: 'x', arguments: '{not json' } }] }] },
]) {
  r = await post(bad);
  assert.equal(r.status, 400, JSON.stringify(bad));
  assert.equal((await r.json()).error.code, 'bad_request');
}
assert.equal(seen.length, before, 'no provider call for a refused request');

// A provider that fails before answering: a JSON error, not a half-open stream. The key never shows.
palsu.appendResponses(() => { throw new Error('upstream said no to sk-test-1234'); });
r = await post({ model: 'palsu:test', stream: true, messages: [{ role: 'user', content: 'hi' }] });
assert.equal(r.status, 502);
j = await r.json();
assert.equal(j.error.code, 'provider_error');
assert.ok(!JSON.stringify(j).includes('sk-test-1234'), 'the key is redacted from the error');
assert.ok(!JSON.stringify(logs).includes('sk-test-1234'), 'and from the log');
// The provider's own 4xx (no credits, a rejected key, a rate limit) keeps its status, so the client doesn't retry
// what can't succeed; only a 5xx or a network failure is a 502.
for (const [status, want] of [[402, 402], [401, 401], [429, 429], [503, 502], [undefined, 502]]) {
  palsu.appendResponses(() => { throw new ProviderError('palsu', 'upstream says no', { statusCode: status }); });
  r = await post({ model: 'palsu:test', stream: true, messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(r.status, want, `upstream ${status}`);
  assert.equal((await r.json()).error.code, 'provider_error');
}

// The pure mapping, for what HTTP doesn't show: consecutive tool results become one tool message.
const g = toGgRequest({ model: 'palsu:test', messages: [
  { role: 'developer', content: 'Rules.' },
  { role: 'tool', tool_call_id: 'a', content: [{ type: 'text', text: 'one' }] },
  { role: 'tool', tool_call_id: 'b', content: 'two' },
] });
assert.deepEqual(g.messages, [
  { role: 'system', content: 'Rules.' },
  { role: 'tool', content: [{ type: 'tool_result', toolCallId: 'a', content: 'one' }, { type: 'tool_result', toolCallId: 'b', content: 'two' }] },
]);

// Real providers (Anthropic, OpenAI) send a tool call's arguments in pieces, and two calls can interleave: each
// piece goes out under its call's index; the id and name only once. A call announced only by toolcall_done still
// gets its arguments out.
async function* events() {
  yield { type: 'toolcall_delta', id: 'a', name: 'f', argsJson: '{"x":' };
  yield { type: 'toolcall_delta', id: 'b', name: 'g', argsJson: '{}' };
  yield { type: 'toolcall_delta', id: 'a', name: 'f', argsJson: '1}' };
  yield { type: 'toolcall_done', id: 'a', name: 'f', args: { x: 1 } };
  yield { type: 'toolcall_done', id: 'c', name: 'h', args: { y: 2 } };
  yield { type: 'done', stopReason: 'tool_use' };
}
const fake = Object.assign(events(), { response: Promise.resolve({ stopReason: 'tool_use', usage: {} }) });
const deltas = [];
for await (const c of toChunks(fake, { id: 'x', model: 'm', created: 0 })) deltas.push(...(c.choices[0]?.delta?.tool_calls ?? []));
const byIndex = (i) => deltas.filter((d) => d.index === i);
assert.deepEqual(byIndex(0).map((d) => d.function.arguments).join(''), '{"x":1}');
assert.deepEqual(byIndex(1).map((d) => d.function.arguments).join(''), '{}');
assert.deepEqual(byIndex(2), [{ index: 2, id: 'c', type: 'function', function: { name: 'h', arguments: '{"y":2}' } }]);
assert.deepEqual(deltas.filter((d) => d.id).map((d) => [d.index, d.id, d.function.name]), [[0, 'a', 'f'], [1, 'b', 'g'], [2, 'c', 'h']]);

server.close();
palsu.unregister();
console.log('gateway tests: passed');
