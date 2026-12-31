import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launch } from './app';

/*
 * The Recap tool's Maps and Pages lists, over a vault's Systems folder. The vault is the
 * test's own data folder; the files are checked on disk, where Obsidian would read them.
 */

test('makes a map as a .canvas file, and lists maps and pages made outside the app', async () => {
  const run = await launch();
  const w = run.window;
  const systems = join(run.userData, 'Notes', 'Systems');
  try {
    await w.getByTestId('tool-recap').click();
    await expect(w.getByTestId('maps-empty')).toBeVisible();

    /* a name a file can't hold is refused, and nothing is made */
    await w.getByTestId('new-map').click();
    await w.getByTestId('new-map-dialog').locator('input').fill('Side: control?');
    await w.getByTestId('new-map-dialog').getByRole('button', { name: 'Save' }).click();
    await expect(w.getByTestId('notice').last()).toContainText('can’t hold');
    await w.getByTestId('new-map-dialog').locator('input').fill('Side control');
    await w.getByTestId('new-map-dialog').getByRole('button', { name: 'Save' }).click();
    /* a new map opens in the editor; back to the list */
    await expect(w.getByTestId('map-title')).toHaveText('Side control');
    await w.getByTestId('subtab-maps').click();

    await expect(w.getByTestId('map-row')).toHaveCount(1);
    await expect(w.getByTestId('map-row')).toContainText('Side control');
    await expect(w.getByTestId('map-counts')).toHaveText('0 nodes · 0 connectors');
    expect(JSON.parse(readFileSync(join(systems, 'Maps', 'Side control.canvas'), 'utf8'))).toEqual({ nodes: [], edges: [] });

    /* the same name again is refused: an existing map is never replaced */
    writeFileSync(
      join(systems, 'Maps', 'Side control.canvas'),
      JSON.stringify({ nodes: [{ id: 'a', type: 'file', file: 'Pages/Kimura.md', x: 0, y: 0, width: 250, height: 60 }], edges: [] })
    );
    await w.getByTestId('new-map').click();
    await w.getByTestId('new-map-dialog').locator('input').fill('side control');
    await w.getByTestId('new-map-dialog').getByRole('button', { name: 'Save' }).click();
    await expect(w.getByTestId('notice').last()).toContainText('already a map');
    expect(readFileSync(join(systems, 'Maps', 'Side control.canvas'), 'utf8')).toContain('Kimura');

    /* a map and a page written in Obsidian show up; its settings folder doesn't */
    mkdirSync(join(systems, 'Guard'), { recursive: true });
    mkdirSync(join(systems, '.obsidian-coach'), { recursive: true });
    mkdirSync(join(systems, 'Pages'), { recursive: true });
    writeFileSync(join(systems, 'Guard', 'Closed guard.canvas'), '');
    writeFileSync(join(systems, 'Pages', 'Kimura.md'), 'Keep the elbow tight.\n\nSee [[Side control]].');
    writeFileSync(join(systems, '.obsidian-coach', 'hidden.canvas'), '');
    await w.getByTestId('subtab-pages').click();
    await w.getByTestId('subtab-maps').click();
    await expect(w.getByTestId('map-row')).toHaveCount(2);
    await w.getByTestId('map-row').filter({ hasText: 'Side control' }).click();
    await expect(w.getByTestId('map-counts')).toHaveText('1 node · 0 connectors');

    if (process.env.MAT_NOTES_SHOTS) await w.screenshot({ path: join(process.env.MAT_NOTES_SHOTS, 'recap-maps.png') });
    await w.getByTestId('subtab-pages').click();
    /* folders in the tree start closed */
    await w.locator('[data-testid="tree-folder"][data-path="Pages"]').click();
    await expect(w.getByTestId('page-row')).toHaveCount(1);
    await w.getByTestId('page-row').click();
    await expect(w.getByTestId('page-view')).toContainText('Keep the elbow tight.');
  } finally {
    await run.close();
  }
});
