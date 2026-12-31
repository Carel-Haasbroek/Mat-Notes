import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launch } from './app';

/* The page editor: write, link, embed, backlinks, one editor at a time. */

test.skip(!!process.env.MAT_NOTES_EXE, 'these need test folders, which a packaged app ignores');

const temps: string[] = [];
test.afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

test('writes a page with links, a picture and a YouTube video; links open and make pages', async () => {
  const outside = mkdtempSync(join(tmpdir(), 'mat-notes-pic-'));
  temps.push(outside);
  /* a 1x1 png */
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  writeFileSync(join(outside, 'Grip detail.png'), png);
  const run = await launch({ picks: [join(outside, 'Grip detail.png')] });
  const w = run.window;
  const pages = join(run.userData, 'Notes', 'Systems', 'Pages');
  try {
    mkdirSync(pages, { recursive: true });
    writeFileSync(join(pages, 'Kimura.md'), '# Grips\n\nFigure four.');
    await w.getByTestId('tool-recap').click();
    await w.getByTestId('subtab-pages').click();

    await w.getByTestId('new-page').click();
    await w.getByTestId('page-ask').locator('input').fill('Closed guard');
    await w.getByTestId('page-ask').locator('input').press('Enter');
    await expect(w.getByTestId('page-title')).toHaveText('Closed guard');
    await expect(w.getByTestId('page-empty')).toBeVisible();

    await w.getByTestId('page-edit').click();
    await expect(w.getByTestId('page-source')).toBeVisible();
    await w.getByTestId('page-source').fill('Break posture, then **[[Kimura]]** or [[Armbar]].\n\n> [!tip] Grip\n> Thumbless.\n');
    await expect(w.getByTestId('page-status')).toHaveText('Saved');
    await w.getByTestId('page-add-picture').click();
    await expect(w.getByTestId('page-source')).toHaveValue(/!\[\[Grip detail\.png\]\]/);
    await w.getByTestId('page-add-youtube').click();
    await w.getByTestId('page-ask').locator('input').fill('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90');
    await w.getByTestId('page-ask').locator('input').press('Enter');
    await expect(w.getByTestId('page-status')).toHaveText('Saved');
    await w.getByTestId('page-done').click();

    const file = readFileSync(join(pages, 'Closed guard.md'), 'utf8');
    expect(file).toContain('**[[Kimura]]**');
    expect(file).toContain('![[Grip detail.png]]');
    expect(file).toContain('![](https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90)');
    expect(existsSync(join(run.userData, 'Notes', 'Systems', 'Attachments', 'Grip detail.png'))).toBe(true);

    /* drawn: the callout, the picture (loaded), the video, links (one with no page yet) */
    await expect(w.getByTestId('page-callout')).toContainText('Thumbless.');
    await expect(w.getByTestId('page-picture')).toBeVisible();
    await expect.poll(() => w.getByTestId('page-picture').evaluate((el: unknown) => (el as { naturalWidth: number }).naturalWidth)).toBe(1);
    await expect(w.getByTestId('page-youtube')).toHaveAttribute('src', /youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?start=90/);
    if (process.env.MAT_NOTES_SHOTS) await w.screenshot({ path: join(process.env.MAT_NOTES_SHOTS, 'page-view.png') });
    if (process.env.MAT_NOTES_SHOTS) {
      await w.getByTestId('page-edit').click();
      await w.screenshot({ path: join(process.env.MAT_NOTES_SHOTS, 'page-edit.png') });
      await w.getByTestId('page-done').click();
    }

    /* a link opens its page, which lists the page linking to it */
    await w.locator('[data-testid="page-link"][data-target="Kimura"]').click();
    await expect(w.getByTestId('page-title')).toHaveText('Kimura');
    await expect(w.getByTestId('page-view').locator('h2')).toHaveText('Grips');
    await expect(w.getByTestId('backlink-page')).toHaveText('Closed guard');
    await w.getByTestId('backlink-page').click();
    /* a link with no page yet makes it */
    await w.locator('[data-testid="page-link"][data-target="Armbar"]').click();
    await expect(w.getByTestId('page-title')).toHaveText('Armbar');
    expect(existsSync(join(pages, 'Armbar.md'))).toBe(true);
    await expect(w.getByTestId('page-row')).toHaveCount(3);

    /* the list filters */
    await w.getByTestId('pages-filter').fill('kim');
    await expect(w.getByTestId('page-row')).toHaveCount(1);
  } finally {
    await run.close();
  }
});

