// Every command the workspace UI sends (request('<cmd>', …) anywhere in ui/) must exist in the fake adapter
// (CONTRACTS §2). The real side is checked against `hello.commands` from T4.5 on, and fully in T8.17.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeAdapter } from '../adapters/fake.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
// overlay/ talks to senses directly, not through ui/brain.js; tests are not the UI.
const SKIP = new Set(['node_modules', 'test', 'test-results', 'playwright-report', 'overlay']);

function sources(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return SKIP.has(name) ? [] : sources(path);
    return /\.(m?js|html)$/.test(name) ? [path] : [];
  });
}

const used = new Map();
let dynamic = [];
for (const file of sources(ROOT)) {
  const text = readFileSync(file, 'utf8');
  for (const m of text.matchAll(/\brequest\('([a-z_]+\.[a-z_.]+)'/g)) used.set(m[1], relative(ROOT, file));
  // A command name built at run time cannot be checked; it must not exist.
  dynamic = dynamic.concat([...text.matchAll(/\brequest\((?!')[^)]/g)].map(() => relative(ROOT, file)));
}
dynamic = dynamic.filter((f) => f !== 'brain.js' && !f.startsWith('adapters/')); // these forward or implement commands

const fake = fakeAdapter({ storage: null, tick: 0 });
const missing = [...used].filter(([cmd]) => !fake.commands.includes(cmd)).map(([cmd, file]) => `${cmd} (${file})`);

assert.ok(used.size > 0, 'found no request() calls at all; the scan is broken');
assert.deepEqual(missing, [], 'commands the UI sends but the fake does not implement');
assert.deepEqual(dynamic, [], 'request() with a command that is not a string literal');
for (const cmd of used.keys()) assert.match(cmd, /^(store|gmail|mail|remote|connectors|chat|cards|agents|runs|memory|models|auth|keys|harness|settings|workspace|onboarding|automation|automation_suggestion|wearables|fitness|updates|voice|files|skills|screen|briefing|newsletter|news|tasks|suggestions|projects|calendar)\./, `${cmd} is outside the CONTRACTS §2 namespaces`);

console.log(`contract tests: passed (${used.size} commands)`);

export const workspaceCommands = [...used.keys()];
