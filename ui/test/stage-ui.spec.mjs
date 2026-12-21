import { test, expect } from '@playwright/test';

test('chat messages stay together and browser tabs retain drafts across navigation', async ({ page }) => {
  await page.goto('/?page=chat');
  await expect(page.locator('.chat-h')).not.toContainText(/deep ?agents/i);
  await page.locator('#ask-in').fill('Hello');
  await page.locator('#ask-in').press('Enter');
  await expect(page.locator('#msgs .msg.me').last()).toContainText('Hello');
  // Streaming can replace the message node between lookup and style measurement.
  await expect(page.locator('#msgs .msg.me').last()).toHaveCSS('flex-grow', '0');
  await page.getByRole('button', { name: 'Browser', exact: true }).click();
  const address = page.getByLabel('Browser URL');
  await address.fill('draft address');
  await page.getByRole('button', { name: 'New tab', exact: true }).click();
  await expect(address).toHaveValue('');
  await page.keyboard.press('Escape');
  await page.locator('#side [data-go="apps"]').first().click();
  await page.locator('#side [data-agent]').first().click();
  await page.getByRole('button', { name: 'Browser', exact: true }).click();
  await page.locator('.b3-tab-select').first().click();
  await expect(address).toHaveValue('draft address');
});

test('provider logo and Skills are accessible from the directory', async ({ page }) => {
  await page.goto('/?page=apps');
  const gmail = page.locator('[data-provider="gmail"]');
  await expect(gmail.locator('img[src$="/gmail.svg"]')).toBeVisible();
  await gmail.getByText('Skills & tools').click();
  await expect(page.getByText('Inbox triage', { exact: true })).toBeVisible();
  await page.getByRole('button', {name:'Install', exact:true}).first().click();
  await page.locator('[data-act="dlg-ok"]').click();
  await expect(page.getByRole('button', {name:'Uninstall', exact:true})).toBeVisible();
  await page.getByRole('button', {name:'Accounts', exact:true}).click();
  await expect(page.locator('[data-act="acct-tog"]').first()).toBeVisible();
});

test('browser keeps a loaded form alive and rejects non-web addresses', async ({ page }) => {
  await page.route('https://example.com/**', route => route.fulfill({
    contentType: 'text/html', body: '<input aria-label="Draft">',
  }));
  await page.goto('/?page=chat');
  await page.locator('#page-h [data-act="open-browser"]').click();
  const address = page.getByLabel('Browser URL');
  await address.fill('file:///example');
  await address.press('Enter');
  await expect(page.locator('.b3-frame')).toBeHidden();
  await address.fill('https://example.com');
  await address.press('Enter');
  const draft = page.frameLocator('.b3-frame').first().getByLabel('Draft');
  await draft.fill('Keep this');
  await page.getByRole('button', { name: 'New tab', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.locator('#page-h [data-act="open-browser"]').click();
  await page.getByRole('button', { name: 'example.com', exact: true }).click();
  await expect(draft).toHaveValue('Keep this');
});

test('browser search shows blocked fallback card instead of white iframe', async ({ page }) => {
  await page.goto('/?page=chat');
  await page.locator('#page-h [data-act="open-browser"]').click();
  const address = page.getByLabel('Browser URL');
  await address.fill('tandem desktop app');
  await address.press('Enter');
  await expect(page.locator('.b3-blocked')).toBeVisible();
  await expect(page.locator('.b3-blocked-card h3')).toContainText('Search: tandem desktop app');
  await expect(page.getByRole('button', { name: 'Open in browser ↗' })).toBeVisible();
  await expect(page.locator('.b3-frame')).toBeHidden();
});

test('project rename dialog updates project display name', async ({ page }) => {
  await page.goto('/?page=projects');
  await page.getByRole('button', { name: 'Rename project' }).click();
  const input = page.locator('#dlg input').first();
  await input.fill('Vereinsarbeit');
  await page.locator('[data-act="dlg-ok"]').click();
  await expect(page.locator('.ptree-h')).toContainText('Vereinsarbeit');
});

test('inbox detail exposes save to project control', async ({ page }) => {
  await page.goto('/?page=inbox');
  await expect(page.getByLabel('Choose project')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save to project' })).toBeVisible();
});
