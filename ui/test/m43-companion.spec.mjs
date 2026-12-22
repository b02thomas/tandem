import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

// M43 · Cursor Companion in the real desktop overlay (desktop.html) + Settings hotkey swap & Bluetooth notice.

async function bootOverlay(page, { reduced = false, theme = 'dark' } = {}) {
  await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
  await page.addInitScript(({ th }) => {
    window.__invokes = [];
    window.__brainSent = [];
    window.__wsInstances = [];
    window.TANDEM_BRIDGE = { port: 19999, token: 'test-token' };
    window.__TAURI__ = {
      core: {
        invoke: async (cmd, args) => {
          window.__invokes.push({ cmd, args });
          if (cmd === 'bridge_info') return window.TANDEM_BRIDGE;
          return true;
        },
      },
    };
    class FakeWS {
      constructor(url) {
        this.url = url;
        this.readyState = 1;
        window.__wsInstances.push(this);
        setTimeout(() => this.onopen?.(), 10);
      }
      send(raw) {
        const msg = JSON.parse(raw);
        window.__brainSent.push(msg);
        if (msg.cmd === 'hello') {
          setTimeout(() => this.onmessage?.({ data: JSON.stringify({ id: msg.id, ok: true, result: { version: 'test' } }) }), 5);
        } else if (msg.cmd === 'settings.get') {
          setTimeout(() => this.onmessage?.({ data: JSON.stringify({ id: msg.id, ok: true, result: { theme: th, orbTheme: 'amber', orbStyle: 'mond' } }) }), 5);
        }
      }
      emit(frame) {
        this.onmessage?.({ data: JSON.stringify(frame) });
      }
      close() { this.readyState = 3; }
    }
    window.WebSocket = FakeWS;
  }, { th: theme });

  await page.goto('/desktop.html?only=sidekick&unit=340');
  await expect.poll(() => page.evaluate(() => !!window.Jarvis?.brainBridge?.connected && !!window.Jarvis?.companion)).toBe(true);
}

const emitBrain = (page, frame) => page.evaluate((f) => window.__wsInstances[0].emit(f), frame);

