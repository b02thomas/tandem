// Settings → Safety: the macOS permissions say what is really in effect, and one that an update switched off can be renewed.
import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

async function open(page, perms, lang = 'de') {
  await page.goto('/?page=home');
  await expect(page.locator('#stage')).not.toBeEmpty(); // booted: from here on nothing else changes the page
  await page.evaluate(([p, l]) => {
    window.__perms = p; window.__calls = []; window.__seen = true;
    window.__TAURI__ = { core: { invoke: async (cmd, args) => {
      window.__calls.push([cmd, args?.kind ?? args?.pane]);
      return cmd === 'perm_status' ? { ...window.__perms } : cmd === 'screen_check' ? { seen: window.__seen } : true;
    } } };
    return import('/core.js').then(({ J }) => { J.lang = () => l; });
  }, [perms, lang]);
}
const row = (page, kind) => page.locator(`[data-perm="${kind}"]`);
const calls = (page, cmd) => page.evaluate((c) => window.__calls.filter((x) => x[0] === c), cmd);

test('allowed, off and switched off by an update each say so', async ({ page }) => {
  const errs = watchErrors(page);
  await open(page, { mic: 'granted', accessibility: 'stale', screen: 'unknown' });
  await page.evaluate(() => window.__permissions('missing')); // what the shell calls when a click fails
  await expect(row(page, 'mic')).toContainText('Aktiv');
  await expect(row(page, 'mic').getByRole('button')).toHaveText('Öffnen');
  await expect(row(page, 'accessibility')).toContainText('Muss erneuert werden');
  await expect(row(page, 'screen').locator('.pill')).toHaveText('Aus');
  await expect(row(page, 'screen').getByRole('button')).toHaveText('Erlaubnis erneuern');
  await expect(page.locator('#stage')).not.toContainText('Ungeprüft');
  expect(errs).toEqual([]);
});

test('renewing notices the switch by itself and offers the restart screen recording needs', async ({ page }) => {
  await open(page, { mic: 'granted', accessibility: 'granted', screen: 'stale' }, 'en');
  await page.evaluate(() => window.__permissions('missing'));
  await row(page, 'screen').getByRole('button', { name: 'Renew permission' }).click();
  await expect(row(page, 'screen')).toContainText('Switch Tandem on in System Settings');
  expect(await calls(page, 'perm_renew')).toEqual([['perm_renew', 'screen']]);
  await page.evaluate(() => { window.__perms.screen = 'granted'; window.__seen = false; });
  await expect(row(page, 'screen').locator('.pill')).toHaveText('On');
  await page.getByRole('button', { name: 'Restart Tandem' }).click();
  expect(await calls(page, 'relaunch')).toHaveLength(1);
});

test('a call says once that a permission stopped working, and leads to it', async ({ page }) => {
  await open(page, { mic: 'granted', accessibility: 'stale', screen: 'granted' });
  await page.evaluate(() => { window.__permissions('check'); });
  const toast = page.locator('#toasts .toast', { hasText: 'Tandem darf gerade nicht alles bedienen' });
  await expect(toast).toHaveCount(1);
  await toast.getByRole('button', { name: 'Erneuern' }).click();
  await expect(row(page, 'accessibility')).toContainText('Muss erneuert werden');
  await page.evaluate(async () => { (await import('/core.js')).J.go('home'); window.__permissions('check'); });
  await page.waitForTimeout(300);
  await expect(toast).toHaveCount(1);
});

test('nothing is said while everything works, or where macOS switches do not exist', async ({ page }) => {
  await open(page, { mic: 'granted', accessibility: 'granted', screen: 'granted' });
  await page.evaluate(() => window.__permissions('check'));
  await page.waitForTimeout(300);
  await expect(page.locator('#toasts .toast')).toHaveCount(0);
  await page.evaluate(() => { window.__perms = { mic: 'granted' }; window.__permissions('missing'); });
  await expect(page.locator('[data-act="safety-backup"]')).toBeVisible();
  await expect(page.locator('[data-perms]')).toHaveCount(0);
});
