// GET /harness/probe (CONTRACTS §3, §8): what the brain needs to run a CLI harness, from fakes. Run: npm test
import assert from 'node:assert/strict';
import { harnessProbes, probeRoute } from '../harness.mjs';
import { HttpError } from '../server.mjs';

const fake = (over = {}) => harnessProbes({
  claudeCode: {
    binary: () => '/app/claude-code/2.1.321/claude', version: '2.1.321',
    authStatus: async () => ({ loggedIn: true }), env: () => ({ CLAUDE_CONFIG_DIR: '/app/claude-code/config', DISABLE_AUTOUPDATER: '1' }),
    ...over,
  },
});
const probe = (probes, name) => probeRoute(probes)(null, { url: new URL(`http://x/harness/probe${name === undefined ? '' : `?name=${name}`}`) });

// Installed and signed in: the path, the version, and the env the brain must set so it uses the app's sign-in.
assert.deepEqual(await probe(fake(), 'claude-code'), {
  name: 'claude-code', installed: true, version: '2.1.321', path: '/app/claude-code/2.1.321/claude', signedIn: true,
  env: { CLAUDE_CONFIG_DIR: '/app/claude-code/config', DISABLE_AUTOUPDATER: '1' },
});
// Not downloaded yet: not installed, no path, and not signed in (there's nothing to ask); probing never downloads.
let asked = 0;
assert.deepEqual(await probe(fake({ binary: () => null, authStatus: async () => { asked++; return { loggedIn: true }; } }), 'claude-code'),
  { name: 'claude-code', installed: false, version: null, path: null, signedIn: false, env: { CLAUDE_CONFIG_DIR: '/app/claude-code/config', DISABLE_AUTOUPDATER: '1' } });
assert.equal(asked, 0);
// A status check that fails reads as signed out, not as an error.
assert.equal((await probe(fake({ authStatus: async () => { throw new Error('boom'); } }), 'claude-code')).signedIn, false);
// Unknown or missing names: 404 / 400, with the names that exist.
await assert.rejects(probe(fake(), 'nope'), (e) => e instanceof HttpError && e.status === 404 && e.code === 'unknown_harness' && /claude-code/.test(e.message));
await assert.rejects(probe(fake()), (e) => e instanceof HttpError && e.status === 400);
console.log('harness tests: passed');

const signedOut = await probe(harnessProbes({ codex: async () => ({ path: 'codex', version: '1.0.0', ok: false }) }), 'codex');
assert.equal(signedOut.installed, true);
assert.equal(signedOut.signedIn, false);

// Falls back to an already-installed system `claude` CLI when the app-managed binary isn't downloaded yet.
assert.deepEqual(await probe(fake({
  binary: () => null,
  system: async () => ({ path: '/Users/test/.local/bin/claude', version: '2.1.346', signedIn: true }),
}), 'claude-code'), {
  name: 'claude-code', installed: true, version: '2.1.346', path: '/Users/test/.local/bin/claude', signedIn: true,
  env: { CLAUDE_CONFIG_DIR: '/app/claude-code/config', DISABLE_AUTOUPDATER: '1' },
});

const { probeSystemClaude } = await import('../harness.mjs');
const split = await probeSystemClaude({
  binary: '/usr/local/bin/claude', env: { CLAUDE_CONFIG_DIR: '/app/config' },
  exec: async (_, args, env) => ({ stdout: args[0] === '--version' ? '2.1.348' : JSON.stringify({ loggedIn: env.CLAUDE_CONFIG_DIR !== '/app/config' }) }),
});
assert.equal(split.signedIn, false);
assert.equal(split.systemSignedIn, true);

const parallel = await probe(fake({
  authStatus: async () => ({ loggedIn: false }),
  system: async () => ({ path: '/usr/local/bin/claude', systemSignedIn: true }),
}), 'claude-code');
assert.equal(parallel.signedIn, false);
assert.equal(parallel.systemSignedIn, true);
assert.equal(parallel.path, '/app/claude-code/2.1.321/claude');

// Native Claude prints a short link and passes the complete redirect only to BROWSER.
if (process.platform === 'darwin') {
  const { signInWithClaudeCodeSafe } = await import('../claudecode-login.mjs');
  const fs = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const home = await fs.mkdtemp(tmpdir() + '/claude login ');
  try {
    const binary = home + '/claude';
    const url = 'https://claude.com/cai/oauth/authorize?client_id=test&redirect_uri=http%3A%2F%2Flocalhost%3A55555%2Fcallback&state=abc';
    await fs.writeFile(binary, `#!/bin/sh
if [ "$2" = status ]; then
  if [ -f "$CLAUDE_CONFIG_DIR/done" ]; then echo '{"loggedIn":true}'; else echo '{"loggedIn":false}'; fi
  exit
fi
echo 'visit: https://claude.ai/short'
unset NODE_OPTIONS
"$BROWSER" '${url}' || exit 1
touch "$CLAUDE_CONFIG_DIR/done"
sleep 0.4
`, { mode: 0o700 });
    const opened = [];
    await signInWithClaudeCodeSafe({ setClaudeCodeLogin() {} }, {
      onStatus() {}, onOpenUrl: (link) => opened.push(link),
    }, { binary, home });
    assert.deepEqual(opened, [url]);
    assert.ok(!(await fs.readdir(home)).some(name => name.startsWith('.open-url-')));
  } finally { await fs.rm(home, { recursive: true, force: true }); }
}

const system = async () => ({ path: '/usr/local/bin/claude', version: '2', systemSignedIn: true, signedIn: false });
const optedIn = await probe(fake({ system, useSystem: () => true }), 'claude-code');
assert.equal(optedIn.path, '/usr/local/bin/claude');
assert.deepEqual(optedIn.env, {});
assert.equal(optedIn.signedIn, true);
assert.equal((await probe(fake({ system, useSystem: () => false }), 'claude-code')).path, '/app/claude-code/2.1.321/claude');
