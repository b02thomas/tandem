// M18 Automations v2: empty state (T18.1/T18.2) and the grouped page with 60 automations (T18.6).
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { watchErrors } from './helpers.mjs';

const SHOTS = fileURLToPath(new URL('../../docs/phase-3/shots/', import.meta.url));

async function clear(page, entities) {
  await page.evaluate(async (list) => {
    const { apply, read } = await import('/brain.js');
    for (const entity of list) for (const row of [...read(entity)]) await apply({ entity, op: 'delete', id: row.id });
  }, entities);
}

test('empty automations: heading not clipped, button opens the dialog, run log explains itself', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=automations');
  await expect(page.locator('#stage')).not.toBeEmpty();
  await clear(page, ['automation', 'automation_suggestion', 'automation_run']);
  await page.evaluate(async () => { const { J } = await import('/core.js'); J.go('automations'); });
  const card = page.locator('.auto-empty');
  await expect(card).toBeVisible();
  const [c, h] = [await card.boundingBox(), await card.locator('h3').boundingBox()];
  expect(h.y).toBeGreaterThanOrEqual(c.y);
  expect(c.y + c.height - (h.y + h.height)).toBeGreaterThanOrEqual(12);
  await expect(page.getByText('No runs yet – every run appears here with its result and duration.')).toBeVisible();
  await expect(page.getByText(/Keine neuen Vorschläge\.|No new suggestions\./)).toBeVisible();
  await page.waitForTimeout(700); // let the cards finish fading in
  await page.screenshot({ path: SHOTS + 'automations-empty.png', fullPage: true });
  await card.locator('[data-dlg="automation"]').click();
  await expect(page.locator('#modal.open #dlg h2')).toHaveText('New automation');
  expect(errors).toEqual([]);
});

test('60 automations: tabs, folder filter, search, collapse; accept into folder Verein', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=automations');
  await expect(page.locator('#stage')).not.toBeEmpty();
  await clear(page, ['automation', 'automation_run']);
  await page.evaluate(async () => {
    const { apply } = await import('/brain.js');
    const cats = ['mail', 'fitness', 'health', 'finance', 'projects', 'system'];
    const dirs = ['verein', 'fin', null];
    for (let i = 0; i < 60; i += 1) {
      const n = String(i + 1).padStart(2, '0');
      await apply({ entity: 'automation', op: 'insert', data: { id: `t${n}`, n: `Auto ${n}`, tk: 'schedule', tl: 'Mon 08:00', act: 'Summarize', ap: 'Always ask', box: 'x', last: 'Never', on: i % 4 !== 0, category: cats[i % 6], project: dirs[i % 3], model: 'claude:sonnet-4.6' } });
    }
    const { J } = await import('/core.js');
    J.go('automations');
  });
  const rows = page.locator('#auto-list .auto');
  await expect(rows).toHaveCount(60);
  await expect(page.locator('.auto-bar .tabs button[data-c="mail"]')).toContainText('10');
  await expect(page.locator('.auto-gh')).toHaveCount(6);
  await expect(page.locator('.auto-gh[data-c="mail"]')).toContainText('running · 10 total');

  await page.locator('.auto-bar .tabs button[data-c="fitness"]').click();
  await expect(rows).toHaveCount(10);
  await expect(page.locator('.auto-gh')).toHaveCount(1);
  await page.locator('.auto-bar .tabs button[data-c="all"]').click();

  await page.locator('#auto-dir').selectOption('verein');
  await expect(rows).toHaveCount(20);
  await page.locator('#auto-dir').selectOption('');
  await expect(rows).toHaveCount(20);
  await page.locator('#auto-dir').selectOption('*');

  await page.locator('#auto-q').fill('Auto 07');
  await expect(rows).toHaveCount(1);
  await page.locator('#auto-q').fill('');
  await expect(rows).toHaveCount(60);

  await page.locator('.auto-gh[data-c="mail"]').click();
  await expect(page.locator('.auto-gh[data-c="mail"]')).toHaveAttribute('aria-expanded', 'false');
  await expect(rows).toHaveCount(50);
  await page.locator('.auto-gh[data-c="mail"]').click();
  await expect(rows).toHaveCount(60);

  await page.screenshot({ path: SHOTS + 'automations.png', fullPage: true });

  const sugg = page.locator('#sg-s2');
  await sugg.locator('select[data-sugg-dir]').selectOption('verein');
  await sugg.getByRole('button', { name: /Übernehmen|Accept/ }).click();
  const made = page.locator('#auto-list .auto', { hasText: 'Auto-file Hetzner invoices' });
  await expect(made).toHaveCount(1);
  await expect(made.locator('.pill[title="Folder"]')).toHaveText('Verein');
  await expect(page.locator('#sg-s2')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the dialog creates an automation with category, folder and model', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=automations');
  await expect(page.locator('#stage')).not.toBeEmpty();
  await page.locator('.pa [data-dlg="automation"]').click();
  await expect(page.locator('#modal.open')).toBeVisible();
  await page.locator('#dlg [data-k="name"]').fill('Board minutes digest');
  await page.locator('#dlg [data-k="category"]').selectOption('projects');
  await page.locator('#dlg [data-k="project"]').selectOption('verein');
  await expect(page.locator('#dlg [data-ss-list="model"] .ss-opt')).not.toHaveCount(0); // the brain's models arrived
  await page.locator('#dlg .ss-search[data-ss-for="model"]').fill('sonnet-4.6');
  await page.locator('#dlg [data-ss-list="model"] .ss-opt:not([hidden])').first().click();
  await page.locator('#dlg [data-act="dlg-ok"]').click();
  const made = page.locator('#auto-list .auto', { hasText: 'Board minutes digest' });
  await expect(made).toHaveCount(1);
  await expect(made.locator('.pill[title="Folder"]')).toHaveText('Verein');
  await expect(made.locator('.pill[title="Model"]')).toHaveText('sonnet-4.6');
  expect(errors).toEqual([]);
});

