// The workspace UI's entry: the same order as the prototype's scripts (core → pages → motion), because later modules
// wrap and extend what earlier ones put on J. Data is loaded through ui/brain.js before the first render.
import { J } from './core.js';
import { load, on, reloadAll, useAdapter, watch } from './brain.js';
import './pages/home.js';
import './pages/chat.js';
import './pages/inbox.js';
import './pages/tasks.js';
import './pages/calendar.js';
import './pages/fitness.js';
import './pages/health.js';
import './pages/finance.js';
import './pages/projects.js';
import './pages/automations.js';
import './pages/apps.js';
import './pages/settings.js';
import './pages/ready.js';
import './pages/updates.js';
import './pages/models.js';
import './motion/index.js';
import { initAppUpdates } from './app-update.js';

// Critical entities needed for the initial Home view; the rest load right after first render.
const INITIAL_ENTITIES = ['agent', 'run', 'notification', 'thread', 'event', 'project', 'recent_file', 'card', 'task'];
const DEFERRED_ENTITIES = [
  'triage_rule', 'message',
  'workout', 'fitness_goals', 'fitness_profile', 'meal_item', 'workout_template', 'food', 'health', 'supplement', 'guardrail',
  'invoice', 'subscription', 'finance_month', 'project_file', 'automation', 'automation_suggestion', 'automation_run', 'connection',
  'health_daily', 'wearable_source',
];

// Shown instead of the UI while it cannot start: no brain yet, or the brain lacks what the pages need.
const status = (text) => {
  let el = document.getElementById('boot-status');
  if (!el) { el = document.createElement('div'); el.id = 'boot-status'; el.style.cssText = 'position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;background:#0b0c0f;color:#9aa0aa;font:14px system-ui'; document.body.append(el); }
  el.textContent = text;
};

const isRemoteWeb = !globalThis.__TAURI__ && !!document.querySelector('meta[name="tandem-remote"]');
J.isRemote = isRemoteWeb;
J.isLive = !!globalThis.__TAURI__ || isRemoteWeb;

if (globalThis.__TAURI__) {
  const tauri = globalThis.__TAURI__.core;
  document.body.classList.add('in-app'); // the real window has its own title bar and desktop (app.css)
  J.act['close-win'] = () => tauri.invoke('workspace_hide');
  const { wsAdapter } = await import('./adapters/ws.js');
  const ws = wsAdapter();
  const hello = await ws.ready;
  useAdapter(ws);
  J.canCreateAgents = hello.commands.includes('agents.create');
  on('reconnect', (hello) => {
    J.canCreateAgents = hello.commands.includes('agents.create');
    reloadAll(); // CONTRACTS §2: after a reconnect, re-read what the pages show
  });
} else if (isRemoteWeb) {
  document.body.classList.add('in-remote');
  J.remoteHost = window.location.host;
  const scheme = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const { wsAdapter } = await import('./adapters/ws.js');
  const ws = wsAdapter({ url: `${scheme}//${window.location.host}/bridge`, authMode: 'cookie' });
  const hello = await ws.ready;
  useAdapter(ws);
  J.canCreateAgents = hello.commands.includes('agents.create');
  on('reconnect', (hello) => {
    J.canCreateAgents = hello.commands.includes('agents.create');
    reloadAll();
  });
} else {
  const { fakeAdapter } = await import('./adapters/fake.js');
  useAdapter(fakeAdapter());
  J.canCreateAgents = true;
}
let loaded = false;
try {
  await load(INITIAL_ENTITIES);
  loaded = true;
} catch (e) {
  console.error('the UI could not load its data', e);
  window.dispatchEvent(new Event('tandem-start-error'));
  status(`The brain cannot show this yet (${e?.code || 'error'}: ${e?.message || e}).`);
}
if (loaded) {
  const selectAvailableAgent = () => {
    if (!J.allAgents.some((agent) => agent.id === J.S.agent)) J.S.agent = J.agents.find((agent) => agent.pinned)?.id || J.agents[0]?.id || '';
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

  // Phase 5: Mobile drawer + 4-tab bottom bar (Heute · Chat · Inbox · Karten) sync
  const closeDrawer = () => document.body.classList.remove('m-drawer-open');
  const syncMobileTabs = () => {
    const pg = J.S?.page || 'home';
    const mapped = pg === 'calendar' ? 'home' : pg;
    document.querySelectorAll('#m-tabbar button').forEach((btn) => {
      btn.classList.toggle('on', btn.dataset.mtab === mapped);
    });
  };
  const ensureMenuBtn = () => {
    const head = document.getElementById('page-h');
    if (!head || head.querySelector('.m-menu-btn')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'm-menu-btn';
    b.setAttribute('aria-label', 'Menu');
    b.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
    b.onclick = () => document.body.classList.toggle('m-drawer-open');
    head.prepend(b);
  };
  document.getElementById('m-backdrop')?.addEventListener('click', closeDrawer);
  document.getElementById('side')?.addEventListener('click', (e) => {
    if (e.target.closest('[data-go], [data-act="proj"]')) closeDrawer();
  });
  document.getElementById('m-tabbar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-mtab]');
    if (btn) { closeDrawer(); syncMobileTabs(); }
  });
  const headEl = document.getElementById('page-h');
  if (headEl) new MutationObserver(() => { ensureMenuBtn(); syncMobileTabs(); }).observe(headEl, { childList: true });
  ensureMenuBtn();
  syncMobileTabs();
  initAppUpdates(J);

  window.dispatchEvent(new Event('tandem-ready'));

  // Load non-initial entities in the background after the workspace is already interactive.
  const loadDeferred = () => load(DEFERRED_ENTITIES).then(() => J.refresh?.()).catch((e) => {
    console.warn('background entity load failed', e);
  });
  if (typeof requestIdleCallback === 'function') requestIdleCallback(loadDeferred, { timeout: 250 });
  else setTimeout(loadDeferred, 0);
}
