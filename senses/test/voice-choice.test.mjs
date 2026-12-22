// The chosen voice against the real sidekick.mjs: picked in Settings, still the one after a restart, and it speaks the
// brain's answer to a spoken question. A stand-in brain, stand-in voice services (fakevoices.mjs), a temp HOME, keys in
// a test file store. Run: npm test
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataPaths } from '../datadir.mjs';
import { createSecrets } from '../secrets.mjs';
import { fakeKeyring } from './fakekeyring.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tandem-voice-choice-')));
const dataDir = path.join(home, 'data');
process.env.TANDEM_DATA_DIR = dataDir;
fakeKeyring(home, path.join(home, 'bin'));
process.env.PATH = `${path.join(home, 'bin')}${path.delimiter}${process.env.PATH}`;
const paths = dataPaths({ TANDEM_DATA_DIR: dataDir });
const voiceLog = path.join(home, 'voices.jsonl');
const spokenBy = () => (fs.existsSync(voiceLog) ? fs.readFileSync(voiceLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const TOKEN = 'cd'.repeat(32);
const auth = { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' };
const ANSWER = 'Du hast heute zwei Termine. Der erste beginnt um zehn Uhr.';

const brain = http.createServer((req, res) => {
  req.resume();
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(req.url === '/voice/chat' ? { text: ANSWER } : {}));
}).listen(0, '127.0.0.1');
await once(brain, 'listening');

const freePort = () => new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });
let child = null;
async function start() {
  const port = await freePort();
  const env = { ...process.env, HOME: home, USERPROFILE: home, TANDEM_DATA_DIR: dataDir, TANDEM_TOKEN: TOKEN, TANDEM_SENSES_PORT: String(port), TANDEM_BRAIN_PORT: String(brain.address().port), FAKE_VOICE_LOG: voiceLog };
  for (const k of Object.keys(env)) if (/_API_KEY$|^TANDEM_HANDS$|^TANDEM_AGENT$|^TANDEM_FAKE_AGENT$/.test(k)) delete env[k];
  child = spawn(process.execPath, ['--import', new URL('./fakevoices.mjs', import.meta.url).href, here('../sidekick.mjs')], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  const msgs = [];
  let rest = '', stderr = '';
  child.stdout.on('data', (d) => {
    const lines = (rest + d).split('\n');
    rest = lines.pop();
    for (const line of lines) { try { msgs.push(JSON.parse(line)); } catch {} }
  });
  child.stderr.on('data', (d) => { stderr += d; });
  const until = async (fn, what) => {
    for (const end = Date.now() + 15_000; ;) {
      const got = await fn();
      if (got) return got;
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}\n${stderr.slice(-2000)}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  const call = async (method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: auth, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  await until(() => call('GET', '/health').then((r) => r.status === 200, () => false), 'the sidecar');
  return { msgs, until, call, send: (m) => child.stdin.write(`${JSON.stringify(m)}\n`) };
}
async function stop() {
  if (!child || child.exitCode !== null || child.signalCode) return;
  const gone = once(child, 'exit');
  child.stdin.end(); // how the app quits it: saves still on their way are finished
  await gone;
}

// Picks a voice, restarts, asks by voice: the answer must be heard from that service, in that voice.
async function survives({ tts, voice, host, stateKey }) {
  let app = await start();
  const saved = await app.call('POST', '/voice/configure', { tts, voice, replies: 'voice' });
  assert.equal(saved.body.config.tts, tts);
  assert.equal(saved.body.config.voice, voice);
  await stop();

  app = await start();
  app.send({ type: 'panel_open' });
  await app.until(() => app.msgs.some((m) => m.type === 'panel' && m.msg?.state?.tts === tts && m.msg.state[stateKey]), `${tts} as the voice in use, with its key`);
  fs.rmSync(voiceLog, { force: true });
  app.send({ type: 'voice', text: 'Was steht heute an?' });
  await app.until(() => app.msgs.some((m) => m.type === 'ui' && m.msg?.kind === 'speech' && m.msg.end && m.msg.chars), 'the answer to be heard');
  assert.ok(app.msgs.some((m) => m.msg?.kind === 'speech' && m.msg.pcm), 'sound reached the overlay');
  assert.ok(!app.msgs.some((m) => m.msg?.kind === 'agent' && m.msg.e?.type === 'error'), 'the turn ended without an error');
  const heard = spokenBy().filter((s) => ANSWER.includes(s.text));
  assert.equal(heard.map((s) => s.text).join(' '), ANSWER);
  assert.deepEqual([...new Set(heard.map((s) => `${s.host} ${s.voice}`))], [`${host} ${voice}`]);
  await stop();
}

try {
  fs.mkdirSync(path.dirname(paths.config), { recursive: true });
  fs.writeFileSync(paths.config, JSON.stringify({ elevenlabsKeySaved: true, fishKeySaved: true, geminiKeySaved: true })); // Linux reads its keyring only then
  const app = await start();
  assert.equal((await app.call('POST', '/keys/set', { id: 'openai', value: 'sk-test-1234' })).status, 200);
  const before = (await app.call('GET', '/voice/catalog')).body;
  assert.ok(!before.providers.some((p) => p.id === 'kokoro'), 'no voice is offered that was never built');
  assert.equal((await app.call('POST', '/voice/configure', { tts: 'kokoro' })).body.config.tts, before.config.tts, 'and none can be chosen');
  await stop();
  await createSecrets({ hands: '', dataDir: paths.dir }).set('elevenlabs', 'el-test-1234');

  await survives({ tts: 'openai', voice: 'sage', host: 'api.openai.com', stateKey: 'openaiKey' });
  await survives({ tts: 'elevenlabs', voice: 'onwK4e9ZLuTAKqWW03F9', host: 'api.elevenlabs.io', stateKey: 'elevenlabsKey' });

  const store = createSecrets({ hands: '', dataDir: paths.dir });
  await store.set('fish-audio', 'fish-test-1234');
  await store.set('gemini-tts', 'gm-test-1234');
  // Saved by an older version: Sarah, a character with her own voice. She's gone; what was heard isn't.
  fs.writeFileSync(paths.config, JSON.stringify({ ...JSON.parse(fs.readFileSync(paths.config, 'utf8')), tts: 'fish', look: 'sarah', geminiVoices: { sarah: 'Puck' }, ttsVoices: { openai: 'sage' }, replies: 'voice' }));
  const old = await start(), earlier = spokenBy().length;
  old.send({ type: 'panel_open' });
  await old.until(() => old.msgs.some((m) => m.type === 'panel' && m.msg?.state?.fishKey), 'the Fish Audio key');
  old.send({ type: 'voice', text: 'Hallo?' });
  const said = await old.until(() => spokenBy().slice(earlier).find((s) => ANSWER.includes(s.text)), 'the old voice');
  assert.equal(said.voice, '933563129e564b19a115bedd57b7406a');
  assert.equal((await old.call('POST', '/voice/configure', { tts: 'gemini' })).body.config.voice, 'Puck');
  await stop();
  assert.ok(!('look' in JSON.parse(fs.readFileSync(paths.config, 'utf8'))), 'the look is out of the settings');

  await survives({ tts: 'fish', voice: 'bf322df2096a46f18c579d0baa36f41d', host: 'api.fish.audio', stateKey: 'fishKey' });
  await survives({ tts: 'gemini', voice: 'Leda', host: 'generativelanguage.googleapis.com', stateKey: 'geminiKey' });
  await (await start()).call('POST', '/voice/configure', { tts: 'elevenlabs' });
  await stop();

  // A cloned voice is the choice too, and a voice of one service is never asked of another.
  let again = await start();
  await again.call('POST', '/voice/configure', { customVoiceId: 'myOwnClonedVoice1234' });
  await stop();
  again = await start();
  assert.equal((await again.call('GET', '/voice/catalog')).body.config.voice, 'myOwnClonedVoice1234');
  await again.call('POST', '/voice/configure', { tts: 'openai' });
  fs.rmSync(voiceLog, { force: true });
  again.send({ type: 'voice', text: 'Und morgen?' });
  await again.until(() => spokenBy().some((s) => ANSWER.includes(s.text)), 'OpenAI to speak');
  assert.equal(spokenBy().find((s) => ANSWER.includes(s.text)).voice, 'sage', "OpenAI's own pick is remembered");
  await again.call('POST', '/voice/configure', { tts: 'elevenlabs', customVoiceId: '' });
  assert.equal((await again.call('GET', '/voice/catalog')).body.config.voice, '21m00Tcm4TlvDq8ikWAM', 'a cleared clone gives the default voice back');
  console.log('voice choice tests: passed');
} finally {
  await stop();
  brain.closeAllConnections();
  brain.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
