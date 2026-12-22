// M19 (CONTRACTS §18, §21) against the fake adapter: spawn an agent with harness, model and folder; its sidebar row,
// DM scope chips and Stop; archive and restore; "Use as agent context" in a project. Screenshots: docs/phase-3/shots/.
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { watchErrors } from './helpers.mjs';

const SHOTS = fileURLToPath(new URL('../../docs/phase-3/shots/', import.meta.url));

async function spawn(page, { name, harness, model, project }) {
  await page.locator('#page-h [data-dlg="agent"]').click();
  const dlg = page.locator('#dlg');
  await expect(dlg.locator('.seg.hz')).toContainText('installed');
  await dlg.locator('[data-k="name"]').fill(name);
  await dlg.locator(`.seg.hz [data-v="${harness}"]`).click();
  if (model) { await expect(dlg.locator(`[data-k="model"] option[value="${model}"]`)).toHaveCount(1); await dlg.locator('[data-k="model"]').selectOption(model); }
  if (project) await dlg.locator('[data-k="project"]').selectOption(project);
}

test('spawn a Claude Code agent for Verein: dialog, sidebar row, scope chips, Stop', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=chat');
  await spawn(page, { name: 'Verein Butler', harness: 'claude-code', model: 'claude:claude-sonnet-4-6', project: 'verein' });
  const dlg = page.locator('#dlg');
  await expect(dlg.locator('[data-access]')).toContainText('Reads Verein/');
  await expect(dlg.locator('[data-access]')).toContainText('Drafts only in Verein/research/');
  await expect(dlg.locator('[data-access]')).toContainText('No network, mail or terminal');
  await page.screenshot({ path: SHOTS + 'm19-spawn-dialog.png' });

  // Codex is not installed in the fake: the dialog says so and offers the install command.
  await dlg.locator('.seg.hz [data-v="codex"]').click();
  await expect(dlg.locator('[data-install]')).toContainText('npm install -g @openai/codex');
  await expect(dlg.locator('[data-k="model"]')).toContainText('GPT-5');
  await dlg.locator('.seg.hz [data-v="claude-code"]').click();
  await expect(dlg.locator('[data-install]')).toHaveCount(0);
  await dlg.locator('[data-k="model"]').selectOption('claude:claude-sonnet-4-6');
  await dlg.locator('[data-k="project"]').selectOption('verein');
  await page.locator('[data-act="dlg-ok"]').click();

  await expect(page.locator('#modal')).not.toHaveClass(/open/);
  const row = page.locator('#side .si[data-agent="verein-butler"]');
  await expect(row).toBeVisible();
  await expect(row.locator('.ag-hb img')).toHaveAttribute('src', /claude-code\.svg/);
  await expect(row.locator('.ag-pm')).toHaveText('VE');
  await expect(row.locator('.st')).toHaveAttribute('data-status', 'idle');

  const chips = page.locator('.chat-h .scope');
  await expect(chips.locator('[data-chip="harness"]')).toContainText('Claude Code');
  await expect(chips.locator('[data-chip="model"]')).toHaveText('claude-sonnet-4-6');
  await expect(chips.locator('[data-chip="folder"]')).toContainText('Verein/');
  await page.locator('#page-h [data-act="chat-access"]').click();
  await expect(page.locator('.chat-access [data-chip="network"]')).toHaveText('Gesperrt');
  await expect(page.locator('.chat-access [data-chip="terminal"]')).toHaveText('Gesperrt');
  await page.locator('.chat-access button').click();

  // A run shows the running dot and Stop; Stop cancels it (runs.cancel) and no reply arrives.
  await page.locator('#ask-in').fill('Was steht in der Satzung zum Beitrag?');
  await page.locator('#ask-in').press('Enter');
  await expect(row.locator('.st')).toHaveAttribute('data-status', 'running');
  await expect(page.locator('.stopbtn')).toBeVisible();
  await page.waitForTimeout(400); // the closed dialog's fade-out
  await page.screenshot({ path: SHOTS + 'm19-dm-running.png' });
  await page.locator('.stopbtn').click();
  await expect(row.locator('.st')).toHaveAttribute('data-status', 'idle');
  await expect(page.locator('.stopbtn')).toHaveCount(0);
  await page.waitForTimeout(2600);
  await expect(page.locator('#msgs .msg:not(.me)')).toHaveCount(0);

  // Without Stop the run ends by itself: idle → running → idle, and the reply lands in the DM using the shared chat style.
  await expect(page.locator('#msgs')).toHaveAttribute('data-chat', 'slack');
  await page.locator('#ask-in').fill('Und wann ist er fällig?');
  await page.locator('#ask-in').press('Enter');
  await expect(row.locator('.st')).toHaveAttribute('data-status', 'running');
  await expect(row.locator('.st')).toHaveAttribute('data-status', 'idle', { timeout: 6000 });
  await expect(page.locator('#msgs .msg:not(.me):not(.live)')).toHaveCount(1);
  expect(errs).toEqual([]);
});

