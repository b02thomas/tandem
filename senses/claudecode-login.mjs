// Safe Claude Code OAuth sign-in wrapper (fixes gg-core mid-chunk stdout URL truncation).
// Captures the complete OAuth URL passed to BROWSER via GG_CLAUDE_CODE_URL_FILE instead of
// rebuilding a potentially truncated URL from partial stdout chunks.
import {
  claudeCodeAuthStatus,
  claudeCodeCallbackUrl,
  claudeCodeConfigDir,
  claudeCodeEnv,
  claudeCodeHome,
  ensureClaudeCodeBinary,
  formatClaudeCodeInstallProgress,
  resolveClaudeCodeBinary,
} from '@kenkaiiii/gg-core';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const OPEN_URL_HOOK = `const arg = String(process.argv[1] || "");
const file = process.env.GG_CLAUDE_CODE_URL_FILE;
if (file && /^https?:\\/\\//i.test(arg)) {
  require("node:fs").appendFileSync(file, arg + "\\n");
  process.exit(0);
}
`;

const CAPTURE_WAIT_MS = 3000;

// Native Claude can drop NODE_OPTIONS and print only a short URL. Capture the
// actual browser argument without evaluating it or relying on a Node preload.
const MAC_BROWSER = `#!/bin/sh
umask 077
printf '%s\\n' "$@" >> "$GG_CLAUDE_CODE_URL_FILE"
`;

function stripAnsi(text) {
  return text.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[A-Za-z]/g, '');
}

export function pickValidOAuthUrl(capturedLines, stdoutText) {
  // 1. Prefer the exact, complete URL passed by `claude` to BROWSER.
  for (const raw of capturedLines) {
    const line = raw.trim();
    if (!line) continue;
    try {
      const u = new URL(line);
      if (u.protocol === 'https:' && u.searchParams.has('client_id') && u.searchParams.has('redirect_uri')) {
        return { url: u.toString(), needsCode: false };
      }
    } catch {}
  }
  // 2. Fall back to a COMPLETE stdout line (`visit: https://...\n`) only when it has client_id.
  const clean = stripAnsi(stdoutText);
  const match = /visit:\s*(https:\/\/[^\s]+)\r?\n/.exec(clean);
  if (match) {
    try {
      const u = new URL(match[1]);
      if (u.searchParams.has('client_id')) {
        const capturedPortUrl = capturedLines.find((l) => /localhost(?::|%3A)\d+/i.test(l));
        const withPort = capturedPortUrl ? claudeCodeCallbackUrl(u.toString(), capturedPortUrl) : null;
        return { url: withPort || u.toString(), needsCode: !withPort };
      }
    } catch {}
  }
  return null;
}

async function loginClaudeCodeSafe(callbacks, opts = {}) {
  const binary = opts.binary || resolveClaudeCodeBinary(opts);
  if (!binary) throw new Error('Claude Code binary not found');
  const home = claudeCodeHome(opts);
  await fsp.mkdir(claudeCodeConfigDir(opts), { recursive: true });
  const tag = `${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  const mac = process.platform === 'darwin';
  const hookFile = path.join(home, `.open-url-${tag}.${mac ? 'sh' : 'cjs'}`);
  const urlFile = path.join(home, `.open-url-${tag}.txt`);
  await fsp.writeFile(hookFile, mac ? MAC_BROWSER : OPEN_URL_HOOK, { flag: 'wx', mode: 0o700 });
  const env = {
    ...claudeCodeEnv(opts),
    ...(mac ? { BROWSER: hookFile } : {
      BROWSER: process.execPath,
      NODE_OPTIONS: `--require ${JSON.stringify(hookFile)}`,
    }),
    GG_CLAUDE_CODE_URL_FILE: urlFile,
  };
  const promptAbort = new AbortController();
  let timer = null;
  try {
    await new Promise((resolve, reject) => {
      const child = spawn(binary, ['auth', 'login', '--claudeai'], {
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let stdout = '';
      let opened = false;
      const started = Date.now();
      const onAbort = () => child.kill();
      opts.signal?.addEventListener('abort', onAbort, { once: true });

      const open = (url, needsCode) => {
        if (opened) return;
        opened = true;
        if (timer) clearInterval(timer);
        callbacks.onOpenUrl(url);
        callbacks.onStatus('Finish signing in to Claude in your browser…');
        if (!needsCode) return;
        void callbacks.onPromptCode('Paste the code shown after signing in to Claude:', promptAbort.signal).then((code) => {
          const trimmed = String(code || '').trim();
          if (trimmed && !child.stdin.destroyed) child.stdin.write(`${trimmed}\n`);
        }).catch(() => {});
      };

      const checkCaptured = () => {
        if (opened) return;
        let lines = [];
        try { lines = fs.readFileSync(urlFile, 'utf8').split(/\r?\n/).filter(Boolean); } catch {}
        const picked = pickValidOAuthUrl(lines, Date.now() - started >= CAPTURE_WAIT_MS ? stdout : '');
        if (picked) open(picked.url, picked.needsCode);
      };

      timer = setInterval(checkCaptured, 150);
      child.stdout.on('data', (d) => { stdout += d.toString(); checkCaptured(); });
      child.stderr.resume(); // Diagnostics can include the private authorization URL.
      child.on('error', (err) => { if (timer) clearInterval(timer); reject(err); });
      child.on('close', (code) => {
        if (timer) clearInterval(timer);
        if (!opts.signal?.aborted && code === 0) checkCaptured();
        opts.signal?.removeEventListener('abort', onAbort);
        promptAbort.abort();
        if (opts.signal?.aborted) return reject(new Error('Sign-in cancelled.'));
        if (code === 0) return resolve();
        reject(new Error(`Claude sign-in failed (exit ${code}).`));
      });
    });
  } finally {
    if (timer) clearInterval(timer);
    promptAbort.abort();
    await fsp.rm(hookFile, { force: true }).catch(() => {});
    await fsp.rm(urlFile, { force: true }).catch(() => {});
  }
}

export async function signInWithClaudeCodeSafe(auth, callbacks, opts = {}) {
  if (!opts.binary && !resolveClaudeCodeBinary(opts)) {
    callbacks.onStatus('Downloading Claude Code (one time)…');
    await ensureClaudeCodeBinary({
      ...opts,
      onProgress: (progress) => {
        callbacks.onStatus(formatClaudeCodeInstallProgress(progress));
        opts.onProgress?.(progress);
      },
    });
  }
  let status = await claudeCodeAuthStatus(opts);
  if (!status.loggedIn) {
    callbacks.onStatus('Opening Claude sign-in…');
    await loginClaudeCodeSafe(callbacks, opts);
    status = await claudeCodeAuthStatus(opts);
  }
  if (!status.loggedIn) throw new Error("Claude sign-in didn't finish. Try again.");
  await auth.setClaudeCodeLogin();
  return status;
}
