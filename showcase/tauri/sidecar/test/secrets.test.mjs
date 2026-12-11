import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSecrets, migrateSecrets, moveOutcome, OLD_SERVICE, retryLoad, runInput, SERVICE } from '../secrets.mjs';

// macOS: the helper gets the secret on stdin only, never in its arguments.
{
  const calls = [], kc = new Map();
  const exec = async (cmd, args, input = '') => {
    calls.push({ cmd, args, input });
    const [c, name] = args;
    if (c === 'secret-set') { kc.set(name, input); return { code: 0, stdout: '{"ok":true}' }; }
    if (c === 'secret-get') return { code: 0, stdout: JSON.stringify(kc.has(name) ? { ok: true, found: true, value: kc.get(name) } : { ok: true, found: false }) };
    if (c === 'secret-delete') { kc.delete(name); return { code: 0, stdout: '{"ok":true}' }; }
  };
  const s = createSecrets({ platform: 'darwin', hands: '/x/tandem-hands', exec });
  assert.equal(s.kind, 'keychain');
  assert.equal(await s.get('fish-audio'), null);
  await s.set('fish-audio', 'sk-fish-SECRET');
  assert.equal(await s.get('fish-audio'), 'sk-fish-SECRET');
  assert.ok(calls.every((c) => !c.args.join(' ').includes('SECRET')), 'never in argv');
  assert.equal(calls.find((c) => c.args[0] === 'secret-set').input, 'sk-fish-SECRET');
  await s.delete('fish-audio');
  assert.equal(await s.get('fish-audio'), null);
  await assert.rejects(s.get('../etc'), /bad secret name/);
  const broken = createSecrets({ platform: 'darwin', hands: '/x', exec: async () => ({ code: 1, stdout: '{"ok":false,"error":"keychain read failed (-25308)"}' }) });
  await assert.rejects(broken.get('fish-audio'), /-25308/);
  await assert.rejects(broken.set('fish-audio', 'k'), /keychain/);
  const garbage = createSecrets({ platform: 'darwin', hands: '/x', exec: async () => ({ code: -1, stdout: '' }) });
  await assert.rejects(garbage.set('fish-audio', 'k'), /keychain unavailable/, 'a missing helper is a failure, not a silent save');
}

// Windows: DPAPI through PowerShell, secret on stdin; only the sealed blob is written to disk.
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-'));
  const calls = [];
  const exec = async (cmd, args, input) => {
    calls.push({ cmd, args, input });
    const script = args.at(-1);
    if (script.includes('::Protect(')) return { code: 0, stdout: `SEALED:${Buffer.from(input).toString('base64')}\r\n` };
    if (script.includes('::Unprotect(')) return { code: 0, stdout: Buffer.from(input.replace('SEALED:', ''), 'base64').toString() };
  };
  const s = createSecrets({ platform: 'win32', dataDir: dir, exec });
  assert.equal(s.kind, 'dpapi');
  await s.set('fish-audio', 'sk-fish-SECRET');
  const disk = fs.readFileSync(path.join(dir, 'secrets.json'), 'utf8');
  assert.ok(!disk.includes('sk-fish-SECRET') && disk.includes('SEALED:'), 'only the sealed blob on disk');
  assert.equal(await s.get('fish-audio'), 'sk-fish-SECRET');
  assert.ok(calls.every((c) => c.cmd === 'powershell.exe' && !c.args.join(' ').includes('SECRET')), 'never in argv');
  assert.ok(calls[0].args.at(-1).includes("'CurrentUser'"));
  await s.delete('fish-audio');
  assert.equal(await s.get('fish-audio'), null);
  const failing = createSecrets({ platform: 'win32', dataDir: dir, exec: async () => ({ code: 1, stdout: '' }) });
  await assert.rejects(failing.set('fish-audio', 'k'), /could not protect/);
  assert.ok(!fs.readFileSync(path.join(dir, 'secrets.json'), 'utf8').includes('"k"'), 'nothing saved in the clear when DPAPI fails');
  if (process.platform !== 'win32') assert.equal((fs.statSync(path.join(dir, 'secrets.json')).mode & 0o777), 0o600);
  fs.rmSync(dir, { recursive: true, force: true });
}

