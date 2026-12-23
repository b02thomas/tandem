// Downloads, bug reports and security reports go to Tandem, never to the project it was built from. A plain link to
// that project is the credit its licence asks for (README, About) and stays; a link into it is a leftover. Run: npm test
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0')
  .filter((f) => /\.(m?js|rs|swift|py|md|ya?ml|json|html|toml|sh|ps1)$/.test(f) && !/(^|\/)tests?\//.test(f) && fs.existsSync(root + f));
assert.ok(files.includes('SECURITY.md') && files.includes('desktop/src/linux.rs'), 'the files are read');
const left = files.flatMap((f) => fs.readFileSync(root + f, 'utf8').split('\n')
  .flatMap((line, i) => (/github\.com\/EricTechPro\/jarvis(\/|\.git)/i.test(line) ? [`${f}:${i + 1}`] : [])));
assert.deepEqual(left, []);
console.log('links tests: passed');
