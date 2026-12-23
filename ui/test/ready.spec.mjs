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

test('a mail reply without a draft: says why, can be written by hand, is never sent empty', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=ready');
  const put = (state) => page.evaluate(async (state) => {
    const brain = await import('/brain.js');
    await brain.request('store.apply', { entity: 'card', op: 'insert', data: { id: `m_${state}`, src: 'gmail', kind: 'email', tool: 'mail_reply', status: 'open', goal: '', title: `Termin ${state}`, why: 'Test', to: 'Kim', cta: 'Antwort senden', file: 'Prepared/x.md', draft: '', fields: { thread: 'none', draft_state: state } } });
    await brain.refresh('card');
    const { J } = await import('/core.js');
    J.go('ready', { card: `m_${state}` });
    J.refresh();
  }, state);
  const status = (id) => page.evaluate(async (id) => (await import('/brain.js')).read('card').find((c) => c.id === id).status, id);
  const card = page.locator('.acard');
  await expect(card).toBeVisible(); // sample data is loaded

  for (const [state, text] of [['writing', /schreibt gerade|is writing/], ['no_model', /kein Chat-Modell|no chat model/], ['stopped', /beendet wurde|was closed/], ['no_answer', /nicht geklappt|did not work/]]) {
    await put(state);
    await expect(card.locator('.ac-note')).toHaveText(text);
  }
  await expect(card).not.toContainText('draft_state');
  await card.locator('[data-act="ac-send"]').click();
  await expect(card.locator('.ac-ta')).toBeFocused();
  await card.locator('.ac-ta').fill('   ');
  await card.locator('[data-act="ac-send"]').click();
  expect(await status('m_no_answer')).toBe('open');
  await card.locator('.ac-ta').fill('Dienstag passt.');
  await card.locator('.ac-edit').click();
  await expect(card.locator('.ac-draft .ac-body')).toHaveText('Dienstag passt.');
  await expect(card.locator('.ac-note')).toHaveCount(0);
  await card.locator('[data-act="ac-send"]').click();
  await expect.poll(() => status('m_no_answer')).toBe('pending');

  // The brain has the last word: old stand-in text, or an agent's card of another kind without text, opens the text field.
  await page.evaluate(async () => {
    const brain = await import('/brain.js');
    await brain.request('store.apply', { entity: 'card', op: 'insert', data: { id: 'agent', src: 'gmail', kind: 'email', tool: 'gmail_send', status: 'open', goal: '', title: 'Karte vom Agenten', why: 'Test', to: 'Kim', cta: 'Senden', file: 'Prepared/y.md' } });
    await brain.refresh('card');
    const { J } = await import('/core.js');
    J.go('ready', { card: 'agent' });
    J.refresh();
  });
  await expect(card.locator('.ac-draft')).toHaveCount(0);
  await card.locator('[data-act="ac-send"]').click();
  await expect(card.locator('.ac-ta')).toBeFocused();
  expect(await status('agent')).toBe('open');
  expect(errs).toEqual([]);
});

test('text typed on a card is saved while writing, keeps the caret, and comes back after a reload of the cards', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=ready');
  await expect(page.locator('.acard')).toBeVisible(); // sample data is loaded
  await page.evaluate(async () => {
    const brain = await import('/brain.js'); const { J } = await import('/core.js');
    await brain.request('store.apply', { entity: 'card', op: 'insert', data: { id: 'mine', src: 'gmail', kind: 'email', tool: 'mail_reply', status: 'open', goal: '', title: 'Termin', why: '', to: 'Kim', cta: 'Antwort senden', acct: 'a', agent: 'main', thread: 't', file: '', draft: 'Dienstag passt.', fields: { thread: 't' } } });
    await brain.refresh('card');
    J.go('ready', { card: 'mine' });
  });
  const card = page.locator('.acard'), area = card.locator('.ac-ta');
  await card.locator('.ac-edit').click();
  await expect(area).toBeFocused();
  await area.evaluate((e) => e.setSelectionRange(0, 0));
  await page.keyboard.type('Hallo Kim, ');
  const stored = () => page.evaluate(async () => { const c = (await import('/brain.js')).read('card').find((x) => x.id === 'mine'); return [c.draft, c.fields.original]; });
  await expect.poll(stored).toEqual(['Hallo Kim, Dienstag passt.', 'Dienstag passt.']);
  await page.waitForTimeout(700); // the page has redrawn by now
  await page.keyboard.type('gern: '); // where the caret was, not at the end
  await expect(area).toHaveValue('Hallo Kim, gern: Dienstag passt.');
  await expect.poll(stored).toEqual(['Hallo Kim, gern: Dienstag passt.', 'Dienstag passt.']);
  await expect(card).not.toContainText('original:');

  // Already the first key is saved, not only the first pause: until then a newer draft could take the card.
  await area.fill('Dienstag passt.');
  await expect.poll(stored).toEqual(['Dienstag passt.', undefined]);
  await page.waitForTimeout(700);
  await area.press('End');
  const typing = page.keyboard.type(' und noch ein langer Satz', { delay: 90 });
  await expect.poll(stored, { timeout: 1200, intervals: [100] }).toEqual([expect.stringMatching(/^Dienstag passt\. ./), 'Dienstag passt.']);
  await typing;

  // Taken back, the page holds nothing on to: what the brain has now is shown.
  await area.fill('Dienstag passt.');
  await expect.poll(stored).toEqual(['Dienstag passt.', undefined]);
  await page.waitForTimeout(700);
  await page.evaluate(async () => { const { apply } = await import('/brain.js'); await apply({ entity: 'card', op: 'update', id: 'mine', data: { draft: 'Neue Antwort' } }); (await import('/core.js')).J.refresh(); });
  await expect(area).toHaveValue('Neue Antwort');
  expect(errs).toEqual([]);
});
