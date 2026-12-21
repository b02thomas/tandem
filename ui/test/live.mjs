// Run from ui with node test/live.mjs. The shell and Senses are fixtures. The brain, WebSocket and workspace files are real.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { createServer as httpServer } from 'node:http';
import { workspaceCommands } from './contract.test.mjs';
import { serve } from './serve.mjs';

const home = await mkdtemp(join(tmpdir(), 'tandem-live-'));
const bundled = process.argv.includes('--bundled');
const cli = bundled ? '../desktop/target/release/bundle/macos/Tandem.app/Contents/Resources/brain/bin/python3.13' : '../brain/.venv/bin/tandem-brain';
const routes = ['home', 'chat', 'ready', 'updates', 'fitness', 'health', 'finance', 'projects', 'automations', 'apps', 'settings', 'calendar', 'inbox'];
const errors = [];
let brain, server, browser, senses;
try {
  if (!bundled) await cp('../templates/workspace', home, { recursive: true });
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  socket.close();
  await once(socket, 'close');
  const token = crypto.randomUUID();
  const env = { PATH: bundled ? '/usr/bin:/bin' : process.env.PATH, HOME: home, TANDEM_HOME: home, TANDEM_TOKEN: token, TANDEM_BRAIN_PORT: String(port) };
  // The actual brain registers provider commands only when the shell supplies a Senses port.
  // Keep sign-ins and local model discovery isolated from the operator's accounts.
  senses = httpServer((req, res) => {
    if (req.url === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(': ready\n\n');
      return;
    }
    const replies = {
      '/voice/mode': { voiceMode: 'classic' },
      '/composio/execute': { messages: [{ messageId: 'm1', threadId: 't1', subject: 'Proof agenda', sender: 'Pat', snippet: 'Monday meeting', labelIds: ['UNREAD'] }] },
      '/auth/state': { subs: [] }, '/keys/list': [], '/models/local': [],
      '/v1/models': { data: [{ id: 'proof:local' }] },
      '/harness/probe?name=codex': { installed: false },
      '/harness/probe?name=claude-code': { installed: false },
    };
    res.writeHead(req.url in replies ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(replies[req.url] || {}));
  }).listen(0, '127.0.0.1');
  await once(senses, 'listening');
  env.TANDEM_SENSES_PORT = String(senses.address().port);
  const hermes = join(home, 'Harnesses/hermes');
  await mkdir(hermes, { recursive: true });
  await writeFile(join(hermes, 'HARNESS.toml'), 'name = "Hermes"\n[detect]\nversion = ["/bin/echo", "Hermes 1.0"]\n');
  const fresh = bundled || process.argv.includes('--fresh');
  if (!fresh) execFileSync(cli, ['--seed', 'demo'], { env });
  brain = spawn(cli, bundled ? ['-IB', '-m', 'tandem_brain.main'] : [], { env, stdio: ['ignore', 'inherit', 'inherit'] });
  server = await serve();
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1512, height: 920 } });
  page.setDefaultTimeout(20000);
  page.on('websocket', socket => socket.on('framereceived', ({ payload }) => {
    const reply = JSON.parse(payload);
    if (reply.ok === false) {
      errors.push(reply.error.code);
      console.log('Bridge failure', reply.error.message.slice(0, 130));
    }
  }));
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/adapters/fake*.js', route => { errors.push('Desktop requested fixture data'); return route.abort(); });
  await page.addInitScript(info => {
    globalThis.__TAURI__ = { core: { invoke: async cmd => {
      if (cmd === 'sidecar_send') return;
      if (cmd === 'bridge_info') return info;
      throw new Error(cmd);
    } } };
  }, { port, token });
  const url = 'http://127.0.0.1:' + server.address().port + '/?page=';
  if (bundled) {
    await page.goto(url + 'apps');
    const gmail = page.locator('[data-provider=gmail] [data-act="provider-open"]');
    await gmail.click();
    const install = page.getByRole('button', {name:'Install',exact:true});
    await expect(install).toHaveCount(3);
    await install.first().click();
    await page.locator('[data-act="dlg-ok"]').click();
    const remove = page.getByRole('button', {name:'Uninstall',exact:true});
    await expect(remove).toBeVisible();
    assert.match(await readFile(join(home, 'Skills/gmail-inbox-triage/SKILL.md'),'utf8'), /Inbox triage/);
    await page.reload();
    await gmail.click();
    await expect(remove).toBeVisible();
    await page.locator('[data-tab="Tools"]').click();
    await expect(page.locator('.providers code')).toHaveCount(15);
    await page.locator('[data-tab="Skills"]').click();
    await remove.click();
    await page.locator('[data-act="dlg-ok"]').click();
    await expect(install).toHaveCount(3);
    await assert.rejects(readFile(join(home, 'Skills/gmail-inbox-triage/SKILL.md')), {code:'ENOENT'});
    await page.goto(url+'chat');
    await expect(page.locator('.chat-h')).toBeVisible();
    assert.doesNotMatch(await page.locator('.chat-h').innerText(),/deep ?agents/i);
    await expect(page.locator('#page-h [data-act="open-browser"]')).toBeVisible();
    console.log('PASS real skill install, reload, 15 tools, removal, main chat header');
  }
  await page.goto(url + 'settings');
  await page.click('[data-act="set-tab"][data-v="models"]');
  await expect(page.locator('.mcard').nth(1)).toContainText('Hermes', { timeout: 12000 });
  if (bundled) {
    await readFile(join(home, 'Harnesses/codex/HARNESS.toml'));
    await readFile(join(home, 'Agents/main/AGENT.md'));
  }
  const commands = await page.evaluate(async () => (await (await import('/brain.js')).request('hello')).commands);
  assert.deepEqual(workspaceCommands.filter(cmd => !commands.includes(cmd)), [], 'Missing live commands');
  await page.selectOption('[data-in="mdl-role"][data-v="chat"]', { label: 'proof:local' });
  await expect.poll(() => readFile(join(home, 'config/models.toml'), 'utf8')).toContain('chat = "proof:local"');
  await page.reload();
  await page.click('[data-act="set-tab"][data-v="models"]');
  await expect(page.locator('[data-in="mdl-role"][data-v="chat"]')).toHaveValue('proof:local', { timeout: 12000 });
  console.log('PASS command coverage, custom harness and saved chat role (fixture Senses)');
  if (fresh) {
    for (const route of routes) {
      await page.goto(url + route);
      await expect(page.locator('#stage')).not.toBeEmpty();
      assert.deepEqual(errors, [], route);
    }
    console.log(`PASS all ${routes.length} routes on an empty Store`);
    if (!bundled) {
      await page.goto(url + 'apps');
      await page.click('.page-h [data-dlg="connect"]');
      await expect(page.locator('#dlg')).toContainText('Composio (BYOK)');
      await expect(page.locator('#dlg')).toContainText('Outlook');
      await page.click('[data-act="dlg-x"]');
      await page.evaluate(async () => {
        const { apply } = await import('/brain.js');
        await apply({ entity: 'connection', op: 'insert', data: { id: 'gmail', access: 'read',
          accts: [{ n: 'Work', d: 'Fixture', on: true, connectedAccountId: 'ca_work' }] } });
      });
      await page.reload();
      await page.click('[data-act="conn-sync"]');
      await expect(page.getByText('Gmail synced', { exact: true })).toBeVisible();
      await page.goto(url + 'inbox');
      await page.click('[data-act="ib-tab"][data-v="all"]');
      await expect(page.locator('.ilist-b')).toContainText('Proof agenda');
      console.log('PASS read-only Gmail fixture via Connected Apps, Store and Inbox');
    }
    await page.goto(url + 'health');
    await page.click('#stage [data-dlg="weight"]');
    await page.fill('#dlg [data-k="kg"]', '71');
    await page.click('[data-act="dlg-ok"]');
    await expect(page.locator('#stage')).toContainText('71');
    await page.reload();
    await expect(page.locator('#stage')).toContainText('71');
    await page.goto(url + 'fitness');
    const setup = page.locator('[data-setup="fitness"]');
    const next = () => setup.locator('[data-act="su-next"]').last().click();
    await setup.locator('[data-act="su-goal"][data-v="build"]').click();
    await next();
    await setup.locator('[data-act="su-sport"][data-v="strength"]').click();
    await next();
    for (const day of [0, 2]) await setup.locator(`[data-act="su-day"][data-v="${day}"]`).click();
    await setup.locator('[data-act="su-min"][data-v="60"]').click();
    await next();
    await setup.locator('[data-act="su-level"][data-v="intermediate"]').click();
    await next();
    for (const [field, value] of Object.entries({ age: '30', h: '180', weight: '71' })) {
      await setup.locator(`[data-f="${field}"]`).fill(value);
    }
    await next();
    await setup.locator('[data-act="su-finish"]').click();
    await expect(setup).toHaveCount(0);
    await page.click('[data-act="fit-tab"][data-v="nutrition"]');
    await expect(page.locator('#stage')).toContainText('Saved meals');
    await page.click('[data-act="fit-tab"][data-v="plans"]');
    await page.click('#stage [data-dlg="goals"]');
    await page.fill('#dlg [data-k="sessions"]', '3');
    await page.click('[data-act="dlg-ok"]');
    await page.click('[data-act="fit-tab"][data-v="week"]');
    await expect(page.locator('#stage')).toContainText('3 left this week');
    await page.reload();
    await expect(page.locator('#stage')).toContainText('3 left this week');
    console.log('PASS first weight and weekly goals after reload');
    await page.goto(new URL('/onboarding/', url).href);
    await page.fill('#in-name', 'Ada Proof');
    await page.click('#next');
    await page.click('[data-act="color"][data-v="blue"]');
    await page.click('#next');
    await expect(page.locator('#main-model')).toHaveValue('proof:local', { timeout: 12000 });
    await page.click('#next');
    await expect(page.locator('[data-act="voice"]').first()).toBeVisible();
    await page.click('#next');
    await expect(page.locator('#tree')).toBeVisible();
    await page.reload();
    await expect(page.locator('#tree')).toContainText('~/Tandem/');
    await expect(page.locator('#tree')).toContainText('Studium', { timeout: 12000 });
    await page.click('#next');
    await expect(page.locator('#body')).toContainText('Google Drive');
    await readFile(join(home, 'Projekte/Studium/AGENTS.md'));
    await readFile(join(home, 'Agents/main/AGENT.md'));
    await page.click('#skip');
    await expect(page.locator('[data-act="perm"]').first()).toBeVisible();
    await page.click('#next');
    await page.locator('[data-act="answer"]').first().click();
    await expect.poll(() => readFile(join(home, 'Memory/buffer.md'), 'utf8')).toContain('Source: onboarding');
    await page.click('#skip');
    await expect(page.locator('#meter')).toBeVisible();
    await page.click('#next');
    await expect(page.locator('#next')).toHaveText('Open Tandem');
    await page.click('#next');
    await expect(page.locator('#stage')).not.toBeEmpty();
    await expect(page.locator('.side-h .ws')).toContainText('Ada OS');
    await expect(page.locator('.side-f .me')).toContainText('Ada Proof');
    await expect(page.locator('.side-f .me .av')).toContainText('AP');
    await expect(page.locator('#side')).not.toContainText('Alex');
    await page.click('[data-act="ws-menu"]');
    await expect(page.locator('#pop')).toContainText('3 projects · 2 agents');
    await readFile(join(home, 'Agents/fitness-coach/AGENT.md'));
    await page.keyboard.press('Escape');
    assert.match(await readFile(join(home, 'config/owner.md'), 'utf8'), /Name: Ada Proof/);
    console.log('PASS onboarding step 5 reload, project files, memory note, owner, live profile and workspace');
  } else {
    if (process.argv.includes('--shots')) {
      const design = await browser.newPage({ viewport: page.viewportSize() });
      const shots = '../docs/phase-1/shots';
      await mkdir(shots, { recursive: true });
      for (const route of routes) {
        await design.goto(new URL('../../../design/jarvis-app.html?page=' + route, import.meta.url).href);
        await page.goto(url + route);
        for (const view of [design, page]) {
          await expect(view.locator('#stage')).not.toBeEmpty();
          await view.evaluate(() => document.fonts.ready);
        }
        assert.deepEqual(errors, [], route);
        const left = join(home, 'design.png'), right = join(home, 'app.png');
        await design.screenshot({ path: left, animations: 'disabled' });
        await page.screenshot({ path: right, animations: 'disabled' });
        execFileSync('magick', [left, right, '+append', join(shots, route + '.png')]);
        console.log('Captured', route);
      }
      await design.close();
    }
    await page.goto(url + 'chat');
    await page.click('.page-h [data-dlg="agent"]');
    assert.equal(await page.evaluate(async () => (await import('/brain.js')).read('card').length), 6);
    assert.ok(await page.evaluate(async () => (await import('/brain.js')).read('message').some(m => m.agent === 'main' && m.text)), 'demo history belongs to the workspace main agent');
    await page.fill('#dlg [data-k="name"]', 'Inbox Butler');
    await page.click('[data-act="dlg-ok"]');
    await expect(page.locator('.chat-h')).toContainText('Inbox Butler');
    assert.match(await readFile(join(home, 'Agents/inbox-butler/AGENT.md'), 'utf8'), /name: Inbox Butler/);
    await page.reload();
    await expect(page.locator('.si[data-agent="inbox-butler"]')).toBeVisible();
    console.log('PASS agent creation, file and reload');
    await page.goto(url + 'ready');
    await page.click('.acard [data-act="ac-snooze"]');
    await page.click('.snz-days button[data-d="1"]');
    const hour = page.locator('.snz-hours').getByText('09', { exact: true });
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(9, 0, 0, 0);
    assert.equal(Date.parse(await hour.getAttribute('data-t')), tomorrow.getTime());
    await hour.click();
    await expect(page.locator('.snz-pill')).toContainText('09:00');
    await page.reload();
    await page.click('.snz-pill');
    await expect(page.locator('.snz-pill')).toHaveCount(0);
    console.log('PASS snooze tomorrow, reload and reopen');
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
  senses?.closeAllConnections();
  senses?.close();
  await rm(home, { recursive: true, force: true });
}
