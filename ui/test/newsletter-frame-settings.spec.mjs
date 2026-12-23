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

test('Zeitung shows every Ressort with photo and text, a broken photo becomes the dot pattern', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=updates');
  await page.click('#page-h [data-act="upd-setup"]');
  for (const name of ['Chemie', 'Fußball', 'Radsport', 'Musik', 'Theater']) {
    await page.fill('#nl-sec-in', name);
    await page.click('[data-nl-form="sec"] button[type="submit"]');
    await page.fill('#nl-src-in', `${name.toLowerCase().replace('ß', 'ss')}.example/rss`);
    await page.selectOption('[data-nl-form="src"] select[name="sec"]', { label: name });
    await page.click('[data-nl-form="src"] button[type="submit"]');
  }
  await page.click('#page-h [data-act="upd-run-now"][data-edtype="morning"]');

  // One big story and one card for each of the other seven sections
  await expect(page.locator('.nz-big .nz-pic img')).toBeVisible();
  await expect(page.locator('.nz-big .body p')).toHaveCount(3);
  await expect(page.locator('.nz-cards article')).toHaveCount(7);
  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.locator('#nz').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 1280, height: 800 });

  // A photo that cannot be loaded stays replaced, also after the page is drawn again
  await page.locator('.nz-big .nz-pic img').evaluate((img) => { img.dataset.src = img.src; img.dispatchEvent(new Event('error')); });
  await expect(page.locator('.nz-big .nz-pic.dots svg')).toBeVisible();
  await page.click('#page-h [data-act="upd-ed-paper"][data-v="dark"]');
  await expect(page.locator('.nz-big .nz-pic.dots svg')).toBeVisible();

  // Section page: paragraphs, photo with its source, further stories with text
  await page.locator('.nz-cards h3 button').nth(1).click();
  await expect(page.locator('.nz-sl .body p')).toHaveCount(3);
  await expect(page.locator('.nz-sl figcaption').first()).toContainText('Bild: ');
  await expect(page.locator('#nz article h3')).toHaveCount(4);
  await expect(page.locator('.nz-kw, .nz-short')).toHaveCount(0);
  expect(errs).toEqual([]);
});

test('Einrichten: keywords mark stories and the summary switch adds "Kurz gesagt"', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=updates');
  await page.click('#page-h [data-act="upd-setup"]');
  await expect(page.locator('[data-act="nl-sum"]')).toHaveAttribute('aria-checked', 'false');

  await page.fill('#nl-kw-in', 'Aktien');
  await page.press('#nl-kw-in', 'Enter');
  await page.fill('#nl-kw-in', 'aktien');
  await page.press('#nl-kw-in', 'Enter');
  await expect(page.locator('[data-nl-keywords] .ns-chips span')).toHaveCount(1);
  await page.fill('#nl-kw-in', 'NFL');
  await page.press('#nl-kw-in', 'Enter');
  await page.click('[data-act="nl-unkw"][data-i="1"]');
  await expect(page.locator('[data-nl-keywords] .ns-chips')).toHaveText('Aktien');
  await page.click('[data-act="nl-sum"]');
  await expect(page.locator('[data-act="nl-sum"]')).toHaveAttribute('aria-checked', 'true');

  await page.click('#page-h [data-act="upd-run-now"][data-edtype="morning"]');
  await expect(page.locator('.nz-cards .nz-kw')).toHaveText(['Aktien']);
  await expect(page.locator('.nz-big .nz-short')).toContainText('Kurz gesagt');
  await expect(page.locator('.nz-cards')).toContainText('Kurz gesagt:');
  expect(errs).toEqual([]);
});

test('Einrichten keeps the sources of a Ressort folded, except when one has a problem', async ({ page }) => {
  await page.goto('/?page=updates');
  await page.click('#page-h [data-act="upd-setup"]');
  await expect(page.locator('[data-nl-sec="world"] [data-nl-src]')).toHaveCount(2);
  // The name of a source stays readable next to its error message
  for (const name of await page.locator('[data-nl-sec="world"] [data-nl-src] b').all()) {
    expect(await name.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  }
  await expect(page.locator('[data-nl-sec="ai"] [data-nl-src]')).toHaveCount(0);
  await page.click('[data-nl-sec="ai"] [data-act="nl-sec-open"]');
  await expect(page.locator('[data-nl-sec="ai"] [data-act="nl-sec-open"]')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('[data-nl-sec="ai"] [data-nl-src]')).toHaveCount(2);
  await page.locator('[data-nl-sec="ai"] [data-act="nl-src-rm"]').first().click();
  await expect(page.locator('[data-nl-sec="ai"] [data-nl-src]')).toHaveCount(1);
});
