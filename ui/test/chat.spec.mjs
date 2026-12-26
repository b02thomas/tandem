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

test('long-running agent uses T3 Code Work-Log, Preset-First Zugriff with secret opt-in, Ghost Mic + Arrow-Up composer, and inline spawn mode card', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=chat');
  await expect(page.locator('#msgs')).toBeVisible();

  // Ghost Mic-Pill + Circular Arrow-Up composer reacts to input
  const micBtn = page.locator('#ask-talk-kbd.ask-mic');
  const sendBtn = page.locator('#ask-send.ask-send');
  await expect(micBtn).toBeVisible();
  await expect(sendBtn).toBeVisible();
  await expect(sendBtn).not.toHaveClass(/\bis-ready\b/);
  await page.locator('#ask-in').fill('Test');
  await expect(sendBtn).toHaveClass(/\bis-ready\b/);
  await page.locator('#ask-in').fill('');
  await expect(sendBtn).not.toHaveClass(/\bis-ready\b/);

  await page.evaluate(async () => {
    const { J } = await import('/core.js');
    J.typing = 'main';
    J.chatRunThreads['run_long_1'] = 'main';
    const emit = (kind, data) => J._handleRunEvent({ runId: 'run_long_1', thread: 'main', agent: 'main', kind, data });
    for (let i = 1; i <= 10; i++) {
      emit('step', { tool: 'shell.run', args: { command: `status --step ${i}` }, status: 'running' });
      emit('step', { tool: 'shell.run', status: 'done', result: `${i} Zeilen` });
    }
    emit('step', { tool: 'fs_read', args: { path: '~/Projects/demo-app/README.md' }, status: 'running' });
    emit('progress', { text: 'Ich prüfe gerade die letzten Dateien …' });
  });

  // T3 Code Work-Log stays visible right inside the live streaming message
  const t3 = page.locator('#msgs .msg.live [data-fl-run="main"]');
  await expect(t3).toBeVisible();
  await expect(t3.locator('.t3-shimmer')).toContainText('README.md');
  await expect(page.locator('#msgs .msg.live .m-text')).toContainText('Ich prüfe gerade die letzten Dateien');

  // Expand live work-log rail and verify all 11 entries render cleanly
  const liveHead = t3.locator('[data-act="chat-live-steps"]');
  await expect(liveHead).toContainText('11');
  await liveHead.click();
  await expect(liveHead).toHaveAttribute('aria-expanded', 'true');
  await expect(t3.locator('[data-fl-log].open .t3-entry')).toHaveCount(11);
  await expect(t3.locator('[data-fl-log] .t3-entry.run')).toHaveCount(1);

  // Finish run cleanly
  await page.evaluate(async () => {
    const { J } = await import('/core.js');
    J._handleRunEvent({ runId: 'run_long_1', thread: 'main', agent: 'main', kind: 'result', data: { text: 'Fertig.' } });
  });
  await expect(page.locator('#msgs .msg.live')).toHaveCount(0);

  // Preset-First Tandem · Zugriff modal: OS-dynamic presets (no hardcoded orca/git), toggles, folders, secret opt-in
  await page.locator('#page-h [data-act="chat-access"]').click();
  const dlg = page.locator('dialog.chat-access');
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('[data-chip="sandbox-pill"]')).toContainText('Mac · Direkt');
  await expect(dlg.locator('.ca-presets')).not.toContainText(/\borca\b|\bgit\b/i);
  await expect(dlg.locator('[data-chip="terminal"]')).toHaveText('Erlaubt');
  await expect(dlg.locator('[data-chip="machine_read"]')).toHaveText('Erlaubt');

  // Switch preset to Strikt Offline and back to host_cli
  await dlg.locator('[data-ca-preset="strict"]').click();
  await expect(dlg.locator('[data-chip="terminal"]')).toHaveText('Gesperrt');
  await expect(dlg.locator('[data-chip="network"]')).toHaveText('Gesperrt');
  await dlg.locator('[data-ca-preset="host_cli"]').click();
  await expect(dlg.locator('[data-chip="terminal"]')).toHaveText('Erlaubt');
  await expect(dlg.locator('[data-chip="network"]')).toHaveText('Erlaubt');

  // Add a custom folder and remove it
  await dlg.locator('[data-ca-path]').fill('~/Projects/demo-app');
  await dlg.locator('[data-ca-add]').click();
  await expect(dlg.locator('[data-chip="read"]')).toContainText('~/Projects/demo-app');
  await dlg.locator('[data-scope-rm="read"][data-path="~/Projects/demo-app"]').click();
  await expect(dlg.locator('[data-chip="read"]')).not.toContainText('~/Projects/demo-app');

  // Opt-in Geschützte Bereiche requires explicit confirmation
  await dlg.locator('[data-ca-sec-toggle]').click();
  await expect(dlg.locator('.ca-sec-panel')).toBeVisible();
  await dlg.locator('[data-ca-secret="env"]').click();
  await expect(dlg.locator('[data-ca-secret-ok="env"]')).toBeVisible();
  await dlg.locator('[data-ca-secret-ok="env"]').click();
  await expect(dlg.locator('[data-chip="protection"]')).toContainText('env');
  await dlg.locator('form button').click();
  await expect(dlg).toHaveCount(0);

  // Inline spawn_agent approval card with 1-click Mode selector
  await page.evaluate(async () => {
    const { apply } = await import('/brain.js');
    const { J } = await import('/core.js');
    await apply({
      entity: 'card', op: 'insert',
      data: {
        id: 'c_spawn_demo', kind: 'spawn_agent', src: 'tandem', status: 'open',
        tool: 'agent.spawn', title: 'Code Scout mit Terminal & Web starten',
        goal: 'Neuen Coding-Agenten starten', why: 'Agent benötigt Terminal & Netzwerk.',
        cta: 'Agent starten', file: 'Prepared/spawn-demo.md',
        fields: { name: 'Code Scout', project: 'DemoApp', network: true, terminal: true, worktree: false },
      },
    });
    await apply({
      entity: 'message', op: 'insert',
      data: { id: 'msg-spawn-card', agent: 'main', who: 'main', t: '10:02', text: 'Ich möchte einen Coding-Agenten starten:', card: { kind: 'approval', cardId: 'c_spawn_demo' } },
    });
    J.renderStage(true);
  });
  const spawnCard = page.locator('#msgs .chat-acard-wrap .acard[data-card="c_spawn_demo"]');
  await expect(spawnCard).toBeVisible();
  await expect(spawnCard.locator('.ac-spawn-mode.on')).toContainText('CLI');
  await spawnCard.locator('.ac-spawn-mode[data-m="coding"]').click();
  await expect(spawnCard.locator('.ac-spawn-mode.on')).toContainText('Coding');
  await expect(spawnCard.locator('.ac-spawn-pills')).toContainText('Worktree');
  expect(errors).toEqual([]);
});

test('unified Tandem & Orca Agent-Lanes card renders both providers with inline steer and read', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=chat');
  await expect(page.locator('#msgs')).toBeVisible();

  await page.locator('#page-h [data-act="chat-live-agents"]').click();
  const card = page.locator('#msgs .al-card').last();
  await expect(card).toBeVisible();
  await expect(card.locator('.al-row .al-src.tandem').first()).toHaveText('Tandem');
  const orcaRow = card.locator('.al-row', { hasText: 'Pull request review' });
  await expect(orcaRow).toBeVisible();
  await expect(orcaRow.locator('.al-src.orca')).toHaveText('Orca');
  // Steer an Orca agent inline
  await orcaRow.locator('[data-act="al-steer"]').click();
  const steerInp = card.locator('.al-steer-box input');
  await expect(steerInp).toBeVisible();
  await steerInp.fill('Bitte zuerst Tests prüfen');
  await card.locator('[data-act="al-send"]').click();
  await expect(card.locator('.al-steer-box')).toHaveCount(0);
  // Read output inline
  await orcaRow.locator('[data-act="al-read"]').click();
  await expect(card.locator('.al-out')).toContainText('PR #452');
  expect(errors).toEqual([]);
});
