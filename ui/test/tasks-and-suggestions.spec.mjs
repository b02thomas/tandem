import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

const setLang = async (page, lang = 'de', go = 'home') => {
  await expect(page.locator('#stage')).not.toBeEmpty();
  await page.evaluate(async ({ l, p }) => {
    const { J } = await import('/core.js');
    await J.set({ 'ui.lang': l });
    J.go(p);
  }, { l: lang, p: go });
};

test('Tasks page: sidebar entry, quick-add, detail edits, completion and Tandem prepare', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=home');
  await setLang(page, 'de', 'home');

  // Open via sidebar
  const navBtn = page.locator('#side .si[data-go="tasks"]');
  await expect(navBtn).toContainText('Aufgaben');
  await navBtn.click();
  await expect(page.locator('#page-h h1')).toContainText('Aufgaben');

  // Quick-add a task and verify it appears in the list & right detail pane
  await page.fill('#tk-quick-in', 'Vertrag mit Steuerberater prüfen');
  await page.press('#tk-quick-in', 'Enter');
  const row = page.locator('.tk-row', { hasText: 'Vertrag mit Steuerberater prüfen' });
  await expect(row).toHaveCount(1);
  await expect(page.locator('.tk-detail .tk-d-title')).toHaveValue('Vertrag mit Steuerberater prüfen');

  // Edit details on the right: project, waiting-for, notes
  await page.selectOption('.tk-detail [data-tk-field="project"]', 'fin');
  await page.fill('.tk-detail [data-tk-field="waiting"]', 'Kanzlei Huber');
  await page.locator('.tk-detail [data-tk-field="waiting"]').blur();
  await page.fill('.tk-detail [data-tk-field="notes"]', 'Rückruf am Nachmittag');
  await page.locator('.tk-detail [data-tk-field="notes"]').blur();
  await expect(row).toContainText('Admin & Finanzen');
  await expect(row).toContainText('Kanzlei Huber');

  // Prepare with Tandem starts a run and updates the task
  await page.click('.tk-detail [data-act="tk-prepare"]');
  await expect(page.locator('.tk-detail .tk-run')).toBeVisible();
  await expect(page.locator('.tk-detail .tk-run')).toContainText(/Tandem arbeitet|Vorbereitung fertig/);

  // Toggle complete moves task into Done filter
  await row.locator('[data-act="tk-toggle"]').click();
  await expect(page.locator('.tk-row', { hasText: 'Vertrag mit Steuerberater prüfen' })).toHaveCount(0);
  await page.click('[data-act="tk-view"][data-v="done"]');
  await expect(page.locator('.tk-row', { hasText: 'Vertrag mit Steuerberater prüfen' })).toHaveCount(1);

  expect(errors).toEqual([]);
});

test('Mission Control suggestions: live sources, silent refill without notifications, responsive', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=home');
  await setLang(page, 'de', 'home');

  const card = page.locator('[data-mc-suggestions]');
  await expect(card.locator('.sug-card')).toHaveCount(3);
  const notifsBefore = await page.evaluate(async () => (await import('/brain.js')).read('notification').length);

  // Dismiss the first suggestion: it disappears and silently refills with a different one, zero notifications/toasts
  const firstId = await card.locator('.sug-card').first().getAttribute('data-sug-id');
  await card.locator('.sug-card').first().locator('[data-act="mc-sugg-no"]').click();
  await expect(card.locator(`[data-sug-id="${firstId}"]`)).toHaveCount(0);
  await expect(card.locator('.sug-card')).toHaveCount(3);
  await expect(page.locator('#toasts .toast')).toHaveCount(0);

  const notifsAfter = await page.evaluate(async () => (await import('/brain.js')).read('notification').length);
  expect(notifsAfter).toBe(notifsBefore);

  // Accept an invoice suggestion: creates a real task in the task store
  const invCard = card.locator('[data-sug-id^="inv:"]').first();
  if (await invCard.count()) {
    const tasksBefore = await page.evaluate(async () => (await import('/brain.js')).read('task').length);
    await invCard.locator('[data-act="mc-sugg-ok"]').click();
    await expect.poll(() => page.evaluate(async () => (await import('/brain.js')).read('task').length)).toBe(tasksBefore + 1);
  }

  // Fits cleanly at desktop, narrow and mobile widths
  for (const width of [1512, 1100, 900, 390]) {
    await page.setViewportSize({ width, height: 920 });
    const over = await card.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    expect(over, `suggestions card wider than its container at ${width}`).toBe(false);
  }
  expect(errors).toEqual([]);
});

test('New project dialog calls projects.create and missing folders show clear UI indicators', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=projects');
  await setLang(page, 'de', 'projects');

  // Open New Project dialog from sidebar
  await page.click('#side [data-dlg="project"]');
  await page.fill('#dlg [data-k="n"]', 'invalid/name');
  await page.click('[data-act="dlg-ok"]');
  // Invalid name keeps dialog open
  await expect(page.locator('#modal.open')).toHaveCount(1);

  await page.fill('#dlg [data-k="n"]', 'Hausbau 2027');
  await page.fill('#dlg [data-k="kw"]', 'Architekt, Bauantrag');
  await page.click('[data-act="dlg-ok"]');
  await expect(page.locator('#modal.open')).toHaveCount(0);
  await expect(page.locator('.ptree-h')).toContainText('Hausbau 2027');
  const created = await page.evaluate(async () => (await import('/brain.js')).read('project').find((p) => p.name === 'Hausbau 2027'));
  expect(created?.folder).toBe('Hausbau 2027');
  expect(created?.missing).toBe(false);
  expect(created?.kw).toEqual(['Architekt', 'Bauantrag']);

  // Mark a project as missing on disk -> sidebar badge + banner + amber pill show "Ordner fehlt"
  await page.evaluate(async () => {
    const { apply } = await import('/brain.js');
    const { J } = await import('/core.js');
    await apply({ entity: 'project', op: 'update', id: 'studium', data: { folder: 'Studium', missing: true } });
    J.go('projects', { p: 'studium' });
  });
  await expect(page.locator('#side .si[data-p="studium"] .miss-tag')).toHaveText('Ordner fehlt');
  await expect(page.locator('.pmiss-banner')).toContainText('Ordner fehlt');
  await expect(page.locator('[data-missing-pill]')).toContainText('Ordner fehlt');
  await page.click('.pmiss-banner [data-act="p-resync"]');

  expect(errors).toEqual([]);
});
