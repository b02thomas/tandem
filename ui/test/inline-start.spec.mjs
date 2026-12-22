import { test, expect } from '@playwright/test';

for (const route of ['/', '/onboarding/']) {
  test('slow native startup uses just the animated logo on ' + route, async ({ page }) => {
    await page.addInitScript(() => {
      window.__TAURI__ = { core: { invoke: () => new Promise(() => {}) } };
    });
    await page.goto(route, { waitUntil: 'domcontentloaded' });
    const splash = page.getByRole('status', { name: 'Starting Tandem' });
    await expect(splash).toBeVisible();
    await expect(splash).toHaveText('');
    await expect(page.getByText('Connecting to the brain…')).toHaveCount(0);
    expect(await splash.evaluate(el => el.getAnimations({ subtree: true }).length)).toBeGreaterThan(1);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(() => splash.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
    await expect(splash.locator('img')).toBeVisible();
  });
}

test('one inline header owns the globe and chat actions', async ({ page }) => {
  await page.goto('/?page=chat');
  const head = page.locator('#page-h');
  await expect(head.locator('h1')).toHaveText('Tandem');
  await expect(head.locator('.spin')).toHaveCount(1);
  await expect(page.locator('#stage .chat-h')).toHaveCount(0);
  await expect(head.locator('.pic')).toHaveCount(0);
  await head.getByRole('button', { name: 'Zugriff' }).click();
  await expect(page.getByRole('dialog')).toContainText('Tandem');
  await page.keyboard.press('Escape');
  await expect(head.locator('[data-act="chat-thread-new"]')).toHaveCount(1);
  await expect(head.locator('[data-act="open-browser"]')).toHaveCount(1);
});
