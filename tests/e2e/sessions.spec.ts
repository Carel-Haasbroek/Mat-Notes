import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { launch, type Running } from './app';

/*
 * The Sessions sub-tab, driven through the window. Videos are small stand-in files and
 * vaults are temporary folders; deleted sessions go to a temporary "Recycle Bin".
 */

test.skip(!!process.env.MAT_NOTES_EXE, 'these need test dialog answers, which a packaged app ignores');

const YT = 'dQw4w9WgXcQ';
const temps: string[] = [];
function tempDir(name: string): string {
  const d = mkdtempSync(join(tmpdir(), 'mat-notes-' + name + '-'));
  temps.push(d);
  return d;
}
test.afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

function video(dir: string, name: string, bytes = 4000): string {
  const p = join(dir, name);
  writeFileSync(p, Buffer.alloc(bytes, 1));
  return p;
}

async function toSessions(w: Page): Promise<void> {
  await w.getByTestId('tool-review').click();
  await expect(w.getByTestId('page-review-sessions')).toBeVisible();
}

function rows(w: Page) {
  return w.getByTestId('session-row');
}

function library(userData: string): Array<Record<string, unknown>> {
  const dir = join(userData, 'Notes', 'Sessions');
  const f = readdirSync(dir).find((n) => /^library\..+\.json$/.test(n));
  return f ? (JSON.parse(readFileSync(join(dir, f), 'utf8')) as Array<Record<string, unknown>>) : [];
}

/* Where a session's folder is, relative to a Sessions folder: found by the key its notes
   file carries, since the folder itself is named after the session. */
function whereIs(sessionsDir: string, inner: string): string | null {
  const walk = (dir: string): string | null => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return null;
    }
    for (const n of names) {
      if (/^notes\..+\.json$/.test(n)) {
        try {
          if (JSON.parse(readFileSync(join(dir, n), 'utf8')).key === inner) return dir;
        } catch {
          /* not one of ours */
        }
      }
    }
    for (const n of names) {
      const found = walk(join(dir, n));
      if (found) return found;
    }
    return null;
  };
  const d = walk(sessionsDir);
  return d === null ? null : d.slice(sessionsDir.length + 1).split('\\').join('/');
}

/* saves a note for a session, the way the Review page will, so it exists on disk */
async function saveNote(w: Page, key: string): Promise<void> {
  await w.evaluate(
    `globalThis.matNotes.store.set(${JSON.stringify(key)}, JSON.stringify([{ id: 'n1', time: 3, text: 'x', comments: [] }]))`
  );
}

test('a video file becomes a session in a new folder, and opens in Review', async () => {
  const vids = tempDir('vids');
  const file = video(vids, 'Joe round 1.mp4');
  const run = await launch({ picks: [file] });
  const w = run.window;
  try {
    await toSessions(w);
    await expect(w.getByTestId('sessions-tree')).toContainText('Nothing yet');

    await w.getByTestId('new-session').click();
    await w.getByTestId('ns-name').fill('Joe R1');
    await w.getByTestId('ns-folder').selectOption({ label: 'New folder…' });
    await w.getByTestId('ns-new-folder').fill('Comp 2026/Day 1');
    await w.getByTestId('ns-file').click();

    await expect(w.getByTestId('page-review-review')).toBeVisible();
    await expect(w.getByTestId('review-title')).toHaveText('Joe R1');
    await expect(w.getByTestId('review-source')).toHaveText(file);

    await w.getByTestId('subtab-sessions').click();
    await expect(w.locator('[data-testid="folder-row"][data-folder="Comp 2026"]')).toBeVisible();
    await expect(w.locator('[data-testid="folder-row"][data-folder="Comp 2026/Day 1"]')).toBeVisible();
    await expect(rows(w)).toHaveCount(1);
    await expect(rows(w).first()).toContainText('Joe R1');
    expect(existsSync(join(run.userData, 'Notes', 'Sessions', 'Comp 2026', 'Day 1'))).toBe(true);

    const lib = library(run.userData);
    expect(lib).toHaveLength(1);
    expect(lib[0]).toMatchObject({ key: 'vnotes:Joe_round_1.mp4_4000', kind: 'file', customName: 'Joe R1', folder: 'Comp 2026/Day 1', filePath: file });
  } finally {
    await run.close();
  }
});

