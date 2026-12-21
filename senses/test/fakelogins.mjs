// Stand-ins for sidekick's sign-ins (TANDEM_FAKE_LOGINS, tests only). Claude: the real signInWithClaudeCode driving the
// existing CLI fake (cp13-fakeclaude.mjs, state in FAKE_CLAUDE_STATE). ChatGPT: a stub for gg-core's loginChatGPT
// that opens the browser and returns made-up credentials. No network, no browser.
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { claudeCodeAuthStatus, signInWithClaudeCode } from '@kenkaiiii/gg-core';

const fakeClaude = fileURLToPath(new URL('./cp13-fakeclaude.mjs', import.meta.url));

export async function claudeStatus() {
  const { loggedIn } = await claudeCodeAuthStatus({ binary: process.execPath, binaryArgs: [fakeClaude], home: path.join(os.homedir(), 'cc') });
  return { loggedIn };
}

export function oauth(auth) {
  return {
    anthropic: (cb, signal) => signInWithClaudeCode(auth, cb, { signal, binary: process.execPath, binaryArgs: [fakeClaude], home: path.join(os.homedir(), 'cc'), browserWaitMs: 2_000 }),
    openai: async (cb) => {
      cb.onOpenUrl('https://auth.openai.com/oauth/authorize?client_id=test');
      cb.onStatus?.('Waiting for the browser…');
      return { accessToken: 'chatgpt-test-access', refreshToken: 'chatgpt-test-refresh', expiresAt: Date.now() + 3600_000, accountId: 'acct-test' };
    },
  };
}
