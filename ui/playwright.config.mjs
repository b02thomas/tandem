import { defineConfig } from '@playwright/test';

const PORT = 4174;

export default defineConfig({
  testDir: 'test',
  testMatch: '*.spec.mjs',
  fullyParallel: true,
  workers: 4,
  reporter: 'list',
  use: { baseURL: `http://127.0.0.1:${PORT}`, viewport: { width: 1512, height: 920 }, actionTimeout: 6000 },
  webServer: { command: `node test/serve.mjs`, env: { PORT: String(PORT) }, url: `http://127.0.0.1:${PORT}/`, reuseExistingServer: false },
});
