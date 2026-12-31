import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launch, TEST_COACH } from './app';

/*
 * The shell: launcher, tool tabs and sub-tabs, the name prompt, themes, Preferences and
 * the vault picker. Every run has its own temporary data folder.
 */

const packaged = !!process.env.MAT_NOTES_EXE;
const SHOTS = process.env.MAT_NOTES_SHOTS; /* a folder to save screenshots in, if set */

const temps: string[] = [];
function tempDir(name: string): string {
  const d = mkdtempSync(join(tmpdir(), 'mat-notes-' + name + '-'));
  temps.push(d);
  return d;
}
test.afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

function readPrefs(userData: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(userData, 'prefs.json'), 'utf8')) as Record<string, unknown>;
}

test('a first run asks who is commenting, and will not go away without a name', async () => {
  const run = await launch({ fresh: true });
  try {
    const dialog = run.window.getByTestId('name-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Who is commenting?');
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveCount(0);

    await run.window.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Save' }).click(); /* empty: refused */
    await expect(dialog).toBeVisible();

    await dialog.getByRole('textbox').fill('  Coach Carel  ');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(run.window.getByTestId('notice')).toContainText('Notes you add are signed Coach Carel.');

    const prefs = readPrefs(run.userData);
    expect(prefs.userName).toBe('Coach Carel');
    expect(prefs.legacyAuthor).toBe('Coach Carel');
    expect(String(prefs.authorId)).toMatch(/^[a-z0-9]{4}$/);
  } finally {
    await run.close();
  }
});

test('notes are written into a file named for the coach and this install', async () => {
  const run = await launch();
  try {
    await run.window.evaluate(async () => {
      const api = (globalThis as unknown as { matNotes: import('../../src/shared/api').MatNotesApi }).matNotes;
      await api.store.set('vnotes:index', JSON.stringify([{ key: 'vnotes:a.mp4_1', name: 'a', lastOpened: 1 }]));
    });
    const files = readFileSync(join(run.userData, 'Notes', 'Sessions', 'library.test-coach-test.json'), 'utf8');
    expect(JSON.parse(files)).toHaveLength(1);
  } finally {
    await run.close();
  }
});

test('Match review opens as a tab with its sub-tabs; closing it goes home', async () => {
  const run = await launch();
  const w = run.window;
  try {
    await w.getByTestId('tool-review').click();
    await expect(w.getByTestId('tab-review')).toHaveAttribute('aria-current', 'page');
    await expect(w.getByTestId('tool-view-review')).toBeVisible();
    await expect(w.getByTestId('page-review-sessions')).toBeVisible();

    await w.getByTestId('subtab-summary').click();
    await expect(w.getByTestId('page-review-summary')).toBeVisible();
    await expect(w.getByTestId('subtab-summary')).toHaveAttribute('aria-current', 'page');

    /* Home and back keeps the sub-tab you were on */
    await w.getByTestId('tab-home').click();
    await expect(w.getByTestId('tool-review')).toBeVisible();
    await w.getByTestId('tab-review').click();
    await expect(w.getByTestId('page-review-summary')).toBeVisible();

    /* opening it again from Home does not add a second tab */
    await w.getByTestId('tab-home').click();
    await w.getByTestId('tool-review').click();
    await expect(w.getByTestId('tab-review')).toHaveCount(1);

    await w.getByTestId('close-review').click();
    await expect(w.getByTestId('tab-review')).toHaveCount(0);
    await expect(w.getByTestId('tool-review')).toBeVisible();
  } finally {
    await run.close();
  }
});

test('every theme applies, is saved, and comes back after a restart; other prefs survive', async () => {
  const userData = tempDir('themes');
  /* a Video Notes prefs file, with fields Mat Notes does not use yet */
  writeFileSync(join(userData, 'prefs.json'), JSON.stringify({ ...TEST_COACH, overlayHold: 1.5, volume: 0.4 }));
  const run = await launch({ userData });
  const w = run.window;
  try {
    await w.getByTestId('prefs-btn').click();
    const ids = ['dos', 'win95', 'amber', 'gameboy', 'blueprint', 'paper', 'vapor', 'neo', 'calm'];
    for (const id of ids) {
      await w.getByTestId('theme-' + id).click();
      await expect(w.getByTestId('theme-' + id)).toHaveAttribute('aria-checked', 'true');
      const attr = await w.evaluate("document.documentElement.getAttribute('data-theme')");
      expect(attr).toBe(id === 'calm' ? null : id);
      if (SHOTS) await w.screenshot({ path: join(SHOTS, 'theme-' + id + '.png') });
    }
    /* the look really changes: Paper is light, Neo retro dark */
    await w.getByTestId('theme-paper').click();
    const bg = await w.evaluate('getComputedStyle(document.body).backgroundColor');
    expect(bg).toBe('rgb(244, 241, 234)');
  } finally {
    await run.close(true);
  }

  const prefs = readPrefs(userData);
  expect(prefs).toMatchObject({ theme: 'paper', overlayHold: 1.5, volume: 0.4, userName: 'Test Coach' });

  const again = await launch({ userData });
  try {
    const attr = await again.window.evaluate("document.documentElement.getAttribute('data-theme')");
    expect(attr).toBe('paper');
  } finally {
    await again.close();
  }
});

