// The UI's only door to data (CONTRACTS §2): request(cmd, args) and on(event, fn), over one adapter (the fake now,
// the WebSocket bridge or the mux from T4.5). On top of that, a read cache: pages read rows synchronously while they
// render, and write only through request ('store.apply', 'cards.*', 'settings.set', ...). Cached rows are frozen, so
// a page that still writes into them fails loudly instead of drifting away from the brain.

import { DEFAULTS } from './preferences.js';

let adapter = null;
const rows = new Map();
const watchers = new Set();
let settings = Object.freeze({});
let settingsSeq = 0;
let profileSeq = 0;
let profile = Object.freeze({
  name: 'Tandem',
  initials: 'TA',
  workspaceInitial: 'T',
  workspaceTitle: 'Tandem',
  secondBrainRoot: '',
  projectsRoot: '',
  configured: false,
});

async function refreshSettings() {
  const seq = ++settingsSeq;
  const next = freeze(await request('settings.get'));
  if (seq === settingsSeq) settings = next;
}

async function refreshProfile() {
  const seq = ++profileSeq;
  const next = freeze(await request('workspace.profile'));
  if (seq === profileSeq) profile = next;
}

// Pages subscribe while their module loads, before main.js has picked the adapter; those wait here.
const early = [];

export function useAdapter(a) {
  adapter = a;
  for (const sub of early.splice(0)) sub.off = a.on(sub.event, sub.fn);
}

export function request(cmd, args = {}) {
  if (!adapter) return Promise.reject({ code: 'no_adapter', message: 'No bridge adapter is set' });
  return adapter.request(cmd, args);
}

export function on(event, fn) {
  if (adapter) return adapter.on(event, fn);
  const sub = { event, fn, off: null };
  early.push(sub);
  return () => (sub.off ? sub.off() : early.splice(early.indexOf(sub), 1));
}

function freeze(v) {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) freeze(v[k]);
  }
  return v;
}

async function reload(entity) {
  const result = entity === 'agent'
    ? await request('agents.list')
    : await request('store.read', { entity });
  rows.set(entity, freeze(entity === 'agent' ? (result?.agents ?? []) : result));
}

let subscribed = false;

// Loads the given entities and the settings, then keeps them current from `changed` events.
export async function load(entities) {
  await Promise.all([...entities.map(reload), ...(subscribed ? [] : [refreshSettings(), refreshProfile()])]);
  if (subscribed) return;
  subscribed = true;
  on('changed', async ({ entity }) => {
    if (writing.get(entity)) return; // this window's own write: apply() / setSettings() re-read it when it lands
    if (entity === 'setting') {
      await Promise.all([refreshSettings(), refreshProfile()]);
      for (const fn of watchers) { fn('setting'); fn('profile'); }
      return;
    }
    if (entity === 'profile') {
      await refreshProfile();
    } else if (rows.has(entity)) {
      await reload(entity);
    } else {
      return;
    }
    for (const fn of watchers) fn(entity);
  });
  on('workspace', async () => {
    const tasks = [refreshSettings(), refreshProfile()];
    const hasAgent = rows.has('agent');
    if (hasAgent) tasks.push(reload('agent'));
    await Promise.all(tasks);
    const updated = ['setting', 'profile', ...(hasAgent ? ['agent'] : [])];
    for (const ent of updated) for (const fn of watchers) fn(ent);
  });
}

export const read = (entity) => rows.get(entity) ?? [];
export const one = (entity, id) => read(entity).find((r) => r.id === id);
export const setting = (key) => settings[key] ?? DEFAULTS[key];
export const getProfile = () => profile;

// After a command of this page changed data, re-read what it changed.
export const refresh = (...entities) => Promise.all(entities.map(reload));

// Re-reads every loaded entity and the settings, then tells the watchers (after a reconnect, or when the brain
// answers only after the UI started on the fake).
export async function reloadAll() {
  const entities = [...rows.keys()];
  await Promise.all([refresh(...entities), refreshSettings(), refreshProfile()]);
  for (const entity of [...entities, 'setting', 'profile']) for (const fn of watchers) fn(entity);
}

// Writes of this window still in flight, per entity: their `changed` echo is not re-read twice.
const writing = new Map();
async function own(entity, write) {
  writing.set(entity, (writing.get(entity) || 0) + 1);
  try { return await write(); } finally { writing.set(entity, writing.get(entity) - 1); }
}

// Store writes: {entity, op: 'insert'|'update'|'delete', id?, data?}. Resolves once the cache holds the change.
export function apply(change) {
  return own(change.entity, async () => {
    const ev = await request('store.apply', change);
    await refresh(change.entity);
    return ev;
  });
}

export function setSettings(values) {
  return own('setting', async () => {
    await request('settings.set', { values });
    await Promise.all([refreshSettings(), refreshProfile()]);
  });
}

// Called after the cache changed because of someone else (the brain, an agent, a timer in the fake).
export function watch(fn) {
  watchers.add(fn);
  return () => watchers.delete(fn);
}
