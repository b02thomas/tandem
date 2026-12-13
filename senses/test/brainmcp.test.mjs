import assert from 'node:assert/strict';
import { brainMcpRoutes } from '../brainmcp.mjs';
import { startServer } from '../server.mjs';

const calls = [];
const connected = [{ name: 'notes', enabled: true, state: 'connected' }, { name: 'off', enabled: false, state: 'connected' }, { name: 'pending', enabled: true, state: 'connecting' }];
const mcp = {
  ready: async () => {},
  status: () => connected,
  tools: async (server) => server === 'notes' ? [
    { name: 'search', description: 'Search notes', schema: { type: 'object' }, annotations: { readOnlyHint: true } },
    { name: 'delete_note', description: 'Delete note', schema: { type: 'object' }, annotations: { destructiveHint: true } },
  ] : [],
  tool: async (_server, name) => ({
    annotations: name === 'search' ? { readOnlyHint: true } : { destructiveHint: true },
    execute: async (args) => { calls.push([name, args]); return `done ${name}`; },
  }),
};
const { server, port } = await startServer({ token: 'test-token', port: 0, routes: brainMcpRoutes({ mcp }) });
try {
  const get = await fetch(`http://127.0.0.1:${port}/brain/mcp/tools`, { headers: { authorization: 'Bearer test-token' } });
  assert.equal(get.status, 200);
  const listed = await get.json();
  assert.deepEqual(listed.tools.map(({ server: s, name }) => [s, name]), [['notes', 'search'], ['notes', 'delete_note']]);
  assert.equal(JSON.stringify(listed).includes('secret'), false);

  const post = (body) => fetch(`http://127.0.0.1:${port}/brain/mcp/call`, {
    method: 'POST', headers: { authorization: 'Bearer test-token', 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const read = await post({ server: 'notes', name: 'search', arguments: { query: 'x' } });
  assert.equal(read.status, 200);
  assert.deepEqual(await read.json(), { content: [{ type: 'text', text: 'done search' }] });
  assert.deepEqual(calls, [['search', { query: 'x' }]]);

  const blocked = await post({ server: 'notes', name: 'delete_note', arguments: { id: '1' } });
  assert.equal(blocked.status, 403, 'write-like calls need approval');
  assert.equal(calls.length, 1, 'an unapproved write never executes');
  const approved = await post({ server: 'notes', name: 'delete_note', arguments: { id: '1' }, approved: true });
  assert.equal(approved.status, 200);
  assert.equal(calls.length, 2);
  const invalid = await post({ server: 'notes', name: 'search', arguments: [] });
  assert.equal(invalid.status, 400);
} finally {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}
