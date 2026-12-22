import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { launch } from './app';

/*
 * The map editor, driven through the window, with the .canvas file checked on disk after
 * each step: adding techniques (their pages are made), connecting, labelling, moving,
 * undo, deleting (the page stays), and a change made outside while the map is open.
 */

const SHOTS = process.env.MAT_NOTES_SHOTS;
const shot = async (w: Page, name: string) => {
  if (SHOTS) await w.screenshot({ path: join(SHOTS, name + '.png') });
};

test('builds a map: techniques, connectors, labels, moves, undo, delete, and a change from outside', async () => {
  const run = await launch();
  const w = run.window;
  const systems = join(run.userData, 'Notes', 'Systems');
  const file = join(systems, 'Maps', 'Side control.canvas');
  const onDisk = () => JSON.parse(readFileSync(file, 'utf8'));
  try {
    await w.getByTestId('tool-recap').click();
    await w.getByTestId('new-map').click();
    await w.getByTestId('new-map-dialog').locator('input').fill('Side control');
    await w.getByTestId('new-map-dialog').getByRole('button', { name: 'Save' }).click();
    /* a new map opens in the editor */
    await expect(w.getByTestId('map-title')).toHaveText('Side control');
    await expect(w.getByTestId('map-empty')).toBeVisible();

    /* double-click the canvas to add a technique there */
    const box = (await w.getByTestId('map-canvas').boundingBox())!;
    await w.mouse.dblclick(box.x + box.width * 0.3, box.y + box.height * 0.4);
    await w.getByTestId('map-ask').locator('input').fill('Side control');
    await w.getByTestId('map-ask').getByRole('button', { name: 'Save' }).click();
    await expect(w.getByTestId('map-node')).toHaveCount(1);
    /* and with the button, at the middle of the view */
    await w.getByTestId('map-add-page').click();
    await w.getByTestId('map-ask').locator('input').fill('Kimura');
    await w.getByTestId('map-ask').getByRole('button', { name: 'Save' }).click();
    await expect(w.getByTestId('map-node')).toHaveCount(2);
    await expect(w.getByTestId('map-status')).toHaveText('Saved');
    let doc = onDisk();
    expect(doc.nodes.map((n: { file: string }) => n.file)).toEqual(['Pages/Side control.md', 'Pages/Kimura.md']);
    expect(readFileSync(join(systems, 'Pages', 'Kimura.md'), 'utf8')).toBe('');

    /* move Kimura well to the right, then connect side control's right handle to it */
    const kimura = w.locator('[data-testid="map-node"]').nth(1);
    const kb = (await kimura.boundingBox())!;
    await w.mouse.move(kb.x + kb.width / 2, kb.y + kb.height / 2);
    await w.mouse.down();
    await w.mouse.move(box.x + box.width * 0.88, box.y + box.height * 0.4, { steps: 8 });
    await w.mouse.up();
    await expect(w.getByTestId('map-status')).toHaveText('Saved');
    const movedX = onDisk().nodes[1].x;
    expect(movedX).toBeGreaterThan(doc.nodes[1].x + 50);

    const side = w.locator('[data-testid="map-node"]').nth(0);
    await side.hover();
    const from = (await side.locator('.react-flow__handle-right').boundingBox())!;
    await kimura.hover();
    const to = (await kimura.locator('.react-flow__handle-left').boundingBox())!;
    await w.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await w.mouse.down();
    await w.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
    await w.mouse.up();
    await expect(w.locator('.react-flow__edge')).toHaveCount(1);
    await expect(w.getByTestId('map-status')).toHaveText('Saved');
    doc = onDisk();
    expect(doc.edges).toHaveLength(1);
    expect(doc.edges[0]).toMatchObject({ fromNode: doc.nodes[0].id, fromSide: 'right', toNode: doc.nodes[1].id, toSide: 'left' });

    /* label the connector */
    const eb = (await w.locator('.react-flow__edge-path').boundingBox())!;
    await w.mouse.dblclick(eb.x + eb.width / 2, eb.y + eb.height / 2);
    await w.getByTestId('map-ask').locator('input').fill('americana if they straighten');
    await w.getByTestId('map-ask').getByRole('button', { name: 'Save' }).click();
    await expect(w.getByText('americana if they straighten')).toBeVisible();
    await expect.poll(() => onDisk().edges[0].label).toBe('americana if they straighten');
    await shot(w, 'map-editor');

    /* delete Kimura: its connector goes, its page stays; undo brings both back */
    await kimura.click();
    await w.keyboard.press('Delete');
    await expect(w.getByTestId('map-node')).toHaveCount(1);
    await expect.poll(() => onDisk().nodes.length).toBe(1);
    expect(onDisk().edges).toHaveLength(0);
    expect(readFileSync(join(systems, 'Pages', 'Kimura.md'), 'utf8')).toBe('');
    await w.getByTestId('map-undo').click();
    await expect(w.getByTestId('map-node')).toHaveCount(2);
    await expect.poll(() => onDisk().edges.length).toBe(1);

    /* double-clicking a technique opens its page */
    await w.locator('[data-testid="map-node"]').nth(1).dblclick();
    await expect(w.getByTestId('page-details')).toContainText('Kimura');
    await w.getByTestId('subtab-editor').click();

    /* the map changes outside while open (Obsidian, say): the next save is refused, nothing is lost */
    const outside = onDisk();
    outside.nodes.push({ id: 'fromobsidian0001', type: 'text', text: 'Added in Obsidian', x: 0, y: 300, width: 200, height: 60 });
    writeFileSync(file, JSON.stringify(outside, null, '\t'));
    await w.getByTestId('map-add-text').click();
    await w.getByTestId('map-ask').locator('input').fill('Grip the wrist');
    await w.getByTestId('map-ask').getByRole('button', { name: 'Save' }).click();
    await expect(w.getByTestId('map-conflict')).toBeVisible();
    expect(onDisk().nodes.map((n: { id: string }) => n.id)).toContain('fromobsidian0001');
    /* keep mine as a copy, then open theirs */
    await w.getByTestId('map-keep-copy').click();
    await expect(w.getByTestId('notice').last()).toContainText('Saved your version as');
    await w.getByTestId('map-reload').click();
    await expect(w.getByTestId('map-conflict')).toHaveCount(0);
    await expect(w.getByText('Added in Obsidian')).toBeVisible();
    await w.getByTestId('subtab-maps').click();
    await expect(w.getByTestId('map-row')).toHaveCount(2);
    const copy = w.getByTestId('map-row').filter({ hasText: 'my copy' });
    const copyPath = (await copy.getAttribute('data-path'))!;
    const mine = JSON.parse(readFileSync(join(systems, copyPath), 'utf8'));
    expect(mine.nodes.some((n: { text?: string }) => n.text === 'Grip the wrist')).toBe(true);
  } catch (e) {
    await shot(w, 'map-editor-failed');
    throw e;
  } finally {
    await run.close();
  }
});
