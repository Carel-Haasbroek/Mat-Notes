import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { launch } from './app';

/*
 * Synced camera angles, driven through the window: adding an angle, playing in step,
 * swapping the large one, lining up, side by side, notes on an angle, and removing it.
 * The videos are copies of the small test clip in a temporary folder.
 */

test.skip(!!process.env.MAT_NOTES_EXE, 'these need test dialog answers, which a packaged app ignores');

const TINY = resolve(__dirname, '../fixtures/tiny.mp4');
const SHOTS = process.env.MAT_NOTES_SHOTS;
const temps: string[] = [];
function tempDir(name: string): string {
  const d = mkdtempSync(join(tmpdir(), 'mat-notes-' + name + '-'));
  temps.push(d);
  return d;
}
test.afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

async function shot(w: Page, name: string): Promise<void> {
  if (SHOTS) await w.screenshot({ path: join(SHOTS, name + '.png') });
}

/* the session's angles file on disk, wherever its folder is */
function anglesOnDisk(userData: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/^angles\..+\.json$/.test(n)) {
        const doc = JSON.parse(readFileSync(p, 'utf8'));
        const gone = new Set((doc.removed?.angles ?? []).map((r: { id: string }) => r.id));
        for (const a of doc.records?.angles ?? []) if (!gone.has(a.id)) out.push(a);
      }
    }
  };
  walk(join(userData, 'Notes', 'Sessions'));
  return out;
}

/* the two videos' own clocks; as a string, since these tests are typed without the DOM */
const times = (w: Page) =>
  w.evaluate<{ main: number; angle: number; anglePaused: boolean }>(`(() => {
    const main = document.querySelector('[data-testid="video"]');
    const angle = document.querySelector('[data-testid="angle-video"]');
    return { main: main ? main.currentTime : -1, angle: angle ? angle.currentTime : -1, anglePaused: angle ? angle.paused : true };
  })()`);

