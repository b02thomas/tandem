import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

// M46 · Soft moonlight: the sphere alone shows the voice. No rings, glows, bars or extra pill around it, the real voice
// level instead of a made-up rhythm, and states that ease into each other.
const STATES = ['listening', 'thinking', 'executing', 'speaking', 'error'];
const TEXTS = {
  de: { listening: 'Hört zu…', thinking: 'Denkt nach…', executing: 'Führt aus…', speaking: 'Spricht…', error: 'Verbindung unterbrochen. Zum Neuverbinden auf die Kugel klicken.' },
  en: { listening: 'Listening…', thinking: 'Thinking…', executing: 'Working…', speaking: 'Speaking…', error: 'Connection lost. Click the sphere to reconnect.' },
};
async function boot(page, { lang = 'de', theme = 'dark' } = {}) {
  await page.route('**/adapters/fake.js', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: (await res.text()).replace('const emit = ', 'const emit = globalThis.__emit = ') });
  });
  await page.goto(`/?page=home&theme=${theme}`);
  await page.waitForFunction(() => window.__emit && document.querySelector('#orb canvas.globe'));
  await page.evaluate(async (l) => { const { J } = await import('/core.js'); await J.set({ 'ui.lang': l }); J.go('home'); }, lang);
}
const voice = (page, state) => page.evaluate((s) => window.__emit('voice.state', { state: s }), state);

for (const theme of ['dark', 'light']) test(`nothing is drawn around the sphere in any voice state (${theme})`, async ({ page }) => {
  const errs = watchErrors(page);
  await boot(page, { theme });
  await expect(page.locator('#ask .wave, #voice-dock, .voice-bars')).toHaveCount(0);
  for (const state of STATES) {
    await voice(page, state);
    await page.waitForTimeout(320);
    const seen = await page.evaluate(() => {
      const orb = document.querySelector('#orb'), after = getComputedStyle(orb, '::after');
      const colours = [getComputedStyle(document.querySelector('#ask')).boxShadow, after.content === 'none' ? '' : after.boxShadow + after.backgroundImage].join(' ').match(/rgba?\([^)]*\)/g) ?? [];
      return {
        tinted: colours.filter((c) => { const [r, g, b, a = 1] = c.match(/[\d.]+/g).map(Number); return a > 0 && Math.max(r, g, b) - Math.min(r, g, b) > 12; }),
        moving: document.querySelector('#orb canvas.globe').getAnimations().length + orb.getAnimations({ subtree: true }).length,
        rings: orb.querySelectorAll('.m-ring').length,
      };
    });
    expect(seen, state).toEqual({ tinted: [], moving: 0, rings: 0 });
  }
  expect(errs).toEqual([]);
});

for (const lang of ['de', 'en']) test(`one short status and a stop button (${lang})`, async ({ page }) => {
  const errs = watchErrors(page);
  await boot(page, { lang });
  const field = page.locator('#ask-in'), stop = page.locator('#ask-stop'), send = page.locator('#ask button[type="submit"]');
  await expect(stop).toBeHidden();
  for (const state of STATES) {
    await voice(page, state);
    await expect(field).toHaveAttribute('placeholder', TEXTS[lang][state]);
    await expect(page.locator('#ask-status')).toHaveText(TEXTS[lang][state]);
    await expect(stop).toBeVisible();
    await expect(send).toBeHidden();
  }
  await voice(page, 'listening');
  await page.evaluate(async () => (await import('/core.js')).J.refresh()); // a page update during the call keeps it
  await expect(field).toHaveAttribute('placeholder', TEXTS[lang].listening);
  await field.fill('Hallo'); // typing still works during a call
  await expect(send).toBeVisible();
  await field.fill('');
  await expect(stop).toHaveAttribute('aria-label', lang === 'de' ? 'Stoppen' : 'Stop');
  await stop.click();
  await expect(stop).toBeHidden();
  await expect(send).toBeVisible();
  await expect(page.locator('#ask-status')).toHaveText('');
  expect(errs).toEqual([]);
});

test('the ask bar sphere moves with the real voice, yours and Tandem’s', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const draw = TandemSphere.Sphere.prototype.draw;
    TandemSphere.Sphere.prototype.draw = function (dt, o) { if (this.canvas.closest('#orb')) window.__levels.push(o.level); return draw.call(this, dt, o); };
  });
  // Tells the page these levels and reads what the next frame draws with.
  const after = (...levels) => page.evaluate((all) => new Promise((done) => {
    window.__levels = []; all.forEach((l) => window.__voiceLevel(l));
    const look = () => (window.__levels.length ? done(window.__levels.at(-1)) : requestAnimationFrame(look));
    requestAnimationFrame(look);
  }), levels);
  await voice(page, 'listening');
  expect(await after({ from: 'mic', v: 0.8 }, { from: 'voice', v: 0.4 })).toBe(0.8); // Tandem's own voice isn't you
  await voice(page, 'speaking');
  expect(await after({ from: 'mic', v: 0.8 }, { from: 'voice', v: 0.6 })).toBe(0.6);
  await page.waitForTimeout(500); // nothing came for a while: no stale level
  expect(await after()).toBe(null);
});

