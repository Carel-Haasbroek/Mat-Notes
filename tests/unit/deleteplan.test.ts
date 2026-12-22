import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FolderStore } from '../../src/main/storage/folderstore';

/* What a delete would send to the Recycle Bin, in a temporary vault. */
const roots: string[] = [];
function vault(): string {
  const d = mkdtempSync(join(tmpdir(), 'mat-notes-delplan-'));
  roots.push(d);
  return d;
}
afterEach(() => {
  for (const d of roots.splice(0)) rmSync(d, { recursive: true, force: true });
});

const KEY = 'vnotes:a.mp4_1';
function session(root: string, coaches: string[]): string {
  const dir = join(root, 'a.mp4_1');
  mkdirSync(join(dir, 'drawings'), { recursive: true });
  for (const c of coaches) writeFileSync(join(dir, 'notes.' + c + '.json'), JSON.stringify({ key: KEY, notes: [] }));
  writeFileSync(join(dir, 'drawings', 'n1.png'), 'x');
  return dir;
}

describe('deletePlan', () => {
  it('a session only this coach wrote: the whole folder, drawings included', () => {
    const root = vault();
    const dir = session(root, ['coach-a']);
    const store = new FolderStore(root, 'coach-a');
    const plan = store.deletePlan(KEY);
    expect(plan).toEqual({ items: [dir], whole: true });
  });

  it('a shared session: only this coach\'s own files, and the folder stays', () => {
    const root = vault();
    const dir = session(root, ['coach-a', 'coach-b']);
    writeFileSync(join(dir, 'summary.coach-a.md'), 'mine');
    writeFileSync(join(dir, 'summary.coach-b.md'), 'theirs');
    const store = new FolderStore(root, 'coach-a');
    const plan = store.deletePlan(KEY);
    expect(plan.whole).toBe(false);
    expect(plan.items.sort()).toEqual([join(dir, 'notes.coach-a.json'), join(dir, 'summary.coach-a.md')].sort());
  });

  it('a session it knows nothing of: nothing', () => {
    const store = new FolderStore(vault(), 'coach-a');
    expect(store.deletePlan('vnotes:none')).toEqual({ items: [], whole: false });
  });
});
