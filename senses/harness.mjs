// GET /harness/probe?name= (CONTRACTS §3, §8): what the brain needs to run a CLI harness — is it installed, where,
// which version, is it signed in, and which environment makes it use the app's own sign-in. One probe per harness
// name; what each probe reads is passed in, so the tests use fakes.
import { HttpError } from './server.mjs';

export function harnessProbes({ claudeCode, codex }) {
  return {
    codex: async () => {
      const { path, ok, version } = await codex();
      return { installed: !!version, version: version || null, path: version ? path : null, signedIn: ok, env: {} };
    },
    // The app-managed Claude Code: its own binary and config folder (CLAUDE_CONFIG_DIR), never ~/.claude.
    // Probing only looks: `binary()` must not start the download.
    'claude-code': async () => {
      const path = claudeCode.binary() ?? null;
      const signedIn = path ? await claudeCode.authStatus().then((s) => !!s?.loggedIn, () => false) : false;
      return { installed: !!path, version: path ? claudeCode.version : null, path, signedIn, env: claudeCode.env() };
    },
  };
}

export function probeRoute(probes) {
  return async (_req, { url }) => {
    const name = url.searchParams.get('name');
    if (!name) throw new HttpError(400, 'bad_request', 'name is required');
    const probe = probes[name];
    if (!probe) throw new HttpError(404, 'unknown_harness', `No harness ${name}; known: ${Object.keys(probes).join(', ')}`);
    return { name, ...(await probe()) };
  };
}
