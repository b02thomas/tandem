import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

// T20.7: Health & Sleep and Fitness read health_daily and the dated workouts, not numbers written into the page.
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

test('Health shows the stored night and lets the better source win', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=health');
  const kpis = page.locator(`[data-kpis="${today()}"]`);
  await expect(kpis).toContainText('7h 42m'); // 462 min from the fake import row of today
  await expect(kpis).toContainText('Not reported yet'); // the file import has no readiness, so none is shown
  await expect(page.locator('body')).toContainText('File import');
  // A Garmin row for the same date outranks the import (CONTRACTS §19 priority) and fills readiness.
  await page.evaluate(async (date) => {
    const { apply } = await import('/brain.js');
    await apply({ entity: 'health_daily', op: 'insert', data: { id: `garmin:${date}`, date, source: 'garmin', sleep_min: 401, readiness: 58, hrv_ms: 47, synced_at: `${date}T06:31:00+01:00` } });
    const { J } = await import('/core.js');
    J.refresh();
  }, today());
  await expect(kpis).toContainText('6h 41m');
  await expect(kpis).toContainText('58%');
  await expect(kpis).toContainText('Moderate, keep it easy');
  await expect(kpis).toContainText('51 bpm'); // resting HR not reported by Garmin here: the import fills it
  await expect(page.locator('body')).toContainText('Garmin Connect · synced 06:31');
  expect(errs).toEqual([]);
});

test('Health without any day or weight shows the start (M21: three ways in)', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=health');
  await expect(page.locator(`[data-kpis="${today()}"]`)).toBeVisible(); // the data is loaded before it is deleted
  await page.evaluate(async () => {
    const { apply, read } = await import('/brain.js');
    for (const entity of ['health_daily', 'health']) for (const row of [...read(entity)]) await apply({ entity, op: 'delete', id: row.id });
    const { J } = await import('/core.js');
    J.go('health');
  });
  await expect(page.locator('[data-start="health"]')).toContainText('Connect a watch');
  await expect(page.locator('[data-empty="health-daily"]')).toHaveCount(0);
  expect(errs).toEqual([]);
});

test('Fitness shows the real week and marks synced workouts', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=fitness');
  const label = await page.evaluate(() => {
    const now = new Date(), monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
    const thu = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 3), jan4 = new Date(thu.getFullYear(), 0, 4);
    return `Week ${1 + Math.round(((thu - jan4) / 86400000 - 3 + ((jan4.getDay() + 6) % 7)) / 7)}`;
  });
  await expect(page.locator('#stage')).toContainText(label);
  await expect(page.locator('.day[data-w="w2"][data-source="strava"] .tile')).toBeVisible();
  // A workout dated in another week is not part of this week.
  await page.evaluate(async () => {
    const { apply } = await import('/brain.js');
    await apply({ entity: 'workout', op: 'insert', data: { id: 'strava:old', day: 0, date: '2020-01-06', sport: 'run', title: 'Old run', dur: 30, km: 5, done: true, source: 'strava', external_id: 'old' } });
    const { J } = await import('/core.js');
    J.refresh();
  });
  await expect(page.locator('.day[data-w="strava:old"]')).toHaveCount(0);
  expect(errs).toEqual([]);
});
