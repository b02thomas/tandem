// Run from ui with node test/live.mjs. Only the desktop shell's bridge_info is supplied by the test.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { serve } from './serve.mjs';

const home = await mkdtemp(join(tmpdir(), 'tandem-live-'));
const cli = '../brain/.venv/bin/tandem-brain';
const errors = [];
let brain, server, browser;
try {
  await cp('../templates/workspace', home, { recursive: true });
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  socket.close();
  await once(socket, 'close');
  const token = crypto.randomUUID();
  const env = { PATH: process.env.PATH, HOME: home, TANDEM_HOME: home, TANDEM_TOKEN: token, TANDEM_BRAIN_PORT: String(port) };
  execFileSync(cli, ['--seed', 'demo'], { env });
  brain = spawn(cli, [], { env, stdio: ['ignore', 'inherit', 'inherit'] });
  server = await serve();
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1512, height: 920 } });
  page.setDefaultTimeout(9000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/adapters/fake*.js', route => route.abort());
  await page.addInitScript(info => {
    globalThis.__TAURI__ = { core: { invoke: async cmd => {
      if (cmd === 'bridge_info') return info;
      throw new Error(cmd);
    } } };
  }, { port, token });
  const url = 'http://127.0.0.1:' + server.address().port + '/?page=';
  await page.goto(url + 'chat');
  await page.click('.page-h [data-dlg="agent"]');
  assert.equal(await page.evaluate(async () => (await import('/brain.js')).read('card').length), 6);
  await page.fill('#dlg [data-k="name"]', 'Inbox Butler');
  await page.click('[data-act="dlg-ok"]');
  await expect(page.locator('.chat-h')).toContainText('Inbox Butler');
  assert.match(await readFile(join(home, 'Agents/inbox-butler/AGENT.md'), 'utf8'), /name: Inbox Butler/);
  await page.reload();
  await expect(page.locator('.si[data-agent="inbox-butler"]')).toBeVisible();
  console.log('PASS agent creation, file and reload');
  for (const [route, button, entity, id, key, expected] of [
    ['fitness', '.chk[data-w="w4"]', 'workout', 'w4', 'done', true],
    ['health', '[data-act="h-water"][data-v="1"]', 'health', 'today', 'water', 8],
    ['finance', '[data-act="fn-file"][data-i="i1"]', 'invoice', 'i1', 'status', 'filed'],
  ]) {
    await page.goto(url + route);
    await page.click(button);
    const value = () => page.evaluate(async ([entity, id, key]) => {
      const { one } = await import('/brain.js');
      return one(entity, id)?.[key];
    }, [entity, id, key]);
    await expect.poll(value).toBe(expected);
    await page.reload();
    await expect.poll(value).toBe(expected);
    console.log('PASS', route, key, expected, 'after reload');
  }
  assert.deepEqual(errors, []);
} finally {
  if (errors.length) console.error(errors);
  await browser?.close();
  server?.close();
  if (brain?.pid && brain.exitCode === null && brain.signalCode === null) {
    const exited = once(brain, 'exit');
    brain.kill();
    await exited;
  }
  await rm(home, { recursive: true, force: true });
}
