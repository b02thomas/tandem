import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

test('mail rendering modes (Smart Adaptive, Adaptive, Smart Digest) work in Settings and omit summary on short mails', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=inbox');
  await expect(page.locator('.ilist-b .th').first()).toBeVisible();

  await page.evaluate(async () => {
    const { apply, read } = await import('/brain.js');
    const { J } = await import('/core.js');
    for (const t of read('thread')) await apply({ entity: 'thread', op: 'delete', id: t.id });
    if (!J.S.sources.includes('gmail')) J.S.sources.push('gmail');
    await apply({
      entity: 'thread', op: 'insert', data: {
        id: 'short-mail', src: 'gmail', acct: 'ca_g', from: 'Anna <anna@example.com>',
        subj: 'Kurz gefragt', snip: 'Passt morgen 10 Uhr?',
        body: 'Hi, passt morgen 10 Uhr für einen kurzen Call? Grüße Anna',
        time: '2026-12-25T15:00:00Z', unread: true, score: 65, why: [], route: null,
      },
    });
    await apply({
      entity: 'thread', op: 'insert', data: {
        id: 'long-promo', src: 'gmail', acct: 'ca_g', from: 'Newsletter <news@promo.example>',
        subj: 'Weekly AI Digest & Deal', snip: 'This is a long promo newsletter',
        body: '<p>Hello reader, this week we compiled five detailed case studies on automation workflows, latency reduction, and cost benchmarks across production teams. Read the full breakdown and compare all metrics before Friday.</p><p><a href="https://promo.example/deal">Open full report</a></p><p>Another paragraph with extensive details about upcoming workshops, live Q&A sessions, community recordings, and bonus templates included for subscribers.</p><p>Unsubscribe or manage preferences anytime.</p>',
        time: '2026-12-25T14:00:00Z', unread: true, score: -30, why: [], route: null,
      },
    });
    await apply({
      entity: 'thread', op: 'insert', data: {
        id: 'rich-invoice', src: 'gmail', acct: 'ca_g', from: 'Billing <billing@vendor.example>',
        subj: 'Invoice #1042', snip: 'Paid $20',
        body: '<html><body><table><tr><td>Item</td><td>Price</td></tr><tr><td>Pro</td><td>$20</td></tr><tr><td>Tax</td><td>$0</td></tr><tr><td>Total</td><td>$20</td></tr></table></body></html>',
        time: '2026-12-25T13:00:00Z', unread: false, score: 25, why: [], route: 'finance',
      },
    });
    J.go('inbox');
  });

  // Default mode is Smart Adaptive Digest (Nr. 6):
  // 1) Short mail -> Clean Reader and NO summary bullets!
  await page.locator('.th[data-t="short-mail"]').click();
  await expect(page.locator('.mail-unified')).toHaveAttribute('data-mail-view', 'smart_adaptive');
  await expect(page.locator('.mail-unified')).toHaveAttribute('data-mail-layout', 'reader');
  await expect(page.locator('.mail-digest-bullets')).toHaveCount(0);

  // 2) Long promo mail -> shows summary bullets + clickable CTA pill + Unsubscribe & Block button
  await page.locator('.th[data-t="long-promo"]').click();
  await expect(page.locator('.mail-digest-bullets li').first()).toBeVisible();
  await expect(page.locator('.mail-digest [data-act="ib-mute"]')).toBeVisible();
  await expect(page.locator('.mail-cta-pill')).toHaveAttribute('target', '_blank');

  // 3) Rich HTML table invoice -> auto Layout Sheet without iframe title tooltip, popups allowed
  await page.locator('.th[data-t="rich-invoice"]').click();
  await expect(page.locator('.mail-unified')).toHaveAttribute('data-mail-layout', 'sheet');
  const frame = page.locator('iframe.mail-frame');
  await expect(frame).toBeVisible();
  expect(await frame.getAttribute('title')).toBeNull();
  expect(await frame.getAttribute('sandbox')).toContain('allow-popups');

  // Switch mode in Settings -> Darstellung to Adaptive Reader (Nr. 5) -> no summary even on long mail
  await page.evaluate(async () => { const { J } = await import('/core.js'); J.go('settings'); });
  await page.click('[data-act="set-tab"][data-v="appearance"]');
  await expect(page.locator('[data-act="set-mail-view"][data-v="smart_adaptive"]')).toHaveAttribute('aria-checked', 'true');
  await page.click('[data-act="set-mail-view"][data-v="adaptive"]');
  await expect(page.locator('[data-act="set-mail-view"][data-v="adaptive"]')).toHaveAttribute('aria-checked', 'true');

  await page.evaluate(async () => { const { J } = await import('/core.js'); J.go('inbox'); });
  await page.locator('.th[data-t="long-promo"]').click();
  await expect(page.locator('.mail-unified')).toHaveAttribute('data-mail-view', 'adaptive');
  await expect(page.locator('.mail-digest-bullets')).toHaveCount(0);
  await expect(page.locator('.mail-digest [data-act="ib-mute"]')).toBeVisible();

  // Switch to Smart Digest (Nr. 3) -> shows summary even on short mail
  await page.evaluate(async () => { const { J } = await import('/core.js'); await J.set({ mailView: 'digest' }); J.go('inbox'); });
  await page.locator('.th[data-t="short-mail"]').click();
  await expect(page.locator('.mail-unified')).toHaveAttribute('data-mail-view', 'digest');
  await expect(page.locator('.mail-digest-bullets li').first()).toBeVisible();

  // Mute & Block sender from long promo (destructive buttons arm on 1st click, execute on 2nd click)
  await page.locator('.th[data-t="long-promo"]').click();
  const muteBtn = page.locator('.mail-digest [data-act="ib-mute"]');
  await muteBtn.click();
  await expect(muteBtn).toHaveClass(/m-armed/);
  await muteBtn.click();
  await expect(page.locator('.th[data-t="long-promo"]')).toHaveCount(0);

  await page.evaluate(async () => { const { J } = await import('/core.js'); J.go('settings'); });
  await page.click('[data-act="set-tab"][data-v="sources"]');
  await expect(page.locator('[data-act="unmute-sender"][data-sender="news@promo.example"]')).toBeVisible();
  await page.click('[data-act="unmute-sender"][data-sender="news@promo.example"]');
  await expect(page.locator('[data-act="unmute-sender"][data-sender="news@promo.example"]')).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('selecting a truncated Outlook preview triggers mail.ensure_body and renders the full body', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=inbox');
  await expect(page.locator('.ilist-b .th').first()).toBeVisible();

  await page.evaluate(async () => {
    const { apply, read, reloadAll, useAdapter } = await import('/brain.js');
    const { fakeAdapter } = await import('/adapters/fake.js');
    const { J } = await import('/core.js');
    const fullText = 'Hallo Anna,\n\nvielen Dank für deine Nachricht.\n\nLeider können wir deinen Termin dieses Mal nicht wahrnehmen, melden uns aber Anfang nächster Woche mit einem neuen Vorschlag!';
    const preview = 'Hallo Anna,\n\nvielen Dank für deine Nachricht.\n\nLeider können wir deinen Termin dieses ';

    // Wrap a fake adapter so `mail.ensure_body` hydrates the thread just like the real brain does.
    const base = fakeAdapter();
    window.__ensureCalls = [];
    useAdapter({
      on: (ev, fn) => base.on(ev, fn),
      request: async (cmd, args) => {
        if (cmd === 'mail.ensure_body' && args?.id === 'outlook-trunc') {
          window.__ensureCalls.push(args.id);
          await base.request('store.apply', { entity: 'thread', op: 'update', id: 'outlook-trunc', data: { body: fullText } });
          return { ok: true, id: args.id, updated: true, length: fullText.length };
        }
        return base.request(cmd, args);
      },
    });
    await reloadAll();

    for (const t of read('thread')) await apply({ entity: 'thread', op: 'delete', id: t.id });
    if (!J.S.sources.includes('outlook')) J.S.sources.push('outlook');
    await apply({
      entity: 'thread', op: 'insert', data: {
        id: 'outlook-trunc', src: 'outlook', acct: 'ca_o', from: 'recruiting@example.com',
        subj: 'Deine Bewerbung', snip: preview.slice(0, 220), body: preview,
        time: '2026-12-23T15:03:09Z', unread: false, score: 0, why: [], route: null,
      },
    });
    J.go('inbox');
  });

  await expect(page.locator('.mail-reader-prose')).toContainText('Anfang nächster Woche mit einem neuen Vorschlag');
  expect(await page.evaluate(() => window.__ensureCalls)).toEqual(['outlook-trunc']);
  expect(errors).toEqual([]);
});
