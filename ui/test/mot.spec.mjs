import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

// Ported from design/tests/mot.mjs (T4.4).
test('motion layer across pages', async ({ page }) => {
  test.setTimeout(120000);
  const p = page;
  const errs = watchErrors(page);
  await p.goto('/?page=home');
  await test.step('logo in rail', async () => {
    await p.click('#top [data-act="toggle-side"]');
    const logo = p.locator('.rail-logo img');
    await expect(logo).toBeVisible();
    await expect(logo).toHaveAttribute('src', /\/assets\/tandem\.svg$/);
    await logo.evaluate(image => image.decode());
    await p.click('.rail-logo');
  });
  await test.step('toast deck', async () => {
    await p.click('[data-act="notif"]');
    await expect(p.locator('[data-act="notif-demo"]')).toHaveCount(0);
    await p.evaluate(async () => {
      const { J } = await import('/core.js');
      [
        { kind: 'priority', title: 'Priority · Studium', body: 'Klausurtermin IoT verschoben.', go: 'inbox', thread: 't8' },
        { kind: 'guardrail', title: 'Recovery guardrail', body: 'Sleep 6.2h.', go: 'health' },
        { kind: 'suggestion', title: 'New automation suggestion', body: 'Auto-file Hetzner invoices.', go: 'automations' },
        { kind: 'renewal', title: 'Renewal in 6 days', body: 'Domain jarvis.dev renews Dec 15.', go: 'finance' },
      ].forEach((n, i) => setTimeout(() => J.notify(n), i * 650));
    });
    await p.click('[data-act="notif"]').catch(() => {});
    await p.waitForTimeout(2700);
    await p.hover('#toasts .toast');
    await p.waitForTimeout(400);
    await p.mouse.move(700, 500);
  });
  await test.step('dialog zoom', async () => { await p.goto('/?page=calendar'); await p.waitForTimeout(500); await p.click('[data-dlg="event"]'); await p.waitForTimeout(120); await p.waitForTimeout(300); await p.click('[data-act="dlg-x"]'); await p.waitForTimeout(300); if (await p.$('#modal.open')) throw new Error('still open'); });
  await test.step('seg slide', async () => { await p.click('[data-act="cal-view"][data-v="agenda"]'); await p.waitForTimeout(80); await p.waitForTimeout(300); await p.click('[data-act="cal-view"][data-v="week"]'); await p.waitForTimeout(300); });
  await test.step('drawer push + destroy twice', async () => { await p.click('.ev[data-e="e6"]'); await p.waitForTimeout(450); await p.click('[data-act="cal-del"]'); await p.waitForTimeout(200); const t = await p.textContent('[data-act="cal-del"]'); if (!/Click again/.test(t)) throw new Error('not armed: ' + t); await p.click('[data-act="cal-del"]'); await p.waitForTimeout(500); if (await p.$('.ev[data-e="e6"]')) throw new Error('not deleted'); if (await p.$('#modal.open')) throw new Error('dialog shown'); });
  await test.step('popover', async () => { await p.click('[data-act="ws-menu"]'); await p.waitForTimeout(250); await p.keyboard.press('Escape'); await p.mouse.click(900, 500); await p.waitForTimeout(200); });
  await test.step('palette filter', async () => { await p.keyboard.press('Meta+k'); await p.waitForTimeout(200); await p.keyboard.type('fin'); await p.waitForTimeout(250); await p.keyboard.press('Escape'); });
  await test.step('chat handoff', async () => { await p.goto('/?page=chat'); await p.waitForTimeout(500); await p.fill('#ask-in', '@Fitness Coach plan my long run on Saturday'); await p.press('#ask-in', 'Enter'); await p.waitForTimeout(400); await p.waitForTimeout(1250); await p.waitForTimeout(3000); });
  await test.step('chat reply words + steps', async () => { await p.fill('#ask-in', 'was steht heute an?'); await p.press('#ask-in', 'Enter'); await p.waitForTimeout(1300); await p.waitForTimeout(2200); const fold = p.locator('.xsum[data-act="chat-fold-steps"], .m-sum').last(); await expect(fold).toBeVisible(); await fold.click(); await p.waitForTimeout(200); });
  // The orb no longer types a demo transcript (6a0f43f): a click starts listening, a second click stops it.
  await test.step('voice', async () => { await p.goto('/?page=calendar'); await p.waitForTimeout(500); await p.click('#orb'); await expect(p.locator('#orb')).toHaveClass(/listening/); await p.click('#orb', { force: true }); await expect(p.locator('#orb')).not.toHaveClass(/listening/); });
  await test.step('inbox send collapse', async () => { await p.goto('/?page=inbox'); await p.waitForTimeout(500); await p.click('.th[data-t="t1"]').catch(() => {}); await p.waitForTimeout(300); await p.click('[data-act="ib-send"]'); await p.waitForTimeout(450); await p.waitForTimeout(800); });
  await test.step('finance file chip', async () => { await p.goto('/?page=finance'); await p.waitForTimeout(500); const f = await p.$('[data-act="fn-file"]'); if (f) { await f.click(); await p.waitForTimeout(300); await p.waitForTimeout(900); } });
  await test.step('automations run + sugg', async () => { await p.goto('/?page=automations'); await p.waitForTimeout(600); const r = await p.$('[data-act="auto-run"]'); if (r) { await r.click(); await p.waitForTimeout(500); await p.waitForTimeout(2400); } const s = await p.$('[data-act="sugg-ok"]'); if (s) { await s.click(); await p.waitForTimeout(600); } });
  await test.step('toggle + chip', async () => { await p.goto('/?page=settings'); await p.waitForTimeout(500); const t = await p.$('.tog'); if (t) await t.click(); await p.waitForTimeout(300); });
  await test.step('projects tree + recent', async () => { await p.goto('/?page=home'); await p.waitForTimeout(500); const r = await p.$('.recent'); if (r) { await r.click(); await p.waitForTimeout(500); } const d = await p.$('.tn.dir'); if (d) { await d.click(); await p.waitForTimeout(300); } });
  await test.step('close + orb spring + reopen', async () => { await p.click('[data-act="close-win"] >> nth=0'); await p.waitForTimeout(400); for (let i = 0; i < 12; i++) { await p.mouse.move(300 + i * 60, 300 + i * 20); await p.waitForTimeout(30); } await p.mouse.move(1000, 520); await p.waitForTimeout(700); await p.click('#orb', { force: true }); await p.waitForTimeout(300); await p.click('[data-act="open-win"]'); await p.waitForTimeout(200); await p.waitForTimeout(400); });
  expect(errs).toEqual([]);
});
