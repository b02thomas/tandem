import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

test('open @mentions update when workspace agents are added or removed', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('/?page=chat');
  await expect(page.locator('#page-h')).toContainText('Main agent');
  const input = page.locator('#ask-in');
  const suggestions = page.locator('#mention');
  await input.fill('@');
  await expect(suggestions).toContainText('Fitness Coach');

  const id = await page.evaluate(async () => {
    const brain = await import('/brain.js');
    const agent = await brain.request('agents.create', {
      name: 'Workspace Scout', role: 'Finds sources', model: 'Workspace configured', av: 'WS',
      color: '#123456', scopes: ['Projects'], sandbox: 'Workspace scope',
    });
    return agent.id;
  });
  await expect(suggestions).toContainText('Workspace Scout', { timeout: 2000 });

  await page.evaluate(async (agentId) => {
    const brain = await import('/brain.js');
    await brain.request('store.apply', { entity: 'agent', op: 'delete', id: agentId });
  }, id);
  await expect(suggestions).not.toContainText('Workspace Scout', { timeout: 2000 });
  expect(errs).toEqual([]);
});
