// M23 (CONTRACTS §22): the Updates page, its follow-ups, Mission Control's top three and the new card kinds.
import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

const cards = (page) => page.evaluate(async () => (await import('/brain.js')).read('card').map((c) => ({ id: c.id, kind: c.kind, status: c.status })));
const readyBadge = (page) => page.locator('.si[data-go="ready"] .cnt').textContent();

test('a follow-up prepares one card in Prepared and leaves the update as it was', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=updates');
  const row = page.locator('[data-upd="upd_recovery"]');
  await expect(row).toContainText('Readiness 41 %');
  await expect(page.locator('.si[data-go="updates"] .cnt')).toHaveText('4'); // unread updates; the read goal is not counted
  const before = await row.innerText();
  const badge = Number(await readyBadge(page));
  await row.locator('[data-act="upd-act"]').click();
  await expect(row.locator('[data-upd-card]')).toContainText('Card prepared');
  await expect.poll(() => readyBadge(page).then(Number)).toBe(badge + 1);
  expect((await cards(page)).filter((c) => c.kind === 'plan_adjust')).toHaveLength(1);
  expect(await page.evaluate(async () => (await import('/brain.js')).request('updates.act', { id: 'upd_recovery' }))).toEqual({ card: 'upd-upd_recovery', created: false });
  expect((await cards(page)).filter((c) => c.kind === 'plan_adjust')).toHaveLength(1);
  expect((await row.innerText()).replace('Card prepared', '').replace('Make today lighter', '')).toBe(before.replace('Make today lighter', ''));
  await page.locator('#stage').screenshot({ path: '../docs/phase-3/shots/updates.png' });

  await row.locator('[data-upd-card]').click();
  await expect(page.locator('.acard .pill')).toHaveText('Lighter session');
  await expect(page.locator('.acard')).toContainText('Easy strength · 25 min');
  expect(errs).toEqual([]);
});

test('filters, a page follow-up, read and read all', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=updates');
  await page.click('[data-act="upd-area"][data-v="finance"]');
  await expect(page.locator('[data-upd]')).toHaveCount(1);
  await page.click('[data-act="upd-area"][data-v="health"]');
  await expect(page.locator('[data-upd]')).toHaveCount(1);
  await page.click('[data-act="upd-area"][data-v="all"]');
  await expect(page.locator('[data-upd]')).toHaveCount(5);
  await page.locator('[data-upd="upd_run"] [data-act="upd-read"]').click();
  await expect(page.locator('.si[data-go="updates"] .cnt')).toHaveText('3');
  await page.click('[data-act="upd-read-all"]');
  await expect(page.locator('.si[data-go="updates"] .cnt')).toHaveCount(0);
  await page.locator('[data-upd="upd_syncfail"] [data-act="upd-act"]').click();
  await expect(page.locator('#health-sources')).toBeVisible(); // go: apps
  expect(errs).toEqual([]);
});

test('Stage Mode updates design, Top 3 preview pane, and Open chat agent routing', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=updates');
  const feed = page.locator('.ufeed[data-updates]');
  await expect(feed).toBeVisible();
  await expect(feed).toHaveCSS('max-width', '780px');

  // Stage Mode area colors match the design spec
  expect(await page.locator('[data-upd="upd_goal"]').evaluate((el) => el.style.getPropertyValue('--upd-c').trim())).toBe('#6366F1');
  expect(await page.locator('[data-upd="upd_recovery"]').evaluate((el) => el.style.getPropertyValue('--upd-c').trim())).toBe('#EC4899');
  expect(await page.locator('[data-upd="upd_renew"]').evaluate((el) => el.style.getPropertyValue('--upd-c').trim())).toBe('#10B981');
  expect(await page.locator('[data-upd="upd_run"]').evaluate((el) => el.style.getPropertyValue('--upd-c').trim())).toBe('#0EA5E9');
  expect(await page.locator('[data-upd="upd_syncfail"]').evaluate((el) => el.style.getPropertyValue('--upd-c').trim())).toBe('#F59E0B');

  // Right context pane shows Mission Control Top 3 preview without breaking feed counts
  await expect(page.locator('[data-updates-top3] [data-upd-preview]')).toHaveCount(3);
  await expect(page.locator('[data-upd]')).toHaveCount(5);

  // Follow-up card shows green done state once prepared
  await page.locator('[data-upd="upd_recovery"] [data-act="upd-act"]').click();
  await expect(page.locator('[data-upd="upd_recovery"] [data-upd-card]')).toHaveClass(/\bdone\b/);

  // Open chat on a role-agent update routes straight to that agent's chat thread
  await page.locator('[data-upd="upd_run"] [data-act="upd-act"]').click();
  await expect(page.locator('#page-h h1')).toHaveText('Verein-Assistent');
  expect(errs).toEqual([]);
});

test('Mission Control shows the top three unread updates: system, then health, then finance', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=home');
  const top = page.locator('[data-top-updates] [data-upd]');
  await expect(top).toHaveCount(3);
  expect(await top.evaluateAll((els) => els.map((e) => e.dataset.upd))).toEqual(['upd_syncfail', 'upd_recovery', 'upd_renew']);
  expect(errs).toEqual([]);
});

const KINDS = {
  workout_plan: ['Week plan', { days: [{ day: 0, sport: 'strength', title: 'Upper body', dur: 60 }, { day: 3, sport: 'run', title: 'Easy run', dur: 40 }], personalised: true }, 'Upper body'],
  plan_adjust: ['Lighter session', { workout: 'w4', from: 'Lower Strength · 50 min', to: 'Easy strength · 25 min', dur: 25, reason: 'Readiness 41 %' }, 'Easy strength · 25 min'],
  folder_migration: ['Folders', { renames: [{ from: '/w/_context', to: '/w/context' }], conflicts: [], rewrites: [] }, '1 folder'],
  subscription_add: ['Subscription', { name: 'Figma', price: 15, cycle: 'mo', next: '2027-01-10' }, 'Figma'],
  scope_grant: ['Agent access', { path: '/Users/me/Notes/plan.md', access: 'read', context: true }, 'Notes/plan.md'],
  harness_install: ['Install CLI', { harness: 'Codex', install: 'npm install -g @openai/codex' }, 'npm install -g @openai/codex'],
};

test('every new card kind has its label and its body in Prepared', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=home&fresh=1');
  await expect(page.locator('#stage')).not.toBeEmpty(); // the adapter is ready before the store is written
  for (const [kind, [label, fields, shows]] of Object.entries(KINDS)) {
    await page.evaluate(async ({ kind, fields }) => {
      const { apply, read } = await import('/brain.js');
      for (const c of [...read('card')]) await apply({ entity: 'card', op: 'delete', id: c.id });
      await apply({ entity: 'card', op: 'insert', data: { id: `k-${kind}`, kind, app: 'tandem', agent: 'main', status: 'open', title: `A ${kind} card`, why: 'Render test', cta: 'Approve', tool: 'x', goal: 'Test', fields } });
      (await import('/core.js')).J.go('ready');
    }, { kind, fields });
    const card = page.locator(`.acard[data-card="k-${kind}"]`);
    await expect(card.locator('.pill'), kind).toHaveText(label);
    await expect(card, kind).toContainText(shows);
  }
  expect(errs).toEqual([]);
});
