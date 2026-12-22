import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MAIN,
  anglesRecord,
  drawnOn,
  fmtOffset,
  needsResync,
  nextLabel,
  noteAngle,
  offsetFromMarks,
  parseAngles,
  rangeStatus,
  type Angle
} from '../../src/shared/angles';
import { buildBackup, newAngles, parseBackup } from '../../src/shared/backup';
import { FolderStore } from '../../src/main/storage/folderstore';

const roots: string[] = [];
afterEach(() => {
  for (const d of roots.splice(0)) rmSync(d, { recursive: true, force: true });
});

const side: Angle = { id: 'a1', label: 'Side cam', kind: 'file', fileName: 's.mp4', size: 9, offset: 3, created: 2 };
const yt: Angle = { id: 'a2', label: 'Angle 3', kind: 'youtube', videoId: 'x', offset: -1.5, created: 1 };

describe('angles', () => {
  it('reads records, oldest first, and ignores what is not one', () => {
    const list = parseAngles(JSON.stringify({ angles: [side, yt, { id: 'bad', kind: 'vhs' }, null] }));
    expect(list.map((a) => a.id)).toEqual(['a2', 'a1']);
    expect(parseAngles('nope')).toEqual([]);
    expect(parseAngles(null)).toEqual([]);
  });

  it('lines up from one moment marked in both videos', () => {
    /* the hand slap is at 12.0 s in the main video and 15.25 s in the side camera */
    expect(offsetFromMarks(12, 15.25)).toBe(3.25);
    expect(offsetFromMarks(12, 10)).toBe(-2);
  });

  it('knows when an angle has not started or has ended', () => {
    expect(rangeStatus(1, -1.5, 60)).toBe('before');
    expect(rangeStatus(2, -1.5, 60)).toBe('on');
    expect(rangeStatus(58, 3, 60)).toBe('after');
    expect(rangeStatus(500, 3, 0)).toBe('on'); /* length not known yet */
  });

  it('re-seeks a file past 0.1 s of drift, YouTube only past 0.3 s', () => {
    expect(needsResync(10.05, 10, 'file')).toBe(false);
    expect(needsResync(10.15, 10, 'file')).toBe(true);
    expect(needsResync(10.25, 10, 'youtube')).toBe(false);
    expect(needsResync(10.35, 10, 'youtube')).toBe(true);
  });

  it('a drawing belongs to its angle, and falls back to the main video', () => {
    const ids = new Set(['a1']);
    expect(noteAngle({ id: 'n', time: 1 }, ids)).toBe(MAIN);
    expect(noteAngle({ id: 'n', time: 1, angle: 'a1' }, ids)).toBe('a1');
    expect(noteAngle({ id: 'n', time: 1, angle: 'gone' }, ids)).toBe(MAIN);
    expect(drawnOn({ id: 'n', time: 1, angle: 'a1' }, 'a1', ids)).toBe(true);
    expect(drawnOn({ id: 'n', time: 1, angle: 'a1' }, MAIN, ids)).toBe(false);
  });

  it('labels and offsets read plainly', () => {
    expect(nextLabel([side])).toBe('Angle 2');
    expect(nextLabel([side, { ...yt, label: 'angle 2' }])).toBe('Angle 3');
    expect(fmtOffset(1.25)).toBe('+1.25 s');
    expect(fmtOffset(-0.4)).toBe('−0.40 s');
    expect(fmtOffset(0)).toBe('0 s');
  });

  it("each coach's angles go in their own file, and a removal only hides one", () => {
    const root = mkdtempSync(join(tmpdir(), 'mat-notes-angles-'));
    roots.push(root);
    const joe = new FolderStore(root, 'joe-1');
    joe.set('vnotes:a.mp4_1', JSON.stringify([{ id: 'n1', time: 1 }]));
    joe.set('vnotes:angles:vnotes:a.mp4_1', anglesRecord([side]));
    const sam = new FolderStore(root, 'sam-2');
    const seen = parseAngles(sam.get('vnotes:angles:vnotes:a.mp4_1'));
    sam.set('vnotes:angles:vnotes:a.mp4_1', anglesRecord([...seen, yt]));
    const dir = join(root, readdirSync(root).find((n) => n !== 'paths.json')!);
    expect(readdirSync(dir).filter((n) => n.startsWith('angles.')).sort()).toEqual(['angles.joe-1.json', 'angles.sam-2.json']);
    expect(parseAngles(joe.get('vnotes:angles:vnotes:a.mp4_1')).map((a) => a.id).sort()).toEqual(['a1', 'a2']);

    /* Joe moves his angle by a frame, then removes Sam's */
    joe.set('vnotes:angles:vnotes:a.mp4_1', anglesRecord([{ ...side, offset: 3.033 }, yt]));
    joe.set('vnotes:angles:vnotes:a.mp4_1', anglesRecord([{ ...side, offset: 3.033 }], ['a2']));
    const after = parseAngles(sam.get('vnotes:angles:vnotes:a.mp4_1'));
    expect(after.map((a) => [a.id, a.offset])).toEqual([['a1', 3.033]]);
  });

  it('a backup carries angles, and a restore only adds them', () => {
    const out = buildBackup([{ key: 'vnotes:angles:vnotes:a.mp4_1', value: anglesRecord([side]) }], [], []);
    expect(out.angles).toBe(1);
    expect(parseBackup(JSON.stringify(out.backup))?.angles).toEqual({ 'vnotes:angles:vnotes:a.mp4_1': [side] });
    expect(newAngles([side], [{ ...side, offset: 99 }, yt])).toEqual([yt]);
  });
});
