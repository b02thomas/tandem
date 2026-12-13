import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

// Ported from design/tests/ready.mjs (T4.4).
test('prepared cards: review, edit, send, dismiss, snooze', async ({ page }) => {
  test.setTimeout(90000);
  const p = page;
  const errs = watchErrors(page);
  await p.goto('/?page=home');
  await test.step('home review button', async () => { await p.click('[data-go="ready"].btn'); await p.waitForTimeout(500); });
  await test.step('expand original', async () => { await p.click('[data-act="ac-expand"]'); });
  await test.step('edit + type', async () => { await p.click('[data-act="ac-edit"]'); await p.waitForTimeout(200); await p.keyboard.type(' Bis bald!'); });
  await test.step('send with cmd+enter', async () => { await p.keyboard.press('Meta+Enter'); await p.waitForTimeout(600); await p.waitForTimeout(5400); const s = await p.evaluate(async () => { const { J } = await import('/core.js'); return [J.cards[0].status, J.inbox.threads.find((t) => t.id === 't1').sent, J.cards[0].styleNote]; }); if (s[0] !== 'done' || !s[1] || !s[2]) throw new Error(JSON.stringify(s)); });
  await test.step('ask bar updates draft', async () => { await p.click('[data-act="ac-filter"][data-v="whatsapp"]'); await p.fill('#ask-in', 'add bring dessert'); await p.press('#ask-in', 'Enter'); await p.waitForTimeout(400); if (!(await p.$('.ac-tag.up'))) throw new Error('no updated tag'); });
  await test.step('dismiss and save reason', async () => { await p.click('[data-act="ac-filter"][data-v="all"]'); const id = await p.getAttribute('.acard', 'data-card'); await p.click('[data-act="ac-dismiss"]'); await p.waitForTimeout(500); if (await p.$('.undo-bar .undo-b')) throw new Error('dismissed card showed an unsupported undo action'); await p.click('.undo-bar .why button[data-r="Wrong draft"]'); await p.waitForTimeout(250); const status = await p.evaluate(async (cardId) => { const { J } = await import('/core.js'); return J.cards.find((c) => c.id === cardId)?.status; }, id); if (status !== 'dismissed') throw new Error(`expected dismissed, got ${status}`); });
  await test.step('calendar card + next', async () => { await p.keyboard.press('ArrowRight'); await p.waitForTimeout(300); });
  await test.step('snooze', async () => { await p.click('[data-act="ac-snooze"]'); await p.click('#pop [data-act="ac-snooze-do"]'); await p.waitForTimeout(500); });
  await test.step('light theme', async () => { await p.goto('/?page=ready&theme=light'); await p.waitForTimeout(600); await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowRight'); await p.waitForTimeout(400); });
  expect(errs).toEqual([]);
});