test('soft moonlight: warm and muted on dark, fine points, and states that ease', async ({ page }) => {
  await page.goto('/desktop.html?only=sidekick&unit=400');
  const seen = await page.evaluate(() => {
    const canvas = document.createElement('canvas'), sphere = new TandemSphere.Sphere(canvas);
    // The points of a sphere, counted as the pixels brighter than all around them.
    const points = (density) => {
      const one = document.createElement('canvas'); new TandemSphere.Sphere(one).draw(1 / 60, { size: 300, state: 'idle', theme: 'dark', opts: { ...TandemSphere.options(), density } });
      const n = one.width, px = one.getContext('2d').getImageData(0, 0, n, n).data, at = (x, y) => px[(y * n + x) * 4 + 3];
      let count = 0;
      for (let y = 1; y < n - 1; y++) for (let x = 1; x < n - 1; x++) {
        const v = at(x, y);
        if (v > 12 && [[-1, -1], [0, -1], [1, -1], [-1, 0]].every(([i, j]) => v > at(x + i, y + j)) && [[1, 0], [-1, 1], [0, 1], [1, 1]].every(([i, j]) => v >= at(x + i, y + j))) count++;
      }
      return count;
    };
    const mean = () => {
      const px = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data, sum = [0, 0, 0]; let w = 0;
      for (let i = 0; i < px.length; i += 4) { w += px[i + 3]; for (let c = 0; c < 3; c++) sum[c] += px[i + c] * px[i + 3]; }
      return sum.map((v) => v / w);
    };
    const run = (state, seconds) => { for (let i = 0; i < seconds * 60; i++) sphere.draw(1 / 60, { size: 96, state, theme: 'dark', level: 0 }); return mean(); };
    const rest = run('idle', 2), first = run('alert', 1 / 60), blended = run('alert', 0.4), end = run('alert', 2);
    return { rest, first, blended, end, points: points(1), coarse: points(1 / 3.6) };
  });
  const [r, g, b] = seen.rest;
  expect(r).toBeGreaterThan(g); expect(g).toBeGreaterThan(b); // amber, not blue
  expect((r - b) / r).toBeLessThan(0.5); // and not a bright yellow
  expect(seen.points / seen.coarse).toBeGreaterThan(1.5); // finer than the 560 points it had
  const red = (c) => c[0] - c[1], share = (c) => (red(c) - red(seen.rest)) / (red(seen.end) - red(seen.rest));
  expect(share(seen.first)).toBeLessThan(0.35); // no jump
  expect(share(seen.blended)).toBeGreaterThan(0.85); // there after about 0.4 s
});

test('a listening sphere without any sound stays quiet', async ({ page }) => {
  await page.goto('/desktop.html?only=sidekick&unit=400');
  const levels = await page.evaluate(() => Array.from({ length: 200 }, (_, i) => TandemSphere.voiceLevel('listen', i * 0.05)));
  expect(Math.max(...levels) - Math.min(...levels)).toBe(0);
});

for (const [lang, words] of [['de', { listening: 'Hört zu', thinking: 'Denkt nach', talk: 'Spricht' }], ['en', { listening: 'Listening', thinking: 'Thinking', talk: 'Speaking' }]]) {
  test(`the notch is the sphere and one short status, and the window hears Tandem's voice (${lang})`, async ({ page }) => {
    const errs = watchErrors(page);
    await page.addInitScript(() => { window.__invokes = []; window.__TAURI__ = { core: { invoke: async (cmd, args) => { window.__invokes.push([cmd, args]); return true; } } }; });
    await page.goto('/desktop.html?only=sidekick&unit=340');
    await expect.poll(() => page.evaluate(() => !!window.Jarvis?.tiles?.[0]?.creature.agent && !!window.Jarvis.companion)).toBe(true);
    await page.evaluate((l) => Jarvis.setSphere({ 'ui.lang': l }), lang);
    const host = (...ms) => page.evaluate((list) => { for (const m of list) window.__jarvisHost(m); }, ms);
    const label = page.locator('.nc-label');
    await host({ kind: 'notch', on: true, style: 'drop' }, { kind: 'live', state: 'listening' });
    await expect(label).toHaveText(words.listening);
    await expect(page.locator('.nc canvas')).toHaveCount(1);
    await expect(page.locator('.nc-skin > *')).toHaveCount(0);
    await host({ kind: 'live', state: 'thinking' });
    await expect(label).toHaveText(words.thinking);
    // One second of a tone, as the brain sends speech.
    await page.evaluate(() => {
      const n = 24000, bytes = new Uint8Array(new Int16Array(n).map((_, i) => 9000 * Math.sin(i / 12)).buffer);
      let raw = ''; for (const b of bytes) raw += String.fromCharCode(b);
      window.__jarvisHost({ kind: 'speech', id: 's1', pcm: btoa(raw), rate: 24000 });
    });
    await expect(label).toHaveText(words.talk);
    const told = () => page.evaluate(() => window.__invokes.filter(([c]) => c === 'voice_level').map(([, a]) => a.v));
    await expect.poll(async () => Math.max(0, ...(await told()))).toBeGreaterThan(0.3);
    await expect.poll(async () => (await told()).at(-1)).toBe(0); // the end is told too
    const n = (await told()).length;
    await page.waitForTimeout(300);
    expect((await told()).length).toBe(n); // and then it's quiet
    expect(errs).toEqual([]);
  });
}

test('the stop button asks the app to stop, it never switches voice mode on', async ({ page }) => {
  await boot(page);
  const stop = page.locator('#ask-stop');
  await page.evaluate(() => { window.__sent = []; globalThis.__TAURI__ = { core: { invoke: (cmd, a) => { window.__sent.push(a.msg); return Promise.resolve(); } } }; });
  for (const state of ['thinking', 'listening', 'error']) { await voice(page, state); await stop.click(); await expect(stop).toBeHidden(); }
  expect(await page.evaluate(() => window.__sent.filter((m) => m.type !== 'workspace_focus'))).toEqual([{ type: 'voice_stop', listening: false }, { type: 'voice_stop', listening: true }]);
});
