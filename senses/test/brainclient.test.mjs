// senses' client for the brain's HTTP endpoints (CONTRACTS §4), against a stub brain. Run: npm test
import assert from 'node:assert/strict';
import http from 'node:http';
import { brainClient } from '../brainclient.mjs';

const TOKEN = 'ab'.repeat(32);
const seen = [];
const server = http.createServer((req, res) => {
  seen.push({ method: req.method, url: req.url, auth: req.headers.authorization });
  if (req.headers.authorization !== `Bearer ${TOKEN}`) { res.writeHead(401).end(JSON.stringify({ error: 'unauthorized' })); return; }
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ agents: [], harnesses: [] }));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

assert.deepEqual(await brainClient({ port, token: TOKEN }).workspaceSnapshot(), { agents: [], harnesses: [] });
assert.deepEqual(seen.at(-1), { method: 'GET', url: '/workspace/snapshot', auth: `Bearer ${TOKEN}` });
assert.deepEqual(await brainClient({ port, token: TOKEN }).memoryNote('keeps notes', 'memory pass'), { agents: [], harnesses: [] });
assert.deepEqual(seen.at(-1), { method: 'POST', url: '/memory/note', auth: `Bearer ${TOKEN}` });
await assert.rejects(brainClient({ port, token: 'wrong' }).workspaceSnapshot(), /401/, 'a refused call is an error, not an empty snapshot');
server.close();
await assert.rejects(brainClient({ port, token: TOKEN }).workspaceSnapshot(), 'a brain that is gone is an error');
assert.throws(() => brainClient({ port: 0, token: TOKEN }), /port/);
console.log('brainclient tests: passed');
