import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { launch } from './app';

/* The graph of pages, and review notes that link to pages (and back). */

test.skip(!!process.env.MAT_NOTES_EXE, 'these need test folders, which a packaged app ignores');

const TINY = resolve(__dirname, '../fixtures/tiny.mp4');
const temps: string[] = [];
test.afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

function writePages(systems: string) {
  mkdirSync(join(systems, 'Pages'), { recursive: true });
  mkdirSync(join(systems, 'Maps'), { recursive: true });
  writeFileSync(join(systems, 'Pages', 'Closed guard.md'), 'Go to [[Kimura]] or [[Armbar]]. Later: [[Omoplata]].');
  writeFileSync(join(systems, 'Pages', 'Kimura.md'), 'Figure four.');
  writeFileSync(join(systems, 'Pages', 'Armbar.md'), 'Hips up.');
  writeFileSync(join(systems, 'Pages', 'Mount.md'), 'Alone for now.');
  writeFileSync(join(systems, 'Maps', 'Guard.canvas'), JSON.stringify({ nodes: [{ id: 'k', type: 'file', file: 'Pages/Kimura.md', x: 0, y: 0, width: 200, height: 60 }], edges: [] }));
}

test('the graph shows pages, links and maps; a dot opens its page; missing pages can be made', async () => {
  const run = await launch();
  const w = run.window;
  const systems = join(run.userData, 'Notes', 'Systems');
  try {
    writePages(systems);
    await w.getByTestId('tool-recap').click();
    await w.getByTestId('subtab-graph').click();
    await expect(w.getByTestId('graph-counts')).toHaveText('4 pages · 3 links');
    await expect(w.locator('[data-testid="graph-node"][data-kind="map"]')).toHaveCount(1);
    await w.getByTestId('graph-show-maps').uncheck();
    await expect(w.getByTestId('graph-counts')).toHaveText('4 pages · 2 links');
    await w.getByTestId('graph-show-missing').check();
    await expect(w.locator('[data-testid="graph-node"][data-kind="missing"]')).toHaveCount(1);

    /* a dot opens its page; its neighbours stay lit */
    await w.locator('[data-testid="graph-node"][data-id="Pages/Closed guard.md"]').click();
    await expect(w.getByTestId('graph-side').getByTestId('page-title')).toHaveText('Closed guard');
    expect(await w.locator('[data-testid="graph-node"][data-id="Pages/Mount.md"]').getAttribute('class')).toMatch(/faded/);
    expect(await w.locator('[data-testid="graph-node"][data-id="Pages/Kimura.md"]').getAttribute('class')).not.toMatch(/faded/);
    /* a link in the page moves the graph's pick */
    await w.getByTestId('graph-side').locator('[data-testid="page-link"][data-target="Armbar"]').click();
    await expect(w.getByTestId('graph-side').getByTestId('page-title')).toHaveText('Armbar');

    /* a page not made yet */
    await w.locator('[data-testid="graph-node"][data-kind="missing"]').click();
    await w.getByTestId('graph-make-page').click();
    await expect(w.getByTestId('graph-side').getByTestId('page-title')).toHaveText('Omoplata');
    await expect(w.getByTestId('graph-counts')).toHaveText('5 pages · 3 links');
    if (process.env.MAT_NOTES_SHOTS) await w.screenshot({ path: join(process.env.MAT_NOTES_SHOTS, 'graph.png') });

    /* the filter picks out titles */
    await w.getByTestId('graph-filter').fill('mou');
    expect(await w.locator('[data-testid="graph-node"][data-id="Pages/Mount.md"]').getAttribute('class')).toMatch(/match/);
  } finally {
    await run.close();
  }
});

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

test('a review note links to a page, and the page lists the moment, which opens the session', async () => {
  const vids = mkdtempSync(join(tmpdir(), 'mat-notes-vids-'));
  temps.push(vids);
  const run = await launch({ picks: [TINY] });
  const w = run.window;
  try {
    writePages(join(run.userData, 'Notes', 'Systems'));
    await w.getByTestId('tool-review').click();
    await w.getByTestId('new-session').click();
    await w.getByTestId('ns-name').fill('Joe round 1');
    await w.getByTestId('ns-file').click();
    await expect(w.getByTestId('review-title')).toHaveText('Joe round 1');
    await expect(w.getByTestId('create-note')).toBeEnabled();
    await addNote(w, 'Should have gone for the [[Kimura]] here');

    /* the link in the note opens the page in the Recap tool */
    const link = w.getByTestId('note-page-link').first();
    await expect(link).toHaveText('Kimura');
    await link.click();
    await expect(w.getByTestId('page-title')).toHaveText('Kimura');
    await expect(w.getByTestId('backlink-review')).toContainText('Joe round 1 · 0:0');
    await expect(w.getByTestId('page-backlinks')).toContainText('Should have gone for the [[Kimura]] here');

    /* and the moment opens the session */
    await w.getByTestId('backlink-review').click();
    await expect(w.getByTestId('review-title')).toHaveText('Joe round 1');
  } finally {
    await run.close();
  }
});
