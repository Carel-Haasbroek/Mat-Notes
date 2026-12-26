import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { launch } from './app';

/* the session names in this coach's session list file */
function listedNames(userData: string): string[] {
  const file = join(userData, 'Notes', 'Sessions', 'library.test-coach-test.json');
  if (!existsSync(file)) return [];
  const list = JSON.parse(readFileSync(file, 'utf8')) as { customName?: string; label?: string; fileName?: string }[];
  return list.map((e) => e.customName || e.label || e.fileName || '').sort();
}

/*
 * The Video editor: clips marked on a session, edited and saved as videos with the
 * bundled ffmpeg; and a download, with a stand-in for yt-dlp so no test touches the
 * network.
 */
const TINY = resolve(__dirname, '../fixtures/tiny.mp4');
const FAKE_YTDLP = resolve(__dirname, '../fixtures/fake-ytdlp.cjs');
const FFMPEG = resolve(__dirname, '../../build/tools/ffmpeg.exe');
test.skip(!!process.env.MAT_NOTES_EXE, 'these need test dialog answers and a stand-in downloader, which a packaged app ignores');
const temps: string[] = [];
test.afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

/* every clips file under a folder, as the clips they hold less the ones removed
   (a removal is a tombstone beside the record, so another coach's copy never comes back) */
type Stored = { id: string; name: string; edit?: Record<string, unknown> };
function storedClips(dir: string): Stored[] {
  const out: Stored[] = [];
  const gone = new Set<string>();
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/^clips\..+\.json$/.test(e.name)) {
        const doc = JSON.parse(readFileSync(p, 'utf8')) as { records?: { clips?: Stored[] }; removed?: { clips?: (string | { id: string })[] } };
        out.push(...(doc.records?.clips ?? []));
        for (const r of doc.removed?.clips ?? []) gone.add(typeof r === 'string' ? r : r.id);
      }
    }
  };
  walk(dir);
  return out.filter((c) => !gone.has(c.id));
}

async function scrubTo(w: Page, fraction: number): Promise<void> {
  const box = (await w.getByTestId('editor-scrub').boundingBox())!;
  await w.mouse.click(box.x + box.width * fraction, box.y + box.height / 2);
}

test('a clip is marked, edited and saved as a video, into the vault or beside the pages', async () => {
  test.skip(!existsSync(FFMPEG), 'the video tools are not in build/tools (npm run tools)');
  const run = await launch({ picks: [TINY] });
  const w = run.window;
  try {
    await w.getByTestId('tool-editor').click();
    await expect(w.getByTestId('clips-library')).toBeVisible();
    await w.getByTestId('subtab-clipper').click();
    await expect(w.getByTestId('clips-none')).toBeVisible();

    await w.getByTestId('tab-home').click();
    await w.getByTestId('tool-review').click();
    await w.getByTestId('new-session').click();
    await w.getByTestId('ns-name').fill('Joe round 1');
    await w.getByTestId('ns-file').click();
    await expect(w.getByTestId('review-title')).toHaveText('Joe round 1');

    await w.getByTestId('tab-editor').click();
    await expect(w.getByTestId('clips-page')).toBeVisible();
    await expect(w.getByTestId('editor-time')).toContainText('/ 0:05');
    await scrubTo(w, 0.2);
    await w.getByTestId('editor-mark-in').click();
    await scrubTo(w, 0.7);
    await w.getByTestId('editor-mark-out').click();
    await expect(w.getByTestId('editor-marks')).toHaveText('0:01 → 0:03');
    await w.getByTestId('editor-add-clip').click();
    await expect(w.getByTestId('clip-row')).toHaveCount(1);
    await expect(w.getByTestId('editor-panel')).toBeVisible();

    /* edits show on the clip, and the crop box over the picture */
    await w.getByTestId('edit-right').click();
    await w.getByTestId('edit-crop').selectOption('1:1');
    await expect(w.getByTestId('crop-box')).toBeVisible();
    await w.getByTestId('edit-speed').selectOption('0.5');
    await expect(w.getByTestId('clip-times')).toContainText('Turned right, Cropped, 0.5× speed');
    if (process.env.MAT_NOTES_SHOTS) await w.screenshot({ path: join(process.env.MAT_NOTES_SHOTS, 'clips.png') });
    await w.getByTestId('clip-name').fill('Arm drag');
    await w.getByTestId('clip-name').press('Enter');
    await expect.poll(() => storedClips(join(run.userData, 'Notes', 'Sessions')).map((c) => c.name)).toEqual(['Arm drag']);
    expect(storedClips(join(run.userData, 'Notes', 'Sessions'))[0]!.edit).toMatchObject({ turn: 90, speed: 0.5 });

    /* into the vault's Clips folder, under the session's name */
    await w.getByTestId('clip-save').click();
    await expect(w.getByTestId('clip-saved')).toContainText('Arm drag.mp4', { timeout: 30_000 });
    expect(existsSync(join(run.userData, 'Notes', 'Clips', 'Joe round 1', 'Arm drag.mp4'))).toBe(true);

    /* beside the pages, ready to embed in one; never over a file already there */
    await w.getByTestId('editor-place').selectOption('systems');
    await w.getByTestId('clip-save').click();
    await expect(w.getByTestId('clip-copy-embed')).toBeVisible({ timeout: 30_000 });
    expect(existsSync(join(run.userData, 'Notes', 'Systems', 'Attachments', 'Arm drag.mp4'))).toBe(true);
    await w.getByTestId('editor-place').selectOption('vault');
    await w.getByTestId('editor-save-all').click();
    await expect(w.getByTestId('clip-saved')).toContainText('Arm drag (2).mp4', { timeout: 30_000 });
    expect(readdirSync(join(run.userData, 'Notes', 'Clips', 'Joe round 1')).sort()).toEqual(['Arm drag (2).mp4', 'Arm drag.mp4']);

    /* removing the clip leaves the saved videos */
    await w.getByTestId('clip-remove').click();
    await expect(w.getByTestId('clip-row')).toHaveCount(0);
    await expect.poll(() => storedClips(join(run.userData, 'Notes', 'Sessions')).length).toBe(0);
    expect(existsSync(join(run.userData, 'Notes', 'Clips', 'Joe round 1', 'Arm drag.mp4'))).toBe(true);

    /* Clips lists the session and every clip saved, wherever it went */
    await w.getByTestId('subtab-clips').click();
    await expect(w.getByTestId('library-session')).toHaveCount(1);
    await expect(w.getByTestId('library-clip')).toHaveCount(3);
    await expect(w.getByTestId('library-clip').first()).toContainText('Arm drag');
    if (process.env.MAT_NOTES_SHOTS) await w.screenshot({ path: join(process.env.MAT_NOTES_SHOTS, 'library.png') });
    await w.getByTestId('library-play').first().click();
    await expect(w.getByTestId('library-player')).toBeVisible();
    await w.getByTestId('library-player-close').click();
  } finally {
    await run.close();
  }
});

