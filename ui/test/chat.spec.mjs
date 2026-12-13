import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

test('chat streams an adapter reply and routes an @mention to a lane', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=chat');
  await expect(page.locator('#page-h')).toContainText('Main agent');
  const input = page.locator('#ask-in');
  await input.fill('What is happening today?');
  await input.press('Enter');
  await expect(page.locator('.msg.live')).toContainText('Heute noch', { timeout: 5000 });
  await expect(page.locator('.msg.live')).toHaveCount(0, { timeout: 3000 });
  await expect(page.locator('#msgs')).toContainText('Heute noch: 19:00 Vorstandssitzung');

  await input.fill('@Fitness Coach plan my long run on Saturday');
  await input.press('Enter');
  const handoff = page.locator('#msgs .subcard').filter({ hasText: 'Fitness Coach' });
  await expect(handoff).toBeVisible({ timeout: 5000 });
  await expect(handoff.locator('.pill')).toContainText('Done', { timeout: 10000 });
  expect(errors).toEqual([]);
});
