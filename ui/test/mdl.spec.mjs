import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

// Ported from design/tests/mdl.mjs (T4.4). Waits on what the page shows, never on a fixed time:
// one prototype run of this flow once failed on timing.
test('settings: models and sign-ins', async ({ page }) => {
  test.setTimeout(90000);
  const p = page;
  const errs = watchErrors(page);
  const subs = p.locator('.mcard').first(), clis = p.locator('.mcard').nth(1);
  const confirm = async () => { await p.click('[data-act="dlg-ok"]'); await expect(p.locator('#modal')).not.toHaveClass(/open/); };
  await p.goto('/?page=settings');
  await test.step('open tab', async () => {
    await p.click('[data-act="set-tab"][data-v="models"]');
    await expect(p.locator('[data-act="mdl-in"][data-v="chatgpt"]')).toBeVisible();
  });
  await test.step('sign in chatgpt', async () => {
    await p.click('[data-act="mdl-in"][data-v="chatgpt"]');
    await p.click('.m-browser .js-allow');
    await expect(subs).toContainText(/ChatGPT[\s\S]*Signed in/, { timeout: 5000 });
    await expect(p.locator('[data-act="mdl-in"][data-v="gemini"]')).toHaveCount(0);
  });
  await test.step('install codex', async () => {
    await p.click('[data-act="mdl-install"][data-v="codex"]');
    await expect(p.locator('#dlg')).toContainText('npm install -g @openai/codex');
    await expect(clis).not.toContainText('Installing');
    await confirm();
    await expect(clis).toContainText('Installing');
    await expect(clis).toContainText('0.98.0', { timeout: 5000 });
  });
  await test.step('chatgpt has no paste code', async () => {
    await p.click('[data-act="mdl-out"][data-v="chatgpt"]'); await confirm();
    await p.click('[data-act="mdl-in"][data-v="chatgpt"]');
    await expect(p.locator('[data-act="mdl-cancel"]')).toBeVisible();
    await expect(p.locator('[data-act="mdl-code"]')).toHaveCount(0);
    // The real sign-in opens a separate browser window that never covers this button; the fake shows it in-page after
    // 650 ms, so under load it can sit on top. Click the button itself: cancelling must also close that browser.
    await p.locator('[data-act="mdl-cancel"]').dispatchEvent('click');
    await expect(p.locator('[data-act="mdl-in"][data-v="chatgpt"]')).toBeVisible();
    await p.waitForTimeout(900); // the cancelled sign-in must not open a browser window afterwards
    await expect(p.locator('.m-browser')).toHaveCount(0);
  });
  await test.step('api key', async () => {
    await p.click('[data-act="mdl-key-add"][data-v="openrouter"]');
    await p.fill('[data-in="mdl-key"]', 'sk-or-v1-abcdef123456');
    await p.click('[data-act="mdl-key-save"]');
    await expect(p.locator('.mrow:has([data-act="mdl-key-del"][data-v="openrouter"])')).toContainText('•••• 3456');
    await expect(p.locator('body')).not.toContainText('sk-or-v1-abcdef123456');
  });
  await test.step('sign out', async () => {
    await p.click('[data-act="mdl-out"][data-v="claude"]'); await confirm();
    await expect(p.locator('[data-act="mdl-in"][data-v="claude"]')).toBeVisible();
  });
  await test.step('code path (Claude only)', async () => {
    await p.click('[data-act="mdl-in"][data-v="claude"]');
    // The fake browser shares the page; the native browser leaves Tandem's button accessible.
    await p.locator('[data-act="mdl-code"]').dispatchEvent('click');
    await p.fill('#dlg input', 'ABCD-1234'); await confirm();
    await expect(subs).toContainText(/Claude[\s\S]*Signed in/);
  });
  await test.step('custom server', async () => {
    await p.click('[data-dlg="mdl-custom"]');
    await p.fill('#dlg input[data-k="url"]', 'http://127.0.0.1:8080/v1'); await confirm();
    await expect(p.locator('.mcard:has([data-act="mdl-local"][data-v="ollama"])')).toContainText('Custom server');
  });
  expect(errs).toEqual([]);
});
