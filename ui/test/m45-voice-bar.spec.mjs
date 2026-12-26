import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

// M45 · the ask bar during a voice call: it says "listening" only once the brain does (the mic delivers sound); until
// then it says it's connecting, or that the mic is silent, in the app's language.
async function boot(page, lang) {
  await page.route('**/adapters/fake.js', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: (await res.text()).replace('const emit = ', 'const emit = globalThis.__emit = ') });
  });
  await page.goto('/?page=home');
  await page.waitForFunction(() => window.__emit && document.querySelector('#ask-in')?.placeholder);
  await page.evaluate(async (l) => { const { J } = await import('/core.js'); await J.set({ 'ui.lang': l }); J.go('home'); }, lang);
}
const voice = (page, data) => page.evaluate((d) => window.__emit('voice.state', d), data);

for (const [lang, connecting, silent, listening] of [
  ['de', 'Verbinde…', 'Dein Mikrofon liefert keinen Ton. Ist es stumm geschaltet?', 'Hört zu…'],
  ['en', 'Connecting…', "Your microphone isn't sending any sound. Is it muted?", 'Listening…'],
]) test(`a call says it is connecting, then that it hears nothing, before it listens (${lang})`, async ({ page }) => {
  const errs = watchErrors(page);
  await boot(page, lang);
  const field = page.locator('#ask-in'), label = page.locator('#ask-status');
  await voice(page, { state: 'connecting' });
  await expect(field).toHaveAttribute('placeholder', connecting);
  await expect(label).toHaveText(connecting);
  await expect(page.locator('#ask-stop')).toBeVisible(); // its stop button is there from the start
  await expect(page.locator('#orb')).not.toHaveClass(/\blistening\b/);
  await page.evaluate(async () => (await import('/core.js')).J.refresh()); // a page update during the call keeps it
  await expect(field).toHaveAttribute('placeholder', connecting);
  await voice(page, { state: 'connecting', step: 'silent' });
  await expect(field).toHaveAttribute('placeholder', silent);
  await expect(label).toHaveText(silent);
  await voice(page, { state: 'listening' });
  await expect(page.locator('#orb')).toHaveClass(/\blistening\b/);
  await expect(label).toHaveText(listening);
  await voice(page, { state: 'idle' });
  await expect(page.locator('#ask-stop')).toBeHidden();
  await expect(field).not.toHaveAttribute('placeholder', listening);
  expect(errs).toEqual([]);
});
