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

test('sidebar highlights only the active project (single-active selection) and hands off when collapsed', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=projects');

  const projParent = page.locator('#side [data-act="proj-nav"]');
  const activeSidebarItems = page.locator('#side .si.on');

  // Expanded Projekte -> parent is neutral (.is-parent), ONLY the active child project has .on
  await expect(projParent).not.toHaveClass(/\bon\b/);
  await expect(projParent).toHaveClass(/\bis-parent\b/);
  await expect(activeSidebarItems).toHaveCount(1);
  await expect(activeSidebarItems.first()).toHaveAttribute('data-act', 'proj');

  // Switch to another project -> still strictly 1 active item
  await page.locator('#side .si[data-act="proj"][data-p="fin"]').click();
  await expect(activeSidebarItems).toHaveCount(1);
  await expect(activeSidebarItems.first()).toHaveAttribute('data-p', 'fin');
  await expect(projParent).not.toHaveClass(/\bon\b/);

  // Collapse Projekte -> active highlight hands off to Projekte itself, still strictly 1 item
  await projParent.click();
  await expect(activeSidebarItems).toHaveCount(1);
  await expect(projParent).toHaveClass(/\bon\b/);

  // Re-expand Projekte -> highlight returns exclusively to the active child project
  await projParent.click();
  await expect(activeSidebarItems).toHaveCount(1);
  await expect(projParent).not.toHaveClass(/\bon\b/);
  await expect(activeSidebarItems.first()).toHaveAttribute('data-p', 'fin');

  expect(errors).toEqual([]);
});

test('fluid live-preview editor supports cross-block keyboard navigation, Enter split, Backspace merge, and slash menu', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=projects');

  const doc = page.locator('.doc.doc-md');

  // Click heading block -> typography matches heading (25px), no harsh monospace switch
  await doc.locator('.blk[data-act="p-edit"]').first().click();
  const h1Edit = doc.locator('textarea.bed[data-i="0"]');
  await expect(h1Edit).toBeVisible();
  const h1FontSize = await h1Edit.evaluate((el) => getComputedStyle(el).fontSize);
  expect(parseFloat(h1FontSize)).toBeGreaterThanOrEqual(24);

  // ArrowDown seamlessly navigates into next block, ArrowUp returns
  await h1Edit.press('ArrowDown');
  const blk1 = doc.locator('textarea.bed[data-i="1"]');
  await expect(blk1).toBeVisible();
  await blk1.press('Home');
  await blk1.press('ArrowUp');
  await expect(doc.locator('textarea.bed[data-i="0"]')).toBeVisible();

  // Click below document to append a new block, type, split with Enter, merge with Backspace
  await doc.locator('.doc-tail').click();
  const tailEd = doc.locator('textarea.bed');
  await expect(tailEd).toBeVisible();
  const startIdx = Number(await tailEd.getAttribute('data-i'));
  await tailEd.type('Alpha Beta');
  await tailEd.evaluate((el) => el.setSelectionRange(5, 5));
  await tailEd.press('Enter');

  // Now focused on split second block containing " Beta"
  const splitEd = doc.locator(`textarea.bed[data-i="${startIdx + 1}"]`);
  await expect(splitEd).toBeVisible();
  await expect(splitEd).toHaveValue(' Beta');

  // Backspace at offset 0 merges cleanly back into startIdx
  await splitEd.press('Backspace');
  const mergedEd = doc.locator(`textarea.bed[data-i="${startIdx}"]`);
  await expect(mergedEd).toBeVisible();
  await expect(mergedEd).toHaveValue('Alpha Beta');

  // Slash command menu opens on '/' and converts block to Heading 1 with muted '#' prefix
  await mergedEd.fill('/');
  const slashPop = page.locator('#p-slash-pop.open');
  await expect(slashPop).toBeVisible();
  await mergedEd.press('Enter');
  await expect(slashPop).toBeHidden();
  await expect(doc.locator(`.blk.editing[data-i="${startIdx}"]`)).toHaveAttribute('data-bkind', 'h1');
  await expect(doc.locator(`.blk.editing[data-i="${startIdx}"] .bed-prefix`)).toHaveText('#');

  // Escape exits editing cleanly
  await doc.locator(`textarea.bed[data-i="${startIdx}"]`).press('Escape');
  await expect(doc.locator('textarea.bed')).toHaveCount(0);

  expect(errors).toEqual([]);
});
