// M21 (CONTRACTS §20): Fitness, Health and Finance open with a guided start on a fresh workspace (fake adapter).
import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

// A fresh workspace: the fake starts without user data (`?fresh=1`) and with a new install's settings.
async function fresh(page, name) {
  await page.goto('/?page=home&fresh=1');
  await expect(page.locator('#stage')).not.toBeEmpty();
  await page.evaluate(async (p) => {
    await (await import('/brain.js')).setSettings({ sources: [], finTaxSeen: false, sleepGoalH: 7.5, bedtime: '23:15' });
    (await import('/core.js')).J.go(p);
  }, name);
}
const shot = (page, name) => page.locator('#stage').screenshot({ path: `../docs/phase-3/shots/${name}.png` });

test('fitness setup: six steps, Back keeps the answers, Later finishes, the plan card plans the week', async ({ page }) => {
  test.setTimeout(60_000);
  const errs = watchErrors(page);
  await fresh(page, 'fitness');
  const setup = page.locator('[data-setup="fitness"]');
  await expect(setup).toContainText('Step 1 of 6');
  await shot(page, 'fresh-fitness-setup');
  await expect(setup.locator('[data-act="su-next"]')).toBeDisabled(); // the goal is required
  await setup.locator('[data-act="su-goal"][data-v="build"]').click();
  await setup.locator('[data-act="su-next"]').click();
  await setup.locator('[data-act="su-sport"][data-v="strength"]').click();
  await setup.locator('[data-act="su-sport"][data-v="run"]').click();
  await setup.locator('[data-act="su-next"]').last().click();
  for (const d of ['0', '2', '4']) await setup.locator(`[data-act="su-day"][data-v="${d}"]`).click();
  await setup.locator('[data-act="su-min"][data-v="60"]').click();
  await setup.locator('[data-act="su-next"]').click();
  await setup.locator('[data-act="su-back"]').click(); // back to the days: still chosen
  await expect(setup.locator('[data-act="su-day"][aria-pressed="true"]')).toHaveCount(3);
  await expect(setup.locator('[data-act="su-min"][data-v="60"]')).toHaveClass(/on/);
  await setup.locator('[data-act="su-next"]').click();
  await setup.locator('[data-act="su-level"][data-v="intermediate"]').click();
  await setup.locator('[data-act="su-next"]').last().click();
  await setup.locator('[data-f="age"]').fill('30');
  await setup.locator('[data-f="h"]').fill('180');
  await expect(setup.locator('[data-act="su-next"]')).toBeDisabled();
  await setup.locator('[data-f="weight"]').fill('80');
  await expect(setup.locator('[data-act="su-next"]')).toBeEnabled();
  await setup.locator('[data-act="su-next"]').click();
  await expect(setup).toContainText('Step 6 of 6');
  await setup.locator('[data-act="wear-connect"][data-a="garmin"]').click(); // the M20 flow opens from here …
  await expect(page.locator('#dlg')).toContainText('Garmin');
  await page.click('[data-act="dlg-x"]');
  await expect(setup).toContainText('Step 6 of 6'); // … and the setup is still there after it
  await setup.locator('[data-act="su-finish"]').click(); // "Later": no watch
  await expect(page.locator('[data-setup="fitness"]')).toHaveCount(0);
  await expect(page.locator('[data-plan-note]')).toContainText('Prepared for you');
  await page.click('[data-act="fit-tab"][data-v="plans"]');
  await expect(page.locator('#stage')).toContainText('Sessions per week3');
  await expect(page.locator('#stage')).toContainText(/Strength volume10[.,]000 kg/);
  await expect(page.locator('#stage')).toContainText('Active time3h 00m'); // 3 × 60 min
  await shot(page, 'fresh-fitness-goals');

  await page.evaluate(async () => { const { J } = await import('/core.js'); J.go('ready'); });
  const card = page.locator('.acard');
  await expect(card.locator('.pill')).toHaveText('Week plan');
  await expect(card.locator('[data-plan] select')).toHaveCount(3);
  await card.locator('[data-plan] select').first().selectOption('1'); // Mon → Tue
  await shot(page, 'fresh-workout-plan-card');
  await card.locator('[data-act="ac-send"]').click();
  await expect.poll(async () => page.evaluate(async () => (await import('/brain.js')).read('workout').map((w) => w.day).sort().join(',')), { timeout: 8000 }).toBe('1,2,4');
  await expect.poll(async () => page.evaluate(async () => (await import('/brain.js')).read('card').filter((c) => c.kind === 'shift' && c.status === 'open').length)).toBe(1);
  expect(await page.evaluate(async () => (await import('/brain.js')).read('event').length)).toBe(0); // no calendar entry yet
  expect(errs).toEqual([]);
});

