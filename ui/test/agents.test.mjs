import assert from 'node:assert/strict';
import { load, read, useAdapter, watch } from '../brain.js';

let agents = [{ id: 'main', name: 'Tandem', type: 'organizer' }];
const listeners = new Map();
const adapter = {
  async request(command) {
    if (command === 'agents.list') return { agents };
    if (command === 'settings.get') return {};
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

agents = [...agents, { id: 'scout', name: 'Scout', type: 'researcher' }];
const added = changed();
await emit('workspace', { agents });
await added;
assert.deepEqual(read('agent').map(({ id }) => id), ['main', 'scout']);

agents = agents.filter(({ id }) => id !== 'scout');
const removed = changed();
await emit('workspace', { agents });
await removed;
assert.deepEqual(read('agent').map(({ id }) => id), ['main']);