for (const theme of ['dark', 'light']) {
  test(`steps, pill counter, click-through, approval card and return (${theme})`, async ({ page }) => {
    const errs = watchErrors(page);
    await bootOverlay(page, { theme });

    const sidekickVisible = () => page.evaluate(() => Jarvis.tiles.find(t => t.creature?.agent).creature.agent.visible);
    await page.evaluate(() => window.__jarvisHost({ kind: 'summon', show: true }));
    expect(await sidekickVisible()).toBe(true);

    // Start + move step 2/5
    await emitBrain(page, { event: 'screen.step', data: { runId: 'r1', step: 2, total: 5, phase: 'start', action: 'click_text', label: 'Neue E-Mail' } });
    await emitBrain(page, { event: 'screen.step', data: { runId: 'r1', step: 2, total: 5, phase: 'move', action: 'click_text', label: 'Neue E-Mail', bounds: [420, 260, 120, 32] } });

    const root = page.locator('#tandem-companion-root');
    await expect(root).toHaveClass(/\bon\b/);
    expect(await sidekickVisible()).toBe(false);
    await page.evaluate(() => window.__jarvisHost({ kind: 'live', state: 'listening' }));
    expect(await sidekickVisible()).toBe(false);
    await expect(root).toHaveAttribute('data-theme', theme);
    await expect(page.locator('.tc-ti')).toHaveText('Klicke „Neue E-Mail“');
    await expect(page.locator('.tc-no')).toHaveText('2/5');
    await expect(page.locator('.tc-arrow')).toHaveCSS('opacity', '1');

    // Guide spotlight must stay silent while companion is active
    await emitBrain(page, { event: 'guide.draw', data: { bounds: [100, 100, 80, 30], step: 'Should stay hidden' } });
    expect(await page.evaluate(() => !!window.Jarvis.guide?.active)).toBe(false);

    // Step pill must remain click-through
    const stepHit = await page.evaluate(() => {
      const r = document.querySelector('.tc-co').getBoundingClientRect();
      return window.Jarvis.ptr(r.left + r.width / 2, r.top + r.height / 2);
    });
    expect(stepHit).toBe(false);

    // Step done triggers ripple
    await emitBrain(page, { event: 'screen.step', data: { runId: 'r1', step: 2, total: 5, phase: 'done', action: 'click_text', label: 'Neue E-Mail', ok: true } });

    // Approval card (ask): becomes clickable on card/buttons, stays click-through outside
    await emitBrain(page, { event: 'screen.step', data: { runId: 'r1', step: 5, total: 5, phase: 'ask', action: 'click_text', label: 'Senden', bounds: [640, 420, 90, 32], cardId: 'card-42' } });
    await expect(page.locator('.tc-co')).toHaveClass(/\bcard\b/);
    await expect(page.locator('.tc-ti')).toHaveText('Auf „Senden“ klicken?');
    await expect(page.locator('[data-action="approve"]')).toHaveText('Senden');
    await expect(page.locator('[data-action="cancel"]')).toHaveText('Abbrechen');

    const hits = await page.evaluate(() => {
      const btn = document.querySelector('[data-action="approve"]').getBoundingClientRect();
      return {
        onBtn: window.Jarvis.ptr(btn.left + btn.width / 2, btn.top + btn.height / 2),
        onHitTest: window.Jarvis.hitTest(btn.left + btn.width / 2, btn.top + btn.height / 2),
        outside: window.Jarvis.ptr(5, 5),
      };
    });
    expect(hits).toEqual({ onBtn: true, onHitTest: true, outside: false });

    // Clicking Senden sends cards.decide send
    await page.locator('[data-action="approve"]').click();
    await expect.poll(() => page.evaluate(() => window.__brainSent.find((m) => m.cmd === 'cards.decide'))).toMatchObject({
      cmd: 'cards.decide',
      args: { id: 'card-42', decision: 'send' },
    });

    // End triggers return flight with "Fertig." then hides
    await emitBrain(page, { event: 'screen.step', data: { runId: 'r1', step: 5, total: 5, phase: 'end', action: 'click_text', label: 'Senden' } });
    await expect(page.locator('.tc-ti')).toHaveText('Fertig.');
    await expect(root).not.toHaveClass(/\bon\b/, { timeout: 3000 });
    expect(errs).toEqual([]);
  });
}

test('cancel card sends dismiss and leaves nothing sent', async ({ page }) => {
  const errs = watchErrors(page);
  await bootOverlay(page);
  await emitBrain(page, { event: 'screen.step', data: { runId: 'r2', step: 1, total: 1, phase: 'ask', action: 'click', label: 'Senden', bounds: [500, 300, 80, 30], cardId: 'card-99' } });
  await page.locator('.tc-btn.no').click();
  await expect.poll(() => page.evaluate(() => window.__brainSent.find((m) => m.cmd === 'cards.decide'))).toMatchObject({
    cmd: 'cards.decide',
    args: { id: 'card-99', decision: 'dismiss' },
  });
  await expect(page.locator('.tc-ti')).toHaveText('Nicht gesendet.');
  expect(errs).toEqual([]);
});

test('single Esc shows hint only; Esc Esc within 600ms aborts brain and sidecar', async ({ page }) => {
  const errs = watchErrors(page);
  await bootOverlay(page);
  await emitBrain(page, { event: 'screen.step', data: { runId: 'r3', step: 1, total: 3, phase: 'move', action: 'click', label: 'Suchen', bounds: [300, 200, 100, 30] } });

  // Single Esc: shows hint, does NOT abort
  await page.evaluate(() => window.__jarvisHost({ kind: 'esc' }));
  await expect(page.locator('.tc-hint')).toHaveClass(/\bon\b/);
  expect(await page.evaluate(() => window.__brainSent.some((m) => m.cmd === 'screen.abort'))).toBe(false);

  // Second Esc within 600ms: aborts brain + stops sidecar
  await page.waitForTimeout(120);
  await page.evaluate(() => window.__jarvisHost({ kind: 'esc' }));
  await expect(page.locator('.tc-ti')).toHaveText('Gestoppt.');
  const sent = await page.evaluate(() => ({
    brainAbort: window.__brainSent.some((m) => m.cmd === 'screen.abort'),
    sidecarStop: window.__invokes.some((i) => i.cmd === 'sidecar_send' && i.args?.msg?.type === 'menu' && i.args?.msg?.id === 'stop'),
  }));
  expect(sent).toEqual({ brainAbort: true, sidecarStop: true });
  expect(errs).toEqual([]);
});

