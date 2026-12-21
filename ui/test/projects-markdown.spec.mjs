import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

test('projects render rich markdown, embedded images, interactive checklists, split mode, and image files', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=projects');

  // Open rich markdown document in Verein project
  await page.locator('.tn[data-file="research/vereinsfest-2027.md"]').click();
  const doc = page.locator('.doc.doc-md');
  await expect(doc.locator('h1')).toHaveText('Vereinsfest 2027');
  await expect(doc.locator('strong').first()).toHaveText('Sommerfest 2027');
  await expect(doc).not.toContainText('**Sommerfest 2027**');
  await expect(doc.locator('table th')).toHaveText(['Posten', 'Budget', 'Status']);
  await expect(doc.locator('blockquote')).toContainText('sources/');

  // Embedded image loads from workspace.read_asset and opens in lightbox
  const figImg = doc.locator('.md-fig img');
  await expect(figImg).toBeVisible();
  await expect(figImg).toHaveAttribute('src', /^data:image\/svg\+xml;base64,/);
  await doc.locator('.md-fig').click();
  const lb = page.locator('dialog.p-lightbox[open]');
  await expect(lb).toBeVisible();
  await lb.getByRole('button', { name: 'Close' }).click();
  await expect(lb).toHaveCount(0);

  // Interactive task checklist toggles and persists
  const unchecked = doc.locator('.p-chk[aria-pressed="false"]').first();
  await unchecked.click();
  await expect(doc.locator('.p-chk[aria-pressed="true"]')).toHaveCount(2);

  // Clicking a markdown block edits in place and saves on Escape
  const paraBlk = doc.locator('.blk', { hasText: 'Sommerfest 2027' }).first();
  await paraBlk.click();
  const ed = doc.locator('textarea.bed');
  await expect(ed).toBeVisible();
  await ed.fill('Planung für das **Sommerfest 2027** am neuen Sportplatz.');
  await ed.press('Escape');
  await expect(doc).toContainText('neuen Sportplatz');

  // Split mode shows raw markdown alongside live preview
  await page.locator('[data-act="p-docmode"][data-v="split"]').click();
  await expect(page.locator('.doc-split textarea.doc-raw')).toBeVisible();
  await expect(page.locator('.doc-split-pv .doc-md h1')).toHaveText('Vereinsfest 2027');
  await page.locator('[data-act="p-docmode"][data-v="read"]').click();

  // Standalone image file opens image viewer with zoom controls
  await page.locator('.tn[data-file="assets/festplatz-plan.png"]').click();
  const viewer = page.locator('.p-img-viewer');
  await expect(viewer).toBeVisible();
  await expect(viewer.locator('.p-img-stage img')).toHaveAttribute('src', /^data:image\/svg\+xml;base64,/);
  await viewer.locator('[data-act="p-zoom"][data-z="1.25"]').click();
  await expect(viewer.locator('.p-img-stage img')).toHaveAttribute('style', /scale\(1\.25\)/);

  expect(errors).toEqual([]);
});
