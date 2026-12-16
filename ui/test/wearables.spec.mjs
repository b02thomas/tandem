import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

// T20.6: Settings → Connected Apps → Health on the fake adapter (no real account; the fake Garmin always asks for a code).
test('Garmin direct connects with a second-factor code', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=apps');
  const health = page.locator('#health-sources');
  await expect(health).toContainText('Strava'); // the fake's connected source
  await health.locator('[data-act="wear-connect"][data-a="garmin"]').click();
  await page.fill('#dlg [data-k="email"]', 'runner@example.org');
  await page.fill('#dlg [data-k="password"]', 'pw-synthetic');
  await page.click('[data-act="dlg-ok"]');
  await expect(page.locator('#dlg')).toContainText('Garmin sent a code to runner@example.org');
  await expect(page.locator('#dlg [data-k="password"]')).toHaveCount(0);
  await page.fill('#dlg [data-k="code"]', '123456');
  await page.click('[data-act="dlg-ok"]');
  const garmin = health.locator('[data-wearable="garmin"]');
  await expect(garmin).toContainText('Garmin Connect');
  await expect(garmin).toContainText('Connected');
  await expect(garmin.locator('select[data-in="wear-int"] option')).toHaveText(['every 30 min', 'hourly', 'every 3 h']); // never below 30
  expect(errs).toEqual([]);
});

test('WHOOP without a Composio key shows the hint instead of a sign-in', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=apps');
  const health = page.locator('#health-sources');
  await expect(health.locator('[data-hint="composio"]')).toContainText('add your Composio key');
  await health.locator('[data-act="wear-connect"][data-a="whoop"]').click();
  await expect(page.locator('.toast').first()).toContainText('Composio key needed');
  await expect(health.locator('[data-wearable^="whoop:"]')).toHaveCount(0);
  // With a key, WHOOP connects and shows up as a source.
  await health.locator('[data-act="comp-key-edit"]').first().click();
  await page.fill('[data-in="comp-key"]', 'ak_synthetic_12345678');
  await page.click('[data-act="comp-key-save"]');
  await expect(health.locator('[data-hint="composio"]')).toHaveCount(0);
  await health.locator('[data-act="wear-connect"][data-a="whoop"]').click();
  await expect(health.locator('[data-wearable^="whoop:"]')).toContainText('WHOOP');
  expect(errs).toEqual([]);
});

test('changing the interval sends wearables.set and Sync now updates the time', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=apps');
  const strava = page.locator('[data-wearable="strava:ca_strava_demo"]');
  await expect(strava).toContainText('hourly');
  await strava.locator('select[data-in="wear-int"]').selectOption('15');
  await expect(page.locator('.toast').first()).toContainText('Sync interval saved');
  await expect(strava).toContainText('every 15 min');
  await strava.locator('[data-act="wear-sync"]').click();
  await expect(strava).toContainText(/Synced \d\d:\d\d/);
  expect(errs).toEqual([]);
});
