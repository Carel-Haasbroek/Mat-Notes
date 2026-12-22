import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
  /** start as on a first run, with no name yet; otherwise a test coach is already named */
  fresh?: boolean;
  /** more environment for the app, e.g. MAT_NOTES_TEST_TRASH */
  env?: Record<string, string>;
}

/** The coach every test runs as, unless it asks for a first run. */
export const TEST_COACH = { userName: 'Test Coach', authorId: 'test', legacyAuthor: 'Test Coach' };

export async function launch(opts: LaunchOptions = {}): Promise<Running> {
  const userData = opts.userData ?? mkdtempSync(join(tmpdir(), 'mat-notes-test-'));
  /* MAT_NOTES_EXE runs the same tests against a packaged build, e.g.
     dist/win-unpacked/Mat Notes.exe, instead of the source build in out/. */
  const exe = process.env.MAT_NOTES_EXE;
  const prefsFile = join(userData, 'prefs.json');
  if (!opts.fresh && !existsSync(prefsFile)) writeFileSync(prefsFile, JSON.stringify(TEST_COACH));
  const app = await electron.launch({
    ...(exe ? { executablePath: exe, args: [] } : { args: [resolve(__dirname, '../../out/main/index.js')] }),
    env: {
      ...process.env,
      MAT_NOTES_USER_DATA: userData,
      ...(opts.picks ? { MAT_NOTES_TEST_PICK: JSON.stringify(opts.picks) } : {}),
      ...opts.env
    }
  });
  /* the splash opens first; the main window is the one served from the app's own
     local address (or the dev server) */
  let window: Page | undefined;
  for (const until = Date.now() + 30_000; !window && Date.now() < until; ) {
    window = app.windows().find((w) => /^http/.test(w.url()));
    if (!window) await new Promise((r) => setTimeout(r, 100));
  }
  if (!window) throw new Error('the main window never opened');
  await window.waitForLoadState('domcontentloaded');
  /* the shell has read the prefs and told the main process who is writing */
  await window.locator('[data-ready="true"]').waitFor();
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
