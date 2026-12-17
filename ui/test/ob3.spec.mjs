import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

test('ported onboarding keeps its 10-step flow and preview interactions', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/onboarding/');
  await expect(page.locator('#next')).toBeDisabled();
  await page.fill('#in-name', 'Benedikt');
  await expect(page.locator('#np')).toHaveText('~/Tandem/Projekte');
  await page.click('#next');
  await page.click('[data-act="color"][data-v="blue"]');
  await page.click('[data-act="seg-size"][data-v="Small"]');
  await expect(page.locator('#orbwrap')).toHaveAttribute('data-size', 'Small');
  await page.click('#next');

  await page.click('[data-act="signin"][data-v="codex"]');
  await page.click('.m-browser .js-allow');
  await expect(page.locator('[data-act="ai"][data-v="codex"]')).toBeVisible();
  await page.click('[data-act="gkey-x"]');
  await page.click('[data-act="gkey"]');
  await page.fill('#in-gkey', 'AIzaSyTest1234567');
  await page.click('[data-act="gkey-save"]');
  await expect(page.locator('.blk.rows')).toContainText('Key saved');
  await page.click('#next');

  await page.click('[data-act="voice"][data-v="live"]');
  await page.click('[data-act="wake"]');
  await page.fill('#in-wake', 'Hallo Steve');
  await expect(page.locator('.rows')).toContainText('Hallo Steve');
  await page.click('#next');

  await page.click('[data-act="proj"][data-v="Verein"]');
  await page.fill('#in-proj', 'Steve');
  await page.press('#in-proj', 'Enter');
  await expect(page.locator('#tree')).toContainText('~/Tandem/');
  await expect(page.locator('#tree')).toContainText('Projekte/');
  await expect(page.locator('#tree')).toContainText('Steve/');
  await page.click('#next');
  await page.click('[data-act="app"][data-v="gmail"]');
  await page.click('#next');
  await page.click('[data-act="perm"][data-v="mic"]');
  await page.click('#next');
  for (let i = 0; i < 4; i++) {
    await page.click('[data-act="answer"]');
    await expect(page.locator('#next')).toBeEnabled();
  }
  await page.click('#next');
  await page.keyboard.down('Control');
  await page.keyboard.down('Alt');
  await expect(page.locator('#meter')).toBeVisible();
  await page.keyboard.up('Alt');
  await page.keyboard.up('Control');
  await page.click('#next');
  await expect(page.locator('#next')).toHaveText('Open Tandem');
  await page.click('[data-go="2"]');
  await expect(page.locator('.devbar')).toHaveCount(0);
  expect(errors).toEqual([]);
});