test('YouTube: a whole video, a part of it, and the mistakes it catches', async () => {
  const run = await launch();
  const w = run.window;
  try {
    await toSessions(w);
    await w.getByTestId('new-session').click();
    await w.getByTestId('ns-link').fill('https://vimeo.com/1');
    await w.getByTestId('ns-open').click();
    await expect(w.getByTestId('ns-error')).toContainText('Paste a YouTube link');

    await w.getByTestId('ns-link').fill('https://youtu.be/' + YT);
    await w.getByTestId('ns-part').check();
    await w.getByTestId('ns-start').fill('2:00');
    await w.getByTestId('ns-end').fill('1:00');
    await w.getByTestId('ns-open').click();
    await expect(w.getByTestId('ns-error')).toContainText('The end has to come after the start');

    await w.getByTestId('ns-end').fill('4:00');
    await w.getByTestId('ns-open').click();
    await expect(w.getByTestId('review-title')).toHaveText('Clip · 2:00–4:00');
    await expect(w.getByTestId('review-source')).toContainText('(2:00–4:00)');

    /* the whole video, twice: one session */
    for (let i = 0; i < 2; i++) {
      await w.getByTestId('subtab-sessions').click();
      await w.getByTestId('new-session').click();
      await w.getByTestId('ns-link').fill('https://www.youtube.com/watch?v=' + YT);
      await w.getByTestId('ns-open').click();
      await expect(w.getByTestId('review-title')).toHaveText('YouTube · ' + YT);
    }
    await w.getByTestId('subtab-sessions').click();
    await expect(rows(w)).toHaveCount(2);
    expect(library(run.userData).map((e) => e.key).sort()).toEqual(['vnotes:yt:' + YT, 'vnotes:yt:' + YT + '@120.00-240.00'].sort());
  } finally {
    await run.close();
  }
});

test('rename a session, and clear the name to get the original back', async () => {
  const run = await launch();
  const w = run.window;
  try {
    await toSessions(w);
    await w.getByTestId('new-session').click();
    await w.getByTestId('ns-link').fill(YT);
    await w.getByTestId('ns-open').click();
    await w.getByTestId('subtab-sessions').click();

    await rows(w).first().click({ button: 'right' });
    await w.getByTestId('context-menu').getByRole('menuitem', { name: 'Rename…' }).click();
    const ask = w.getByTestId('rename-session');
    await ask.getByRole('textbox').fill('Seminar, part 1');
    await ask.getByRole('button', { name: 'Save' }).click();
    await expect(rows(w).first()).toContainText('Seminar, part 1');
    await expect(rows(w).first()).toContainText('YouTube · ' + YT); /* still says which video */
    expect(library(run.userData)[0]!.customName).toBe('Seminar, part 1');

    await rows(w).first().getByRole('button', { name: /^Rename/ }).click();
    await ask.getByRole('textbox').fill('YouTube · ' + YT);
    await ask.getByRole('button', { name: 'Save' }).click();
    await expect(rows(w).first().locator('div').nth(0)).toContainText('YouTube · ' + YT);
    expect(library(run.userData)[0]!.customName).toBeUndefined();
  } finally {
    await run.close();
  }
});

