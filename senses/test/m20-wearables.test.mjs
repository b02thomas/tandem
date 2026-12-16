// Phase 3 M20 (CONTRACTS §19): WHOOP and Strava are Composio toolkits; Strava's activity list is a pinned read slug,
// WHOOP's slugs are not pinned yet (no WHOOP toolkit in Composio's public index, 16.12.2026), so senses refuses them.
import assert from 'node:assert/strict';
import { composioRoutes } from '../composio.mjs';

const seen = [];
const routes = composioRoutes({ get: async () => 'comp_test_secret_0000' }, async (url, opts) => {
  const body = opts?.body ? JSON.parse(opts.body) : null;
  seen.push({ url, method: opts?.method || 'GET', body });
  if (url.includes('/auth_configs?toolkit_slug=')) return Response.json({ items: [{ id: 'ac_wear_1', status: 'ENABLED' }] });
  if (url.endsWith('/connected_accounts/link')) return Response.json({ id: 'ca_wear_1', redirect_url: 'https://backend.composio.dev/oauth/wear' });
  return Response.json({ successful: true, data: [{ id: 1, sport_type: 'Run' }] });
});

for (const toolkit of ['whoop', 'strava']) {
  const linked = await routes['POST /composio/link'](null, { body: { toolkit, alias: '', user_id: 'u1' } });
  assert.equal(linked.toolkit, toolkit);
  assert.equal(linked.request_id, 'ca_wear_1');
  assert.ok(seen.some((s) => s.url.includes(`/auth_configs?toolkit_slug=${toolkit}`)), toolkit);
}

// Strava's list is a read: no grant, the pinned version goes upstream.
const listed = await routes['POST /composio/execute'](null, { body: { slug: 'STRAVA_LIST_ATHLETE_ACTIVITIES', account: 'ca_wear_1', user_id: 'u1', arguments: { after: 1797000000, per_page: 100, page: 1 } } });
assert.ok(listed);
const call = seen.find((s) => s.url.endsWith('/tools/execute/STRAVA_LIST_ATHLETE_ACTIVITIES'));
assert.equal(call.body.version, '20260422_01');
assert.equal(call.body.connected_account_id, 'ca_wear_1');

// No grant is ever issued for a wearable slug: they are all reads.
await assert.rejects(
  routes['POST /composio/grant'](null, { body: { slug: 'STRAVA_LIST_ATHLETE_ACTIVITIES', account: 'ca_wear_1', card_id: 'c1' } }),
  (e) => e.status === 403 && e.code === 'not_allowed',
);

// An unverified WHOOP slug is refused before anything goes upstream.
const before = seen.length;
await assert.rejects(
  routes['POST /composio/execute'](null, { body: { slug: 'WHOOP_GET_RECOVERY_COLLECTION', account: 'ca_wear_1', user_id: 'u1', arguments: {} } }),
  (e) => e.status === 403 && e.code === 'not_allowed',
);
assert.equal(seen.length, before);

console.log('m20 wearables composio tests: passed');
