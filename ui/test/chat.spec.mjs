import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

test('chat streams an adapter reply and routes an @mention to a lane', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=chat');
  await expect(page.locator('#page-h h1')).toHaveText('Tandem');
  const input = page.locator('#ask-in');
  await input.fill('What is happening today?');
  await input.press('Enter');
  await expect(page.locator('.msg.live')).toContainText('Heute noch', { timeout: 5000 });
  await expect(page.locator('.msg.live')).toHaveCount(0, { timeout: 3000 });
  await expect(page.locator('#msgs')).toContainText('Heute noch: 19:00 Vorstandssitzung');

  await input.fill('@Fitness Coach plan my long run on Saturday');
  await input.press('Enter');
  const handoff = page.locator('#msgs .subcard.xpl').filter({ hasText: 'Fitness Coach' });
  await expect(handoff).toBeVisible({ timeout: 5000 });
  await expect(handoff.locator('.pill')).toContainText(/Done|Fertig/, { timeout: 10000 });
  expect(errors).toEqual([]);
});

test('chat shows F2 Fokuszeile with Fund-Tag, folds steps on reply, and renders inline .acard approval cards', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=chat');
  await expect(page.locator('#page-h h1')).toHaveText('Tandem');
  const input = page.locator('#ask-in');
  await input.fill('Was steht heute an?');
  await input.press('Enter');
  await expect(page.locator('#msgs')).toContainText('Heute noch', { timeout: 5000 });
  await expect(page.locator('.msg.live')).toHaveCount(0, { timeout: 3000 });

  // Completed reply folds steps behind a quiet toggle instead of noisy chips
  const fold = page.locator('#msgs .xsum[data-act="chat-fold-steps"]').last();
  await expect(fold).toBeVisible({ timeout: 5000 });
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'true');

  // Inline approval message uses the existing .acard design from ready.js
  await page.evaluate(async () => {
    const { apply, read } = await import('/brain.js');
    const { J } = await import('/core.js');
    const firstCard = read('card').find((c) => c.status === 'open');
    await apply({
      entity: 'message', op: 'insert',
      data: { id: 'inline-acard-1', agent: 'main', who: 'main', t: '09:58', text: 'Soll ich diese Antwort senden?', card: { kind: 'approval', cardId: firstCard.id } },
    });
    J.renderStage(true);
  });
  await expect(page.locator('#msgs .chat-acard-wrap .acard')).toBeVisible();
  const editBtn = page.locator('#msgs .chat-acard-wrap .acard [data-act="ac-edit"]');
  await expect(editBtn).toBeVisible();
  await editBtn.click();
  await expect(page.locator('#msgs .chat-acard-wrap .acard textarea.ac-ta')).toBeVisible();
  expect(errors).toEqual([]);
});

test('chat header has one unified + Neuer Chat button and handles 10+ threads cleanly in popover', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=chat');
  await expect(page.locator('#page-h h1')).toHaveText('Tandem');

  // No duplicate "+ Thread" or legacy new-chat-ctx button
  await expect(page.locator('#page-h [data-act="new-chat-ctx"]')).toHaveCount(0);
  await expect(page.locator('#page-h [data-act="chat-thread-new"]')).toHaveCount(1);

  // Create 9 additional threads (total 10 active)
  await page.evaluate(async () => {
    const { request } = await import('/brain.js');
    for (let i = 1; i <= 9; i++) {
      await request('chat.thread_create', { agent: 'main', title: `Thema ${i}`, switch: i === 9 });
    }
  });

  const popBtn = page.locator('#page-h [data-act="chat-threads-pop"]');
  await expect(popBtn).toBeVisible({ timeout: 5000 });
  await expect(popBtn).toContainText('10');
  await popBtn.click();

  // Search filter appears (>5 threads) and newest thread is at top
  const filterInp = page.locator('#pop [data-in="chat-thread-filter"]');
  await expect(filterInp).toBeVisible();
  await expect(page.locator('#pop .tpop-row').first()).toContainText('Thema 9');

  await filterInp.fill('Thema 3');
  await expect(page.locator('#pop .tpop-row')).toHaveCount(1);
  await expect(page.locator('#pop .tpop-row').first()).toContainText('Thema 3');

  // Clear filter and archive older threads (>8 threads shows prune action)
  await filterInp.fill('');
  const pruneBtn = page.locator('#pop [data-act="chat-threads-prune"]');
  await expect(pruneBtn).toBeVisible();
  await pruneBtn.click();

  // Should keep newest 5 threads (including active Thema 9)
  await expect(popBtn).toContainText('5');
  expect(errors).toEqual([]);
});

