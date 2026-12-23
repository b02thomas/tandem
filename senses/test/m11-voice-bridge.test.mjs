// M11 verification: Gemini Live Tandem bridge (createTandemLiveBrain + createLiveCall) against a local HTTP Brain server.
// Proves CONTRACTS §12:
//   1. System prompt comes from Brain GET /voice/context (AGENTS.md + _config/voice.md + Memory/AGENTS.md).
//   2. Live tool calls forward to Brain POST /voice/tool (creating an Approval-Card / delegating to main).
//   3. Completed turns are persisted via Brain POST /voice/turn and voice.state transitions are reported.
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { brainClient } from '../brainclient.mjs';
import { createTandemLiveBrain } from '../livebrain.mjs';
import { createLiveCall } from '../livecall.mjs';

const TOKEN = 'm11-live-token';
const calls = { context: 0, tools: [], turns: [], states: [] };
const cards = [];

const server = http.createServer(async (req, res) => {
  if (req.headers.authorization !== `Bearer ${TOKEN}`) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'unauthorized' }));
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};

  if (req.method === 'GET' && req.url.startsWith('/voice/context')) {
    calls.context++;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      system: '# Tandem Assistant (Benedikt OS)\nRules from AGENTS.md and _config/voice.md.',
      profile: { name: 'Benedikt', workspaceTitle: 'Benedikt OS' },
      tools: [
        {
          name: 'cards_prepare',
          canonicalName: 'cards.prepare',
          description: 'Prepare an approval card.',
          inputSchema: { type: 'object', properties: { card: { type: 'object' } }, required: ['card'] },
        },
        {
          name: 'app_open',
          canonicalName: 'app.open',
          description: 'Open an app in the background.',
          inputSchema: { type: 'object', properties: { target: { type: 'string' } }, required: ['target'] },
        },
        {
          name: 'tandem_delegate',
          canonicalName: 'tandem.delegate',
          description: 'Delegate to Tandem main agent.',
          inputSchema: { type: 'object', properties: { task: { type: 'string' } }, required: ['task'] },
        },
      ],
    }));
  }
  if (req.method === 'POST' && req.url === '/voice/tool') {
    calls.tools.push(body);
    if (body.name === 'cards.prepare') cards.push(body.args.card);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, output: `Prepared card: ${body.args?.card?.title || body.args?.task}` }));
  }
  if (req.method === 'POST' && req.url === '/voice/turn') {
    calls.turns.push(body);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, messages: ['msg_1', 'msg_2'] }));
  }
  if (req.method === 'POST' && req.url === '/voice/state') {
    calls.states.push(body.state);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ state: body.state }));
  }
  res.writeHead(404);
  res.end();
}).listen(0, '127.0.0.1');
await once(server, 'listening');

const fakeTransport = () => {
  const sessions = [];
  const connect = async (params) => {
    const sent = [];
    const s = {
      params,
      sent,
      sendRealtimeInput: (m) => sent.push({ realtime: m }),
      sendClientContent: (m) => sent.push({ content: m }),
      sendToolResponse: (m) => sent.push({ tool: m }),
      close: () => {},
      server: (msg) => params.callbacks.onmessage(msg),
    };
    sessions.push(s);
    return s;
  };
  return { connect, sessions };
};

const until = async (fn, ms = 2000) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

try {
  const client = brainClient({ port: server.address().port, token: TOKEN });
  const transport = fakeTransport();
  const uiEvents = [], opened = [];
  const liveCall = createLiveCall({
    makeBrain: (emit) => createTandemLiveBrain({
      brainClient: client,
      localTools: [{ name: 'open', description: 'Open a website, a file or an app.', parametersJsonSchema: { type: 'object' }, execute: async ({ target }) => { opened.push(target); return `Opened ${target}.`; } }],
      emit,
      key: 'fake-gemini-key',
      model: 'gemini-live-test',
      voice: 'Aoede',
      connect: transport.connect,
    }),
    ui: (m) => uiEvents.push(m),
    send: () => {},
    ask: async () => null,
    toClassic: () => {},
    onTurn: ({ user, assistant }) => client.voiceTurn({ user, assistant, via: 'gemini-live' }),
    onState: (state, extra) => client.voiceState({ state, via: 'gemini-live', ...extra }),
  });

  await liveCall.toggle();
  liveCall.pcm('AQACAA==');
  await until(() => transport.sessions.length === 1);
  const sess = transport.sessions[0];

  // 1. System instruction and tools came from Brain GET /voice/context
  assert.equal(calls.context, 1);
  const sysText = typeof sess.params.config.systemInstruction === 'string'
    ? sess.params.config.systemInstruction
    : JSON.stringify(sess.params.config.systemInstruction);
  assert.match(sysText, /Benedikt OS/);
  assert.match(sysText, /AGENTS\.md/);
  const declNames = sess.params.config.tools[0].functionDeclarations.map((d) => d.name);
  assert.ok(declNames.includes('cards_prepare'));
  assert.ok(declNames.includes('tandem_delegate'));
  // One way to open an app in a call: the sidecar's own, which knows "Outlook" is "Microsoft Outlook", brings it to
  // the front and shows the sphere.
  assert.ok(declNames.includes('open'));
  assert.ok(!declNames.includes('app_open'), 'the brain opens apps in the background, by exact name only');
  sess.server({ toolCall: { functionCalls: [{ id: 'tc_0', name: 'open', args: { target: 'Outlook' } }] } });
  await until(() => opened.length === 1);
  await until(() => sess.sent.some((m) => m.tool));
  assert.equal(calls.tools.length, 0);
  sess.sent.length = 0;

  // 2. Simulate user speech -> toolCall -> assistant reply
  sess.server({ serverContent: { inputTranscription: { text: 'Bereite eine Mail an den Vorstand vor.' } } });
  sess.server({ toolCall: { functionCalls: [{ id: 'tc_1', name: 'cards_prepare', args: { card: { title: 'Mail Vorstand' } } }] } });
  await until(() => sess.sent.some((m) => m.tool));

  assert.equal(calls.tools.length, 1);
  assert.equal(calls.tools[0].name, 'cards.prepare');
  assert.equal(cards[0].title, 'Mail Vorstand');
  const toolResp = sess.sent.find((m) => m.tool).tool.functionResponses[0];
  assert.equal(toolResp.id, 'tc_1');
  assert.match(toolResp.response.output, /Mail Vorstand/);

  sess.server({ serverContent: { outputTranscription: { text: 'Die Freigabe-Karte ist bereit.' }, turnComplete: true } });
  await until(() => calls.turns.length === 1);

  assert.equal(calls.turns[0].user, 'Bereite eine Mail an den Vorstand vor.');
  assert.equal(calls.turns[0].assistant, 'Die Freigabe-Karte ist bereit.');
  assert.ok(calls.states.includes('listening'));
  assert.ok(calls.states.includes('executing'));

  liveCall.hangUp('tap');
  await until(() => calls.states.at(-1) === 'idle');

  console.log('m11 voice bridge tests: passed');
} finally {
  server.close();
}
