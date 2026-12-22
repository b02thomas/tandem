// The ask bar's menu: with every command and many skills it must stay between the chat header and the ask bar,
// work from the keyboard, and start skills whose names contain spaces.
import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

const LONG = 'Use only an enabled Outlook account selected by the user. Ask if unclear. Use mail_search to find unread messages. Summarize deadlines with th';
const SKILLS = [
  ...['calendar-hop', 'dreaming', 'goals', 'inbox-reply', 'invoice-filing', 'morning-brief', 'newsletter-cleanup', 'workout-plan'].map((name) => ({ name, description: `About ${name}.` })),
  ...Array.from({ length: 12 }, (_, i) => ({ name: `extra-${i + 1}`, description: LONG })),
  { name: 'Outlook · Inbox triage', description: LONG },
  { name: 'folder-only', description: 'Lives in the folder.', scope: 'folder' },
].map((s) => ({ scope: 'workspace', path: `Skills/${s.name}/SKILL.md`, ...s }));

async function open(page, size) {
  if (size) await page.setViewportSize(size);
  const errs = watchErrors(page);
  await page.goto('/?page=chat');
  await expect(page.locator('#page-h h1')).toHaveText('Tandem');
  await page.evaluate(async (skills) => {
    const { J } = await import('/core.js');
    J.loadSlashSkills = async () => skills;
    window.__sent = [];
    const send = J.chatSend;
    J.chatSend = (text) => { window.__sent.push(text); };
    window.__realSend = send;
  }, SKILLS);
  return { errs, input: page.locator('#ask-in'), menu: page.locator('#mention'), sel: page.locator('#mention [aria-selected="true"]') };
}

for (const size of [{ width: 1512, height: 920 }, { width: 900, height: 600 }, { width: 390, height: 844 }]) {
  test(`the menu stays inside the chat at ${size.width}x${size.height}`, async ({ page }) => {
    const { errs, input, menu, sel } = await open(page, size);
    await input.fill('/');
    await expect(menu.locator('.mn-o')).toHaveCount(12 + SKILLS.length);
    await page.waitForTimeout(250);
    const box = await menu.boundingBox(), ask = await page.locator('#ask').boundingBox(), head = await page.locator('#page-h').boundingBox();
    expect(box.height).toBeLessThanOrEqual(388);
    expect(box.y).toBeGreaterThanOrEqual(head.y + head.height);
    expect(box.y + box.height).toBeLessThanOrEqual(ask.y);
    expect(ask.y - box.y - box.height).toBeLessThan(16);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(size.width);
    const heights = await menu.locator('.mn-o').evaluateAll((els) => [...new Set(els.map((el) => el.offsetHeight))]);
    expect(heights).toEqual([32]);
    // The last entry is one key away and scrolls fully into view.
    await input.press('ArrowUp');
    await expect(sel).toHaveCount(1);
    const inView = await sel.evaluate((o) => { const l = o.closest('.mn-l').getBoundingClientRect(), r = o.getBoundingClientRect(); return r.top >= l.top && r.bottom <= l.bottom + 1; });
    expect(inView).toBe(true);
    expect(errs).toEqual([]);
  });
}

test('typing ranks names first, Enter picks, Esc closes and stays closed', async ({ page }) => {
  const { errs, input, menu, sel } = await open(page);
  await input.fill('/in');
  await expect(sel).toContainText('/inbox-reply');
  await input.press('Enter');
  await expect(input).toHaveValue('/inbox-reply ');
  await expect(menu).toBeHidden();

  await input.fill('/sta');
  await expect(sel).toContainText('/status');
  await input.press('Enter');
  expect(await page.evaluate(() => window.__sent)).toEqual(['/status']);
  await expect(input).toHaveValue('');

  // Typed out in full, one Enter sends.
  await input.fill('/goals');
  await expect(sel).toContainText('/goals');
  await input.press('Enter');
  expect(await page.evaluate(() => window.__sent)).toEqual(['/status', '/goals']);

  await input.fill('/');
  await input.press('Escape');
  await expect(menu).toBeHidden();
  await page.evaluate(async () => { const { J } = await import('/core.js'); J.refreshMentions(); });
  await expect(menu).toBeHidden();
  await input.fill('/n');
  await expect(menu).toBeVisible();
  await input.fill('/zzz');
  await expect(menu).toContainText('/zzz');
  await expect(menu.locator('.mn-o')).toHaveCount(0);
  expect(errs).toEqual([]);
});

test('a background refresh keeps the selection, and the scope switch filters', async ({ page }) => {
  const { errs, input, menu, sel } = await open(page);
  await input.fill('/');
  await expect(menu.locator('.mn-o')).toHaveCount(12 + SKILLS.length);
  await input.press('ArrowDown');
  await input.press('ArrowDown');
  await expect(sel).toContainText('/skill');
  await page.evaluate(async () => { const { J } = await import('/core.js'); J.refreshMentions(); });
  await expect(sel).toContainText('/skill');

  await menu.locator('[data-act="mention-scope"][data-v="skill"]').click();
  await expect(menu.locator('.mn-o')).toHaveCount(SKILLS.length);
  await expect(input).toBeFocused();
  await expect(menu.locator('.mn-o .t')).toHaveCount(1);
  await menu.locator('.mn-o', { hasText: '/goals' }).click();
  await expect(input).toHaveValue('/goals ');
  expect(errs).toEqual([]);
});

test('/model selects nothing until a letter is typed', async ({ page }) => {
  const { errs, input, menu, sel } = await open(page);
  await page.evaluate(async () => { const { J } = await import('/core.js'); J.loadSlashModels = async () => [{ id: 'gpt-x-mini', name: 'X mini' }, { id: 'gpt-x', name: 'X' }]; });
  await input.fill('/model ');
  await expect(menu.locator('.mn-o')).toHaveCount(3);
  await expect(sel).toHaveCount(0);
  await input.press('Enter');
  expect(await page.evaluate(() => window.__sent)).toEqual(['/model']);
  await input.fill('/model gpt-x');
  await expect(sel.locator('.n')).toHaveText('gpt-x');
  await input.press('Enter');
  expect(await page.evaluate(() => window.__sent)).toEqual(['/model', '/model gpt-x']);
  expect(errs).toEqual([]);
});

test('skills with spaces in their name start from the menu', async ({ page }) => {
  const { errs, input, sel } = await open(page);
  await input.fill('/triage');
  await expect(sel).toContainText('/Outlook · Inbox triage');
  await input.press('Enter');
  await expect(input).toHaveValue('/Outlook · Inbox triage ');
  await page.evaluate(() => window.__realSend('/Outlook · Inbox triage only today'));
  const sent = 'Use the skill "Outlook · Inbox triage" (read Skills/Outlook · Inbox triage/SKILL.md first and follow its steps): only today';
  await expect(page.locator('.stage')).toContainText(sent);
  expect(errs).toEqual([]);
});
