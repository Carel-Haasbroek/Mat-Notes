import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launch } from './app';

/* The edit lock, and Import from Recap Tool, through the window. */

test.skip(!!process.env.MAT_NOTES_EXE, 'these need test folders, which a packaged app ignores');

const temps: string[] = [];
test.afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

test('a map another coach is editing opens to view; taking over makes it editable', async () => {
  const run = await launch();
  const w = run.window;
  const maps = join(run.userData, 'Notes', 'Systems', 'Maps');
  try {
    mkdirSync(maps, { recursive: true });
    writeFileSync(join(maps, 'Mount.canvas'), JSON.stringify({ nodes: [{ id: 'a', type: 'text', text: 'Mount', x: 0, y: 0, width: 200, height: 60 }], edges: [] }));
    /* Sam has it open on another PC: a fresh lock */
    const now = Date.now();
    writeFileSync(join(maps, '.Mount.canvas.lock'), JSON.stringify({ who: 'Sam', session: 'sams-pc', since: now - 60_000, refreshed: now }));

    await w.getByTestId('tool-recap').click();
    await w.getByTestId('map-row').dblclick();
    await expect(w.getByTestId('map-locked')).toContainText('Sam is editing this map');
    await expect(w.getByTestId('map-status')).toHaveText('Viewing');
    await expect(w.getByTestId('map-add-page')).toHaveCount(0);

    await w.getByTestId('map-take-over').click();
    await w.getByTestId('confirm').getByRole('button', { name: 'Take over' }).click();
    await expect(w.getByTestId('map-locked')).toHaveCount(0);
    await expect(w.getByTestId('map-add-page')).toBeVisible();
    expect(JSON.parse(readFileSync(join(maps, '.Mount.canvas.lock'), 'utf8')).who).toBe('Test Coach');

  } finally {
    await run.close();
  }
});

test('imports a recap from the Recap Tool as a map with pages, once', async () => {
  const tool = mkdtempSync(join(tmpdir(), 'mat-notes-recaptool-'));
  temps.push(tool);
  const folder = join(tool, 'recaps', 'guard-1234');
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, 'recap.json'),
    JSON.stringify({
      id: '1234',
      title: 'Closed guard',
      doc: {
        frames: [{ id: 'g1', title: 'Guard', parent: '' }],
        nodes: [
          { id: 'a', frame: 'g1', label: 'Closed guard', shape: 'rect', x: 100, y: 50 },
          { id: 'b', frame: 'g1', label: 'Is their posture broken?', shape: 'diamond', x: 100, y: 200 },
          { id: 'c', frame: 'g1', label: 'Armbar', shape: 'rect', x: 100, y: 360 }
        ],
        edges: [
          { id: 'e1', src: 'a', dst: 'b' },
          { id: 'e2', src: 'b', dst: 'c', label: 'yes' }
        ]
      }
    })
  );
  const run = await launch({ env: { MAT_NOTES_RECAP_DIR: tool } });
  const w = run.window;
  const systems = join(run.userData, 'Notes', 'Systems');
  try {
    await w.getByTestId('tool-recap').click();
    await w.getByTestId('open-recap-import').click();
    await expect(w.getByTestId('recap-row')).toHaveCount(1);
    await expect(w.getByTestId('recap-row')).toContainText('3 boxes · 2 connectors');
    await w.getByTestId('recap-run').click();
    await expect(w.getByTestId('recap-results')).toContainText('2 new pages');
    await w.getByTestId('recap-done').click();
    await expect(w.getByTestId('map-row')).toHaveCount(1);
    const map = JSON.parse(readFileSync(join(systems, 'Maps', 'Closed guard.canvas'), 'utf8'));
    expect(map.nodes.filter((n: { type: string }) => n.type === 'file')).toHaveLength(2);
    expect(map.nodes.find((n: { type: string }) => n.type === 'text').text).toBe('Is their posture broken?');
    expect(readFileSync(join(systems, 'Pages', 'Armbar.md'), 'utf8')).toBe('');

    /* again: nothing new */
    await w.getByTestId('open-recap-import').click();
    await w.getByTestId('recap-run').click();
    await expect(w.getByTestId('recap-results')).toContainText('already brought across');
    await w.getByTestId('recap-done').click();
    await expect(w.getByTestId('map-row')).toHaveCount(1);

    /* and it opens in the editor */
    await w.getByTestId('map-row').dblclick();
    await expect(w.getByTestId('map-node')).toHaveCount(3);
    await expect(w.getByTestId('map-group-box')).toHaveCount(1);
  } finally {
    await run.close();
  }
});
