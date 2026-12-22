// "Erstelle einen Codex-Agenten" in the real app: chat → Tandem's agent_spawn → Agents/<id>/AGENT.md → sidebar → Codex runs.
// Real: brain, WebSocket, workspace files, /mcp, UI. Scripted: the model's one tool call, Senses and the Codex program.
// Run from ui: node test/spawn-live.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmod, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer as httpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { serve } from './serve.mjs';

const root = await mkdtemp(join(tmpdir(), 'tandem-spawn-'));
const home = join(root, 'Tandem');
const codex = join(root, 'codex.mjs');
const codexLog = join(root, 'codex.json');
const goFile = join(root, 'go');
const TASK = 'Fasse die README zusammen';
let brain, server, browser, senses, probeDelay = 0;

// Codex as Tandem starts it: `exec --json`, the task on stdin, Tandem's tools over HTTP with a token of its own.
await writeFile(codex, `#!${process.execPath}
import fs from 'node:fs';
let input = ''; for await (const c of process.stdin) input += c;
const config = process.argv.find((a) => a.startsWith('mcp_servers.tandem='));
const url = JSON.parse(config.match(/url=("[^"]+")/)[1]);
const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer ' + process.env.CODEX_MCP_TOKEN };
const rpc = async (id, method, params) => {
  const reply = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) });
  const session = reply.headers.get('mcp-session-id'); if (session) headers['mcp-session-id'] = session;
  const text = await reply.text();
  return JSON.parse(text.startsWith('{') ? text : text.split('\\n').find((l) => l.startsWith('data:')).slice(5));
};
await rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fake-codex', version: '0' } });
await fetch(url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
const { result } = await rpc(2, 'tools/list', {});
fs.writeFileSync(${JSON.stringify(codexLog)}, JSON.stringify({ argv: process.argv.slice(2), input, tools: result.tools }));
while (!fs.existsSync(${JSON.stringify(goFile)})) await new Promise((r) => setTimeout(r, 50));
console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Codex ist fertig.' } }));
console.log(JSON.stringify({ type: 'turn.completed' }));
`);
await chmod(codex, 0o755);

const offers = []; // the tools each model request came with
function answer(body) {
  const offered = (body.tools || []).map((t) => t.function.name);
  offers.push(offered);
  const last = body.messages.at(-1);
  if (last.role === 'user' && offered.includes('agent_spawn')) {
    const args = { name: 'Codex Scout', role: 'Liest Code und fasst ihn zusammen', harness_id: 'Codex', task: TASK, project: null, folder: null, model: null };
    return { role: 'assistant', content: null, tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'agent_spawn', arguments: JSON.stringify(args) } }] };
  }
  return { role: 'assistant', content: last.role === 'tool' && !String(last.content).startsWith('Error') ? 'Codex Scout ist angelegt und arbeitet.' : `Fehlgeschlagen: ${last.content}` };
}

