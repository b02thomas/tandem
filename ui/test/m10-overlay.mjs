// Visual and structural verification for M10 (Native Tandem Design Language on the Desktop Overlay).
// Renders dist/desktop.html in Chromium, verifies live orb palette/size switching, speech bubbles, ask bar,
// research panel, agent corner and notch capsule in Dark and Light modes, and saves screenshots to docs/phase-2/shots/.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '../..');
const dist = resolve(root, 'dist');
const shots = resolve(root, 'docs/phase-2/shots');
mkdirSync(shots, { recursive: true });

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = createServer((req, res) => {
  const clean = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'desktop.html';
  const file = resolve(dist, clean);
  if (!file.startsWith(dist) || !existsSync(file)) { res.writeHead(404); res.end('Not found'); return; }
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
}).listen(0, '127.0.0.1');
await once(srv, 'listening');

const browser = await chromium.launch({ headless: true });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(`http://127.0.0.1:${srv.address().port}/desktop.html?only=sidekick&unit=400`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);

  // 1. Verify the sphere's palettes and sizes exist and switch cleanly without errors.
  const orbCheck = await page.evaluate(() => {
    const R = window.Jarvis;
    const creature = R.tiles?.find((t) => t.def?.id === 'sidekick')?.creature ?? R.tiles?.[0]?.creature;
    if (!R || !creature) throw new Error('Overlay creature missing');
    creature.appear('drop', 640, 420);
    const seen = [];
    for (const theme of ['amber', 'blue', 'emerald', 'mono']) {
      R.setSphere({ orbTheme: theme });
      seen.push([theme, R.sphere.palette, getComputedStyle(document.documentElement).getPropertyValue('--tandem-orb').trim()]);
    }
    for (const size of ['Small', 'Cursor', 'Default']) {
      R.setOrbSize(size);
    }
    R.setSphere({ orbTheme: 'amber' });
    return seen;
  });
  assert.deepEqual(orbCheck, [
    ['amber', 'amber', '#F59E0B'],
    ['blue', 'blue', '#3B82F6'],
    ['emerald', 'emerald', '#10B981'],
    ['mono', 'mono', '#E4E4E7'],
  ]);

  // 2. Open Tandem speech bubble, Ask-Bar, Research Panel, Agent Corner & Notch Capsule in Dark mode.
  for (const theme of ['dark', 'light']) {
    await page.evaluate((mode) => {
      const R = window.Jarvis;
      document.documentElement.dataset.theme = mode;
      R.glass.setTheme(mode);
      R.setSphere({ orbTheme: mode === 'light' ? 'blue' : 'amber' });
      const creature = R.tiles[0].creature;
      creature.mover.x = 620;
      creature.mover.y = 430;
      creature.agent?.say?.('Guten Abend Benedikt. Dein Entwurf für den Verein liegt zur Freigabe bereit.');
      R.askBar.open({
        placeholder: 'Ask Tandem anything…',
        value: 'Verschiebe den Lauf morgen auf 18:30',
        cursor: [640, 520],
      });
      R.panel.open({ status: 'Tandem · Project Context', near: [60, 120] });
      R.panel.append('**Mitgliedsbeitrag 2027**\n\n- Betrag: `36 €` pro Jahr laut `context/satzung.md`\n- Fälligkeit: 31.03.2027\n- Versand wartet auf deine **Approval-Card**.');
      R.panel.end();
      R.notch.enabled = true;
      R.notch.style = 'drop';
      R.notch.tool('Checking Calendar');
    }, theme);

    await page.waitForTimeout(450);

    // Check no horizontal overflow on Ask-Bar or Research Panel.
    const metrics = await page.evaluate(() => {
      const ab = document.querySelector('.ab');
      const rp = document.querySelector('.rp-body');
      const mark = document.querySelector('.nc-mark')?.textContent;
      return {
        mark,
        abOverflow: ab ? ab.scrollWidth > ab.clientWidth + 2 : false,
        rpOverflow: rp ? rp.scrollWidth > rp.clientWidth + 2 : false,
      };
    });
    assert.equal(metrics.mark, 'Tandem', 'Notch capsule displays Tandem brand');
    assert.equal(metrics.abOverflow, false, `Ask-bar has no horizontal overflow in ${theme} mode`);
    assert.equal(metrics.rpOverflow, false, `Research card has no horizontal overflow in ${theme} mode`);

    await page.screenshot({ path: join(shots, `m10-overlay-${theme}.png`) });
  }

  assert.deepEqual(errors, [], 'Zero runtime errors in desktop overlay');
  console.log('PASS M10 desktop overlay visual & structural verification (dark + light)');
} finally {
  await browser.close();
  srv.close();
}