test('folders: make, rename (sessions follow, on disk too), remove only when empty', async () => {
  const vids = tempDir('vids');
  const file = video(vids, 'a.mp4');
  const run = await launch({ picks: [file] });
  const w = run.window;
  const sessionsDir = join(run.userData, 'Notes', 'Sessions');
  try {
    await toSessions(w);
    await w.getByTestId('new-folder').click();
    await w.getByTestId('new-folder-dialog').getByRole('textbox').fill('Comp');
    await w.getByTestId('new-folder-dialog').getByRole('button', { name: 'Save' }).click();
    await expect(w.locator('[data-testid="folder-row"][data-folder="Comp"]')).toBeVisible();

    /* a session in it, with a note saved so its folder exists on disk */
    await w.getByTestId('new-session').click();
    await w.getByTestId('ns-folder').selectOption('Comp');
    await w.getByTestId('ns-file').click();
    await saveNote(w, 'vault:v1|vnotes:a.mp4_4000');
    await w.getByTestId('subtab-sessions').click();
    /* the folder chosen before it existed on disk is applied on the next open */
    await rows(w).first().click();
    await w.getByTestId('subtab-sessions').click();
    await expect.poll(() => whereIs(sessionsDir, 'vnotes:a.mp4_4000')).toMatch(/^Comp\//);

    const comp = w.locator('[data-testid="folder-row"][data-folder="Comp"]');
    await comp.click({ button: 'right' });
    await expect(w.getByTestId('context-menu').getByRole('menuitem', { name: 'Remove' })).toHaveCount(0); /* not empty */
    await w.getByTestId('context-menu').getByRole('menuitem', { name: 'Rename…' }).click();
    await w.getByTestId('rename-folder').getByRole('textbox').fill('Nationals');
    await w.getByTestId('rename-folder').getByRole('button', { name: 'Save' }).click();
    await expect(w.locator('[data-testid="folder-row"][data-folder="Nationals"]')).toBeVisible();
    expect(whereIs(sessionsDir, 'vnotes:a.mp4_4000')).toMatch(/^Nationals\//);
    expect(library(run.userData)[0]!.folder).toBe('Nationals');

    /* an empty one can go */
    await w.getByTestId('new-folder').click();
    await w.getByTestId('new-folder-dialog').getByRole('textbox').fill('Spare');
    await w.getByTestId('new-folder-dialog').getByRole('button', { name: 'Save' }).click();
    await w.locator('[data-testid="folder-row"][data-folder="Spare"]').click({ button: 'right' });
    await w.getByTestId('context-menu').getByRole('menuitem', { name: 'Remove' }).click();
    await w.getByTestId('confirm').getByRole('button', { name: 'Remove' }).click();
    await expect(w.locator('[data-testid="folder-row"][data-folder="Spare"]')).toHaveCount(0);
    expect(existsSync(join(sessionsDir, 'Spare'))).toBe(false);
  } finally {
    await run.close();
  }
});

test('drag a session into a folder and back out; its folder on disk moves too', async () => {
  const vids = tempDir('vids');
  const run = await launch({ picks: [video(vids, 'b.mp4')] });
  const w = run.window;
  const sessionsDir = join(run.userData, 'Notes', 'Sessions');
  try {
    await toSessions(w);
    await w.getByTestId('new-folder').click();
    await w.getByTestId('new-folder-dialog').getByRole('textbox').fill('Drills');
    await w.getByTestId('new-folder-dialog').getByRole('button', { name: 'Save' }).click();
    await w.getByTestId('new-session').click();
    await w.getByTestId('ns-file').click();
    await saveNote(w, 'vault:v1|vnotes:b.mp4_4000');
    await w.getByTestId('subtab-sessions').click();
    expect(whereIs(sessionsDir, 'vnotes:b.mp4_4000')).not.toContain('/');

    const folder = w.locator('[data-testid="folder-row"][data-folder="Drills"]');
    await rows(w).first().dragTo(folder);
    await expect(folder).toContainText('1');
    await expect.poll(() => whereIs(sessionsDir, 'vnotes:b.mp4_4000')).toMatch(/^Drills\//);
    expect(library(run.userData)[0]!.folder).toBe('Drills');

    await rows(w).first().dragTo(w.getByTestId('loose-row').or(folder).first());
    await rows(w).first().click({ button: 'right' });
    await w.getByTestId('context-menu').getByRole('menuitem', { name: 'Move to folder…' }).click();
    await w.getByTestId('move-session').getByRole('combobox').selectOption('');
    await w.getByTestId('move-session').getByRole('button', { name: 'Move' }).click();
    await expect.poll(() => whereIs(sessionsDir, 'vnotes:b.mp4_4000')).not.toContain('/');
    expect(library(run.userData)[0]!.folder).toBeUndefined();
  } finally {
    await run.close();
  }
});

test('a video that moved is marked, and Locate video reattaches its notes', async () => {
  const vids = tempDir('vids');
  const file = video(vids, 'c.mp4');
  const moved = join(tempDir('moved'), 'c.mp4');
  const run = await launch({ picks: [file, moved] });
  const w = run.window;
  try {
    await toSessions(w);
    await w.getByTestId('new-session').click();
    await w.getByTestId('ns-file').click();
    await saveNote(w, 'vault:v1|vnotes:c.mp4_4000');
    await w.getByTestId('subtab-sessions').click();

    copyFileSync(file, moved);
    rmSync(file);
    await rows(w).first().click();
    await expect(w.getByTestId('notice').filter({ hasText: 'video not found at ' + file })).toHaveCount(1);
    await expect(rows(w).first()).toContainText('Video not found at ' + file);
    expect(library(run.userData)[0]!.missing).toBe(true);

    await rows(w).first().getByTestId('locate').click();
    await expect(w.getByTestId('review-source')).toHaveText(moved);
    await w.getByTestId('subtab-sessions').click();
    await expect(rows(w)).toHaveCount(1);
    await expect(rows(w).first()).not.toContainText('Video not found');
    expect(library(run.userData)[0]).toMatchObject({ filePath: moved, key: 'vnotes:c.mp4_4000' });
    expect(library(run.userData)[0]!.missing).toBeUndefined();
    /* the note is still there, on the same session */
    const notes = await w.evaluate(`globalThis.matNotes.store.get('vault:v1|vnotes:c.mp4_4000')`);
    expect(JSON.parse(String(notes))).toHaveLength(1);
  } finally {
    await run.close();
  }
});

test('delete sends the notes to the Recycle Bin; Remove from list keeps them', async () => {
  const vids = tempDir('vids');
  const bin = tempDir('bin');
  const run = await launch({ picks: [video(vids, 'd.mp4'), video(vids, 'e.mp4')], env: { MAT_NOTES_TEST_TRASH: bin } });
  const w = run.window;
  const sessionsDir = join(run.userData, 'Notes', 'Sessions');
  try {
    await toSessions(w);
    for (const name of ['d', 'e']) {
      await w.getByTestId('subtab-sessions').click();
      await w.getByTestId('new-session').click();
      await w.getByTestId('ns-file').click();
      await saveNote(w, 'vault:v1|vnotes:' + name + '.mp4_4000');
    }
    await w.getByTestId('subtab-sessions').click();
    await expect(rows(w)).toHaveCount(2);

    const d = w.locator('[data-testid="session-row"][data-key="vault:v1|vnotes:d.mp4_4000"]');
    await d.getByRole('button', { name: /^Delete/ }).click();
    await expect(w.getByTestId('confirm')).toContainText('Recycle Bin');
    await w.getByTestId('confirm').getByRole('button', { name: 'Cancel' }).click();
    await expect(rows(w)).toHaveCount(2);

    await d.getByRole('button', { name: /^Delete/ }).click();
    await w.getByTestId('confirm').getByRole('button', { name: 'Delete' }).click();
    await expect(rows(w)).toHaveCount(1);
    await expect(w.getByTestId('notice').filter({ hasText: 'in the Recycle Bin' })).toHaveCount(1);
    expect(whereIs(sessionsDir, 'vnotes:d.mp4_4000')).toBeNull();
    const binned = readdirSync(bin);
    expect(binned).toHaveLength(1);
    expect(readdirSync(join(bin, binned[0]!))).toContain('notes.test-coach-test.json');

    /* Remove from list: off the list, every file still on disk */
    await rows(w).first().click({ button: 'right' });
    await w.getByTestId('context-menu').getByRole('menuitem', { name: 'Remove from list' }).click();
    await expect(rows(w)).toHaveCount(0);
    expect(whereIs(sessionsDir, 'vnotes:e.mp4_4000')).not.toBeNull();
  } finally {
    await run.close();
  }
});

test('two vaults: each is a row, and dragging between them asks, then moves the files', async () => {
  const vids = tempDir('vids');
  const squad = tempDir('squad');
  const run = await launch({ picks: [squad, video(vids, 'f.mp4')] });
  const w = run.window;
  try {
    await w.getByTestId('vault-picker').selectOption('+');
    await expect(w.getByTestId('notice').filter({ hasText: 'Added the vault' })).toHaveCount(1);
    await w.getByTestId('vault-picker').selectOption('*');
    await toSessions(w);
    await expect(w.getByTestId('vault-row')).toHaveCount(2);

    await w.getByTestId('new-session').click();
    await w.getByTestId('ns-vault').selectOption('v1');
    await w.getByTestId('ns-file').click();
    await saveNote(w, 'vault:v1|vnotes:f.mp4_4000');
    await w.getByTestId('subtab-sessions').click();

    const squadRow = w.locator('[data-testid="vault-row"][data-vault="v2"]');
    await rows(w).first().dragTo(squadRow);
    const confirm = w.getByTestId('confirm');
    await expect(confirm).toContainText('Its notes move with it');
    await confirm.getByRole('button', { name: 'Move it' }).click();
    await expect(w.getByTestId('notice').filter({ hasText: 'Moved' })).toHaveCount(1);
    await expect(squadRow).toContainText('1');
    expect(whereIs(join(squad, 'Sessions'), 'vnotes:f.mp4_4000')).not.toBeNull();
    expect(whereIs(join(run.userData, 'Notes', 'Sessions'), 'vnotes:f.mp4_4000')).toBeNull();
  } finally {
    await run.close();
  }
});

test('the filter finds sessions by name and folder', async () => {
  const run = await launch();
  const w = run.window;
  try {
    await toSessions(w);
    for (const [id, name] of [
      [YT, 'Joe vs Ana'],
      ['aaaaaaaaaaa', 'Seminar']
    ]) {
      await w.getByTestId('subtab-sessions').click();
      await w.getByTestId('new-session').click();
      await w.getByTestId('ns-link').fill(id!);
      await w.getByTestId('ns-name').fill(name!);
      await w.getByTestId('ns-open').click();
    }
    await w.getByTestId('subtab-sessions').click();
    await expect(rows(w)).toHaveCount(2);
    await w.getByTestId('session-filter').fill('joe');
    await expect(rows(w)).toHaveCount(1);
    await expect(rows(w).first()).toContainText('Joe vs Ana');
    await w.getByTestId('session-filter').fill('nothing like this');
    await expect(w.getByTestId('sessions-tree')).toContainText('No session matches');
  } finally {
    await run.close();
  }
});