try {
  await cp('../templates/workspace', home, { recursive: true });
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  socket.close();
  await once(socket, 'close');
  const token = crypto.randomUUID();
  senses = httpServer(async (req, res) => {
    if (req.url === '/events') { res.writeHead(200, { 'content-type': 'text/event-stream' }).write(': ready\n\n'); return; }
    if (req.url === '/v1/chat/completions') {
      let text = '';
      for await (const c of req) text += c;
      const body = JSON.parse(text), message = answer(body), finish_reason = message.tool_calls ? 'tool_calls' : 'stop';
      const base = { id: 'c1', created: 1, model: body.model };
      if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...base, object: 'chat.completion', choices: [{ index: 0, message, finish_reason }] }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const choice of [{ index: 0, delta: message, finish_reason: null }, { index: 0, delta: {}, finish_reason }]) {
        res.write(`data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices: [choice] })}\n\n`);
      }
      res.end('data: [DONE]\n\n');
      return;
    }
    if (req.url.startsWith('/harness/probe')) await new Promise((r) => setTimeout(r, probeDelay));
    const replies = {
      '/voice/mode': { voiceMode: 'classic' }, '/auth/state': { subs: [] }, '/keys/list': [], '/models/local': [],
      '/v1/models': { data: [{ id: 'openai:gpt-5.5', name: 'GPT-5.5' }] },
      '/harness/probe?name=codex': { installed: true, signedIn: true, version: '1.0.0', path: codex },
      '/harness/probe?name=claude-code': { installed: false },
    };
    res.writeHead(req.url in replies ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(replies[req.url] || {}));
  }).listen(0, '127.0.0.1');
  await once(senses, 'listening');
  await writeFile(join(home, 'config/models.toml'), '[roles]\nchat = "openai:gpt-5.5"\n');
  const env = { PATH: process.env.PATH, HOME: root, TANDEM_HOME: home, TANDEM_TOKEN: token, TANDEM_BRAIN_PORT: String(port), TANDEM_SENSES_PORT: String(senses.address().port) };
  brain = spawn('../brain/.venv/bin/tandem-brain', [], { env, stdio: ['ignore', 'inherit', 'inherit'] });

  server = await serve();
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1512, height: 920 } });
  page.setDefaultTimeout(20000);
  const errors = [];
  let loads = 0;
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('load', () => { loads += 1; });
  await page.route('**/adapters/fake*.js', (route) => { errors.push('the app asked for fixture data'); return route.abort(); });
  await page.addInitScript((info) => {
    globalThis.__TAURI__ = { core: { invoke: async (cmd) => {
      if (cmd === 'sidecar_send') return;
      if (cmd === 'bridge_info') return info;
      throw new Error(cmd);
    } } };
  }, { port, token });
  await page.goto(`http://127.0.0.1:${server.address().port}/?page=chat`);

  // 1. The user asks Tandem. The row appears by itself, with Codex's logo, and shows that it is working.
  await expect(page.locator('#side .si[data-agent="main"]')).toBeVisible({ timeout: 20000 });
  const row = page.locator('#side .si[data-agent="codex-scout"]');
  await expect(row).toHaveCount(0);
  await page.locator('#ask-in').fill(`Erstelle einen neuen Codex-Agenten namens Codex Scout. Seine erste Aufgabe: ${TASK}`);
  await page.locator('#ask-in').press('Enter');
  await expect(row).toBeVisible({ timeout: 20000 });
  await expect(row).toContainText('Codex Scout');
  await expect(row.locator('.ag-hb img')).toHaveAttribute('src', /codex\.svg/);
  await expect(row.locator('.st')).toHaveAttribute('data-status', 'running');
  await expect(page.locator('#msgs')).toContainText('Codex Scout ist angelegt und arbeitet.');
  assert.equal(loads, 1, 'the sidebar must update without a reload');
  assert.ok(offers.some((names) => names.includes('agent_spawn')) && !offers.some((names) => names.includes('spawn_agent')), 'one tool creates agents');
  console.log('PASS chat request: a Codex agent appears in the sidebar and runs');

  // 2. The file is what the user asked for, with no more access than that.
  const file = await readFile(join(home, 'Agents/codex-scout/AGENT.md'), 'utf8');
  assert.match(file, /^harness: codex$/m);
  assert.match(file, /^ {2}network: false$/m);
  assert.match(file, /^ {2}terminal: false$/m);

  // 3. Codex got the task and Tandem's tools; its answer is in the agent's own chat.
  const log = () => readFile(codexLog, 'utf8').then(JSON.parse, () => null);
  await expect.poll(log).not.toBeNull();
  const started = await log();
  assert.ok(started.argv.includes('exec') && started.input.includes(TASK));
  assert.match(started.tools.find((t) => t.name === 'agent.spawn').inputSchema.properties.harness_id.description, /codex/);
  assert.ok(!started.tools.some((t) => ['shell.run', 'web.search', 'spawn_agent'].includes(t.name)), 'no terminal, no network');
  await writeFile(goFile, '');
  await expect(row.locator('.st')).toHaveAttribute('data-status', 'idle');
  await row.click();
  await expect(page.locator('#msgs')).toContainText(TASK);
  await expect(page.locator('#msgs')).toContainText('Codex ist fertig.');
  console.log('PASS the new agent received its task and tools, and its answer is in its chat');

  // 4. The same through the "New agent" dialog, also while it is still checking what is installed.
  probeDelay = 1500;
  await page.locator('#page-h [data-dlg="agent"]').click();
  const dlg = page.locator('#dlg');
  await dlg.locator('[data-k="name"]').fill('Codex Reviewer');
  await dlg.locator('.seg.hz [data-v="codex"]').click();
  await expect(dlg.locator('.seg.hz [data-v="codex"]')).toContainText('checking…');
  await page.locator('[data-act="dlg-ok"]').click();
  await expect(page.locator('#side .si[data-agent="codex-reviewer"] .ag-hb img')).toHaveAttribute('src', /codex\.svg/, { timeout: 20000 });
  console.log('PASS dialog: a Codex agent appears in the sidebar');

  // 5. Both are still there after the page is loaded again.
  await page.reload();
  await expect(row).toBeVisible();
  await expect(page.locator('#side .si[data-agent="codex-reviewer"]')).toBeVisible();
  assert.deepEqual(errors, []);
  console.log('PASS both agents are still in the sidebar after a reload');
} finally {
  await browser?.close();
  server?.close();
  senses?.closeAllConnections();
  senses?.close();
  if (brain && brain.exitCode === null) {
    brain.kill();
    await once(brain, 'exit');
  }
  await rm(root, { recursive: true, force: true });
}