test('changing your name in Preferences', async () => {
  const run = await launch();
  const w = run.window;
  try {
    await w.getByTestId('prefs-btn').click();
    await expect(w.getByTestId('who-name')).toHaveText('Test Coach');
    await w.getByTestId('who-change').click();
    const dialog = w.getByTestId('name-dialog');
    await expect(dialog).toContainText('Change your name');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);

    await w.getByTestId('who-change').click();
    await dialog.getByRole('textbox').fill('Coach B');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(w.getByTestId('who-name')).toHaveText('Coach B');
    /* notes from before names existed stay with the first name */
    expect(readPrefs(run.userData)).toMatchObject({ userName: 'Coach B', legacyAuthor: 'Test Coach' });
  } finally {
    await run.close();
  }
});

test('vaults in Preferences: add, rename, make default, forget (folder kept)', async () => {
  test.skip(packaged, 'a packaged app ignores test dialog answers');
  const shared = tempDir('squad');
  writeFileSync(join(shared, 'keep-me.txt'), 'kept');
  const run = await launch({ picks: [shared] });
  const w = run.window;
  try {
    await w.getByTestId('prefs-btn').click();
    await expect(w.getByTestId('vault-list').locator('[data-testid^="vault-v"]')).toHaveCount(1);
    await expect(w.getByTestId('forget-v1')).toHaveCount(0); /* never forget the last one */

    await w.getByTestId('vault-add').click();
    await expect(w.getByTestId('vault-v2')).toBeVisible();
    await expect(w.getByTestId('access-v2')).toHaveAttribute('data-writable', 'true');

    await w.getByTestId('rename-v2').click();
    const ask = w.getByTestId('rename-vault');
    await ask.getByRole('textbox').fill('Squad 2026');
    await ask.getByRole('button', { name: 'Save' }).click();
    await expect(w.getByTestId('vault-v2')).toContainText('Squad 2026');

    await w.getByTestId('default-v2').click();
    await expect(w.getByTestId('vault-v2')).toContainText('new notes');
    await expect(w.getByTestId('default-v1')).toBeVisible();

    if (SHOTS) await w.screenshot({ path: join(SHOTS, 'preferences.png') });

    await w.getByTestId('forget-v2').click();
    const confirm = w.getByTestId('confirm');
    await expect(confirm).toContainText('stay exactly where they are');
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(w.getByTestId('vault-v2')).toBeVisible();

    await w.getByTestId('forget-v2').click();
    await w.getByTestId('confirm').getByRole('button', { name: 'Forget it' }).click();
    await expect(w.getByTestId('vault-v2')).toHaveCount(0);
    await expect(w.getByTestId('vault-v1')).toContainText('new notes');
    expect(readFileSync(join(shared, 'keep-me.txt'), 'utf8')).toBe('kept');
  } finally {
    await run.close();
  }
});

test('the vault picker: all vaults, one vault (made default), and add from the list', async () => {
  test.skip(packaged, 'a packaged app ignores test dialog answers');
  const a = tempDir('picker-a');
  const b = tempDir('picker-b');
  const run = await launch({ picks: [a, b] });
  const w = run.window;
  const picker = w.getByTestId('vault-picker');
  try {
    /* one vault: no "All vaults" choice */
    await expect(picker.locator('option')).toHaveText(['My notes', 'Add a vault…']);

    await picker.selectOption('+');
    await expect(picker.locator('option')).toHaveCount(4);
    await expect(picker).toHaveValue('*');
    await expect(w.getByTestId('notice')).toContainText('Added the vault');

    await picker.selectOption('v2');
    await expect(picker).toHaveValue('v2');
    expect(readPrefs(run.userData).vaultView).toBe('v2');
    const list = await w.evaluate(() =>
      (globalThis as unknown as { matNotes: import('../../src/shared/api').MatNotesApi }).matNotes.vaults.list()
    );
    expect(list.find((v) => v.isDefault)?.id).toBe('v2');

    await picker.selectOption('*');
    expect(readPrefs(run.userData).vaultView).toBe('');

    if (SHOTS) {
      await w.getByTestId('tool-review').click();
      await w.screenshot({ path: join(SHOTS, 'review-tab.png') });
    }
  } finally {
    await run.close();
  }
});
