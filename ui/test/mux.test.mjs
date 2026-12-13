// T4.5: routing between the brain's WebSocket and the fake, against a stub brain on a real socket (node:http upgrade
// with a minimal RFC 6455 framing; no package). Run: node test/mux.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { wsAdapter } from '../adapters/ws.js';
import { muxAdapter } from '../adapters/mux.js';

const TOKEN = 'launch-token-test';

function frame(text) {
  const body = Buffer.from(text), n = body.length;
  const head = n < 126 ? Buffer.from([0x81, n]) : n < 65536 ? Buffer.from([0x81, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x81, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; })()]);
  return Buffer.concat([head, body]);
}
function parse(buf) {
  if (buf.length < 2) return null;
  const op = buf[0] & 15, masked = buf[1] & 128;
  let len = buf[1] & 127, off = 2;
  if (len === 126) { if (buf.length < 4) return null; len = buf.readUInt16BE(2); off = 4; } else if (len === 127) { if (buf.length < 10) return null; len = Number(buf.readBigUInt64BE(2)); off = 10; }
  const mask = masked ? buf.subarray(off, off + 4) : null;
  if (masked) off += 4;
  if (buf.length < off + len) return null;
  const payload = Buffer.from(buf.subarray(off, off + len));
  if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
  return { op, text: payload.toString(), used: off + len };
}

// A stub brain: checks the token frame, answers hello with `commands`, runs `handlers`, records every frame.
function stubBrain({ commands, handlers = {}, helloDelay = 0 }) {
  const server = createServer(), sockets = new Set(), seen = [];
  server.on('upgrade', (req, socket) => {
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    let buf = Buffer.alloc(0), authed = false;
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    socket.on('data', async (d) => {
      buf = Buffer.concat([buf, d]);
      for (let m = parse(buf); m; m = parse(buf)) {
        buf = buf.subarray(m.used);
        if (m.op === 8) { socket.end(); return; }
        if (m.op !== 1) continue;
        const f = JSON.parse(m.text);
        seen.push(f);
        if (!authed) {
          if (f.token !== TOKEN) { socket.end(Buffer.from([0x88, 2, 0x11, 0x31])); return; } // close 4401
          authed = true; sockets.add(socket); continue;
        }
        if (f.cmd === 'hello') {
          const sendHello = () => socket.write(frame(JSON.stringify({ id: f.id, ok: true, result: { version: 'test', commands } })));
          if (helloDelay) setTimeout(sendHello, helloDelay); else sendHello();
          continue;
        }
        const h = handlers[f.cmd];
        if (h === 'hang') continue;
        const out = h ? { id: f.id, ok: true, result: await h(f.args) } : { id: f.id, ok: false, error: { code: 'unknown_command', message: `No command ${f.cmd}` } };
        socket.write(frame(JSON.stringify(out)));
      }
    });
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({
    port: server.address().port, seen,
    push: (event, data) => sockets.forEach((s) => s.write(frame(JSON.stringify({ event, data })))),
    drop: () => sockets.forEach((s) => s.destroy()),
    close: () => { sockets.forEach((s) => s.destroy()); server.close(); },
  })));
}

// A stand-in fake that records what reached it.
function recordingFake() {
  const calls = [], listeners = new Map();
  return {
    calls,
    request: async (cmd, args) => { calls.push(cmd); return { from: 'fake', cmd, args }; },
    on: (event, fn) => { listeners.set(event, fn); return () => listeners.delete(event); },
    emit: (event, data) => listeners.get(event)?.(data),
  };
}
const until = async (cond, what) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > 2000) throw new Error(`timed out waiting for ${what}`); await new Promise((r) => setTimeout(r, 10)); } };

