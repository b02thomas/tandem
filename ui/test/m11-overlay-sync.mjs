// End-to-end M11 verification:
//   - T11.1: Desktop Overlay Ask-Bar sends chat.send { agent: "main", via: "overlay" } to Brain;
//            message & reply appear synchronously in both Overlay and Workspace Chat (and vice versa).
//   - T11.4: While onboarding is open, the Desktop-Orb stays hidden (zero duplicate orbs).
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { chromium } from '@playwright/test';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '../..');
const dist = resolve(root, 'dist');

// Start a lightweight static server for dist/
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };
const staticSrv = createServer((req, res) => {
  const clean = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'desktop.html';
  const file = resolve(dist, clean);
  if (!file.startsWith(dist) || !existsSync(file)) { res.writeHead(404); res.end('Not found'); return; }
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
}).listen(0, '127.0.0.1');
await once(staticSrv, 'listening');

// Start an in-process Python Brain server with a deterministic fake adapter so no API key is needed.
const pyScript = `
import asyncio, json, os, socket, tempfile
from pathlib import Path
import uvicorn
from tandem_brain.cards import Cards, create_tool as cards_tool
from tandem_brain.chat import Chat
from tandem_brain.config import Config
from tandem_brain.events import Hub
from tandem_brain.harness import Harness
from tandem_brain.memory import Memory, create_tools as memory_tools
from tandem_brain.server.app import create_app
from tandem_brain.store import Store
from tandem_brain.store.commands import store_commands
from tandem_brain.tools.registry import create_registry
from tandem_brain.voice import VoiceBridge
from tandem_brain.workspace.onboarding import TEMPLATE_ROOT, copy_missing_templates, workspace_commands

class FakeModels:
    def chat_model(self, _model_id=None):
        return object()

class FakeAdapter:
    async def events(self, task, run_id, resume=None):
        yield {"kind": "step", "data": {"name": "memory.recall"}}
        await asyncio.sleep(0.05)
        yield {"kind": "progress", "data": {"text": f"Tandem Antwort auf: {task}"}}
        await asyncio.sleep(0.05)
        yield {"kind": "result", "data": {"status": "done", "text": f"Tandem Antwort auf: {task}"}}

tmp = Path(tempfile.mkdtemp(prefix="tandem-m11-"))
home = tmp / "Tandem"
copy_missing_templates(TEMPLATE_ROOT, home)
(home / "_config" / "owner.md").write_text("# Owner\\n\\nName: Benedikt\\n", encoding="utf-8")
(home / "Data").mkdir(parents=True, exist_ok=True)
store = Store(home / "Data" / "tandem.db")
hub = Hub()
store.subscribe(lambda e: hub.publish("changed", e))
cards = Cards(home, store)
memory = Memory(home, store)
reg = create_registry(store)
fns = (*reg.functions, cards_tool(cards), *memory_tools(memory))
harness = Harness(home, models=FakeModels(), tools=fns, default_model="openai:gpt-5.4", adapter_factories={"deepagents": lambda **_k: FakeAdapter()})
chat = Chat(harness, store, hub.publish)
harness.on_event = chat.on_run_event
voice = VoiceBridge(home, store=store, chat=chat, harness=harness, memory=memory, tool_schemas=reg.listing(), tool_functions=fns, publish_event=hub.publish)
sock = socket.socket()
sock.bind(("127.0.0.1", 0))
port = sock.getsockname()[1]
sock.close()
token = "m11-e2e-token"
cmds = {**store_commands(store), **workspace_commands(home, store), **chat.commands(), "cards.list": lambda _a: {"cards": cards.list()}}
cfg = Config(home=home, brain_port=port, senses_port=None, token=token)
app = create_app(cfg, commands=cmds, events=hub.stream, publish_event=hub.publish, tool_functions=fns, harness=harness, memory=memory, voice=voice)
print(json.dumps({"port": port, "token": token}), flush=True)
uvicorn.run(app, host="127.0.0.1", port=port, log_config=None, access_log=False)
`;

const brainProc = spawn('uv', ['run', '--frozen', 'python', '-c', pyScript], {
  cwd: resolve(root, 'brain'),
  stdio: ['ignore', 'pipe', 'pipe'],
});

const brainInfo = await new Promise((ok, fail) => {
  let buf = '';
  const timer = setTimeout(() => fail(new Error('Brain startup timeout')), 15_000);
  brainProc.stdout.on('data', (d) => {
    buf += d.toString('utf8');
    const line = buf.split('\n').find((l) => l.trim().startsWith('{'));
    if (line) { clearTimeout(timer); ok(JSON.parse(line)); }
  });
  brainProc.on('exit', (code) => { clearTimeout(timer); fail(new Error(`Brain exited early: ${code}`)); });
});