test('health start: three ways in, the sleep targets drive the charts, a manual entry opens the full view', async ({ page }) => {
  const errs = watchErrors(page);
  await fresh(page, 'health');
  const start = page.locator('[data-start="health"]');
  await expect(start.locator('button')).toHaveCount(3);
  await expect(start).toContainText('Connect a watch');
  await expect(start).toContainText('Import a file');
  await expect(start).toContainText('Enter by hand');
  await shot(page, 'fresh-health-start');
  await page.fill('[data-in="h-sleep-goal"]', '8');
  await page.fill('[data-in="h-bedtime"]', '22:45');
  await page.evaluate(async () => {
    const { apply } = await import('/brain.js');
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    for (const n of [2, 1, 0]) await apply({ entity: 'health_daily', op: 'insert', data: { id: `manual:${day(n)}`, date: day(n), source: 'manual', sleep_min: 470, bed_at: `${day(n)}T22:50:00+01:00`, synced_at: `${day(n)}T07:00:00+01:00` } });
    const { J } = await import('/core.js'); J.refresh();
  });
  await expect(page.locator('#stage')).toContainText('target 22:45 ± 30 min');
  await expect(page.locator('#stage')).toContainText(/target 8[,.]0 h/);
  await expect(page.locator('[data-start="health"]')).toHaveCount(0);
  expect(errs).toEqual([]);
});

test('finance start: a checklist instead of zero KPIs, the first receipt ticks its step and shows the KPIs', async ({ page }) => {
  const errs = watchErrors(page);
  await fresh(page, 'finance');
  const list = page.locator('[data-start="finance"]');
  await expect(list.locator('[data-step]')).toHaveCount(5);
  await expect(page.locator('#stage')).not.toContainText('0,00');
  await expect(page.locator('.kpi')).toHaveCount(0);
  await shot(page, 'fresh-finance-start');
  await page.evaluate(async () => {
    const { apply } = await import('/brain.js');
    await apply({ entity: 'invoice', op: 'insert', data: { vendor: 'Hetzner', src: 'manual', amt: 12.49, date: '09.12', cat: 'Software', tax: true, status: 'review' } });
    const { J } = await import('/core.js'); J.refresh();
  });
  await expect(list.locator('[data-step="done"]')).toHaveCount(1);
  await expect(list.locator('[data-step="done"]')).toContainText('Add your first receipt');
  await expect(page.locator('.kpi').first()).toBeVisible();
  expect(errs).toEqual([]);
});

test('fresh onboarding: the first station of a new workspace (M22 T22.1 screenshot)', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/onboarding/');
  await page.fill('#in-name', 'Acceptance');
  await expect(page.locator('#next')).toBeEnabled();
  await page.screenshot({ path: '../docs/phase-3/shots/fresh-onboarding.png' });
  expect(errs).toEqual([]);
});

test('exercise rows from a plan are shown as text, never as markup (M22 review)', async ({ page }) => {
  await page.goto('/?page=home');
  await expect(page.locator('#stage')).not.toBeEmpty();
  await page.evaluate(async () => {
    const { apply } = await import('/brain.js');
    await apply({ entity: 'workout', op: 'update', id: 'w1', data: { ex: [['Bench', '<img src=x onerror="window.__pwn=1">', 8, 60, '<b>9</b>', '<i>55</i>']] } });
    (await import('/core.js')).J.go('fitness');
  });
  await expect(page.locator('#stage table.tbl')).toContainText('<img src=x');
  expect(await page.locator('#stage table.tbl img, #stage table.tbl b:has-text("9"), #stage table.tbl i').count()).toBe(0);
  expect(await page.evaluate(() => window.__pwn)).toBeUndefined();
});
