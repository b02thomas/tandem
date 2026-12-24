// The Morning Briefing in the chat, its switch in the settings, and the browser icon.
import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

const card = (page) => page.locator('#msgs .brief-card');
const chat = async (page) => { const errors = watchErrors(page); await page.goto('/?page=chat'); await expect(page.locator('#page-h h1')).toHaveText('Tandem'); return errors; };
const slash = async (page) => { await page.locator('#ask-in').fill('/briefing '); await page.locator('#ask-in').press('Enter'); };
const put = (page, data) => page.evaluate(async (row) => {
  await (await import('/brain.js')).apply({ entity: 'message', op: 'insert', data: row });
  (await import('/core.js')).J.renderStage(true);
}, data);

test('/briefing asks the brain and shows one card, also when it is asked twice', async ({ page }) => {
  const errors = await chat(page);
  await slash(page);
  await expect(card(page)).toHaveCount(1);
  await expect(card(page).locator('.meta')).toHaveText('Dienstag, 22. Dezember · 14:22Morning Briefing');
  await expect(card(page).locator('.box p')).toHaveText(/^Bis zum Training/);
  await expect(card(page).locator('.box li')).toHaveCount(2);
  await expect(card(page).locator('.tcard-foot')).toHaveText('Stand: 14:22 Uhr · Gmail, Outlook, Kalender');
  await expect(card(page).locator('[data-act="open-browser"]')).toHaveCount(0);
  await expect(page.locator('#msgs .thinking')).toHaveCount(0);
  await slash(page);
  await expect(card(page)).toHaveCount(1);
  await card(page).locator('.tcard-cell').first().click();
  await expect(page.locator('#page-h h1')).toHaveText('Kalender');
  expect(errors).toEqual([]);
});

test('from another agent’s chat the briefing opens in Tandem’s chat', async ({ page }) => {
  await chat(page);
  await page.evaluate(async () => { const { J } = await import('/core.js'); J.go('chat', { agent: J.agents.find((a) => a.id !== 'main').id }); });
  await expect(page.locator('#page-h h1')).not.toHaveText('Tandem');
  await slash(page);
  await expect(page.locator('#page-h h1')).toHaveText('Tandem');
  await expect(card(page)).toHaveCount(1);
});

test('a closed card stays closed after a redraw', async ({ page }) => {
  await chat(page);
  await slash(page);
  await card(page).getByRole('button', { name: 'Schließen' }).click();
  await expect(card(page)).toHaveCount(0);
  await page.evaluate(async () => (await import('/core.js')).J.renderStage(true));
  await expect(card(page)).toHaveCount(0);
  expect(await page.evaluate(async () => (await import('/brain.js')).read('message').filter((m) => m.card?.kind === 'briefing').length)).toBe(0);
});

test('a failing briefing says so and leaves no thinking line', async ({ page }) => {
  await page.route('**/adapters/fake.js', async (route) => {
    const response = await route.fetch(), head = "'briefing.generate': () => {";
    const source = await response.text(); expect(source).toContain(head);
    await route.fulfill({ response, body: source.replace(head, `${head} throw { code: 'x', message: 'Speicher voll' };`) });
  });
  await chat(page);
  await slash(page);
  await expect(page.getByText('Das Briefing hat nicht geklappt')).toBeVisible();
  await expect(page.getByText('Speicher voll').first()).toBeVisible();
  await expect(page.locator('#msgs .thinking')).toHaveCount(0);
  await expect(card(page)).toHaveCount(0);
});

test('a briefing leaves the thinking line of a running agent alone', async ({ page }) => {
  await chat(page);
  await page.evaluate(async () => { const { J } = await import('/core.js'); J.agentRuns.main = 'run_x'; J.typing = 'main'; J.thinkLbl = 'Liest Mails'; J.renderStage(true); });
  await slash(page);
  await expect(card(page)).toHaveCount(1);
  await expect(page.locator('#msgs .thinking')).toContainText('Liest Mails');
});

test('while it is being made the app stays usable, and other agents keep their line', async ({ page }) => {
  await page.route('**/adapters/fake.js', async (route) => {
    const response = await route.fetch(), head = "'briefing.generate': () => {";
    const source = await response.text(); expect(source).toContain(head);
    await route.fulfill({ response, body: source.replace(head, `${head} globalThis.__end = (d) => emit("briefing", d); return { status: "running" };`) });
  });
  await chat(page);
  const other = await page.evaluate(async () => { const { J } = await import('/core.js'); return J.agents.find((a) => a.id !== 'main').id; });
  await slash(page);
  const line = page.locator('#msgs .thinking');
  await expect(line).toContainText('Stellt dein Briefing zusammen');
  await page.evaluate(async (id) => { const { J } = await import('/core.js'); J.agentRuns[id] = 'run_y'; J.typing = id; J.thinkLbl = 'Liest Mails'; J.renderStage(true); }, other);
  await expect(line).toContainText('Stellt dein Briefing zusammen');
  await page.evaluate(() => globalThis.__end({ status: 'failed', message: 'Speicher voll' }));
  await expect(page.getByText('Speicher voll').first()).toBeVisible();
  await expect(line).toHaveCount(0);
  await page.evaluate(async (id) => (await import('/core.js')).J.go('chat', { agent: id }), other);
  await expect(line).toContainText('Liest Mails');
});

