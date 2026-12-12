import assert from 'node:assert/strict';
import { createBrainLocationCache } from '../secondbrain.mjs';

const legacy = '/tmp/legacy-brain';
const imported = { root: '/tmp/notes', raw: '/tmp/notes/_raw', projects: '/tmp/notes/Projekte' };
let calls = 0;
let offline = true;
const client = { workspaceSnapshot: async () => {
  calls++;
  if (offline) throw new Error('brain offline');
  return { agents: [], harnesses: [], second_brain: imported };
} };
const locations = createBrainLocationCache(client, () => legacy, { retryMs: 60_000 });

assert.equal(locations.get(), legacy, 'the saved legacy setting is available before the first fetch');
assert.equal(await locations.refresh(), legacy, 'an offline brain keeps the senses setting as fallback');
assert.equal(calls, 1);
offline = false;
assert.deepEqual(await locations.refresh(), imported, 'a successful snapshot replaces the fallback');
assert.deepEqual(locations.get(), imported);
assert.deepEqual(locations.snapshot().agents, [], 'the caller can use the same snapshot for workspace agents');
await locations.invalidate();
assert.deepEqual(locations.get(), imported, 'a settings refresh reads the updated snapshot');
assert.equal(calls, 3);
locations.close();

const noLocation = createBrainLocationCache({ workspaceSnapshot: async () => ({ second_brain: null }) }, () => legacy);
assert.equal(await noLocation.refresh(), null, 'an empty snapshot clears an old saved location');
noLocation.close();
