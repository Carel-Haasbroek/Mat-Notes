import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { readZip } from '../../src/main/zip';
import { launch } from './app';

/*
 * Milestone 6, driven through the window: the Review page's notes, the Summary tab,
 * Export all notes and Import backup, and the whole-vault zip. Every vault, video and
 * backup is a temporary folder; nothing outside them is read or written.
 */

test.skip(!!process.env.MAT_NOTES_EXE, 'these need test dialog answers, which a packaged app ignores');

const TINY = resolve(__dirname, '../fixtures/tiny.mp4');
const temps: string[] = [];
function tempDir(name: string): string {
  const d = mkdtempSync(join(tmpdir(), 'mat-notes-' + name + '-'));
  temps.push(d);
  return d;
}
test.afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

/* every file under a folder, with its size, to show a vault was left as it was */
function snapshot(dir: string): Record<string, number> {
  const out: Record<string, number> = {};
  const walk = (d: string, rel: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      const r = rel ? rel + '/' + n : n;
      if (statSync(p).isDirectory()) walk(p, r);
      else out[r] = statSync(p).size;
    }
  };
  walk(dir, '');
  return out;
}

async function openTiny(w: Page, name: string): Promise<void> {
  await w.getByTestId('tool-review').click();
  await w.getByTestId('new-session').click();
  await w.getByTestId('ns-name').fill(name);
  await w.getByTestId('ns-file').click();
  await expect(w.getByTestId('review-title')).toHaveText(name);
  await expect(w.getByTestId('create-note')).toBeEnabled();
}

/* pauses, draws a line, writes the note and saves it */
async function addNote(w: Page, text: string): Promise<void> {
  await w.getByTestId('create-note').click();
  await expect(w.getByTestId('draw-toolbar')).toBeVisible();
  const box = (await w.getByTestId('draw-canvas').boundingBox())!;
  await w.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
  await w.mouse.down();
  await w.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6, { steps: 6 });
  await w.mouse.up();
  await w.getByTestId('note-text').fill(text);
  await w.getByTestId('save-note').click();
  await expect(w.getByTestId('draw-toolbar')).toBeHidden();
}

function notesFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/^notes\..+\.json$/.test(n)) out.push(p);
    }
  };
  walk(root);
  return out;
}

test('a note, a comment, the summary, and back to the moment', async () => {
  const vids = tempDir('vids');
  const file = join(vids, 'Round one.mp4');
  copyFileSync(TINY, file);
  const run = await launch({ picks: [file] });
  const w = run.window;
  try {
    await openTiny(w, 'Round one');
    await addNote(w, 'Frame before the pass');
    await expect(w.getByTestId('note-item')).toHaveCount(1);
    await w.getByTestId('comment-input').fill('Elbow is out');
    await w.getByTestId('comment-input').press('Enter');
    await expect(w.getByTestId('note-item').first().getByTestId('comment')).toHaveCount(2);

    await w.getByTestId('subtab-summary').click();
    await expect(w.getByTestId('summary-title')).toHaveText('Round one');
    await expect(w.getByTestId('summary-note')).toHaveCount(1);
    await expect(w.getByTestId('summary-note').first()).toContainText('Elbow is out');
    await w.getByTestId('summary-text').fill('Good guard retention. Drill the knee cut.');
    await expect(w.getByTestId('summary-status')).toHaveText('Saved');

    /* yours, and only yours, on disk */
    const sessions = join(run.userData, 'Notes', 'Sessions');
    const dir = readdirSync(sessions).map((n) => join(sessions, n)).find((p) => statSync(p).isDirectory())!;
    const md = readdirSync(dir).find((n) => /^summary\..+\.md$/.test(n))!;
    expect(readFileSync(join(dir, md), 'utf8')).toBe('Good guard retention. Drill the knee cut.');

    await w.getByTestId('summary-note').first().click();
    await expect(w.getByTestId('page-review-review')).toBeVisible();
    await expect(w.getByTestId('note-view')).toBeVisible();

    /* per-session export and the drawing as an image, to files the test names */
    await run.close(true);
  } catch (e) {
    await run.close();
    throw e;
  }

  const out = tempDir('out');
  const again = await launch({ userData: run.userData, picks: [join(out, 'round.json'), join(out, 'frame.jpg')] });
  const w2 = again.window;
  try {
    await w2.getByTestId('tool-review').click();
    await w2.getByTestId('session-row').first().click();
    await expect(w2.getByTestId('note-item')).toHaveCount(1);
    await w2.getByTestId('subtab-summary').click();
    await expect(w2.getByTestId('summary-text')).toHaveValue('Good guard retention. Drill the knee cut.');
    await w2.getByTestId('subtab-review').click();

    await w2.getByTestId('export-session').click();
    await expect.poll(() => existsSync(join(out, 'round.json'))).toBe(true);
    const exported = JSON.parse(readFileSync(join(out, 'round.json'), 'utf8'));
    expect(exported).toMatchObject({ video: 'Round one', summary: 'Good guard retention. Drill the knee cut.' });
    expect(exported.notes).toHaveLength(1);

    await w2.getByTestId('view-drawing').first().click();
    await w2.getByTestId('save-image').click();
    await expect.poll(() => existsSync(join(out, 'frame.jpg'))).toBe(true);
    expect(readFileSync(join(out, 'frame.jpg')).subarray(0, 2).toString('hex')).toBe('ffd8');
  } finally {
    await again.close();
  }
});