test('a YouTube video is downloaded and opened as a session', async () => {
  const videos = mkdtempSync(join(tmpdir(), 'mat-notes-dl-'));
  temps.push(videos);
  /* a session from an earlier run, so the list on disk isn't empty */
  const first = await launch({ picks: [TINY] });
  await first.window.getByTestId('tool-review').click();
  await first.window.getByTestId('new-session').click();
  await first.window.getByTestId('ns-name').fill('Earlier session');
  await first.window.getByTestId('ns-file').click();
  await expect(first.window.getByTestId('review-title')).toHaveText('Earlier session');
  await first.close(true);
  expect(listedNames(first.userData)).toEqual(['Earlier session']);

  /* this run goes straight to the Video editor: the session list is never shown */
  const run = await launch({ userData: first.userData, env: { MAT_NOTES_TEST_YTDLP: FAKE_YTDLP, FAKE_YTDLP_PAYLOAD: TINY, MAT_NOTES_TEST_VIDEOS: videos } });
  const w = run.window;
  try {
    await w.getByTestId('tool-editor').click();
    await w.getByTestId('subtab-download').click();
    await expect(w.getByTestId('download-version')).toContainText('2099.01.01');

    /* a stream that is live is refused before anything is written */
    await w.getByTestId('download-link').fill('https://www.youtube.com/watch?v=LiveStream1');
    await w.getByTestId('download-probe').click();
    await expect(w.getByTestId('download-error')).toContainText('live right now');
    await w.getByTestId('download-link').fill('not a link');
    await w.getByTestId('download-probe').click();
    await expect(w.getByTestId('download-error')).toContainText('does not look like a YouTube link');

    await w.getByTestId('download-link').fill('https://youtu.be/dQw4w9WgXcQ');
    await w.getByTestId('download-probe').click();
    await expect(w.getByTestId('download-info')).toContainText('Sub Kings : 25 Dec / Final');
    await expect(w.getByTestId('download-folder')).toContainText(videos);
    await w.getByTestId('download-start').click();
    await expect(w.getByTestId('download-done')).toContainText('Sub Kings - 25 Dec Final [dQw4w9WgXcQ].mp4');
    if (process.env.MAT_NOTES_SHOTS) await w.screenshot({ path: join(process.env.MAT_NOTES_SHOTS, 'download.png') });
    expect(readdirSync(videos)).toEqual(['Sub Kings - 25 Dec Final [dQw4w9WgXcQ].mp4']);

    await w.getByTestId('download-open-session').click();
    await expect(w.getByTestId('review-title')).toHaveText('Sub Kings : 25 Dec / Final');
    /* the new session is added to the list on disk, never written over it */
    await expect.poll(() => listedNames(run.userData)).toEqual(['Earlier session', 'Sub Kings : 25 Dec / Final']);
    await w.getByTestId('tab-editor').click();
    await w.getByTestId('subtab-clipper').click();
    await expect(w.getByTestId('editor-time')).toContainText('/ 0:05');

    /* Clips lists the download, and knows which session it belongs to */
    await w.getByTestId('subtab-clips').click();
    await expect(w.getByTestId('library-download')).toHaveCount(1);
    await expect(w.getByTestId('library-download')).toContainText('Sub Kings : 25 Dec / Final');
  } finally {
    await run.close();
  }
});

test('a video already on the computer opens straight in the editor, once', async () => {
  const run = await launch({ picks: [TINY, TINY] });
  const w = run.window;
  try {
    await w.getByTestId('tool-editor').click();
    await expect(w.getByTestId('clips-library')).toBeVisible();
    await w.getByTestId('library-open-file').click();
    /* it stays in the editor, ready to mark clips */
    await expect(w.getByTestId('clips-page')).toBeVisible();
    await expect(w.getByTestId('editor-time')).toContainText('/ 0:05');
    await expect.poll(() => listedNames(run.userData)).toEqual(['tiny.mp4']);

    /* the same file again opens the session it already has, not a second one */
    await w.getByTestId('editor-open-file').click();
    await expect(w.getByTestId('clips-page')).toBeVisible();
    await expect.poll(() => listedNames(run.userData)).toEqual(['tiny.mp4']);

    /* and Clips lists it, ready to open again */
    await w.getByTestId('subtab-clips').click();
    await expect(w.getByTestId('library-session')).toHaveCount(1);
    await w.getByTestId('library-session-open').click();
    await expect(w.getByTestId('clips-page')).toBeVisible();
  } finally {
    await run.close();
  }
});