test('a lost connection does not end it: the line stays, and a failure meanwhile is told', async ({ page }) => {
  await page.route('**/adapters/fake.js', async (route) => {
    const response = await route.fetch(), head = "'briefing.generate': () => {";
    const source = await response.text(); expect(source).toContain(head);
    await route.fulfill({ response, body: source.replace(head, `'briefing.get': () => ({ config: {}, latest: null, run: globalThis.__run }), ${head} globalThis.__again = () => emit('reconnect', {}); return globalThis.__run = { status: 'running' };`).replace("'briefing.get': () => ({ config: { enabled", "'briefing.old': () => ({ config: { enabled") });
  });
  await chat(page);
  await slash(page);
  const line = page.locator('#msgs .thinking');
  await expect(line).toContainText('Stellt dein Briefing zusammen');
  await page.evaluate(async () => { globalThis.__again(); await new Promise((r) => setTimeout(r, 200)); });
  await expect(line).toContainText('Stellt dein Briefing zusammen');
  await page.evaluate(() => { globalThis.__run = { status: 'failed', message: 'Speicher voll' }; globalThis.__again(); });
  await expect(page.getByText('Speicher voll').first()).toBeVisible();
  await expect(line).toHaveCount(0);
});

test('text from mails and an older card are shown as plain text', async ({ page }) => {
  await chat(page);
  await put(page, { id: 'm_new', agent: 'main', who: 'main', t: '07:30', text: '', card: { kind: 'briefing', dateLabel: 'Dienstag, 22. Dezember', timeLabel: '07:52', catchUp: true, lang: 'de', summary: '<img src=x onerror=alert(1)>', cells: [{ k: 'Kalender', v: '<b>x</b>', d: 'd', go: 'calendar' }], assessment: null, source: 'Stand: 07:52 Uhr', speech: 's' } });
  await expect(card(page).locator('.meta small')).toHaveText('Dienstag, 22. Dezember · 07:52 · nachgeholt');
  await expect(card(page).locator('.box')).toHaveText('<img src=x onerror=alert(1)>');
  await expect(card(page).locator('img, .v b')).toHaveCount(0);
  await put(page, { id: 'm_old', agent: 'main', who: 'main', t: '14:06', text: '', card: { kind: 'briefing', eyebrow: 'Morning Briefing · 14:06', title: '4 Termine · 84 ungelesen', summary: 'Hallo', speech: 'Hallo', gridTitle: 'Heute im Überblick', cells: [{ k: 'Kalender', v: '4 Termine', d: 'x' }], file: 'Workflows/daily-brief' } });
  await expect(card(page).last().locator('.meta')).toHaveText('Morning Briefing · 14:064 Termine · 84 ungelesen');
});

test('the settings switch between both versions, and the choice is kept', async ({ page }) => {
  await page.goto('/?page=settings');
  await page.locator('[data-act="set-tab"][data-v="chat"]').click();
  const pick = page.getByRole('radiogroup', { name: 'Morning Briefing' });
  await expect(pick.getByRole('radio', { name: /Mit Einordnung/ })).toHaveAttribute('aria-checked', 'true');
  await pick.getByRole('radio', { name: /Nur Fakten/ }).click();
  await expect(pick.getByRole('radio', { name: /Nur Fakten/ })).toHaveAttribute('aria-checked', 'true');
  await page.evaluate(async () => (await import('/core.js')).J.go('chat', { agent: 'main' }));
  await slash(page);
  await expect(card(page).locator('.box')).toHaveText(/^2 Termine heute, 3 ungelesene Mails/);
  await expect(card(page).locator('ol')).toHaveCount(0);
});

test('the browser button has the window icon, the language keeps the globe', async ({ page }) => {
  await chat(page);
  await expect(page.locator('.chat-actions [data-act="open-browser"] svg rect')).toHaveCount(1);
  await page.goto('/?page=settings');
  await expect(page.locator('[data-act="set-tab"][data-v="lang"] svg circle')).toHaveCount(1);
});