test('access changes for an existing agent can be granted and revoked independently', async ({ page }) => {
  await page.goto('/?page=chat');
  await spawn(page, { name: 'Scope Probe', harness: 'claude-code', project: 'verein' });
  await page.locator('[data-act="dlg-ok"]').click();
  const access = page.locator('#page-h [data-act="chat-access"]');
  await access.click();
  const dialog = page.getByRole('dialog', { name: 'Zugriff' });
  const network = dialog.getByRole('checkbox', { name: /Netzwerk erlauben/ });
  const terminal = dialog.getByRole('checkbox', { name: /Terminal erlauben/ });
  await expect(network).not.toBeChecked();
  await expect(terminal).not.toBeChecked();
  await terminal.check();
  await expect(dialog.locator('[data-chip=terminal]')).toHaveText('Erlaubt');
  await expect(network).not.toBeChecked();
  await network.check();
  await expect(dialog.locator('[data-chip=network]')).toContainText('Allowlist');
  await dialog.getByRole('button', { name: 'Schließen' }).click();
  await access.click();
  await expect(network).toBeChecked();
  await expect(terminal).toBeChecked();
  await network.uncheck();
  await expect(dialog.locator('[data-chip=network]')).toHaveText('Gesperrt');
  await terminal.uncheck();
  await expect(dialog.locator('[data-chip=terminal]')).toHaveText('Gesperrt');
});

test('archive pauses the agent, its DM reads only, restore brings it back', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=chat');
  await spawn(page, { name: 'Deep Researcher', harness: 'deepagents', model: 'gemini:gemini-3-flash' });
  await page.locator('[data-act="dlg-ok"]').click();
  await expect(page.locator('.chat-h .scope [data-chip="folder"]')).toContainText('Chat only');

  await page.locator('[data-act="agent-archive"]').click();
  await expect(page.locator('.arch-banner')).toContainText('Deep Researcher is archived');
  await expect(page.locator('#ask-in')).toBeDisabled();
  const archived = page.locator('#side .si.archived[data-agent="deep-researcher"]');
  await expect(archived).toBeVisible();
  await expect(page.locator('#side [data-act="arch-toggle"]')).toContainText('1');
  await page.screenshot({ path: SHOTS + 'm19-archived.png' });

  await page.locator('[data-act="agent-restore"]').click();
  await expect(page.locator('.arch-banner')).toHaveCount(0);
  await expect(page.locator('#ask-in')).toBeEnabled();
  await expect(page.locator('#side .si.archived')).toHaveCount(0);
  expect(errs).toEqual([]);
});

test('a project file becomes the context of a new project agent', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=projects');
  await page.locator('[data-act="p-file"][data-file="context/satzung.md"]').click();
  await page.locator('[data-act="p-ctx"]').click();
  const dlg = page.locator('#dlg');
  await expect(dlg.locator('[data-k="project"]')).toHaveValue('verein');
  await expect(dlg.locator('[data-access]')).toContainText('Starts with context/satzung.md as context');
  await expect(dlg.locator('.seg.hz .on')).toContainText('Claude Code');
  await page.waitForTimeout(400); // the dialog's pop-in
  await page.screenshot({ path: SHOTS + 'm19-use-as-context.png' });
  await dlg.locator('[data-k="name"]').fill('Satzung Helper');
  await page.locator('[data-act="dlg-ok"]').click();
  await expect(page.locator('.chat-h .scope [data-chip="context"]')).toContainText('context/satzung.md');
  await expect(page.locator('#ask-ctx')).toContainText('context/satzung.md');
  await page.waitForTimeout(400); // the closed dialog's fade-out
  await page.screenshot({ path: SHOTS + 'm19-context-chip.png' });

  // Now that Verein has a spawned agent, pinning another file goes through agents.set_context.
  await page.locator('#side [data-act="proj-nav"]').click();
  const researchFile = page.locator('[data-act="p-file"][data-file="research/vereinsfest-2027.md"]');
  if (!(await researchFile.isVisible())) await page.locator('[data-act="p-dir"][data-dir="research/"]').click();
  await researchFile.click();
  await page.locator('[data-act="p-ctx"]').click();
  await expect(page.locator('#dlg h2')).toHaveText('Use as agent context');
  await page.locator('#dlg [data-k="agent"]').selectOption('satzung-helper');
  await page.locator('[data-act="dlg-ok"]').click();
  await page.locator('#side .si[data-agent="satzung-helper"]').click();
  await expect(page.locator('.chat-h .scope [data-chip="context"]')).toContainText('research/vereinsfest-2027.md');
  await page.locator('#ask-ctx [data-act="ctx-clear"]').click();
  await expect(page.locator('#ask-ctx')).toHaveCount(0);
  await expect(page.locator('.chat-h .scope [data-chip="context"]')).toHaveCount(0);
  expect(errs).toEqual([]);
});

test('project view: a line edit is saved, a sources/ file has no edit mode (T19.8)', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=projects');
  await page.locator('[data-act="p-file"][data-file="context/satzung.md"]').click();
  await page.locator('.blk[data-act="p-edit"]').first().click();
  const editor = page.locator('textarea.bed');
  await editor.fill('# Satzung (Kurzfassung, geprüft)');
  await editor.press('Enter');
  await page.locator('textarea.bed').press('Escape');
  await expect(page.locator('textarea.bed')).toHaveCount(0);
  const saved = await page.evaluate(async () => {
    const brain = await import('/brain.js');
    const rows = await brain.request('store.read', { entity: 'project_file' });
    return rows.find((r) => r.id === 'verein:context/satzung.md').t;
  });
  expect(saved.split('\n')[0]).toBe('# Satzung (Kurzfassung, geprüft)');
  await page.locator('[data-act="p-dir"][data-dir="sources/"]').click();
  await page.locator('[data-act="p-file"][data-file="sources/protokoll-2026-11.pdf"]').click();
  await expect(page.locator('.pdoc')).toContainText('Immutable evidence');
  await expect(page.locator('.blk[data-act="p-edit"]')).toHaveCount(0);
  await expect(page.locator('[data-act="p-ctx"]')).toHaveCount(0);
  expect(errs).toEqual([]);
});
