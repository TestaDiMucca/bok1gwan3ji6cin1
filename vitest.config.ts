import { defaultServerConditions } from 'vite';
import { configDefaults, defineConfig } from 'vitest/config';

const integrationTests = ['src/**/*.integration.test.{ts,tsx}', 'src/**/integration.test.{ts,tsx}'];

export default defineConfig({
  ssr: { resolve: { conditions: ['source', ...defaultServerConditions] } },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['src/**/*.test.{ts,tsx}'],
          exclude: [...configDefaults.exclude, ...integrationTests],
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          include: integrationTests,
          // Allow full games and storage workflows time to finish on busy machines.
          testTimeout: 120_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
});
