import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

const mailCard = (id, extra = {}) => ({ entity: 'card', op: 'insert', data: {
  id, kind: 'action', src: 'outlook', goal: 'Agent main wants to run mail_send', title: `Mail ${id}`, why: 'Test', cta: 'Send mail',
  tool: 'mail_send', status: 'open', file: `Prepared/${id}.md`, to: 'a@example.com', draft: 'Hello', fields: {}, ...extra } });

const only = async (page, rows) => {
  await page.goto('/?page=home');
  await expect(page.locator('.fw li')).toHaveCount(7); // the data is loaded
  await page.evaluate(async (cards) => {
    const { apply, read } = await import('/brain.js'); const { J } = await import('/core.js');
    for (const c of read('card')) await apply({ entity: 'card', op: 'delete', id: c.id });
    for (const row of cards) await apply(row);
    J.go('ready');
  }, rows);
};
const status = (page, id) => page.evaluate(async (cid) => (await import('/brain.js')).read('card').find((c) => c.id === cid)?.status, id);

test('a card that failed says why and can be approved again', async ({ page }) => {
  const errors = watchErrors(page);
  await only(page, [mailCard('f1', { fields: { outcome: { state: 'failed', reason: 'Mailbox is full' } } })]);
  const note = page.locator('.acard .ac-outcome');
  await expect(note).toContainText('Mailbox is full');
  await expect(note).toHaveAttribute('role', 'status');
  await expect(page.locator('.acard .ac-fields')).toHaveCount(0); // the outcome is no detail of the action
  await expect(page.locator('[data-act="ac-done"]')).toHaveCount(0);
  await expect(page.locator('.ac-cta')).toContainText('Send mail');
  expect(errors).toEqual([]);
});

test('an unclear outcome asks to look first, and "it is done" settles it without sending again', async ({ page }) => {
  const errors = watchErrors(page);
  await only(page, [mailCard('u1', { fields: { outcome: { state: 'unclear', reason: 'raw english text', code: 'outcome_unknown' } } })]);
  await expect(page.locator('.acard .ac-outcome')).toContainText('Es kam keine eindeutige Antwort.');
  await expect(page.locator('.acard .ac-outcome')).toContainText('Ausgang unklar');
  await expect(page.locator('.acard .ac-outcome')).toContainText('Outlook');
  await expect(page.locator('.ac-cta')).toContainText('Wiederholen');
  await page.setViewportSize({ width: 390, height: 844 });
  const fits = await page.locator('.ac-cta').evaluate((el) => {
    const button = el.getBoundingClientRect(), box = el.closest('.acard').getBoundingClientRect();
    return el.scrollWidth <= el.clientWidth && button.right <= box.right;
  });
  expect(fits, 'the button stays inside the card and its text inside the button').toBe(true);
  await page.setViewportSize({ width: 1512, height: 920 });
  await page.locator('[data-act="ac-done"]').click();
  await expect.poll(() => status(page, 'u1')).toBe('done');
  await expect(page.locator('.undo-bar')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('an approved card is shown as running until its outcome is known', async ({ page }) => {
  const errors = watchErrors(page);
  await only(page, [mailCard('p1', { status: 'pending' }), mailCard('o1')]);
  await expect(page.locator('.ac-running')).toContainText('Mail p1');
  await expect(page.locator('.ac-running')).toContainText('wird ausgeführt');
  await expect(page.locator('.acard')).toHaveAttribute('data-card', 'o1');
  expect(errors).toEqual([]);
});
