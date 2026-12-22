import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

const thread = (id, time, score) => ({ entity: 'thread', op: 'insert', data: { id, src: 'gmail', acct: 'a', from: id, subj: id, snip: '', body: '', time, unread: true, score, why: [], route: null } });

test('the inbox lists the newest mail first in every tab, and a range picks what is shown', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=inbox');
  await expect(page.locator('.ilist-b .th').first()).toBeVisible();
  await page.evaluate(async (rows) => {
    const { apply, read } = await import('/brain.js'); const { J } = await import('/core.js');
    for (const t of read('thread')) await apply({ entity: 'thread', op: 'delete', id: t.id });
    for (const row of rows) await apply(row);
    if (!J.S.sources.includes('gmail')) J.S.sources.push('gmail');
    J.go('inbox');
  }, [
    thread('old-high', '2026-12-20T08:00:00Z', 90),
    thread('newest-low', '2026-12-22T13:15:00Z', 0),
    // Later on the clock but earlier in time than the one above.
    thread('offset', '2026-12-22T14:00:00+02:00', 80),
    thread('epoch', '1797760800', 75), // 2026-12-20T10:00Z, as Gmail sometimes gives it
  ]);
  const order = () => page.locator('.ilist-b .th').evaluateAll((rows) => rows.map((r) => r.dataset.t));
  await page.locator('[data-act="ib-tab"][data-v="all"]').click();
  expect(await order()).toEqual(['newest-low', 'offset', 'epoch', 'old-high']);
  await page.locator('[data-act="ib-tab"][data-v="priority"]').click();
  expect(await order()).toEqual(['offset', 'epoch', 'old-high']);

  await page.locator('[data-act="ib-tab"][data-v="all"]').click();
  await page.locator('[data-act="ib-select-mode"]').click();
  await page.locator('.th[data-t="newest-low"]').click();
  await page.locator('.th[data-t="epoch"]').click({ modifiers: ['Shift'] });
  await expect(page.locator('.th.checked')).toHaveCount(3);
  await expect(page.locator('.th[data-t="old-high"]')).not.toHaveClass(/checked/);
  expect(errors).toEqual([]);
});

test('Apps says in plain words why a mailbox or calendar is not being updated', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=home');
  await expect(page.locator('.fw li')).toHaveCount(7); // the data is loaded
  await page.evaluate(async () => {
    const { apply, read, setSettings } = await import('/brain.js'); const { J } = await import('/core.js');
    for (const c of read('connection')) await apply({ entity: 'connection', op: 'delete', id: c.id });
    await apply({ entity: 'connection', op: 'insert', data: { id: 'outlook', access: 'read', accts: [{ n: 'Arbeit', on: true, connectedAccountId: 'ca_1' }] } });
    await setSettings({
      'mailWatch.outlook.ca_1': true,
      'mailWatch.outlook.ca_1.status': { error: 'missing_key', failures: 4, success: '2026-12-22T09:05:00+01:00' },
      'calendarWatch.outlookcalendar.ca_1.status': { success: '2026-12-22T14:00:00+01:00', changed: 2 },
    });
    await J.set({ 'ui.lang': 'de' }); J.go('apps');
  });
  const card = page.locator('.sync-line');
  await expect(card).toHaveCount(2);
  await expect(card.nth(0)).toContainText('Composio-Schlüssel');
  await expect(card.nth(0)).toContainText('Zuletzt aktuell');
  await expect(card.nth(0)).not.toContainText('missing_key');
  await expect(card.nth(1)).toContainText('Kalender');
  await expect(card.nth(1)).toContainText('alle 15 min');
  expect(errors).toEqual([]);
});
