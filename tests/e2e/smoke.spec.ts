import { expect, test } from '@playwright/test';
import { launch, type Running } from './app';

let run: Running;

test.beforeEach(async () => {
  run = await launch();
});

test.afterEach(async () => {
  await run.close();
});

test('opens one window titled Mat Notes, and the splash goes once it is up', async () => {
  await expect(run.window).toHaveTitle('Mat Notes');
  await expect.poll(() => run.app.windows().length).toBe(1);
  expect(await run.window.evaluate('document.visibilityState')).toBe('visible');
});

test('shows the version from the main process', async () => {
  const version = await run.app.evaluate(({ app }) => app.getVersion());
  await expect(run.window.getByTestId('version')).toHaveText(`v${version}`);
});

test('the home screen lists the three tools: Match review and the Recap tool live, the editor coming', async () => {
  for (const id of ['review', 'recap']) {
    const tile = run.window.getByTestId(`tool-${id}`);
    await expect(tile).toBeEnabled();
    await expect(tile).not.toContainText('Coming');
  }
  for (const id of ['editor']) {
    const tile = run.window.getByTestId(`tool-${id}`);
    await expect(tile).toBeVisible();
    await expect(tile).toBeDisabled();
    await expect(tile).toContainText('Coming');
  }
});

test('uses the test data folder, never the real one', async () => {
  const userData = await run.app.evaluate(({ app }) => app.getPath('userData'));
  expect(userData).toBe(run.userData);
});

test('the window cannot reach Node or Electron directly', async () => {
  /* runs inside the page; written against globalThis since these tests type-check as Node */
  const exposed = await run.window.evaluate(() => {
    const page = globalThis as unknown as Record<string, unknown>;
    return {
      require: typeof page.require,
      process: typeof page.process,
      bridge: Object.keys(page.matNotes as object)
    };
  });
  expect(exposed.require).toBe('undefined');
  expect(exposed.process).toBe('undefined');
  expect(exposed.bridge.sort()).toEqual(
    ['appInfo', 'checkUpdate', 'files', 'folders', 'importer', 'openExternal', 'sessions', 'store', 'systems', 'vaults', 'video'].sort()
  );
});
