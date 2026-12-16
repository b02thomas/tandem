import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

// Phase 3 T17.5: the folder migration card lists every rename and conflict and shows the AGENTS.md changes on demand.
test('folder migration card: renames, conflict, AGENTS.md diff', async ({ page }) => {
  const p = page;
  const errs = watchErrors(page);
  await p.goto('/?page=home');
  await expect(p.locator('#stage')).not.toBeEmpty();
  await p.evaluate(async () => {
    const { apply } = await import('/brain.js');
    await apply({ entity: 'card', op: 'insert', data: {
      id: 'mig1', src: 'tandem', kind: 'folder_migration', goal: 'Tandem · folders', title: 'Rename folders without the underscore',
      why: '2 folders to rename, 1 conflict, 1 AGENTS.md to update.', cta: 'Rename folders', status: 'open',
      fields: {
        renames: [{ from: '/u/Ada OS/Projekte/Verein/_raw', to: '/u/Ada OS/Projekte/Verein/sources', kind: 'project_slot' },
          { from: '/u/Tandem/_config', to: '/u/Tandem/config', kind: 'config' }],
        conflicts: [{ from: '/u/Ada OS/Projekte/Sport/_context', to: '/u/Ada OS/Projekte/Sport/context', kind: 'project_slot', reason: 'both_exist' }],
        rewrites: [{ file: '/u/Ada OS/Projekte/Verein/AGENTS.md', diff: '-Keep `_raw/` unchanged.\n+Keep `sources/` unchanged.' }],
        settings: [], hash: 'h1',
      },
    } });
    const { J } = await import('/core.js');
    J.go('ready');
  });
  await p.click('[data-act="ac-filter"][data-v="tandem"]');
  const card = p.locator('.acard[data-card="mig1"]');
  await expect(card).toBeVisible();
  await expect(card.locator('.pill')).toHaveText('Folders');
  await expect(card.locator('[data-mig] li')).toHaveCount(3);
  await expect(card).toContainText('Verein/_raw → sources');
  await expect(card).toContainText('1 left alone: both names exist');
  await expect(card).not.toContainText('Invoice');
  await card.locator('[data-act="ac-expand-mig"]').click();
  await expect(p.locator('.acard[data-card="mig1"] pre')).toContainText('+Keep `sources/` unchanged.');
  expect(errs).toEqual([]);
});
