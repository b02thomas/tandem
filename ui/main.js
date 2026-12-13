// The workspace UI's entry: the same order as the prototype's scripts (core → pages → motion), because later modules
// wrap and extend what earlier ones put on J. Data is loaded through ui/brain.js before the first render.
import { J } from './core.js';
import { load, on, reloadAll, useAdapter, watch } from './brain.js';
import './pages/home.js';
import './pages/chat.js';
import './pages/inbox.js';
import './pages/calendar.js';
import './pages/fitness.js';
import './pages/health.js';
import './pages/finance.js';
import './pages/projects.js';
import './pages/automations.js';
import './pages/apps.js';
import './pages/settings.js';
import './pages/ready.js';
import './pages/models.js';
import './motion/index.js';

// The entities the pages read; each is one Store table (CONTRACTS §5).
const ENTITIES = ['agent', 'run', 'notification', 'thread', 'triage_rule', 'message',
  'event', 'workout', 'fitness_goals', 'fitness_profile', 'meal_item', 'workout_template', 'food', 'health', 'supplement', 'guardrail',
  'invoice', 'subscription', 'finance_month', 'project', 'project_file', 'recent_file', 'automation', 'automation_suggestion', 'automation_run', 'connection', 'card'];

// Namespaces whose pages already read the brain's shapes (T4.5 mux): M5–M8 add one when its pages are ported.
const PORTED = ['agents', 'chat', 'cards'];

// Shown instead of the UI while it cannot start: no brain yet, or the brain lacks what the pages need.
const status = (text) => {
  let el = document.getElementById('boot-status');
  if (!el) { el = document.createElement('div'); el.id = 'boot-status'; el.style.cssText = 'position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;background:#0b0c0f;color:#9aa0aa;font:14px system-ui'; document.body.append(el); }
  el.textContent = text;
};

// Release builds ship no fake (scripts/build.sh), so this import fails there and every command goes to the brain.
const fake = await import('./adapters/fake.js').then((m) => m.fakeAdapter(), () => null);
if (globalThis.__TAURI__) {
  const tauri = globalThis.__TAURI__.core;
  document.body.classList.add('in-app'); // the real window has its own title bar and desktop (app.css)
  J.act['close-win'] = () => tauri.invoke('workspace_hide');
  const [{ wsAdapter }, { muxAdapter }] = await Promise.all([import('./adapters/ws.js'), import('./adapters/mux.js')]);
  const ws = wsAdapter();
  status('Connecting to the brain…');
  const hello = await ws.ready;
  useAdapter(muxAdapter({ ws, fake, ported: PORTED, portedStoreEntities: ['message', 'run', 'card'] }));
  J.canCreateAgents = hello.commands.includes('agents.create');
  on('reconnect', (hello) => {
    J.canCreateAgents = hello.commands.includes('agents.create');
    reloadAll(); // CONTRACTS §2: after a reconnect, re-read what the pages show
  });
} else {
  useAdapter(fake); // a browser tab (the test suite): the fake alone
  J.canCreateAgents = true;
}
let loaded = false;
try {
  await load(ENTITIES);
  loaded = true;
} catch (e) {
  console.error('the UI could not load its data', e);
  status(`The brain cannot show this yet (${e?.code || 'error'}: ${e?.message || e}).`);
}
if (loaded) {
  const selectAvailableAgent = () => {
    if (!J.agents.some((agent) => agent.id === J.S.agent)) J.S.agent = J.agents.find((agent) => agent.pinned)?.id || J.agents[0]?.id || '';
  };
  selectAvailableAgent();
  watch((entity) => {
    if (entity !== 'agent') return;
    selectAvailableAgent();
    J.refresh();
    J.refreshMentions();
  });
  document.getElementById('boot-status')?.remove();
  document.getElementById('dock-jv').innerHTML = J.appIcon ? J.appIcon(40) : J.orbSvg(40);
  J.boot();
}
