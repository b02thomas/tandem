import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

const open = async (page, lang = 'de') => {
  await page.goto('/?page=home');
  await expect(page.locator('.fw li')).toHaveCount(7);
  await page.evaluate(async (l) => { const { J } = await import('/core.js'); await J.set({ 'ui.lang': l }); J.go('home'); }, lang);
};

test('Readiness compares last night with the days before and follows the recovery value', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  const card = page.locator('.hc', { hasText: 'Readiness' });
  await expect(card).toContainText('7:42');
  await expect(card).toContainText('31 min mehr');
  await expect(card).toContainText('bisher heute');
  for (const [value, text] of [[72, 'Gut erholt'], [50, 'Mittel erholt'], [20, 'Wenig erholt']]) {
    await page.evaluate(async (readiness) => {
      const { apply } = await import('/brain.js'); const { J } = await import('/core.js');
      await apply({ entity: 'health_daily', op: 'update', id: J.daily.last.id, data: { readiness } }); J.go('home');
    }, value);
    await expect(card).toContainText(text);
    await expect(card.locator('.hc-ring')).toContainText(String(value));
  }
  expect(errors).toEqual([]);
});

test('Fitness marks today, finished days and the end of the plan; both cards fit at every width', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await expect(page.locator('.fw .now')).toHaveCount(1);
  for (const width of [1512, 1100, 900, 390]) {
    await page.setViewportSize({ width, height: 920 });
    const over = await page.locator('.hc').evaluateAll((cards) => cards.filter((c) => c.scrollWidth > c.clientWidth + 1).length);
    expect(over, `cards wider than their box at ${width}`).toBe(0);
  }
  await page.evaluate(async () => {
    const { apply } = await import('/brain.js'); const { J } = await import('/core.js');
    for (const w of [...J.fit.workouts]) await apply({ entity: 'workout', op: 'update', id: w.id, data: { done: true } });
    J.go('home');
  });
  await expect(page.locator('.fw-next')).toContainText(/Wochenziel geschafft|nichts mehr geplant/);
  expect(errors).toEqual([]);
});
