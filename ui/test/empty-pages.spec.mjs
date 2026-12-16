// T18.3: every page rendered with an empty Store; no card may clip its heading (the heading sits inside the card with
// at least 12 px below it), and no page may throw.
import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

// Runs in the page: every visible #stage card whose own h3 starts above the card or ends less than 12 px above its
// bottom edge.
const CLIPPED = () => [...document.querySelectorAll('#stage .card')].flatMap((card) => {
  const c = card.getBoundingClientRect();
  if (!c.width || !c.height) return [];
  return [...card.querySelectorAll('h3')].filter((h) => h.closest('.card') === card).map((h) => {
    const r = h.getBoundingClientRect();
    return { text: h.textContent.trim().slice(0, 40), top: r.top - c.top, below: c.bottom - r.bottom };
  }).filter((h) => h.top < 0 || h.below < 12);
});

test('every page with an empty store keeps its card headings inside the card', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = watchErrors(page);
  await page.goto('/?page=home');
  await expect(page.locator('#stage')).not.toBeEmpty();
  const pages = await page.evaluate(async () => {
    const { apply, read, load } = await import('/brain.js');
    const { DATA } = await import('/adapters/fake-data.js');
    const entities = Object.keys(DATA);
    await load(entities);
    for (const entity of entities) for (const row of [...read(entity)]) await apply({ entity, op: 'delete', id: row.id });
    const { J } = await import('/core.js');
    return Object.keys(J.pages);
  });
  expect(pages.length).toBeGreaterThan(10);
  const clipped = [];
  for (const name of pages) {
    const shown = await page.evaluate(async (p) => { const { J } = await import('/core.js'); J.go(p); return J.S.page; }, name);
    expect(shown).toBe(name);
    await page.waitForTimeout(250);
    for (const f of await page.evaluate(CLIPPED)) clipped.push(`${name}: “${f.text}” (top ${f.top.toFixed(1)}, below ${f.below.toFixed(1)})`);
  }
  expect(clipped).toEqual([]);

  // Control: the card as it was before T18.1 (no padding, header without bottom padding, nothing below) is caught.
  await page.evaluate(() => document.querySelector('#stage').insertAdjacentHTML('afterbegin',
    '<div class="card" id="clip-control" style="padding:0"><div class="card-h" style="padding:14px 14px 0"><h3>Your automations</h3></div></div>'));
  expect((await page.evaluate(CLIPPED)).map((f) => f.text)).toContain('Your automations');
  expect(errors).toEqual([]);
});
