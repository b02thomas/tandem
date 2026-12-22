// Tests for Newsletter (Einrichten + custom Ressorts, Zeitung reader, Updates lead card), Rahmen & Settings language.
import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

test('Einrichten lets user add a custom Ressort, assign a source, check status and generate Zeitung', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=updates');

  // Lead card & Einrichten navigation
  await page.click('#page-h [data-act="upd-setup"]');
  await expect(page.locator('#page-h h1')).toHaveText('Newsletter einrichten');

  // Add a custom Ressort ("Radsport")
  await page.fill('#nl-sec-in', 'Radsport');
  await page.click('[data-nl-form="sec"] button[type="submit"]');
  await expect(page.locator('[data-nl-sec="radsport"]')).toBeVisible();
  await expect(page.locator('.ns-prev')).toContainText('Radsport');

  // Add a source assigned to the new Ressort
  await page.fill('#nl-src-in', 'radsport-news.example/rss');
  await page.selectOption('[data-nl-form="src"] select[name="sec"]', 'radsport');
  await page.click('[data-nl-form="src"] button[type="submit"]');
  await expect(page.locator('[data-nl-sources]')).toContainText('radsport-news.example');

  // Retry unreachable source
  const retryBtn = page.locator('[data-act="nl-src-retry"]').first();
  await expect(retryBtn).toBeVisible();
  await retryBtn.click();
  await expect(page.locator('[data-act="nl-src-retry"]')).toHaveCount(0);

  // Verify both Morning & Evening schedule controls exist in Einrichten
  await expect(page.locator('[data-in="nl-time"]')).toHaveValue('08:00');
  await expect(page.locator('[data-in="nl-evening-time"]')).toHaveValue('20:00');
  await expect(page.locator('[data-act="nl-morning-tog"]')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('[data-act="nl-evening-tog"]')).toHaveAttribute('aria-checked', 'true');

  // Create morning edition now -> opens Zeitung reader with Titelseite & custom Radsport page
  await page.click('#page-h [data-act="upd-run-now"][data-edtype="morning"]');
  await expect(page.locator('.nz-mast')).toBeVisible();
  await expect(page.locator('.nz-pager .mid')).toContainText('Titelseite');
  await expect(page.locator('.nz-pager .mid')).toContainText('Radsport');

  // Navigate with ArrowRight into first section, and open Aktien & Depot to verify neutral Watchlist
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.nz-sec h2')).toBeVisible();
  await page.locator('.nz-pager .mid button', { hasText: 'Aktien & Depot' }).click();
  await expect(page.locator('.nz-watch')).toContainText('kein Kurs');

  // Switch between Papier and Dunkel
  await page.click('#page-h [data-act="upd-ed-paper"][data-v="dark"]');
  await expect(page.locator('.nz')).not.toHaveClass(/\bpaper\b/);
  await page.click('#page-h [data-act="upd-ed-paper"][data-v="paper"]');
  await expect(page.locator('.nz')).toHaveClass(/\bpaper\b/);

  expect(errs).toEqual([]);
});

test('Rahmen hides rail when sidebar is open, toggles via top bar, and folds finished runs in Kontext', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=updates');

  // Rail is hidden while sidebar is open
  await expect(page.locator('#rail')).toBeHidden();
  await expect(page.locator('#side')).toBeVisible();

  // Collapse sidebar via top bar button -> rail appears
  await page.click('#top [data-act="toggle-side"]');
  await expect(page.locator('#rail')).toBeVisible();
  await page.click('.rail-logo');
  await expect(page.locator('#rail')).toBeHidden();

  // Right Kontext pane shows header "Kontext" and folds completed runs if present
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto('/?page=updates&right=1');
  await expect(page.locator('.right-h')).toContainText('Kontext');
  const fold = page.locator('[data-act="toggle-done-runs"]');
  if (await fold.count()) {
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    await fold.click();
    await expect(fold).toHaveAttribute('aria-expanded', 'true');
  }

  expect(errs).toEqual([]);
});

test('Settings opens on Sprache with German default and switches shell language live', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=settings');

  // German default & Sprache tab active
  await expect(page.locator('#page-h h1')).toHaveText('Einstellungen');
  await expect(page.locator('[data-act="set-lang"][data-v="de"]')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#side')).toContainText('Posteingang');

  // Switch to English -> shell updates live
  await page.click('[data-act="set-lang"][data-v="en"]');
  await expect(page.locator('#page-h h1')).toHaveText('Settings');
  await expect(page.locator('#side')).toContainText('Inbox');

  // Switch back to German
  await page.click('[data-act="set-lang"][data-v="de"]');
  await expect(page.locator('#page-h h1')).toHaveText('Einstellungen');

  // Darstellung shows Dunkel / Hell cleanly
  await page.click('[data-act="set-tab"][data-v="appearance"]');
  await expect(page.locator('[data-act="set-theme"][data-v="dark"]')).toContainText('Dunkel');
  await expect(page.locator('[data-act="set-theme"][data-v="light"]')).toContainText('Hell');

  expect(errs).toEqual([]);
});
