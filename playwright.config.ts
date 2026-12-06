import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4417';

export default defineConfig({
  testDir: './tests/browser',
  use: { baseURL, trace: 'retain-on-failure' },
  webServer: {
    command: 'npm start',
    url: `${baseURL}/api/health`,
    env: { PORT: '4417', HOST: '127.0.0.1', EXHIBITION_PITCH_MS: '22' },
  },
});
