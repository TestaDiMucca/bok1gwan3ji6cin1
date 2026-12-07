import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4417';

export default defineConfig({
  testDir: './tests/browser',
  use: { baseURL, trace: 'retain-on-failure' },
  webServer: {
    command: 'node tests/browser/server.mjs',
    url: `${baseURL}/api/health`,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 2000 },
  },
});
