import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

// Ported from design/tests/ac2.mjs (T4.4).
test('action cards: snooze picker, ask, send, drag dismiss', async ({ page }) => {
  test.setTimeout(90000);
  const p = page;
  const errs = watchErrors(page);
  await p.goto('/?page=ready');
  await test.step('snooze picker', async () => { await p.click('.acard [data-act="ac-snooze"]'); await p.waitForTimeout(250); await p.click('.snz-days button[data-d="1"]'); await p.waitForTimeout(100); await p.click('.snz-hours button:has-text("09")'); await p.waitForTimeout(250); await p.waitForTimeout(700); const t = await p.textContent('.snz-pill'); const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1); expect(t).toContain('Back ' + tomorrow.toLocaleDateString('en-US', { weekday: 'short' }) + ' 09:00'); });
  await test.step('ask types in', async () => { await p.fill('#ask-in', 'add that the form is attached'); await p.press('#ask-in', 'Enter'); await p.waitForTimeout(700); await p.waitForTimeout(1500); });
  await test.step('send into bubble', async () => { await p.click('.acard .ac-cta'); await p.waitForTimeout(300); await p.waitForTimeout(500); await p.waitForTimeout(5200); });
  await test.step('drag dismiss', async () => { const c = await p.$('.acard .ac-why'); const bb = await c.boundingBox(); await p.mouse.move(bb.x + 200, bb.y + 10); await p.mouse.down(); for (let i = 1; i <= 10; i++) { await p.mouse.move(bb.x + 200 - i * 13, bb.y + 12); await p.waitForTimeout(16); } await p.mouse.up(); await p.waitForTimeout(500); if (!(await p.$('.undo-bar.k-dismiss')) || await p.$('.undo-bar .undo-b')) throw new Error('dismissal did not show a truthful feedback bar'); });
  await test.step('unsnooze pill', async () => { await p.waitForTimeout(5200); await p.click('.snz-pill'); await p.waitForTimeout(400); if (await p.$('.snz-pill')) throw new Error('pill still there'); });
  await test.step('settings accounts', async () => { await p.goto('/?page=apps'); await p.waitForTimeout(500); });
  expect(errs).toEqual([]);
});
