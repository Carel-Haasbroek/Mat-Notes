import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launch } from './app';

/* Study: steps set in the editor, path lighting, pages beside the map, phone export; a
   student's read-only team vault, their copy, and the notice when the original changes. */

test.skip(!!process.env.MAT_NOTES_EXE, 'these need test folders, which a packaged app ignores');

const temps: string[] = [];
const tempDir = (name: string) => {
  const d = mkdtempSync(join(tmpdir(), 'mat-notes-' + name + '-'));
  temps.push(d);
  return d;
};
test.afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

function writeTeamMap(systems: string) {
  mkdirSync(join(systems, 'Maps'), { recursive: true });
  mkdirSync(join(systems, 'Pages'), { recursive: true });
  writeFileSync(join(systems, 'Pages', 'Closed guard.md'), 'Break posture first.');
  writeFileSync(join(systems, 'Pages', 'Kimura.md'), 'Figure four grip. See [[Closed guard]].');
  writeFileSync(join(systems, 'Pages', 'Armbar.md'), 'Hips up.');
  writeFileSync(
    join(systems, 'Maps', 'Guard.canvas'),
    JSON.stringify({
      nodes: [
        { id: 'g', type: 'file', file: 'Pages/Closed guard.md', x: 0, y: 0, width: 200, height: 60 },
        { id: 'k', type: 'file', file: 'Pages/Kimura.md', x: -250, y: 200, width: 200, height: 60 },
        { id: 'a', type: 'file', file: 'Pages/Armbar.md', x: 250, y: 200, width: 200, height: 60 },
        { id: 'q', type: 'text', text: 'Is the arm **bent**?', x: -250, y: 400, width: 200, height: 60 }
      ],
      edges: [
        { id: 'gk', fromNode: 'g', toNode: 'k' },
        { id: 'ga', fromNode: 'g', toNode: 'a' },
        { id: 'kq', fromNode: 'k', toNode: 'q' }
      ]
    })
  );
}

test('a coach sets steps; Study lights paths, shows pages, steps through, exports for a phone', async () => {
  const out = tempDir('phone');
  const run = await launch({ picks: [join(out, 'Guard.html')] });
  const w = run.window;
  const systems = join(run.userData, 'Notes', 'Systems');
  try {
    writeTeamMap(systems);
    await w.getByTestId('tool-recap').click();
    await w.getByTestId('map-row').dblclick();
    await expect(w.getByTestId('map-node')).toHaveCount(4);

    /* steps: Closed guard, then Kimura */
    for (const id of ['g', 'k']) {
      await w.locator(`[data-testid="map-node"][data-node-id="${id}"]`).click();
      await w.getByTestId('map-step-add').click();
    }
    await expect(w.getByTestId('map-step-badge')).toHaveCount(2);
    await expect(w.getByTestId('map-status')).toHaveText('Saved');
    expect(JSON.parse(readFileSync(join(systems, 'Maps', 'Guard.canvas'), 'utf8')).matnotes.steps).toEqual(['g', 'k']);

    await w.getByTestId('map-study').click();
    await expect(w.getByTestId('study-title')).toHaveText('Guard');
    await expect(w.getByTestId('study-hint')).toBeVisible();
    await expect(w.getByTestId('study-canvas').locator('.react-flow__edge')).toHaveCount(3);

    /* tap Kimura: its page beside the map; Armbar is off its path and fades */
    await w.locator('[data-testid="study-canvas"] [data-testid="map-node"][data-node-id="k"]').click();
    await expect(w.getByTestId('study-side').getByTestId('page-title')).toHaveText('Kimura');
    await expect(w.getByTestId('study-side').getByTestId('page-edit')).toHaveCount(0);
    const cls = (id: string) => w.locator(`[data-testid="study-canvas"] .react-flow__node[data-id="${id}"]`).getAttribute('class');
    expect(await cls('a')).toMatch(/faded/);
    expect(await cls('g')).toMatch(/lit/);
    expect(await cls('q')).toMatch(/lit/);
    if (process.env.MAT_NOTES_SHOTS) await w.screenshot({ path: join(process.env.MAT_NOTES_SHOTS, 'study.png') });
    /* a link in the page opens beside the map, not in Pages */
    await w.getByTestId('study-side').locator('[data-testid="page-link"][data-target="Closed guard"]').click();
    await expect(w.getByTestId('study-side').getByTestId('page-title')).toHaveText('Closed guard');
    await expect(w.getByTestId('study')).toBeVisible();
    /* a note box shows its text */
    await w.locator('[data-testid="study-canvas"] [data-testid="map-node"][data-node-id="q"]').click();
    await expect(w.getByTestId('study-text')).toContainText('Is the arm bent?');

    /* the coach's steps */
    await w.getByTestId('study-next').click();
    await expect(w.getByTestId('study-step-label')).toHaveText('Step 1 of 2');
    await expect(w.getByTestId('study-side').getByTestId('page-title')).toHaveText('Closed guard');
    await w.getByTestId('study-next').click();
    await expect(w.getByTestId('study-step-label')).toHaveText('Step 2 of 2');
    await expect(w.getByTestId('study-side').getByTestId('page-title')).toHaveText('Kimura');
    await expect(w.getByTestId('study-next')).toBeDisabled();

    /* for a phone: one file, with the map and pages */
    await w.getByTestId('study-phone').click();
    await expect.poll(() => existsSync(join(out, 'Guard.html'))).toBe(true);
    const html = readFileSync(join(out, 'Guard.html'), 'utf8');
    expect(html).toContain('Figure four grip.');
    expect(html).toContain('<h2>Step through</h2>');
    expect(html).not.toContain('<script');
  } finally {
    await run.close();
  }
});

