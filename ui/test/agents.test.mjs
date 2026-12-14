import assert from 'node:assert/strict';
import { getProfile, load, read, useAdapter, watch } from '../brain.js';

let agents = [{ id: 'main', name: 'Tandem', type: 'organizer' }];
let owner = { name: 'Benedikt', initials: 'BE', workspaceInitial: 'B', workspaceTitle: 'Benedikt OS', secondBrainRoot: '~/Desktop/Benedikt/Projekte', projectsRoot: '~/Desktop/Benedikt/Projekte', configured: true };
const listeners = new Map();
const adapter = {
  async request(command) {
    if (command === 'agents.list') return { agents };
    if (command === 'settings.get') return {};
    if (command === 'workspace.profile') return owner;
    throw new Error(`unexpected command: ${command}`);
  },
  on(event, fn) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(fn);
    return () => listeners.get(event).delete(fn);
  },
};
const emit = (event, data) => Promise.all([...listeners.get(event) || []].map((fn) => fn(data)));
const changed = () => new Promise((resolve, reject) => {
  let timer;
  const off = watch((entity) => {
    if (entity === 'agent') { clearTimeout(timer); off(); resolve(); }
  });
  timer = setTimeout(() => { off(); reject(new Error('workspace agent refresh exceeded 2 seconds')); }, 2000);
});

useAdapter(adapter);
await load(['agent']);
assert.deepEqual(read('agent').map(({ id }) => id), ['main']);
assert.equal(getProfile().name, 'Benedikt');

agents = [...agents, { id: 'scout', name: 'Scout', type: 'researcher' }];
owner = { ...owner, name: 'Benedikt Thomas', initials: 'BT' };
const seenEvents = new Set();
const offSeen = watch((ent) => seenEvents.add(ent));
const added = changed();
await emit('workspace', { agents });
await added;
offSeen();
assert.deepEqual(read('agent').map(({ id }) => id), ['main', 'scout']);
assert.equal(getProfile().name, 'Benedikt Thomas');
assert.equal(getProfile().initials, 'BT');
assert.ok(seenEvents.has('profile'), 'workspace event must notify profile watchers');
assert.ok(seenEvents.has('setting'), 'workspace event must notify setting watchers');

agents = agents.filter(({ id }) => id !== 'scout');
const removed = changed();
await emit('workspace', { agents });
await removed;
assert.deepEqual(read('agent').map(({ id }) => id), ['main']);