const brain = await stubBrain({ commands: ['hello', 'store.read', 'store.apply', 'agents.list', 'chat.send', 'cards.list', 'cards.decide', 'auth.state', 'slow.cmd'], handlers: { 'store.read': ({ entity }) => [{ id: 'c1', entity, from: 'ws' }], 'store.apply': ({ entity }) => ({ entity, from: 'ws' }), 'agents.list': () => ({ agents: [{ id: 'main' }] }), 'chat.send': () => ({ runId: 'r1' }), 'cards.list': () => ({ cards: [{ id: 'k1' }] }), 'cards.decide': ({ id }) => ({ id, from: 'ws' }), 'slow.cmd': 'hang' } });
const ws = wsAdapter({ info: async () => ({ port: brain.port, token: TOKEN }), backoff: [30] });
const fake = recordingFake();
const mux = muxAdapter({ ws, fake, ported: ['agents', 'chat', 'cards', 'slow'], portedStoreEntities: ['message', 'run', 'card'] });
try {
  const hello = await ws.ready;
  assert.deepEqual(hello.commands, ['hello', 'store.read', 'store.apply', 'agents.list', 'chat.send', 'cards.list', 'cards.decide', 'auth.state', 'slow.cmd']);
  assert.deepEqual(brain.seen[0], { token: TOKEN }, 'the first frame is the token');

  // Chat's coupled message/run Store slice goes to the brain; all other Store entities remain on the fake.
  assert.deepEqual(await mux.request('store.read', { entity: 'message' }), [{ id: 'c1', entity: 'message', from: 'ws' }]);
  assert.deepEqual(await mux.request('store.apply', { entity: 'run', op: 'update' }), { entity: 'run', from: 'ws' });
  assert.deepEqual(await mux.request('store.read', { entity: 'card' }), [{ id: 'c1', entity: 'card', from: 'ws' }]);
  assert.deepEqual(await mux.request('store.read', { entity: 'invoice' }), { from: 'fake', cmd: 'store.read', args: { entity: 'invoice' } });
  assert.deepEqual(await mux.request('chat.send', { agent: 'main', text: 'Hi' }), { runId: 'r1' });
  assert.deepEqual(await mux.request('cards.list'), { cards: [{ id: 'k1' }] });
  assert.deepEqual(await mux.request('cards.decide', { id: 'k1' }), { id: 'k1', from: 'ws' });
  assert.deepEqual(await mux.request('agents.list'), { agents: [{ id: 'main' }] });
  await assert.rejects(mux.request('agents.create'), (e) => e.code === 'unknown_command');
  assert.deepEqual(await mux.request('runs.start', { name: 'x' }), { from: 'fake', cmd: 'runs.start', args: { name: 'x' } });
  // Listed by the brain but not ported (its pages still read the fake's shapes): stays with the fake, so a coupled
  // group such as auth.state + auth.logout never splits across the two.
  assert.deepEqual(await mux.request('auth.state'), { from: 'fake', cmd: 'auth.state', args: {} });
  assert.deepEqual(fake.calls, ['store.read', 'runs.start', 'auth.state'], 'the fake saw unported data and commands, never ported chat/cards');
  assert.ok(!brain.seen.some((f) => f.cmd === 'runs.start' || f.cmd === 'auth.state'), 'the brain saw neither');

  // The stub's `changed` event reaches on(); so does an event from the fake; unsubscribing stops both.
  const got = [];
  const off = mux.on('changed', (d) => got.push(d));
  const offWorkspace = mux.on('workspace', (d) => got.push({ event: 'workspace', ...d }));
  brain.push('changed', { entity: 'card', id: 'c1', by: 'agent' });
  brain.push('workspace', { agents: [{ id: 'main' }], harnesses: [] });
  fake.emit('changed', { entity: 'run', id: 'r1', by: 'agent' });
  await until(() => got.length === 3, 'changed and workspace events');
  assert.deepEqual(got.map((d) => d.entity ?? 'workspace').sort(), ['card', 'run', 'workspace']);
  off();
  offWorkspace();
  brain.push('changed', { entity: 'card', id: 'c2', by: 'agent' });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(got.length, 3, 'no event after unsubscribe');

  // A brain error comes back as the rejection {code, message}.
  await assert.rejects(ws.request('nope.cmd'), (e) => e.code === 'unknown_command' && /nope\.cmd/.test(e.message));

  // A drop rejects the command in flight (never re-sent), then the adapter reconnects and says so.
  const reconnects = [];
  mux.on('reconnect', (h) => reconnects.push(h));
  const inflight = mux.request('slow.cmd');
  await until(() => brain.seen.some((f) => f.cmd === 'slow.cmd'), 'slow.cmd sent');
  brain.drop();
  await assert.rejects(inflight, (e) => e.code === 'disconnected');
  await until(() => reconnects.length === 1, 'a reconnect');
  assert.equal(brain.seen.filter((f) => f.cmd === 'slow.cmd').length, 1, 'the dropped command was not re-sent');
  assert.equal(brain.seen.filter((f) => f.token === TOKEN).length, 2, 'the reconnect signed in again');
  assert.deepEqual(await mux.request('store.read', { entity: 'run' }), [{ id: 'c1', entity: 'run', from: 'ws' }]);

  // Without a fake (release builds), every listed command goes to the brain, ported or not; one it lacks is an error.
  const bare = muxAdapter({ ws });
  await assert.rejects(bare.request('runs.start'), (e) => e.code === 'unknown_command');
  await assert.rejects(bare.request('auth.state'), (e) => e.code === 'unknown_command'); // the stub lists it but has no handler
  assert.ok(brain.seen.some((f) => f.cmd === 'auth.state'), 'without a fake, auth.state reached the brain');
  assert.equal(bare.on('changed', () => {}) instanceof Function, true);

  // A slow first hello must finish before the UI installs its adapter and reads agents.list.
  const delayedBrain = await stubBrain({ commands: ['hello', 'agents.list'], handlers: { 'agents.list': () => ({ agents: [{ id: 'main' }] }) }, helloDelay: 160 });
  const delayedWs = wsAdapter({ info: async () => ({ port: delayedBrain.port, token: TOKEN }), backoff: [30] });
  const delayedFake = recordingFake();
  const delayedMux = muxAdapter({ ws: delayedWs, fake: delayedFake, ported: ['agents'] });
  let delayedReady = false;
  delayedWs.ready.then(() => { delayedReady = true; });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(delayedReady, false, 'the UI has not crossed the first-load gate before hello');
  assert.deepEqual(delayedFake.calls, [], 'agents.list cannot fall back while hello is delayed');
  await delayedWs.ready;
  assert.deepEqual(await delayedMux.request('agents.list'), { agents: [{ id: 'main' }] });
  assert.deepEqual(delayedFake.calls, [], 'the delayed Bridge remains the source of agent rows');
  delayedWs.close(); delayedBrain.close();

  // A wrong token gets no hello: the adapter never becomes ready.
  const bad = wsAdapter({ info: async () => ({ port: brain.port, token: 'wrong' }), backoff: [10000] });
  const r = await Promise.race([bad.ready.then(() => 'ready'), new Promise((ok) => setTimeout(() => ok('not ready'), 300))]);
  bad.close();
  assert.equal(r, 'not ready');
  await assert.rejects(bad.request('store.read'), (e) => e.code === 'disconnected');
  console.log('mux tests: passed');
} finally {
  ws.close();
  brain.close();
}
