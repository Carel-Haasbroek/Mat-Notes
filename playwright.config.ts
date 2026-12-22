import { defineConfig } from '@playwright/test';

/*
 * App tests: Playwright launches the built app (out/) through Electron, so these
 * run against the same files the installer packages. `npm run test:e2e` builds first.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  workers: 1,
  reporter: [['list']],
  use: { screenshot: 'only-on-failure', trace: 'retain-on-failure' }
});
