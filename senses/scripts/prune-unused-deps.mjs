#!/usr/bin/env node
// Removes unused transitive packages pulled in by @kenkaiiii/ggcoder's CLI that Tandem's senses never loads (M13 T13.2).
import { rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const nm = join(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules');
const UNUSED = [
  'onnxruntime-node',
  'onnxruntime-web',
  '@microsoft/mxc-sdk',
  'hyperframes',
  'playwright-core',
  'node-pty',
  'opensrc',
  'typescript',
  '@huggingface/transformers',
  '@img',
  'sharp',
];

let removed = 0;
for (const pkg of UNUSED) {
  const target = join(nm, pkg);
  if (existsSync(target)) {
    rmSync(target, { recursive: true, force: true });
    removed++;
  }
}
console.log(`pruned ${removed} unused transitive packages from senses/node_modules`);
