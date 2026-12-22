import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { MatNotesApi } from '../../src/shared/api';
import { launch, type Running } from './app';

/*
 * Storage through the real bridge: the window calls window.matNotes, the main process
 * writes into a vault, and the test reads the folder on disk. Every folder here is a
 * temporary one; no test opens a real vault.
 */

/** Runs fn in the window with the bridge, and returns what it returns. fn is sent as
    source, so it can use only its two arguments. */
function inWindow<T, A>(run: Running, fn: (api: MatNotesApi, arg: A) => Promise<T>, arg: A): Promise<T> {
  return run.window.evaluate('(' + fn.toString() + ')(globalThis.matNotes, ' + JSON.stringify(arg) + ')') as Promise<T>;
}

function get(url: string, headers: Record<string, string> = {}): Promise<{ status: number; body: Buffer }> {
  return new Promise((resolve, reject) => {
    http
      .get(url, { headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks) }));
      })
      .on('error', reject);
  });
}

/* A packaged app ignores MAT_NOTES_TEST_PICK on purpose, so dialog tests run only
   against a source build. */
const packaged = !!process.env.MAT_NOTES_EXE;

const temps: string[] = [];
function tempDir(name: string): string {
  const d = mkdtempSync(join(tmpdir(), 'mat-notes-' + name + '-'));
  temps.push(d);
  return d;
}
test.afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

test('the window is served from the local server, not from a file', async () => {
  const run = await launch();
  try {
    const where = await run.window.evaluate('location.origin');
    expect(where).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  } finally {
    await run.close();
  }
});

test('a first run has one vault, in the data folder, ready to write', async () => {
  const run = await launch();
  try {
    const list = await inWindow(run, (api) => api.vaults.list(), null);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: 'v1', name: 'My notes', available: true, writable: true, isDefault: true, sessions: 0 });
    expect(list[0]!.path).toBe(join(run.userData, 'Notes'));
  } finally {
    await run.close();
  }
});

test('notes saved through the bridge land in the coach\'s own files under Sessions/, and survive a restart', async () => {
  const first = await launch();
  const key = 'vnotes:Joe round 1.mp4_1000';
  const note = { id: 'n1', time: 12.5, text: 'Good underhook', comments: [] };
  try {
    await inWindow(
      first,
      async (api, a) => {
        await api.store.setAuthor('coach-a');
        await api.store.set('vnotes:index', JSON.stringify([{ key: a.key, name: 'Joe round 1', lastOpened: 1 }]));
        await api.store.set(a.key, JSON.stringify([a.note]));
        return true;
      },
      { key, note }
    );
  } finally {
    await first.close(true);
  }

  const sessions = join(first.userData, 'Notes', 'Sessions');
  expect(readdirSync(sessions)).toContain('library.coach-a.json');
  const sessionDir = join(sessions, 'Joe round 1.mp4_1000');
  expect(existsSync(join(sessionDir, 'notes.coach-a.json'))).toBe(true);

  const again = await launch({ userData: first.userData });
  try {
    const back = await inWindow(
      again,
      async (api, k) => {
        await api.store.setAuthor('coach-a');
        return { notes: await api.store.get('vault:v1|' + k), vaults: await api.vaults.list() };
      },
      key
    );
    expect(JSON.parse(back.notes ?? '[]')).toEqual([expect.objectContaining({ id: 'n1', text: 'Good underhook' })]);
    expect(back.vaults[0]!.sessions).toBe(1);
  } finally {
    await again.close();
  }
});

test('a second vault is added from the folder dialog, and removing it leaves its folder alone', async () => {
  test.skip(packaged, 'a packaged app ignores test dialog answers');
  const shared = tempDir('shared');
  writeFileSync(join(shared, 'keep-me.txt'), 'someone else\'s file');
  const run = await launch({ picks: [shared] });
  try {
    const added = await inWindow(run, (api) => api.vaults.add(), null);
    expect(added?.added).toBe(true);
    expect(added?.list.map((v) => v.path)).toEqual([join(run.userData, 'Notes'), shared]);

    const id = added!.vault.id;
    const made = await inWindow(run, (api, v) => api.folders.create(v, 'Competition 2026/Nationals'), id);
    expect(made).toBe(true);
    expect(await inWindow(run, (api, v) => api.folders.list(v), id)).toEqual(['Competition 2026', 'Competition 2026/Nationals']);
    expect(existsSync(join(shared, 'Sessions', 'Competition 2026', 'Nationals'))).toBe(true);

    const removed = await inWindow(run, (api, v) => api.vaults.remove(v), id);
    expect(removed.ok).toBe(true);
    expect(removed.list).toHaveLength(1);
    expect(readFileSync(join(shared, 'keep-me.txt'), 'utf8')).toBe('someone else\'s file');
    expect(existsSync(join(shared, 'Sessions', 'Competition 2026', 'Nationals'))).toBe(true);
  } finally {
    await run.close();
  }
});

test('a cancelled dialog adds nothing', async () => {
  test.skip(packaged, 'a packaged app ignores test dialog answers');
  const run = await launch({ picks: [] });
  try {
    expect(await inWindow(run, (api) => api.vaults.add(), null)).toBeNull();
    expect(await inWindow(run, (api) => api.video.open(), null)).toBeNull();
    expect(await inWindow(run, (api) => api.vaults.list(), null)).toHaveLength(1);
  } finally {
    await run.close();
  }
});

test('a chosen video streams by range; a file never chosen is refused', async () => {
  test.skip(packaged, 'a packaged app ignores test dialog answers');
  const dir = tempDir('video');
  const video = join(dir, 'round 1.mp4');
  const other = join(dir, 'never chosen.mp4');
  const bytes = Buffer.alloc(50_000, 7);
  writeFileSync(video, bytes);
  writeFileSync(other, bytes);
  const run = await launch({ picks: [video] });
  try {
    const file = await inWindow(run, (api) => api.video.open(), null);
    expect(file).toMatchObject({ path: video, name: 'round 1.mp4', size: 50_000 });

    const part = await get(file!.url, { Range: 'bytes=100-199' });
    expect(part.status).toBe(206);
    expect(part.body.length).toBe(100);

    const refused = await get(file!.url.replace(/p=.*$/, 'p=' + Buffer.from(other).toString('base64url')));
    expect(refused.status).toBe(403);

    /* the server only ever hands out the window's own files */
    const origin = new URL(file!.url).origin;
    expect((await get(origin + '/')).status).toBe(200);
    expect((await get(origin + '/package.json')).status).toBe(404);
    expect((await get(origin + '/../main/index.js')).status).toBe(404);
  } finally {
    await run.close();
  }
});

test('a video path that is not a file is null, and a relative path is refused', async () => {
  const dir = tempDir('stat');
  mkdirSync(join(dir, 'a folder'));
  const run = await launch();
  try {
    expect(await inWindow(run, (api, p) => api.video.stat(p), join(dir, 'gone.mp4'))).toBeNull();
    expect(await inWindow(run, (api, p) => api.video.stat(p), join(dir, 'a folder'))).toBeNull();
    expect(await inWindow(run, (api) => api.video.stat('relative.mp4'), null)).toBeNull();
  } finally {
    await run.close();
  }
});
