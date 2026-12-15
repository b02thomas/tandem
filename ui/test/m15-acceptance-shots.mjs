// M15 T15.3 visual parity screenshot capture for Workspace Dark, Light, and Connected Apps (Composio BYOK).
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '../..');
const dist = resolve(root, 'dist/workspace');
const shots = resolve(root, 'docs/phase-2/shots');
mkdirSync(shots, { recursive: true });

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = createServer((req, res) => {
  const clean = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html';
  const file = resolve(dist, clean);
  if (!file.startsWith(dist) || !existsSync(file)) { res.writeHead(404); res.end('Not found'); return; }
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
}).listen(0, '127.0.0.1');
await once(srv, 'listening');

const browser = await chromium.launch({ headless: true });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  page.on('pageerror', (e) => errors.push(e.message));
  const base = `http://127.0.0.1:${srv.address().port}`;

  await page.goto(`${base}/index.html?page=home`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('#stage')?.textContent?.length > 0, null, { timeout: 8000 });
  await page.screenshot({ path: join(shots, 'm15-workspace-dark.png') });

  await page.goto(`${base}/index.html?page=apps`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.body.textContent.includes('Composio API Key (BYOK)'), null, { timeout: 8000 });
  await page.screenshot({ path: join(shots, 'm15-apps-byok.png') });

  await page.goto(`${base}/index.html?page=settings`, { waitUntil: 'networkidle' });
  await page.click('[data-act="set-theme"][data-v="light"]');
  await page.goto(`${base}/index.html?page=home`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(shots, 'm15-workspace-light.png') });

  assert.deepEqual(errors, [], 'Zero runtime errors in M15 visual acceptance');
  console.log('PASS M15 workspace visual parity screenshots saved');
} finally {
  await browser.close();
  srv.close();
}
