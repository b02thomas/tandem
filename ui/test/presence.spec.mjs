import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

// One sphere on the desktop: voice, computer use and the notch show the same smooth sphere, and one of them at a time.

async function boot(page, { theme = 'dark' } = {}) {
  await page.addInitScript(() => { window.__TAURI__ = { core: { invoke: async () => true } }; });
  await page.goto('/desktop.html?only=sidekick&unit=340');
  await expect.poll(() => page.evaluate(() => !!window.Jarvis?.tiles?.[0]?.creature.agent && !!window.Jarvis.companion)).toBe(true);
  // What every sphere on the page last drew, by where it shows.
  await page.evaluate((th) => {
    const draw = TandemSphere.Sphere.prototype.draw;
    window.__drawn = {};
    TandemSphere.Sphere.prototype.draw = function (dt, o) {
      const at = this.canvas.className || 'body';
      window.__drawn[at] = { state: o.state, level: o.level, n: (window.__drawn[at]?.n ?? 0) + 1 };
      return draw.call(this, dt, o);
    };
    Jarvis.setSphere({ theme: th });
    window.__voice = { on: false, level: 0.7 };
    Jarvis.voiceOut.playing = () => window.__voice.on;
    Jarvis.voiceOut.level = () => window.__voice.level;
    Jarvis.voiceOut.samples = () => null;
  }, theme);
}
const host = (page, ...ms) => page.evaluate((list) => { for (const m of list) window.__jarvisHost(m); }, ms);
const agent = (page, e) => host(page, { kind: 'agent', e });
const body = (page) => page.evaluate(() => { const c = Jarvis.tiles[0].creature; return { shown: !c.hidden, state: c.state, x: c.mover.x, y: c.mover.y }; });
const drawn = (page, at) => page.evaluate((k) => window.__drawn[k] ?? null, at);
const companion = (page) => page.locator('#tandem-companion-root');