test('an angle plays in step, swaps, lines up, carries its notes, and is removed', async () => {
  const vids = tempDir('vids');
  const main = join(vids, 'Front cam.mp4');
  const side = join(vids, 'Side cam.mp4');
  copyFileSync(TINY, main);
  copyFileSync(TINY, side);
  const run = await launch({ picks: [main, side] });
  const w = run.window;
  try {
    await w.getByTestId('tool-review').click();
    await w.getByTestId('new-session').click();
    await w.getByTestId('ns-name').fill('Final');
    await w.getByTestId('ns-file').click();
    await expect(w.getByTestId('create-note')).toBeEnabled();

    /* add the side camera */
    await w.getByTestId('angles-btn').click();
    await w.getByTestId('angle-add-file').click();
    await expect(w.getByTestId('angle-row')).toHaveCount(1);
    await expect(w.getByTestId('angle-tile')).toHaveCount(1);
    await expect(w.getByTestId('angles-btn')).toHaveText('Angles (2)');
    await expect.poll(async () => (await times(w)).angle).toBeGreaterThanOrEqual(0);
    expect(anglesOnDisk(run.userData)).toMatchObject([{ label: 'Angle 2', kind: 'file', fileName: 'Side cam.mp4', offset: 0 }]);
    await shot(w, 'angles-added');

    /* it plays with the main video */
    await w.getByTestId('play').click();
    await expect.poll(async () => (await times(w)).anglePaused).toBe(false);
    await w.waitForTimeout(1200);
    await w.getByTestId('play').click();
    await w.waitForTimeout(300);
    const t = await times(w);
    expect(Math.abs(t.angle - t.main)).toBeLessThan(0.35);

    /* a nudge shifts it by a frame, and it is saved */
    await w.locator('[data-testid="angle-nudge"][data-by="0.03333333333333333"]').click();
    await expect(w.getByTestId('angle-offset')).toHaveText('+0.03 s');
    await expect.poll(() => anglesOnDisk(run.userData)[0]?.offset).toBe(0.033);

    /* swap: the side camera large, the main video in the strip */
    const id = (await w.getByTestId('angle-row').getAttribute('data-angle-id'))!;
    await w.getByTestId('angle-tile').click();
    await expect(w.getByTestId('video-wrap')).toHaveAttribute('data-lead', id);
    await expect(w.locator('[data-testid="angle-tile"][data-angle-id="main"]')).toBeVisible();
    await shot(w, 'angles-swapped');

    /* a note made now belongs to the side camera */
    await w.getByTestId('create-note').click();
    const box = (await w.getByTestId('draw-canvas').boundingBox())!;
    await w.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
    await w.mouse.down();
    await w.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5, { steps: 5 });
    await w.mouse.up();
    await w.getByTestId('save-note').click();
    await expect(w.getByTestId('note-item')).toHaveCount(1);
    expect(await w.getByTestId('note-item').getAttribute('data-note-id')).toBeTruthy();

    /* back to the main video, then lining up: step the angle 1 s on and say it matches */
    await w.locator('[data-testid="angle-tile"][data-angle-id="main"]').click();
    await expect(w.getByTestId('video-wrap')).toHaveAttribute('data-lead', 'main');
    await expect(w.getByTestId('angles-panel')).toBeVisible(); /* still open from before */
    await w.getByTestId('angle-lineup').click();
    await w.getByTestId('seek').fill('1');
    await w.locator('[data-testid="angle-step"][data-by="1"]').click();
    await w.waitForTimeout(300);
    /* while lining up, the angle stays where it is put: the gap is what "Matches" saves */
    const at = await times(w);
    expect(at.angle - at.main).toBeGreaterThan(0.5);
    await w.getByTestId('angle-match').click();
    await w.getByTestId('angle-lineup').click();
    await expect.poll(() => Math.abs((anglesOnDisk(run.userData)[0]!.offset as number) - (at.angle - at.main))).toBeLessThan(0.02);
    const lined = anglesOnDisk(run.userData)[0]!.offset as number;
    await w.getByTestId('seek').fill('2');
    await expect.poll(async () => Math.abs((await times(w)).angle - (2 + lined))).toBeLessThan(0.15);

    /* side by side */
    await w.getByTestId('angle-layout-side').click();
    await expect(w.getByTestId('side-view')).toBeVisible();
    await expect(w.getByTestId('angle-tile')).toHaveCount(0);
    await shot(w, 'angles-side');
    await w.getByTestId('angle-layout-lead').click();
    await run.close(true);
  } catch (e) {
    await shot(w, 'angles-failed');
    await run.close();
    throw e;
  }

  /* opened again: the angle and its offset are still there; then it is removed */
  const again = await launch({ userData: run.userData });
  const w2 = again.window;
  try {
    await w2.getByTestId('tool-review').click();
    await w2.getByTestId('session-row').first().click();
    await expect(w2.getByTestId('angle-tile')).toHaveCount(1);
    await expect.poll(async () => (await times(w2)).angle).toBeGreaterThan(0.8);
    /* the note drawn while the side camera was large is saved as belonging to it */
    const angleId = await w2.getByTestId('slot').getAttribute('data-angle-id');
    const saved = JSON.parse(
      await w2.evaluate<string>(`(async () => {
        const keys = await globalThis.matNotes.store.keys();
        const k = keys.find((k) => /vnotes:Front_cam/.test(k) && !/vnotes:(trash|angles|summary):/.test(k));
        return globalThis.matNotes.store.get(k);
      })()`)
    );
    expect(saved).toHaveLength(1);
    expect(saved[0].angle).toBe(angleId);

    await w2.getByTestId('angles-btn').click();
    await w2.getByTestId('angle-remove').click();
    await w2.getByRole('button', { name: 'Remove', exact: true }).last().click();
    await expect(w2.getByTestId('angle-tile')).toHaveCount(0);
    expect(anglesOnDisk(again.userData)).toHaveLength(0);
    /* the note drawn on it is still there, and now shows on the main video */
    await expect(w2.getByTestId('note-item')).toHaveCount(1);
  } finally {
    await again.close();
  }
});
