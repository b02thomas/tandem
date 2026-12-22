// /auth/*, /keys/* and /events against the real sidekick.mjs: spawned with a temp HOME and data dir (keys in a test
// file store, sign-in keys in the temp ~/.gg), the launch token and a port, and stand-in sign-ins (fakelogins.mjs).
// A fake `open` comes first on PATH, so no browser opens. No network, no Keychain, no real keys. Run: npm test
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataPaths } from '../datadir.mjs';
import { createSecrets } from '../secrets.mjs';

const SIDEKICK = fileURLToPath(new URL('../sidekick.mjs', import.meta.url));
const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tandem-authapi-')));
const dataDir = path.join(home, 'data');
process.env.TANDEM_DATA_DIR = dataDir; // so this process reads the same test key store as the sidekick
const keyDir = dataPaths({ TANDEM_DATA_DIR: dataDir }).dir; // the sidekick's DATA_DIR (datadir.mjs)
const bin = path.join(home, 'bin');
const opened = path.join(home, 'opened.txt');
fs.mkdirSync(bin);
for (const name of ['open', 'xdg-open']) {
  fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "$@" >> '${opened}'\n`, { mode: 0o755 });
}
// Stand-in Linux keyring tool so the test never needs libsecret-tools on CI runners.
const fakeKeyring = path.join(home, 'fake-keyring.json');
fs.writeFileSync(
  path.join(bin, 'secret-tool'),
  `#!${process.execPath}
const fs = require('node:fs');
const file = ${JSON.stringify(fakeKeyring)};
const load = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
const save = (d) => fs.writeFileSync(file, JSON.stringify(d));
const args = process.argv.slice(2);
const cmd = args[0];
const pair = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : ''; };
const key = pair('service') + ':' + pair('account');
const db = load();
if (cmd === 'store') { db[key] = fs.readFileSync(0, 'utf8'); save(db); process.exit(0); }
if (cmd === 'lookup') { if (key in db) { process.stdout.write(db[key]); process.exit(0); } process.exit(1); }
if (cmd === 'clear') { delete db[key]; save(db); process.exit(0); }
process.exit(1);
`,
  { mode: 0o755 },
);
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
const TOKEN = 'ef'.repeat(32);
const port = await new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const env = {
  ...process.env, HOME: home, USERPROFILE: home, TANDEM_DATA_DIR: dataDir, PATH: `${bin}${path.delimiter}${process.env.PATH}`,
  TANDEM_TOKEN: TOKEN, TANDEM_SENSES_PORT: String(port),
  TANDEM_FAKE_LOGINS: fileURLToPath(new URL('./fakelogins.mjs', import.meta.url)), FAKE_CLAUDE_STATE: path.join(home, 'claude-signed-in'),
};
for (const k of Object.keys(env)) if (/_API_KEY$|^TANDEM_HANDS$|^TANDEM_AGENT$|^TANDEM_FAKE_AGENT$|^FAKE_CLAUDE_MODE$/.test(k)) delete env[k];
const child = spawn(process.execPath, [SIDEKICK], { env, stdio: ['pipe', 'pipe', 'pipe'] });
let stdout = '', stderr = '';
const msgs = [];
child.stdout.on('data', (d) => {
  stdout += d;
  for (const line of String(d).split('\n')) { try { msgs.push(JSON.parse(line)); } catch {} }
});
child.stderr.on('data', (d) => { stderr += d; });
const send = (m) => child.stdin.write(`${JSON.stringify(m)}\n`);
const waitFor = async (pred, what) => {
  const end = Date.now() + 15000;
  for (;;) {
    const m = msgs.find(pred);
    if (m) return m;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}\n${stderr.slice(-1500)}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};
const url = (p) => `http://127.0.0.1:${port}${p}`;
const auth = { Authorization: `Bearer ${TOKEN}` };
const get = async (p) => (await fetch(url(p), { headers: auth })).json();
const post = (p, body) => fetch(url(p), { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

try {
  for (let i = 0; ; i++) {
    try { if ((await fetch(url('/health'), { headers: auth })).ok) break; } catch {}
    if (i > 300) throw new Error(`senses never answered\n${stderr.slice(-1500)}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal((await fetch(url('/auth/state'))).status, 401);

  // The state is the very objects the panel's Model page and the setup guide get today.
  const state = await get('/auth/state');
  send({ type: 'panel_open' });
  const panel = await waitFor((m) => m.type === 'panel' && m.msg?.kind === 'state', 'panel state');
  assert.deepEqual(state.providers, panel.msg.state.providers);
  send({ type: 'ob_hello' });
  const guide = await waitFor((m) => m.type === 'onboard' && m.msg?.kind === 'state', 'guide state');
  assert.deepEqual(state.oauth, guide.msg.oauth);
  assert.deepEqual(state.apikey, guide.msg.apikey);
  assert.deepEqual(state.oauth.map((c) => [c.id, c.connected]), [['anthropic', false], ['openai', false]]);
  assert.deepEqual(state.subs.map((s) => [s.k, s.on, s.paste]), [['anthropic', false, true], ['openai', false, undefined]]);

  // Keys: composio goes to the Keychain store (here its test file store) and reads back through secrets.get; a
  // provider's key goes to the provider path and shows as saved; an unknown id is refused.
  let r = await post('/keys/set', { id: 'composio', value: 'ak_test_5678' });
  assert.deepEqual(await r.json(), { id: 'composio', last4: '5678' });
  assert.equal(await createSecrets({ hands: '', dataDir: keyDir }).get('composio'), 'ak_test_5678');
  r = await post('/keys/set', { id: 'openai', value: 'sk-test-1234' });
  assert.deepEqual(await r.json(), { id: 'openai', last4: '1234' });
  assert.equal((await get('/auth/state')).providers.find((p) => p.id === 'openai').keySaved, true);
  const listedKeys = await get('/keys/list');
  assert.equal(listedKeys[0].id, 'gemini', 'Gemini is listed first');
  assert.deepEqual(listedKeys.find((key) => key.id === 'openai'), { id: 'openai', name: 'OpenAI', logo: 'openai', last4: '1234' });
  assert.ok(listedKeys.every((key) => !('value' in key) && !('accessToken' in key)), 'only last4 reaches the Models page');
  // Gemini stores under its variant key (`gemini-api`); /keys/list and /keys/delete must resolve that storage key.
  r = await post('/keys/set', { id: 'gemini', value: 'AIzaSyTestKey9876' });
  assert.deepEqual(await r.json(), { id: 'gemini', last4: '9876' });
  assert.equal((await get('/keys/list')).find((key) => key.id === 'gemini')?.last4, '9876');
  r = await post('/keys/delete', { id: 'gemini' });
  assert.equal(r.status, 200);
  assert.equal((await get('/keys/list')).find((key) => key.id === 'gemini')?.last4, null);
  assert.deepEqual((await get('/models/local')).map(({ k, state }) => [k, state]), [['ollama', 'off'], ['lmstudio', 'off']]);
  r = await post('/keys/set', { id: 'nope', value: 'sk-test-0000' });
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error.code, 'unknown_key_id');
  r = await post('/keys/delete', { id: 'composio' });
  assert.equal(r.status, 200);
  assert.equal(await createSecrets({ hands: '', dataDir: keyDir }).get('composio'), null);

  // Sign-ins report on /events: `browser`, then `done`, for Claude (the CLI fake) and for ChatGPT (the stub).
  const ac = new AbortController();
  const events = await fetch(url('/events'), { headers: auth, signal: ac.signal });
  const reader = events.body.getReader();
  let text = '';
  const phases = (provider) => text.split('\n\n').filter((b) => b.startsWith('event: auth')).map((b) => JSON.parse(b.split('\ndata: ')[1])).filter((e) => e.provider === provider).map((e) => e.phase);
  const until = async (pred, what) => {
    const end = Date.now() + 15000;
    while (!pred()) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}: ${text}\n${stderr.slice(-1500)}`);
      text += new TextDecoder().decode((await reader.read()).value);
    }
  };
  await until(() => text.includes(': connected'), 'events stream');
  for (const provider of ['anthropic', 'openai']) {
    r = await post('/auth/login', { provider });
    const { id } = await r.json();
    await until(() => ['done', 'error'].some((p) => phases(provider).includes(p)), `${provider} sign-in`);
    const seen = phases(provider).filter((p) => p !== 'status');
    assert.deepEqual(seen, ['browser', 'done'], `${provider}: ${phases(provider)}`);
    assert.match(id, /^l\d+$/);
  }
  ac.abort();
  const after = await get('/auth/state');
  assert.deepEqual(after.oauth.map((c) => [c.id, c.connected]), [['anthropic', true], ['openai', true]]);
  assert.deepEqual(after.subs.map(({ k, on, who, plan, paste }) => [k, on, who, plan, paste]), [
    ['anthropic', true, '', '', true], ['openai', true, '', '', undefined],
  ]);
  // openUrl doesn't wait for `open`: give the fake a moment to write its line.
  // On Windows, openUrl invokes the OS shell instead of a POSIX `open`/`xdg-open` stub on PATH.
  if (process.platform !== 'win32') {
    for (let i = 0; i < 40 && (fs.existsSync(opened) ? fs.readFileSync(opened, 'utf8').trim().split('\n').length : 0) < 2; i++) await new Promise((res) => setTimeout(res, 50));
    assert.equal(fs.readFileSync(opened, 'utf8').trim().split('\n').length, 2, 'each sign-in opened the browser once (the fake open)');
  }
  assert.equal((await post('/auth/login', { provider: 'gemini' })).status, 404);
  assert.equal((await post('/auth/code', { code: 'x#y' })).status, 409, 'no sign-in is waiting for a code');

  // Signing out goes through the same path as the panel's Remove.
  assert.equal((await post('/auth/logout', { provider: 'openai' })).status, 200);
  assert.equal((await get('/auth/state')).oauth.find((c) => c.id === 'openai').connected, false);
} finally {
  child.stdin.end(); child.kill();
  await new Promise((r) => (child.exitCode != null ? r() : child.once('exit', r)));
}

// The key values never reach a log: stdout, stderr, and every file in the data folder but the key store itself.
const logged = [stdout, stderr];
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
for (const f of walk(dataDir)) if (path.basename(f) !== 'test-secrets.json') logged.push(fs.readFileSync(f, 'utf8'));
assert.ok(walk(dataDir).some((f) => /logs/.test(f)), 'control: the data folder has logs to search');
for (const v of ['sk-test-1234', 'ak_test_5678', 'chatgpt-test-access']) assert.ok(!logged.some((t) => t.includes(v)), `${v} was logged`);
fs.rmSync(home, { recursive: true, force: true });
console.log('authapi sidecar tests: passed');