// Wait for /health
for (let i = 0; i < 40; i++) {
  try {
    const r = await fetch(`http://127.0.0.1:${brainInfo.port}/health`, { headers: { Authorization: `Bearer ${brainInfo.token}` } });
    if (r.ok) break;
  } catch {}
  await new Promise((r) => setTimeout(r, 100));
}

const browser = await chromium.launch({ headless: true });
const errors = [];
try {
  const base = `http://127.0.0.1:${staticSrv.address().port}`;
  const overlay = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  overlay.on('pageerror', (e) => errors.push(`overlay: ${e.message}`));
  await overlay.addInitScript((info) => {
    window.TANDEM_BRIDGE = info;
    window.__TAURI__ = { core: { invoke: async (cmd) => (cmd === 'bridge_info' ? info : null) } };
  }, brainInfo);
  await overlay.goto(`${base}/desktop.html?only=sidekick&unit=400`, { waitUntil: 'networkidle' });
  await overlay.waitForFunction(() => window.Jarvis?.brainBridge?.connected === true, null, { timeout: 8000 });

  // Open Workspace Chat page wired to the same live Brain WebSocket via a mock __TAURI__ bridge_info
  const workspace = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  workspace.on('pageerror', (e) => errors.push(`workspace: ${e.message}`));
  workspace.on('console', (m) => { if (m.type() === 'error') console.error('[workspace console]', m.text()); });
  await workspace.addInitScript((info) => {
    window.__TAURI__ = { core: { invoke: async (cmd) => (cmd === 'bridge_info' ? info : null) } };
  }, brainInfo);
  await workspace.goto(`${base}/workspace/index.html?page=chat`, { waitUntil: 'networkidle' });
  await workspace.waitForFunction(() => document.querySelector('#stage')?.textContent?.length > 0, null, { timeout: 8000 });

  // 1. T11.1: Send question from Desktop Overlay Ask-Bar -> verify it appears in Workspace Chat!
  await overlay.evaluate(() => {
    window.__jarvisHost({ kind: 'ask', id: 'ask-1', bar: true, placeholder: 'Ask Tandem…' });
  });
  await overlay.fill('.ab-text', 'Overlay Frage an Benedikt OS');
  await overlay.keyboard.press('Enter');

  await workspace.waitForFunction(
    () => document.body.textContent.includes('Overlay Frage an Benedikt OS') && document.body.textContent.includes('Tandem Antwort auf: Overlay Frage an Benedikt OS'),
    null,
    { timeout: 8000 },
  );

  // 2. T11.1 reverse: Send question from Workspace Chat -> verify Desktop Overlay receives the reply!
  await workspace.fill('#ask-in', 'Workspace Frage an Tandem');
  await workspace.locator('#ask-in').press('Enter');
  await overlay.waitForFunction(
    () => (window.Jarvis?.brainBridge?.lastReply || '').includes('Workspace Frage an Tandem'),
    null,
    { timeout: 8000 },
  );

  // 3. T11.4: Onboarding active hides the Desktop-Orb and suppresses greet/summon so never two orbs appear!
  const onboardingCheck = await overlay.evaluate(() => {
    const a = window.Jarvis.tiles.find((t) => t.creature?.agent)?.creature.agent;
    window.__jarvisHost({ kind: 'onboarding', open: true });
    window.__jarvisHost({ kind: 'greet' });
    window.__jarvisHost({ kind: 'summon', show: true });
    const hiddenDuringOnboarding = !a.visible && window.Jarvis.brainBridge.onboardingOpen === true;
    window.__jarvisHost({ kind: 'onboarding', open: false });
    window.__jarvisHost({ kind: 'summon', show: true });
    const visibleAfterOnboarding = a.visible && window.Jarvis.brainBridge.onboardingOpen === false;
    return { hiddenDuringOnboarding, visibleAfterOnboarding };
  });
  assert.deepEqual(onboardingCheck, { hiddenDuringOnboarding: true, visibleAfterOnboarding: true });

  assert.deepEqual(errors, [], 'Zero runtime errors across Overlay and Workspace');
  console.log('PASS M11 overlay <-> workspace chat sync & single-orb onboarding guard');
} finally {
  await browser.close();
  staticSrv.close();
  brainProc.kill('SIGTERM');
}
