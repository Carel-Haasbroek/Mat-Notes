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
  /** closes the app and deletes its data folder, unless keep is true */
  close(keep?: boolean): Promise<void>;
}

export interface LaunchOptions {
  /** an existing data folder, to start the app again on the same notes */
  userData?: string;
  /** answers for the app's file dialogs, one per dialog (ignored by a packaged app) */
  picks?: string[];
}

export async function launch(opts: LaunchOptions = {}): Promise<Running> {
  const userData = opts.userData ?? mkdtempSync(join(tmpdir(), 'mat-notes-test-'));
  /* MAT_NOTES_EXE runs the same tests against a packaged build, e.g.
     dist/win-unpacked/Mat Notes.exe, instead of the source build in out/. */
  const exe = process.env.MAT_NOTES_EXE;
  const app = await electron.launch({
    ...(exe ? { executablePath: exe, args: [] } : { args: [resolve(__dirname, '../../out/main/index.js')] }),
    env: {
      ...process.env,
      MAT_NOTES_USER_DATA: userData,
      ...(opts.picks ? { MAT_NOTES_TEST_PICK: JSON.stringify(opts.picks) } : {})
    }
  });
  const window = await app.firstWindow();
  await window.waitForLoadState('domcontentloaded');
  return {
    app,
    window,
    userData,
    async close(keep = false) {
      await app.close();
      if (!keep) rmSync(userData, { recursive: true, force: true });
    }
  };
}
