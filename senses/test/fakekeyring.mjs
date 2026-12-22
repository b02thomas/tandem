// A stand-in for Linux's secret-tool in `bin` (put it on the PATH), so tests that save keys never need libsecret-tools
// or a keyring: it keeps them in a file in `home`. Unused on macOS and Windows, where the tests' key store is a file.
import fs from 'node:fs';
import path from 'node:path';

export function fakeKeyring(home, bin) {
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(
    path.join(bin, 'secret-tool'),
    `#!${process.execPath}
const fs = require('node:fs');
const file = ${JSON.stringify(path.join(home, 'fake-keyring.json'))};
const load = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
const save = (d) => fs.writeFileSync(file, JSON.stringify(d));
const args = process.argv.slice(2);
const cmd = args[0];
const pair = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : ''; };
const key = pair('service') + ':' + pair('account');
const db = load();
if (cmd === 'store') { db[key] = fs.readFileSync(0, 'utf8'); save(db); process.exit(0); }
if (cmd === 'lookup') { if (key in db) { process.stdout.write(db[key]); process.exit(0); } process.exit(1); }
if (cmd === 'clear') { delete db[key]; save(db); process.exit(0); }
process.exit(1);
`,
    { mode: 0o755 },
  );
}
