// What the sphere says during an update, against the real sidekick.mjs. The app reports the download percent by percent;
// the window's own card shows it. The sphere speaks once, and only when the update was started from its menu or panel.
// A temp HOME, no network. Run: npm test
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tandem-update-notice-')));

async function run(steps, about = /9\.9\.9/) {
  const env = { ...process.env, HOME: home, USERPROFILE: home, TANDEM_DATA_DIR: path.join(home, 'data'), TANDEM_VERSION: '0.0.1' };
  for (const k of Object.keys(env)) if (/_API_KEY$|^TANDEM_HANDS$|^TANDEM_AGENT$|^TANDEM_FAKE_AGENT$/.test(k)) delete env[k];
  const child = spawn(process.execPath, ['--import', new URL('./fakevoices.mjs', import.meta.url).href, fileURLToPath(new URL('../sidekick.mjs', import.meta.url))], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  const msgs = [];
  let rest = '', stderr = '';
  child.stdout.on('data', (d) => {
    const lines = (rest + d).split('\n');
    rest = lines.pop();
    for (const line of lines) { try { msgs.push(JSON.parse(line)); } catch {} }
  });
  child.stderr.on('data', (d) => { stderr += d; });
  const until = async (fn, what) => {
    for (const end = Date.now() + 15_000; !fn();) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}\n${stderr.slice(-2000)}`);
      await new Promise((r) => setTimeout(r, 30));
    }
  };
  const send = (m) => child.stdin.write(`${JSON.stringify(m)}\n`);
  await until(() => msgs.some((m) => m.type === 'menu'), 'the menu');
  await steps({ send, until, msgs });
  const gone = once(child, 'exit');
  child.stdin.end(); // finishes what it was given first
  await gone;
  return msgs.map((m) => m.msg ?? m).filter((m) => m.kind === 'say' && about.test(m.text)).map((m) => m.text);
}
const status = (state, extra) => ({ type: 'update_status', state, version: '9.9.9', ...extra });
const download = (send) => { for (let percent = 0; percent <= 100; percent++) send(status('downloading', { percent })); send(status('installed')); };

try {
  // Started on the card in the window: the card shows it all.
  assert.deepEqual(await run(async ({ send }) => download(send)), [], 'the sphere stays out of an update started in the window');

  // Started from the sphere's menu, where nothing else may be on screen: once, not once per percent.
  const said = await run(async ({ send, until, msgs }) => {
    send(status('available'));
    send({ type: 'menu', id: 'install_update' });
    await until(() => msgs.some((m) => m.type === 'update' && m.install), 'the install');
    download(send);
  });
  assert.deepEqual(said.filter((t) => /Downloading/.test(t)), ['Downloading Tandem 9.9.9…']);
  assert.equal(said.filter((t) => /Installed/.test(t)).length, 1);

  // A failed one names this app's own download page.
  const failed = await run(async ({ send }) => { send(status('available')); send(status('downloading', { percent: 0 })); send(status('error', { error: 'network 9.9.9' })); }, /releases/);
  assert.match(failed.join(), /github\.com\/b02thomas\/tandem\/releases/);
  console.log('update notice tests: passed');
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