for (const theme of ['dark', 'light']) {
  test(`a live call is one sphere that listens, thinks and talks with the real voice (${theme})`, async ({ page }) => {
    const errs = watchErrors(page);
    await boot(page, { theme });
    await host(page, { kind: 'live', state: 'listening' });
    await expect.poll(async () => (await body(page)).state).toBe('listen');
    expect((await body(page)).shown).toBe(true);
    await host(page, { kind: 'live', state: 'thinking' });
    await expect.poll(async () => (await body(page)).state).toBe('think');
    await page.evaluate(() => { window.__voice.on = true; Jarvis.tiles[0].creature.agent.say('Guten Morgen, dein Tag ist ruhig.'); });
    await expect.poll(async () => (await body(page)).state).toBe('talk');
    await expect.poll(async () => (await drawn(page, 'body')).level).toBe(0.7);
    // It really is on the stage canvas.
    const lit = await page.evaluate(() => { const c = document.getElementById('stage'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++; return n; });
    expect(lit).toBeGreaterThan(1000);
    expect(errs).toEqual([]);
  });
}

test('opening an app shows the sphere where it was, and it stays until the turn is over', async ({ page }) => {
  const errs = watchErrors(page);
  await boot(page);
  await host(page, { kind: 'live', state: 'listening' });
  await expect.poll(async () => (await body(page)).state).toBe('listen');
  await page.waitForTimeout(500);
  const from = await body(page);
  await agent(page, { type: 'start' });
  // Read in the same moment: it leaves from where the listening sphere stood, it doesn't jump.
  const at = await page.evaluate(() => {
    window.__jarvisHost({ kind: 'hands', open: 'Microsoft Outlook' });
    const r = document.querySelector('.tc-orb').getBoundingClientRect();
    return [r.x + 15, r.y + 15];
  });
  expect(Math.hypot(at[0] - from.x, at[1] - from.y)).toBeLessThan(4);
  await expect(companion(page)).toHaveClass(/\bon\b/);
  await expect(page.locator('.tc-ti')).toHaveText('Öffne Microsoft Outlook');
  expect((await body(page)).shown).toBe(false);

  // Steps in the app, with the helper letting go in between: still the same sphere, still at work.
  await host(page, { kind: 'hands', on: true }, { kind: 'hands', step: { bounds: [400, 300, 90, 28], action: 'click_text', label: 'Neue E-Mail', step: 1, total: 2 } }, { kind: 'hands', on: false });
  await page.waitForTimeout(1700);
  await expect(companion(page)).toHaveClass(/\bon\b/);
  await expect.poll(async () => (await drawn(page, 'tc-orb')).state).toBe('execute');
  // Talking meanwhile moves it with the voice.
  await page.evaluate(() => { window.__voice.on = true; });
  await expect.poll(async () => await drawn(page, 'tc-orb')).toMatchObject({ state: 'talk', level: 0.7 });
  await page.evaluate(() => { window.__voice.on = false; });

  await agent(page, { type: 'done' });
  await host(page, { kind: 'live', state: 'listening' });
  await expect(page.locator('.tc-ti')).toHaveText('Fertig.');
  await expect.poll(async () => (await drawn(page, 'tc-orb')).state).toBe('done');
  // Then the call's sphere is back, listening.
  await expect(companion(page)).not.toHaveClass(/\bon\b/, { timeout: 2500 });
  await expect.poll(async () => await body(page)).toMatchObject({ shown: true, state: 'listen' });
  expect(errs).toEqual([]);
});

test('a question during computer use is shown, not hidden behind the working sphere', async ({ page }) => {
  await boot(page);
  await agent(page, { type: 'start' });
  await host(page, { kind: 'hands', open: 'Notes' });
  await expect(companion(page)).toHaveClass(/\bon\b/);
  await host(page, { kind: 'ask', id: 'q1', prompt: 'Allow this?', choices: ['Allow', 'Decline'] });
  await expect(companion(page)).not.toHaveClass(/\bon\b/);
  await expect.poll(async () => await body(page)).toMatchObject({ shown: true, state: 'ask' });
});

test('the notch capsule carries the same sphere', async ({ page }) => {
  const errs = watchErrors(page);
  await boot(page);
  await host(page, { kind: 'summon', show: true }, { kind: 'notch', on: true, style: 'drop' }, { kind: 'live', state: 'listening' });
  await expect.poll(async () => (await drawn(page, 'nc-globe'))?.state).toBe('listen');
  expect((await body(page)).shown).toBe(false); // one sphere, not a second one on the desktop
  await host(page, { kind: 'live', state: 'thinking' });
  await expect.poll(async () => (await drawn(page, 'nc-globe'))?.state).toBe('think');
  await page.evaluate(() => { window.__voice.on = true; });
  await expect.poll(async () => await drawn(page, 'nc-globe')).toMatchObject({ state: 'talk', level: 0.7 });
  expect(await page.locator('.nc-globe').evaluate((c) => [c.offsetWidth, c.offsetHeight])).toEqual([30, 30]);
  expect(errs).toEqual([]);
});

test('sizes, colours and a resting sphere', async ({ page }) => {
  const errs = watchErrors(page);
  await boot(page);
  await host(page, { kind: 'summon', show: true });
  const look = () => page.evaluate(() => ({ form: Jarvis.tiles[0].creature.form, r: Jarvis.tiles[0].creature.mover.radius, palette: Jarvis.sphere.palette, accent: document.documentElement.style.getPropertyValue('--tandem-orb') }));
  const seen = [];
  for (const [size, orbTheme] of [['Default', 'amber'], ['Small', 'blue'], ['Cursor', 'emerald']]) {
    await page.evaluate(([s, t]) => { Jarvis.setSphere({ orbTheme: t }); Jarvis.setOrbSize(s); }, [size, orbTheme]);
    seen.push(await look());
  }
  expect(seen.map((s) => [s.form, s.palette, s.accent])).toEqual([['default', 'amber', '#F59E0B'], ['small', 'blue', '#3B82F6'], ['cursor', 'emerald', '#10B981']]);
  expect(seen[0].r).toBeGreaterThan(seen[1].r); expect(seen[1].r).toBeGreaterThan(seen[2].r);
  expect(errs).toEqual([]);
});
