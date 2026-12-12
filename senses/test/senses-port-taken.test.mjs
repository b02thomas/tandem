// When senses can't open its API port it exits with an error, so the app's supervisor restarts it, instead of
// running on without the brain's way in. The real sidekick.mjs, temp HOME, the port already taken. Run: npm test
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SIDEKICK = fileURLToPath(new URL('../sidekick.mjs', import.meta.url));
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tandem-porttaken-'));
const taken = net.createServer();
await new Promise((r) => taken.listen(0, '127.0.0.1', r));
const env = { ...process.env, HOME: home, USERPROFILE: home, TANDEM_DATA_DIR: path.join(home, 'data'), TANDEM_TOKEN: 'ab'.repeat(32), TANDEM_SENSES_PORT: String(taken.address().port) };
for (const k of Object.keys(env)) if (/_API_KEY$|^TANDEM_HANDS$|^TANDEM_AGENT$|^TANDEM_FAKE_/.test(k)) delete env[k];
const child = spawn(process.execPath, [SIDEKICK], { env, stdio: ['pipe', 'ignore', 'pipe'] });
let stderr = '';
child.stderr.on('data', (d) => { stderr += d; });
const code = await new Promise((resolve, reject) => {
  const t = setTimeout(() => { child.kill(); reject(new Error(`still running with its port taken\n${stderr.slice(-1500)}`)); }, 30_000);
  child.once('exit', (c) => { clearTimeout(t); resolve(c); });
});
assert.equal(code, 1);
assert.match(stderr, /the API could not start/);
assert.ok(!stderr.includes('ab'.repeat(32)), 'the token is not in the error');
taken.close();
fs.rmSync(home, { recursive: true, force: true });
console.log('senses port taken tests: passed');
