// The Chat & agents tab shows four chat style cards with live previews, laid out in one 2x2 grid.
// Regression: the preview renders msgHtml(), whose folded-steps toggle is a <button>. The card used to be a
// <button> too, so the parser closed the card at the nested button and hoisted the next cards out of the grid.
import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

test('settings: chat style cards stay in their grid and select by click and keyboard', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=settings');
  await page.click('[data-act="set-tab"][data-v="chat"]');

  const cards = page.locator('.grid.g2 .style-card');
  await expect(cards).toHaveCount(4);
  const boxes = await cards.evaluateAll((els) => els.map((el) => ({ parent: el.parentElement.className, x: el.getBoundingClientRect().x, y: el.getBoundingClientRect().y })));
  expect(boxes.every((b) => b.parent.includes('g2'))).toBe(true);
  expect(boxes[1].x).toBeGreaterThan(boxes[0].x);
  expect(boxes[2].y).toBeGreaterThan(boxes[0].y);
  expect(boxes[3].y).toBe(boxes[2].y);
  // Nothing from the previews leaks outside the grid.
  await expect(page.locator('.stage > .style-card, .stage > .chatprev')).toHaveCount(0);

  await cards.nth(1).click();
  await expect(cards.nth(1)).toHaveAttribute('aria-checked', 'true');
  await expect(cards.nth(0)).toHaveAttribute('aria-checked', 'false');

  await cards.nth(2).focus();
  await page.keyboard.press('Enter');
  await expect(cards.nth(2)).toHaveAttribute('aria-checked', 'true');

  expect(errs).toEqual([]);
});