test('legacy assistant messages use the identity of their chat agent', async ({ page }) => {
  await page.goto('/?page=chat');
  await expect(page.locator('#msgs')).toBeVisible();
  const agents = await page.evaluate(async () => {
    const { J } = await import('/core.js');
    const { apply } = await import('/brain.js');
    const main = J.allAgents.find(agent => agent.id === 'main');
    const other = J.agents.find(agent => agent.id !== 'main');
    for (const agent of [main, other]) {
      await apply({ entity: 'message', op: 'insert', data: {
        id: 'legacy-author-' + agent.id, agent: agent.id, who: 'assistant',
        t: '08:00', text: 'Legacy message from ' + agent.id,
      } });
    }
    return [main, other];
  });
  const assertAuthor = agent => expect(page.locator('#msgs .msg')
    .filter({ hasText: 'Legacy message from ' + agent.id }).locator('.m-meta b')).toHaveText(agent.name);
  await assertAuthor(agents[0]);
  await page.evaluate(async id => {
    const { J } = await import('/core.js');
    J.S.agent = id;
    J.renderStage(true);
  }, agents[1].id);
  await assertAuthor(agents[1]);
});

test('assistant messages render rich markdown, keep @mentions, and clean up word blur spans', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=chat');
  await expect(page.locator('#msgs')).toBeVisible();

  await page.evaluate(async () => {
    const { J } = await import('/core.js');
    const { apply } = await import('/brain.js');
    const rich = [
      '### Projektübersicht · Reisen',
      '',
      'Ich habe @First informiert und `context/trip.md` geprüft. <script>window.__xss=1</script>',
      '',
      '- **Mail:** Entwurf bereit für user@example.com',
      '- **Aufgaben:**',
      '  - Flüge *vergleichen*',
      '',
      '| Bereich | Status | Zuständig |',
      '| --- | --- | --- |',
      '| Recherche | Bereit | @First |',
      '',
      '```bash',
      'ls ~/Tandem/Projekte/Reisen/',
      '```',
    ].join('\n');
    await apply({
      entity: 'message', op: 'insert',
      data: { id: 'rich-md-1', agent: J.S.agent, who: J.S.agent, t: '16:18', text: rich },
    });
    J.renderStage(true);
  });

  const msg = page.locator('#msgs .msg').filter({ hasText: 'Projektübersicht · Reisen' }).last();
  await expect(msg.locator('.m-text.md h4')).toHaveText('Projektübersicht · Reisen');
  await expect(msg.locator('.m-text.md strong').first()).toHaveText('Mail:');
  await expect(msg.locator('.m-text.md ul ul li em')).toHaveText('vergleichen');
  await expect(msg.locator('.m-text.md p code')).toHaveText('context/trip.md');
  await expect(msg.locator('.m-text.md pre code')).toContainText('ls ~/Tandem/Projekte/Reisen/');
  await expect(msg.locator('.m-text.md table th')).toHaveText(['Bereich', 'Status', 'Zuständig']);
  await expect(msg.locator('.m-text.md table td .at')).toHaveText('@First');
  await expect(msg.locator('.m-text.md')).not.toContainText('**Mail:**');
  // Email addresses must not be broken into @mentions
  await expect(msg.locator('.m-text.md .at')).toHaveCount(2);
  // XSS payload stayed escaped text, never executed
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  // Word-blur spans unwrap automatically so nothing stays blurred in WebKit
  await expect(msg.locator('.m-w')).toHaveCount(0, { timeout: 2500 });
  expect(errors).toEqual([]);
});

test('sidebar preserves scroll position when switching between projects', async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1280, height: 560 });
  await page.goto('/?page=projects');
  await expect(page.locator('#side .side-b')).toBeVisible();

  // Add enough projects so .side-b reliably overflows even on taller layouts
  const targetId = await page.evaluate(async () => {
    const { apply } = await import('/brain.js');
    const { J } = await import('/core.js');
    for (let i = 1; i <= 8; i++) {
      await apply({
        entity: 'project', op: 'insert',
        data: { id: `scroll-proj-${i}`, name: `Projekt ${i}`, mono: `P${i}`, kw: [] },
      });
    }
    J.refresh();
    return 'scroll-proj-7';
  });

  const sideBody = page.locator('#side .side-b');
  const scrolledBefore = await sideBody.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  expect(scrolledBefore).toBeGreaterThan(40);

  await page.locator(`#side [data-act="proj"][data-p="${targetId}"]`).click();
  await expect(page.locator(`#side [data-act="proj"][data-p="${targetId}"]`)).toHaveClass(/\bon\b/);
  const scrolledAfter = await sideBody.evaluate((el) => el.scrollTop);
  expect(Math.abs(scrolledAfter - scrolledBefore)).toBeLessThanOrEqual(4);
  expect(errors).toEqual([]);
});