test('a student: the team vault opens in Study; their copy says when the original changes', async () => {
  const team = tempDir('team');
  writeTeamMap(join(team, 'Systems'));
  const userData = tempDir('student');
  writeFileSync(join(userData, 'vaults.json'), JSON.stringify({ vaults: [{ id: 'v1', name: 'My notes', path: join(userData, 'Notes') }, { id: 'v2', name: 'Team', path: team }], default: 'v1' }));
  mkdirSync(join(userData, 'Notes'), { recursive: true });
  const run = await launch({ userData, env: { MAT_NOTES_TEST_READONLY: team } });
  const w = run.window;
  try {
    await w.getByTestId('tool-recap').click();
    const row = w.locator('[data-testid="map-row"]', { hasText: 'Guard' });
    await expect(row).toHaveCount(1);
    await row.click();
    await expect(w.getByTestId('open-map')).toHaveCount(0);
    await row.dblclick();
    await expect(w.getByTestId('study-title')).toHaveText('Guard');
    await expect(w.getByTestId('study-edit')).toHaveCount(0);

    await w.getByTestId('study-copy').click();
    await expect(w.getByTestId('study-title')).toHaveText('Guard');
    await expect(w.getByTestId('study-edit')).toBeVisible();
    const copyFile = join(userData, 'Notes', 'Systems', 'Maps', 'Guard.canvas');
    expect(JSON.parse(readFileSync(copyFile, 'utf8')).matnotes.copyOf).toMatchObject({ vault: 'v2', vaultName: 'Team', path: 'Maps/Guard.canvas' });
    expect(readFileSync(join(userData, 'Notes', 'Systems', 'Pages', 'Kimura.md'), 'utf8')).toContain('Figure four grip.');
    await expect(w.getByTestId('study-original-changed')).toHaveCount(0);

    /* the coach changes the original: the copy says so, shows both, and can be marked seen */
    const orig = JSON.parse(readFileSync(join(team, 'Systems', 'Maps', 'Guard.canvas'), 'utf8'));
    orig.nodes.push({ id: 'n', type: 'text', text: 'New idea', x: 300, y: 400, width: 200, height: 60 });
    writeFileSync(join(team, 'Systems', 'Maps', 'Guard.canvas'), JSON.stringify(orig));
    await w.getByTestId('study-reload').click();
    await expect(w.getByTestId('study-original-changed')).toContainText('has changed since you copied it');
    await w.getByTestId('study-side-by-side').click();
    await expect(w.getByTestId('study-original').getByTestId('map-node')).toHaveCount(5);
    await expect(w.getByTestId('study-canvas').getByTestId('map-node')).toHaveCount(4);
    if (process.env.MAT_NOTES_SHOTS) await w.screenshot({ path: join(process.env.MAT_NOTES_SHOTS, 'study-copy.png') });
    await w.getByTestId('study-seen').click();
    await expect(w.getByTestId('study-original-changed')).toHaveCount(0);
    /* the copy itself never took the change */
    expect(JSON.parse(readFileSync(copyFile, 'utf8')).nodes).toHaveLength(4);
  } finally {
    await run.close();
  }
});
