import assert from 'node:assert/strict';
import { normalizeAppKey, resolveMacApp } from '../appresolve.mjs';

const CATALOG = [
  { name: 'Aside', bundleName: 'Aside', fallbackName: 'Aside', bundleId: 'app.aside.browser', path: '/Applications/Aside.app' },
  { name: 'Microsoft Outlook', bundleName: 'Microsoft Outlook', fallbackName: 'Microsoft Outlook', bundleId: 'com.microsoft.Outlook', path: '/Applications/Microsoft Outlook.app' },
  { name: 'Google Chrome', bundleName: 'Google Chrome', fallbackName: 'Google Chrome', bundleId: 'com.google.Chrome', path: '/Applications/Google Chrome.app' },
  { name: 'Notes', bundleName: 'Notes', fallbackName: 'Notes', bundleId: 'com.apple.Notes', path: '/System/Applications/Notes.app' },
  { name: 'Notion', bundleName: 'Notion', fallbackName: 'Notion', bundleId: 'notion.id', path: '/Applications/Notion.app' },
  { name: 'Safari', bundleName: 'Safari', fallbackName: 'Safari', bundleId: 'com.apple.Safari', path: '/Applications/Safari.app' },
];

// Exact and phonetic/ASR variants for Aside resolve uniquely to Aside's bundle ID.
for (const query of ['Aside', 'aside', 'A-Side', 'Assay', 'Aside Browser', 'app.aside.browser']) {
  const res = resolveMacApp(query, CATALOG);
  assert.equal(res.status, 'exact', `Expected exact match for "${query}", got ${res.status}`);
  assert.equal(res.app.bundleId, 'app.aside.browser');
}

// Short macOS names ("Outlook", "Chrome"), generic "Browser", and German localized names ("Notizen").
assert.equal(resolveMacApp('Outlook', CATALOG).app.bundleId, 'com.microsoft.Outlook');
assert.equal(resolveMacApp('Chrome', CATALOG).app.bundleId, 'com.google.Chrome');
assert.equal(resolveMacApp('Browser', CATALOG).app.bundleId, 'app.aside.browser');
assert.equal(resolveMacApp('Notizen', CATALOG).app.bundleId, 'com.apple.Notes');

// Ambiguous prefix ("Not") must NOT guess — must return candidates.
const ambig = resolveMacApp('Not', CATALOG);
assert.equal(ambig.status, 'ambiguous');
assert.deepEqual(ambig.candidates.map((c) => c.name).sort(), ['Notes', 'Notion']);

// Unknown app returns none.
assert.equal(resolveMacApp('TotallyNonexistentAppXYZ', CATALOG).status, 'none');
assert.equal(normalizeAppKey('A-Side.app'), 'aside');

console.log('appresolve tests: passed');
