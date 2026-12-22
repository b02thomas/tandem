import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

// M44 · the shared sphere (sphere.js): ask bar, settings and the desktop overlay.
const STATES = ['idle', 'listening', 'thinking', 'executing', 'speaking', 'error'];
const paint = (page) => page.evaluate(() => {
  const cv = document.querySelector('#orb canvas.globe'), d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
  let on = 0, sum = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 40) { on++; sum = (sum * 31 + d[i - 3] + d[i - 2] + i) % 1e9; }
  return { on, sum };
});

for (const theme of ['dark', 'light']) test(`the ask bar sphere stays in its dock in every voice state (${theme})`, async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto(`/?page=home&theme=${theme}`);
  await expect.poll(async () => (await paint(page)).on).toBeGreaterThan(200);
  for (const state of STATES) {
    await page.evaluate((s) => { document.querySelector('#orb').dataset.voice = s; }, state);
    await page.waitForTimeout(320);
    const off = await page.evaluate(() => {
      const mid = (el) => { const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
      const [a, b] = [mid(document.querySelector('#orb')), mid(document.querySelector('#orb-dock'))];
      const cs = getComputedStyle(document.querySelector('#orb'));
      return { d: Math.hypot(a[0] - b[0], a[1] - b[1]), filter: cs.filter };
    });
    expect(off.d, state).toBeLessThan(4);
    expect(off.filter, state).toBe('none');
  }
  expect(errs).toEqual([]);
});

test('settings: style and motion change the sphere, and the preview shows it', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=settings');
  await page.click('[data-act="set-tab"][data-v="orb"]');
  const pick = (k, v) => page.locator(`[data-act="set-orb-look"][data-k="${k}"][data-v="${v}"]`);
  await expect(pick('orbStyle', 'mond')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#orb-preview')).toBeVisible();
  await pick('orbStyle', 'aurora').click();
  await expect(pick('orbStyle', 'aurora')).toHaveAttribute('aria-pressed', 'true');
  await pick('orbStyle', 'mond').click();
  for (const [k, v] of [['orbDensity', 'high'], ['orbTempo', 'calm'], ['orbGlow', 'strong']]) {
    await pick(k, v).click();
    await expect(pick(k, v)).toHaveAttribute('aria-pressed', 'true');
  }
  await pick('orbMotion', 'reduced').click();
  await page.waitForTimeout(400);
  const first = await paint(page);
  await page.waitForTimeout(500);
  expect(await paint(page)).toEqual(first);
  await pick('orbMotion', 'system').click();
  await expect.poll(async () => (await paint(page)).sum).not.toBe(first.sum);
  expect(errs).toEqual([]);
});

test('options: Mondlicht by default, and junk in the settings changes nothing', async ({ page }) => {
  await page.goto('/desktop.html?only=sidekick');
  const [none, junk] = await page.evaluate(() => [TandemSphere.options(), TandemSphere.options({ orbStyle: 'x', orbTheme: 'constructor', orbDensity: 9, orbTempo: null, orbGlow: 'toString', orbMotion: 1 })]);
  expect(none).toEqual({ style: 'mond', palette: 'amber', density: 1, tempo: 1, glow: 1, reduced: false });
  expect(junk).toEqual(none);
});

test('overlay: the lit side faces where the sphere looks', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/desktop.html?only=sidekick&unit=400');
  const sides = await page.evaluate(() => {
    const run = (orbStyle, look) => {
      const canvas = document.createElement('canvas'), sphere = new TandemSphere.Sphere(canvas);
      for (let i = 0; i < 90; i++) sphere.draw(0.016, { size: 80, state: 'listen', look, opts: TandemSphere.options({ orbStyle }) });
      const { width: n } = canvas, px = canvas.getContext('2d').getImageData(0, 0, n, n).data;
      let left = 0, right = 0;
      for (let i = 0; i < px.length; i += 4) { const x = (i / 4) % n, l = (px[i] + px[i + 1] + px[i + 2]) * px[i + 3]; if (x < n * 0.4) left += l; if (x > n * 0.6) right += l; }
      return right / left;
    };
    return { right: run('mond', [1, 0]), left: run('mond', [-1, 0]), aurora: run('aurora', [1, 0]) };
  });
  expect(sides.right).toBeGreaterThan(1.3);
  expect(sides.left).toBeLessThan(0.77);
  expect(sides.aurora).toBeGreaterThan(0);
  expect(errs).toEqual([]);
});