test('accessibility error card opens Privacy_Accessibility settings', async ({ page }) => {
  const errs = watchErrors(page);
  await bootOverlay(page);
  await emitBrain(page, { event: 'screen.step', data: { runId: 'r4', step: 1, total: 2, phase: 'error', action: 'click', label: 'Neu', ok: false, error: 'accessibility' } });
  await expect(page.locator('.tc-ti')).toHaveText('Mir fehlt eine Freigabe');
  await expect(page.locator('.tc-btn.fix')).toBeVisible();
  await page.locator('.tc-btn.fix').click();
  await expect.poll(() => page.evaluate(() => window.__invokes.find((i) => i.cmd === 'open_settings'))).toMatchObject({
    cmd: 'open_settings',
    args: { pane: 'Privacy_Accessibility' },
  });
  expect(errs).toEqual([]);
});

test('sidecar kind:hands drives the same companion and reduced motion snaps cleanly', async ({ page }) => {
  const errs = watchErrors(page);
  await bootOverlay(page, { reduced: true });
  await page.evaluate(() => {
    window.__jarvisHost({ kind: 'hands', on: true });
    window.__jarvisHost({ kind: 'hands', step: { bounds: [400, 300, 90, 28], action: 'click_text', label: 'Rechner', step: 1, total: 2 } });
  });
  await expect(page.locator('#tandem-companion-root')).toHaveClass(/\bcalm\b/);
  await expect(page.locator('.tc-ti')).toHaveText('Klicke „Rechner“');
  await expect(page.locator('.tc-no')).toHaveText('1/2');
  await page.evaluate(() => window.__jarvisHost({ kind: 'hands', on: false }));
  await expect(page.locator('.tc-ti')).toHaveText('Fertig.');
  await expect(page.locator('#tandem-companion-root')).not.toHaveClass(/\bon\b/, { timeout: 2500 });
  expect(errs).toEqual([]);
});

test('settings: one-click hotkey swap toggles ⌃⌥ and ⌥⌘, and Voice shows Bluetooth wake-word notice', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=settings');
  await page.click('[data-act="set-tab"][data-v="orb"]');
  const swap = page.locator('[data-act="hk-swap"]');
  await expect(swap).toBeVisible();
  await expect(swap).toContainText('⌥⌘ Sprechen · ⌃⌥ Tippen');
  await swap.click();
  await expect(swap).toContainText('⌃⌥ Sprechen · ⌥⌘ Tippen');
  await expect(page.locator('[data-in="set-hk"][data-v="talk"]')).toHaveValue('option,command');
  await expect(page.locator('[data-in="set-hk"][data-v="type"]')).toHaveValue('control,option');
  // Click again to swap back
  await swap.click();
  await expect(page.locator('[data-in="set-hk"][data-v="talk"]')).toHaveValue('control,option');
  await expect(page.locator('[data-in="set-hk"][data-v="type"]')).toHaveValue('option,command');

  // Voice tab shows Bluetooth wake-word notice
  await page.click('[data-act="set-tab"][data-v="voice"]');
  await expect(page.locator('[data-wake-bt]')).toBeVisible();
  await expect(page.locator('[data-wake-bt]')).toContainText('eingebaute Mac-Mikrofon');
  expect(errs).toEqual([]);
});
