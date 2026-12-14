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
