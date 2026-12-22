import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { FolderStore } from '../../src/main/storage/folderstore';
import { launch } from './app';

/*
 * Import from Video Notes, driven through the window. Video Notes' data folder is a
 * stand-in in a temporary folder; the real one is never read.
 */

test.skip(!!process.env.MAT_NOTES_EXE, 'these point the app at a stand-in Video Notes folder, which a packaged app ignores');

const temps: string[] = [];
function tempDir(name: string): string {
  const d = mkdtempSync(join(tmpdir(), 'mat-notes-' + name + '-'));
  temps.push(d);
  return d;
}
test.afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

function fingerprint(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string, rel: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      const r = rel ? rel + '/' + n : n;
      if (statSync(p).isDirectory()) walk(p, r);
      else out[r] = createHash('sha1').update(readFileSync(p)).digest('hex');
    }
  };
  walk(dir, '');
  return out;
}

/* Video Notes' data folder: its settings, its vault list, and one vault with two
   sessions in a folder */
function videoNotes(): { data: string; vault: string } {
  const data = tempDir('vn-data');
  const vault = join(data, 'Notes');
  const store = new FolderStore(vault, 'video-coach-vc01');
  /* the videos, named and sized as the keys say, as Video Notes would have them */
  const vids = tempDir('vn-vids');
  writeFileSync(join(vids, 'a.mp4'), 'a');
  writeFileSync(join(vids, 'b.mp4'), 'bb');
  const now = Date.now();
  store.set(
    'vnotes:index',
    JSON.stringify([
      { key: 'vnotes:a.mp4_1', kind: 'file', fileName: 'a.mp4', filePath: join(vids, 'a.mp4'), customName: 'Final', folder: 'Nationals', noteCount: 2, lastOpened: now },
      { key: 'vnotes:b.mp4_2', kind: 'file', fileName: 'b.mp4', filePath: join(vids, 'b.mp4'), customName: 'Semi', folder: 'Nationals', noteCount: 1, lastOpened: now - 1000 }
    ])
  );
  const n = (id: string, t: number, text: string) => ({ id, time: t, text, author: 'Video Coach', comments: [{ id: 'c' + id, author: 'Video Coach', text, at: 1 }] });
  store.set('vnotes:a.mp4_1', JSON.stringify([n('1', 2, 'Grip break'), n('2', 7, 'Pass')]));
  store.set('vnotes:b.mp4_2', JSON.stringify([n('3', 4, 'Sweep')]));
  store.moveSession('vnotes:a.mp4_1', 'Nationals');
  store.moveSession('vnotes:b.mp4_2', 'Nationals');
  store.set('vnotes:summary:vnotes:a.mp4_1', JSON.stringify({ text: 'Won on points', updated: 5, author: 'Video Coach' }));
  writeFileSync(join(data, 'vaults.json'), JSON.stringify({ default: 'v1', vaults: [{ id: 'v1', name: 'My notes', path: vault }] }));
  writeFileSync(join(data, 'prefs.json'), JSON.stringify({ userName: 'Video Coach', authorId: 'vc01', legacyAuthor: 'Video Coach', theme: 'amber' }));
  return { data, vault };
}

test('first run offers the name and look Video Notes was using', async () => {
  const vn = videoNotes();
  const run = await launch({ fresh: true, env: { MAT_NOTES_VIDEO_NOTES_DIR: vn.data } });
  const w = run.window;
  try {
    await expect(w.getByTestId('name-from-vn')).toContainText('Video Coach');
    await w.getByTestId('name-use-vn').click();
    await expect(w.getByTestId('name-dialog')).toBeHidden();
    await expect(w.locator('html')).toHaveAttribute('data-theme', 'amber');
    const prefs = JSON.parse(readFileSync(join(run.userData, 'prefs.json'), 'utf8'));
    expect(prefs).toMatchObject({ userName: 'Video Coach', authorId: 'vc01', theme: 'amber' });
  } finally {
    await run.close();
  }
});

test('the import counts both sides, copies the sessions, and leaves Video Notes as it was', async () => {
  const vn = videoNotes();
  const before = fingerprint(vn.data);
  const run = await launch({ env: { MAT_NOTES_VIDEO_NOTES_DIR: vn.data } });
  const w = run.window;
  try {
    await w.getByTestId('tool-review').click();
    await w.getByTestId('open-import').click();
    const counts = w.getByTestId('import-counts');
    await expect(counts.locator('[data-row="notes"] td').nth(0)).toHaveText('3');
    await expect(counts.locator('[data-row="notes"] td').nth(1)).toHaveText('0');
    await expect(counts.locator('[data-row="summaries"] td').nth(0)).toHaveText('1');
    await expect(w.getByTestId('import-plan')).toContainText('2 new sessions');

    await w.getByTestId('import-run').click();
    await expect(w.getByTestId('import-result')).toContainText('Every note, comment, summary and clip was checked');
    await expect(w.getByTestId('after-notes')).toHaveText('3');
    await expect(w.getByTestId('after-sessions')).toHaveText('2');
    await w.getByTestId('import-close').click();

    /* the sessions are there, in their folder, with their notes */
    await expect(w.getByTestId('session-row')).toHaveCount(2);
    await expect(w.locator('[data-testid="folder-row"][data-folder="Nationals"]')).toBeVisible();
    expect(readdirSync(join(run.userData, 'Notes', 'Sessions', 'Nationals')).sort()).toEqual(['Final', 'Semi']);
    await w.getByTestId('session-row').filter({ hasText: 'Final' }).click();
    await expect(w.getByTestId('note-item')).toHaveCount(2);
    await w.getByTestId('subtab-summary').click();
    await expect(w.getByTestId('summary-others')).toContainText('Won on points');

    /* a second import adds nothing */
    await w.getByTestId('subtab-sessions').click();
    await w.getByTestId('open-import').click();
    await expect(w.getByTestId('import-plan')).toContainText('0 new sessions, 2 already here');
    await w.getByTestId('import-run').click();
    await expect(w.getByTestId('import-result')).toContainText('nothing was copied');
    await expect(w.getByTestId('after-notes')).toHaveText('3');
  } finally {
    await run.close();
  }
  expect(fingerprint(vn.data)).toEqual(before);
});

test('a vault inside the other, or none found, is refused', async () => {
  const empty = tempDir('vn-none');
  const userData = tempDir('data');
  mkdirSync(join(userData, 'Notes', 'Old VN'), { recursive: true });
  const run = await launch({ userData, picks: [join(userData, 'Notes', 'Old VN')], env: { MAT_NOTES_VIDEO_NOTES_DIR: empty } });
  const w = run.window;
  try {
    await w.getByTestId('tool-review').click();
    await w.getByTestId('open-import').click();
    await expect(w.getByTestId('import-source')).toContainText('No Video Notes vaults found');
    await expect(w.getByTestId('import-run')).toBeDisabled();
    await w.getByTestId('import-choose').click();
    await expect(w.getByTestId('import-problem')).toContainText('overlap');
    await expect(w.getByTestId('import-run')).toBeDisabled();
  } finally {
    await run.close();
  }
});
