import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

/*
 * Launches the built app with its data folder pointed at a fresh temporary directory,
 * so an app test can never read or write anyone's real settings or notes.
 */
export interface Running {
  app: ElectronApplication;
  window: Page;
  userData: string;
  close(): Promise<void>;
}

export async function launch(): Promise<Running> {
  const userData = mkdtempSync(join(tmpdir(), 'mat-notes-test-'));
  const app = await electron.launch({
    args: [resolve(__dirname, '../../out/main/index.js')],
    env: { ...process.env, MAT_NOTES_USER_DATA: userData }
  });
  const window = await app.firstWindow();
  await window.waitForLoadState('domcontentloaded');
  return {
    app,
    window,
    userData,
    async close() {
      await app.close();
      rmSync(userData, { recursive: true, force: true });
    }
  };
}