test('a page another coach is editing opens to read; a change made elsewhere is never written over', async () => {
  const run = await launch();
  const w = run.window;
  const pages = join(run.userData, 'Notes', 'Systems', 'Pages');
  try {
    mkdirSync(pages, { recursive: true });
    writeFileSync(join(pages, 'Mount.md'), 'High mount.');
    writeFileSync(join(pages, 'Back.md'), 'Seatbelt.');
    const now = Date.now();
    writeFileSync(join(pages, '.Mount.md.lock'), JSON.stringify({ who: 'Sam', session: 'sams-pc', since: now, refreshed: now }));
    await w.getByTestId('tool-recap').click();
    await w.getByTestId('subtab-pages').click();
    /* folders in the tree start closed */
    await w.locator('[data-testid="tree-folder"][data-path="Pages"]').click();

    await w.locator('[data-testid="page-row"][data-path="Pages/Mount.md"]').click();
    await w.getByTestId('page-edit').click();
    await expect(w.getByTestId('page-locked')).toContainText('Sam is editing this page');
    await expect(w.getByTestId('page-source')).toHaveCount(0);

    /* another page: edit, then Obsidian changes it underneath */
    await w.locator('[data-testid="page-row"][data-path="Pages/Back.md"]').click();
    await w.getByTestId('page-edit').click();
    await expect(w.getByTestId('page-source')).toHaveValue('Seatbelt.');
    /* the page is read again once the lock is ours; the change comes after that */
    await expect(w.getByTestId('page-editor')).toHaveAttribute('data-fresh', 'true');
    writeFileSync(join(pages, 'Back.md'), 'Seatbelt, hooks in. (from Obsidian)');
    await w.getByTestId('page-source').fill('Seatbelt, my version.');
    await expect(w.getByTestId('page-conflict')).toBeVisible();
    expect(readFileSync(join(pages, 'Back.md'), 'utf8')).toBe('Seatbelt, hooks in. (from Obsidian)');
    await w.getByTestId('page-keep-copy').click();
    await expect(w.getByTestId('page-conflict')).toHaveCount(0);
    const copy = new Date().toISOString().slice(0, 10);
    expect(readFileSync(join(pages, 'Back (my copy ' + copy + ').md'), 'utf8')).toBe('Seatbelt, my version.');
    await expect(w.getByTestId('page-source')).toHaveValue('Seatbelt, hooks in. (from Obsidian)');

    /* a second conflict the same day: Done keeps the banner in view, and the second copy
       goes beside the first, never over it */
    writeFileSync(join(pages, 'Back.md'), 'Second change from Obsidian.');
    await w.getByTestId('page-source').fill('My second version.');
    await expect(w.getByTestId('page-conflict')).toBeVisible();
    await w.getByTestId('page-done').click();
    await expect(w.getByTestId('page-conflict')).toBeVisible();
    await w.getByTestId('page-keep-copy').click();
    await expect(w.getByTestId('page-conflict')).toHaveCount(0);
    expect(readFileSync(join(pages, 'Back (my copy ' + copy + ').md'), 'utf8')).toBe('Seatbelt, my version.');
    expect(readFileSync(join(pages, 'Back (my copy ' + copy + ') 2.md'), 'utf8')).toBe('My second version.');
    expect(readFileSync(join(pages, 'Back.md'), 'utf8')).toBe('Second change from Obsidian.');
  } finally {
    await run.close();
  }
});