test('accepting an automation suggestion on Mission Control removes it there and creates the automation', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=home');
  await expect(page.locator('#stage')).not.toBeEmpty();
  await page.evaluate(async () => {
    const { apply, load, read } = await import('/brain.js');
    const entities = ['task', 'thread', 'invoice', 'subscription', 'event', 'workout', 'fitness_goals'];
    await load([...entities, 'automation_suggestion']);
    for (const entity of entities) {
      for (const row of [...read(entity)]) await apply({ entity, op: 'delete', id: row.id });
    }
    const { J } = await import('/core.js');
    J.go('home');
  });
  const card = page.locator('[data-sug-id="auto:s1"]');
  await expect(card).toHaveCount(1);
  const title = (await card.locator('b').first().textContent()).trim();
  await card.locator('[data-act="mc-sugg-ok"]').click();
  await expect(page.locator('[data-sug-id="auto:s1"]')).toHaveCount(0);
  const made = await page.evaluate(async (n) => { const { read } = await import('/brain.js'); return read('automation').filter((a) => a.n === n).length; }, title);
  expect(made).toBe(1);
  expect(errors).toEqual([]);
});

test('a run whose model went away fails visibly in the run log, without another model', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=automations');
  await expect(page.locator('#stage')).not.toBeEmpty();
  await page.evaluate(async () => {
    const { apply } = await import('/brain.js');
    await apply({ entity: 'automation', op: 'insert', data: { id: 'gone1', n: 'Gone model digest', tk: 'schedule', tl: 'Mon 08:00', act: 'Summarize', ap: 'Always ask', box: 'No folder', last: 'Never', on: true, category: 'system', model: 'gemini:ultra-retired' } });
    const { J } = await import('/core.js');
    J.go('automations');
  });
  await page.locator('#auto-list .auto', { hasText: 'Gone model digest' }).locator('[data-act="auto-run"]').click();
  const row = page.locator('.tbl tr', { hasText: 'Gone model digest' }).first();
  await expect(row.locator('.pill.r')).toHaveText('failed');
  await expect(row).toContainText('no fallback model');
  const notes = await page.evaluate(async () => { const { read } = await import('/brain.js'); return read('notification').filter((n) => n.kind === 'automation_failed').length; });
  expect(notes).toBe(1);
  expect(errors).toEqual([]);
});

test('a schedule the clock could never fire is refused; a Phase 2 row without a model runs like before', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=automations');
  await expect(page.locator('#stage')).not.toBeEmpty();
  await page.locator('.pa [data-dlg="automation"]').click();
  await page.locator('#dlg [data-k="name"]').fill('Weekday check');
  await page.locator('#dlg [data-k="detail"]').fill('Weekdays 07:00');
  await expect(page.locator('#dlg [data-k="model"] option')).not.toHaveCount(1);
  await page.locator('#dlg [data-act="dlg-ok"]').click();
  await expect(page.locator('#modal.open')).toBeVisible(); // stays open: nothing was created
  await expect(page.locator('.toast', { hasText: 'Use HH:MM' })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await page.evaluate(async () => { const { read } = await import('/brain.js'); return read('automation').filter((a) => a.n === 'Weekday check').length; })).toBe(0);

  await page.evaluate(async () => {
    const { apply } = await import('/brain.js');
    await apply({ entity: 'automation', op: 'insert', data: { id: 'legacy1', n: 'Legacy digest', tk: 'mail', tl: 'New mail', act: 'Summarize', ap: 'Always ask', box: 'read-only', last: 'Never', on: true, category: 'mail' } });
    const { J } = await import('/core.js');
    J.go('automations');
  });
  await page.locator('#auto-list .auto', { hasText: 'Legacy digest' }).locator('[data-act="auto-run"]').click();
  await expect(page.locator('.tbl tr', { hasText: 'Legacy digest' }).first().locator('.pill.g')).toHaveText('ok');
  expect(errors).toEqual([]);
});
