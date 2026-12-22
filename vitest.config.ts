import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

/* Headless unit tests only. The app tests in tests/e2e run under Playwright. */
export default defineConfig({
  resolve: { alias: { '@shared': resolve(__dirname, 'src/shared') } },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node'
  }
});