// Linux: the desktop's keyring through secret-tool, secret on stdin only.
{
  const calls = [], ring = new Map();
  const exec = async (cmd, args, input = '') => {
    calls.push({ cmd, args, input });
    const [c] = args, name = args.at(-1);
    if (c === 'store') { ring.set(name, input); return { code: 0, stdout: '', stderr: '' }; }
    if (c === 'lookup') return ring.has(name) ? { code: 0, stdout: ring.get(name), stderr: '' } : { code: 1, stdout: '', stderr: '' };
    if (c === 'clear') { ring.delete(name); return { code: 0, stdout: '', stderr: '' }; }
  };
  const s = createSecrets({ platform: 'linux', exec });
  assert.equal(s.kind, 'keyring');
  assert.equal(await s.get('fish-audio'), null, 'nothing saved yet');
  await s.set('fish-audio', 'sk-fish-SECRET');
  assert.equal(await s.get('fish-audio'), 'sk-fish-SECRET');
  assert.ok(calls.every((c) => c.cmd === 'secret-tool' && !c.args.join(' ').includes('SECRET')), 'never in argv');
  const store = calls.find((c) => c.args[0] === 'store');
  assert.equal(store.input, 'sk-fish-SECRET', 'on stdin, with no newline added');
  assert.deepEqual(store.args, ['store', '--label', 'Tandem: fish-audio', 'service', 'app.tandem.desktop', 'account', 'fish-audio']);
  await s.delete('fish-audio');
  assert.equal(await s.get('fish-audio'), null);
  await assert.rejects(s.get('../etc'), /bad secret name/);
  // No secret-tool: a clear message, and nothing saved anywhere else.
  const missing = createSecrets({ platform: 'linux', exec: async () => ({ code: -1, stdout: '', stderr: 'Error: spawn secret-tool ENOENT' }) });
  await assert.rejects(missing.set('fish-audio', 'k'), /secret-tool isn't installed .*libsecret-tools/);
  await assert.rejects(missing.get('fish-audio'), /secret-tool isn't installed/);
  // No keyring running: not "no key", an error saying why.
  const locked = createSecrets({ platform: 'linux', exec: async () => ({ code: 1, stdout: '', stderr: 'secret-tool: The name org.freedesktop.secrets was not provided by any .service files\n' }) });
  await assert.rejects(locked.get('fish-audio'), /keyring didn't answer \(secret-tool: The name org\.freedesktop\.secrets was not provided/);
  await assert.rejects(locked.set('fish-audio', 'k'), /keyring app such as GNOME Keyring or KWallet/);
}

// Anywhere else (no safe store): refuses to save rather than writing plain text.
{
  const prev = process.env.TANDEM_DATA_DIR; delete process.env.TANDEM_DATA_DIR;
  const s = createSecrets({ platform: 'freebsd', dataDir: '/tmp' });
  assert.equal(s.kind, 'none');
  await assert.rejects(s.set('fish-audio', 'k'), /no safe place/);
  if (prev) process.env.TANDEM_DATA_DIR = prev;
}

// runInput: stdin reaches the child; a missing command resolves with an error instead of throwing.
assert.equal((await runInput(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)'], 'hello')).stdout, 'hello');
assert.equal((await runInput('/no/such/binary', [])).code, -1);
// Regression: one failed keychain read at start (its prompt unanswered) left spoken replies off until a restart.
{
  const waits = [], later = [];
  let tries = 0, got = null;
  const load = async () => { tries++; if (tries < 3) throw new Error('keychain unavailable'); got = 'key'; };
  await retryLoad(load, { delays: [30, 60], schedule: (f, ms) => { waits.push(ms); later.push(f); } });
  assert.equal(tries, 1, 'the first try finishes before it resolves');
  await later.shift()();
  await later.shift()();
  assert.equal(got, 'key', 'a later try reads it');
  assert.deepEqual(waits, [30, 60], 'waits longer each time');
  assert.equal(later.length, 0, 'stops once it works');
}

// Moving keys from before the rename (OLD_SERVICE) to SERVICE: copy, read back, only then delete the old item.
{
  // A fake keychain helper that keeps items per service, as `tandem-hands secret-* <name> --service <s>` does.
  const fakeHelper = ({ deny = new Set(), corrupt = new Set(), keepOld = new Set() } = {}) => {
    const kc = new Map(), calls = [];
    const key = (svc, name) => `${svc}/${name}`;
    const exec = async (cmd, args, input = '') => {
      calls.push(args);
      const [c, name, flag, svc] = args;
      assert.equal(flag, '--service', 'every call names its service');
      if (c === 'secret-get') {
        if (svc === OLD_SERVICE && deny.has(name)) return { code: 1, stdout: '{"ok":false,"error":"keychain read failed (-128)"}' };
        const v = kc.get(key(svc, name));
        return { code: 0, stdout: JSON.stringify(v == null ? { ok: true, found: false } : { ok: true, found: true, value: v }) };
      }
      if (c === 'secret-set') { kc.set(key(svc, name), corrupt.has(name) ? `${input}-garbled` : input); return { code: 0, stdout: '{"ok":true}' }; }
      if (c === 'secret-delete') {
        if (svc === OLD_SERVICE && keepOld.has(name)) return { code: 1, stdout: '{"ok":false,"error":"keychain delete failed (-128)"}' };
        kc.delete(key(svc, name));
        return { code: 0, stdout: '{"ok":true}' };
      }
    };
    return { kc, calls, exec, has: (svc, name) => kc.has(key(svc, name)), put: (svc, name, v) => kc.set(key(svc, name), v) };
  };

  // Copy: both keys come across and the old items are gone.
  const h = fakeHelper();
  h.put(OLD_SERVICE, 'fish-audio', 'sk-test-1234');
  h.put(OLD_SERVICE, 'sync-key', 'c3luYy10ZXN0');
  const s = createSecrets({ platform: 'darwin', hands: '/x/tandem-hands', exec: h.exec });
  const r = await migrateSecrets(s, ['fish-audio', 'gemini-tts', 'sync-key', 'fish-audio']);
  assert.deepEqual(r, { moved: ['fish-audio', 'sync-key'], failed: [], absent: ['gemini-tts'], kept: [] });
  assert.equal(await s.get('fish-audio'), 'sk-test-1234', 'readable under the new service');
  assert.ok(!h.has(OLD_SERVICE, 'fish-audio') && !h.has(OLD_SERVICE, 'sync-key'), 'old items deleted');
  assert.ok(h.calls.every((a) => !a.join(' ').includes('sk-test-1234')), 'the key never travels in argv');

  // The second start does nothing: no writes, no deletes.
  const before = h.calls.length;
  const again = await migrateSecrets(s, ['fish-audio', 'gemini-tts', 'sync-key']);
  assert.deepEqual(again.moved, []);
  assert.ok(h.calls.slice(before).every((a) => a[0] === 'secret-get' && a[3] === OLD_SERVICE), 'only looks at the old service');

  // A copy that doesn't read back keeps the old item; so does a denied keychain prompt.
  const bad = fakeHelper({ corrupt: new Set(['fish-audio']), deny: new Set(['gemini-tts']) });
  bad.put(OLD_SERVICE, 'fish-audio', 'sk-test-1234');
  bad.put(OLD_SERVICE, 'gemini-tts', 'sk-test-5678');
  const logs = [];
  const r2 = await migrateSecrets(createSecrets({ platform: 'darwin', hands: '/x', exec: bad.exec }), ['fish-audio', 'gemini-tts'], { log: (m) => logs.push(m) });
  assert.deepEqual(r2.failed, ['fish-audio', 'gemini-tts']);
  assert.ok(bad.has(OLD_SERVICE, 'fish-audio') && bad.has(OLD_SERVICE, 'gemini-tts'), 'both old items stay');
  assert.ok(!bad.has(SERVICE, 'fish-audio'), 'and the copy that read back wrong is removed again, so nothing reads it');
  assert.ok(logs.some((m) => /fish-audio.*did not read back/.test(m)) && logs.some((m) => /gemini-tts.*-128/.test(m)));
  assert.ok(logs.every((m) => !m.includes('sk-test')), 'no key in the log');

  // The copy works but the old item can't be removed: the key counts as moved (it works), the old item is only logged.
  const stuck = fakeHelper({ keepOld: new Set(['fish-audio']) });
  stuck.put(OLD_SERVICE, 'fish-audio', 'sk-test-1234');
  const stuckLogs = [];
  const r4 = await migrateSecrets(createSecrets({ platform: 'darwin', hands: '/x', exec: stuck.exec }), ['fish-audio'], { log: (m) => stuckLogs.push(m) });
  assert.deepEqual([r4.moved, r4.failed], [['fish-audio'], []]);
  assert.ok(stuck.has(SERVICE, 'fish-audio') && stuck.has(OLD_SERVICE, 'fish-audio'));
  assert.ok(stuckLogs.some((m) => /old item .* stays/.test(m)));

  // Failed keys are tried again on the next starts; after the third the user is asked for them.
  const failed = { moved: [], failed: ['fish-audio'], absent: [], kept: [] };
  assert.deepEqual(moveOutcome(failed, 1), { done: false, tries: 1, ask: [] }, 'a locked keychain gets another chance');
  assert.deepEqual(moveOutcome(failed, 2), { done: false, tries: 2, ask: [] });
  assert.deepEqual(moveOutcome(failed, 3), { done: true, tries: 3, ask: ['fish-audio'] }, 'then given up on, and asked for');
  assert.deepEqual(moveOutcome({ ...failed, failed: [] }, 1), { done: true, tries: 1, ask: [] }, 'nothing failed: done at once');

  // A different key already saved under the new service wins, and the old one is left alone.
  const both = fakeHelper();
  both.put(OLD_SERVICE, 'fish-audio', 'sk-test-old');
  both.put(SERVICE, 'fish-audio', 'sk-test-new');
  const r3 = await migrateSecrets(createSecrets({ platform: 'darwin', hands: '/x', exec: both.exec }), ['fish-audio']);
  assert.deepEqual([r3.kept, r3.moved], [['fish-audio'], []]);
  assert.ok(both.has(OLD_SERVICE, 'fish-audio') && both.kc.get(`${SERVICE}/fish-audio`) === 'sk-test-new');

  // Linux: the same, through secret-tool's service attribute.
  const ring = new Map();
  const lexec = async (cmd, args, input = '') => {
    const svc = args[args.indexOf('service') + 1], name = args.at(-1), k = `${svc}/${name}`;
    if (args[0] === 'store') { ring.set(k, input); return { code: 0, stdout: '', stderr: '' }; }
    if (args[0] === 'lookup') return ring.has(k) ? { code: 0, stdout: ring.get(k), stderr: '' } : { code: 1, stdout: '', stderr: '' };
    if (args[0] === 'clear') { ring.delete(k); return { code: 0, stdout: '', stderr: '' }; }
  };
  ring.set(`${OLD_SERVICE}/fish-audio`, 'sk-test-1234');
  const l = createSecrets({ platform: 'linux', exec: lexec });
  assert.deepEqual((await migrateSecrets(l, ['fish-audio'])).moved, ['fish-audio']);
  assert.ok(ring.get(`${SERVICE}/fish-audio`) === 'sk-test-1234' && !ring.has(`${OLD_SERVICE}/fish-audio`));

  // Windows (sealed file in Data/, moved with the folder): nothing to move.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-'));
  const w = createSecrets({ platform: 'win32', dataDir: dir, exec: async () => ({ code: 1, stdout: '' }) });
  assert.equal(w.legacy, undefined);
  assert.deepEqual(await migrateSecrets(w, ['fish-audio']), { moved: [], failed: [], absent: [], kept: [] });
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('secrets tests: passed');
