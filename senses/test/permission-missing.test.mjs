// A missing macOS permission during a chat or call: said once, Tandem's own settings open (at most once a minute), and a
// failed picture is only blamed on the permission when macOS says so. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

if (process.platform !== 'darwin') { console.log('permission tests: skipped (macOS only)'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tandem-perm-test-'));
const fake = path.join(dir, 'hands.mjs'), sees = path.join(dir, 'sees');
fs.writeFileSync(fake, `import fs from 'node:fs'; const [cmd] = process.argv.slice(2);
console.log(JSON.stringify(cmd === 'screencheck' ? { ok: true, seen: fs.existsSync(${JSON.stringify(sees)}) }
  : cmd === 'capture' ? { ok: false, error: 'Window capture failed. Tandem may need Screen Recording permission.' }
  : { ok: false, error: 'Tandem needs Accessibility permission to read other apps.' }));
`);
process.env.TANDEM_HANDS = fake;
const { createTools } = await import('../tools.mjs');
const noop = async () => {};
const opened = [];
const { tools } = createTools({ allowActions: () => true, ui: () => {}, ask: async () => false, openUrl: (u) => opened.push(u), onPermission: (k) => opened.push(k), onCommitments: noop, showList: noop, fmtWhen: String, commitmentsText: () => '', userName: () => '' });
const run = (name) => tools.find((t) => t.name === name).execute({ target: 'front' }, { toolCallId: 't' });

await assert.rejects(run('read_window'), /Accessibility permission is missing for Tandem.*button to renew it.*once/s);
await assert.rejects(run('read_window'), /Accessibility permission is missing/);
assert.deepEqual(opened, ['accessibility'], 'Tandem opens once, and System Settings is not opened behind it');

await assert.rejects(run('take_screenshot'), /Screen Recording permission is missing for Tandem/);
assert.deepEqual(opened, ['accessibility', 'screen']);

fs.writeFileSync(sees, '');
await assert.rejects(run('take_screenshot'), (e) => /Window capture failed/.test(e.message) && !/is missing for Tandem/.test(e.message));
fs.rmSync(dir, { recursive: true, force: true });
console.log('permission tests: ok');