test('export all notes, then import: only ever adds, and twice adds nothing', async () => {
  const vids = tempDir('vids');
  const file = join(vids, 'Spar.mp4');
  copyFileSync(TINY, file);
  const out = tempDir('out');
  const backup = join(out, 'all.json');

  /* coach A: two notes and a summary, exported */
  const a = await launch({ picks: [file, backup] });
  try {
    await openTiny(a.window, 'Spar');
    await addNote(a.window, 'First');
    await expect(a.window.getByTestId('note-item')).toHaveCount(1);
    await a.window.getByTestId('subtab-summary').click();
    await a.window.getByTestId('summary-text').fill('From the backup');
    await expect(a.window.getByTestId('summary-status')).toHaveText('Saved');
    await a.window.getByTestId('prefs-btn').click();
    await a.window.getByTestId('export-all').click();
    await expect(a.window.getByTestId('notice').last()).toContainText('Saved 1 note across 1 session and 1 summary');
  } finally {
    await a.close();
  }
  const data = JSON.parse(readFileSync(backup, 'utf8'));
  expect(data.format).toBe('video-notes-backup');

  /* coach B already has a summary and a note of their own on another session */
  const b = await launch({ picks: [backup, backup] });
  const w = b.window;
  try {
    await w.evaluate(`(async () => {
      const s = globalThis.matNotes.store;
      await s.set('vnotes:summary:' + ${JSON.stringify(Object.keys(data.videos)[0]!.split('|').pop())}, JSON.stringify({ text: 'Mine already', updated: 1, author: 'B' }));
      await s.set('vnotes:other_1', JSON.stringify([{ id: 'keep', time: 1, text: 'kept', comments: [] }]));
    })()`);
    const before = notesFiles(join(b.userData, 'Notes'));
    const keepText = before.map((f) => readFileSync(f, 'utf8')).join('');
    expect(keepText).toContain('kept');

    await w.getByTestId('prefs-btn').click();
    await w.getByTestId('import-backup').click();
    await expect(w.getByTestId('notice').last()).toContainText('Restored 1 note across 1 session. Nothing was removed.');
    await expect(w.getByTestId('notice').last()).toContainText('1 summary was left alone');

    /* B's own note is still there, and the summary they wrote was not touched */
    const kept = JSON.parse(await w.evaluate(`globalThis.matNotes.store.get('vnotes:other_1')`));
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ id: 'keep', time: 1, text: 'kept', comments: [] });

    await w.getByTestId('import-backup').click();
    await expect(w.getByTestId('notice').last()).toContainText('Everything in that backup was already here');
    await w.getByTestId('prefs-close').click();

    await w.getByTestId('tool-review').click();
    await expect(w.getByTestId('session-row')).toHaveCount(1);
    await expect(w.getByTestId('session-row').first()).toContainText('Spar');
  } finally {
    await b.close();
  }
});

test('the whole vault, zipped into a folder you choose, and the vault left as it was', async () => {
  const out = tempDir('backups');
  const userData = tempDir('data');
  /* the default vault is the app's own Notes folder: pages, a map and a video in it */
  const notes = join(userData, 'Notes');
  mkdirSync(join(notes, 'Techniques'), { recursive: true });
  writeFileSync(join(notes, 'Techniques', 'Knee cut.md'), '# Knee cut\n\nHips low.');
  writeFileSync(join(notes, 'Map.canvas'), '{"nodes":[],"edges":[]}');
  copyFileSync(TINY, join(notes, 'clip.mp4'));

  const run = await launch({ userData, picks: [join(notes, 'Techniques'), out, out] });
  const w = run.window;
  const before = snapshot(notes);
  try {
    await w.getByTestId('prefs-btn').click();
    await expect(w.getByTestId('backup-plan')).toContainText('Include 1 video file');

    /* a folder inside the vault is refused */
    await w.getByTestId('backup-vault-btn').click();
    await expect(w.getByTestId('notice').last()).toContainText('Choose a folder outside the vault');

    /* without videos */
    await w.getByTestId('backup-vault-btn').click();
    await expect(w.getByTestId('notice').last()).toContainText('Backed up');
    let zips = readdirSync(out).filter((n) => n.endsWith('.zip'));
    expect(zips).toHaveLength(1);
    const names = readZip(join(out, zips[0]!)).map((e) => e.name);
    expect(names).toContain('My notes/Techniques/Knee cut.md');
    expect(names).toContain('My notes/Map.canvas');
    expect(names.some((n) => n.endsWith('.mp4'))).toBe(false);

    /* with videos: a second file beside the first, never over it */
    await w.getByTestId('backup-videos').check();
    await w.getByTestId('backup-vault-btn').click();
    await expect(w.getByTestId('notice').last()).toContainText('Backed up');
    zips = readdirSync(out).filter((n) => n.endsWith('.zip'));
    expect(zips).toHaveLength(2);
    const withVideo = zips.map((z) => readZip(join(out, z))).find((list) => list.some((e) => e.name === 'My notes/clip.mp4'))!;
    expect(withVideo.find((e) => e.name === 'My notes/clip.mp4')!.data.equals(readFileSync(TINY))).toBe(true);
    expect(readdirSync(out).some((n) => n.endsWith('.part'))).toBe(false);
  } finally {
    await run.close(true);
  }
  expect(snapshot(notes)).toEqual(before);
});
