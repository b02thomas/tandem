import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

test('Mission Control uses empty Store states without sample totals', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=home');
  await expect(page.locator('#stage')).not.toBeEmpty();
  await page.evaluate(async () => {
    const { apply, read } = await import('/brain.js');
    const entities = ['event', 'health', 'health_daily', 'workout', 'fitness_goals', 'fitness_profile', 'meal_item', 'invoice', 'subscription', 'thread', 'card', 'run', 'automation_suggestion', 'recent_file', 'task'];
    for (const entity of entities) for (const row of [...read(entity)]) await apply({ entity, op: 'delete', id: row.id });
    const { J } = await import('/core.js');
    J.go('home');
  });
  await expect(page.getByText(/Noch keine Schlaf- und Erholungsdaten|No sleep or recovery data yet/)).toBeVisible();
  await expect(page.getByText(/Für diese Woche ist noch kein Training geplant|No workouts planned for this week yet/)).toBeVisible();
  await expect(page.getByText('No invoice or subscription records stored.')).toBeVisible();
  await expect(page.getByText('Your Tandem workspace is ready.')).toBeVisible();
  await expect(page.locator('[data-dlg="event"]')).toBeVisible();
  await expect(page.locator('[data-dlg="workout"]')).toBeVisible();
  await expect(page.locator('[data-dlg="meal"]')).toBeVisible();
  await expect(page.getByText(/84%|392,49|Guten Abend, Alex|Lower Strength/)).toHaveCount(0);
  expect(errors).toEqual([]);
});
