// GET /harness/probe?name= (CONTRACTS §3, §8): what the brain needs to run a CLI harness — is it installed, where,
// which version, is it signed in, and which environment makes it use the app's own sign-in. One probe per harness
// name; what each probe reads is passed in, so the tests use fakes.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HttpError } from './server.mjs';

const run = (bin, args, env, timeout = 5_000) => new Promise((resolve) => {
  execFile(bin, args, { env, timeout, windowsHide: true }, (error, stdout, stderr) => {
    resolve({ error, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
  });
});

/** Finds an already-installed `claude` CLI on PATH or in standard user bin directories. */
export function resolveSystemClaude({ env = process.env, home = os.homedir(), existsSync = fs.existsSync } = {}) {
  const names = process.platform === 'win32' ? ['claude.exe', 'claude.cmd'] : ['claude'];
  const pathDirs = String(env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean);
  const extraDirs = process.platform === 'win32'
    ? []
    : [path.join(home, '.local', 'bin'), path.join(home, '.claude', 'local'), '/opt/homebrew/bin', '/usr/local/bin'];
  const seen = new Set();
  for (const dir of [...pathDirs, ...extraDirs]) {
    if (!dir || seen.has(dir)) continue;
    seen.add(dir);
    for (const name of names) {
      const candidate = path.join(dir, name);
      try {
        if (existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
      } catch {}
    }
  }
  return null;
}

/** Probes a system-installed `claude` binary without downloading anything. */
export async function probeSystemClaude({ binary = resolveSystemClaude(), env = {}, exec = run } = {}) {
  if (!binary) return null;
  const childEnv = { ...process.env, ...env };
  const v = await exec(binary, ['--version'], childEnv);
  if (v.error?.code === 'ENOENT' || (v.error && !v.stdout)) return null;
  const version = v.stdout.match(/\d+\.\d+\.\d+/)?.[0] ?? null;
  const status = async (config) => {
    const st = await exec(binary, ['auth', 'status'], config);
    try { return JSON.parse(st.stdout).loggedIn === true; } catch { return null; }
  };
  const [signedIn, systemSignedIn] = await Promise.all([
    status(childEnv), env.CLAUDE_CONFIG_DIR ? status(process.env) : null,
  ]);
  return { path: binary, version, signedIn, systemSignedIn, env };
}

export function harnessProbes({ claudeCode, codex }) {
  return {
    codex: async () => {
      const { path: binPath, ok, version } = await codex();
      return { installed: !!version, version: version || null, path: version ? binPath : null, signedIn: ok, env: {} };
    },
    // Prefers the app-managed Claude Code binary, and falls back to an already-installed system `claude` CLI.
    // Probing only looks: `binary()` must not start a download.
    'claude-code': async () => {
      if (claudeCode.useSystem?.()) {
        const sys = await claudeCode.system();
        return { installed: !!sys?.path, version: sys?.version ?? null, path: sys?.path ?? null,
          signedIn: sys?.systemSignedIn ?? null, profile: 'system', env: {} };
      }
      const binPath = claudeCode.binary() ?? null;
      if (binPath) {
        const [signedIn, sys] = await Promise.all([
          claudeCode.authStatus().then((s) => !!s?.loggedIn, () => false),
          claudeCode.system?.(),
        ]);
        return { installed: true, version: claudeCode.version, path: binPath, signedIn,
          ...(sys?.systemSignedIn != null ? { systemSignedIn: sys.systemSignedIn } : {}), env: claudeCode.env() };
      }
      const sys = await claudeCode.system?.();
      if (sys?.path) {
        return { installed: true, version: sys.version ?? null, path: sys.path, signedIn: sys.signedIn,
          ...(sys.systemSignedIn != null ? { systemSignedIn: sys.systemSignedIn } : {}), env: sys.env ?? claudeCode.env() };
      }
      return { installed: false, version: null, path: null, signedIn: false, env: claudeCode.env() };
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
