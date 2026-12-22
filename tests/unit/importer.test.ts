import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkImport, count, openReadOnly, overlaps, runImport, videoNotesPrefs, videoNotesVaults } from '../../src/main/importer';
import { FolderStore } from '../../src/main/storage/folderstore';

/* a 1x1 PNG, as the window sends a drawing */
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const roots: string[] = [];
function temp(): string {
  const d = mkdtempSync(join(tmpdir(), 'mat-notes-import-'));
  roots.push(d);
  return d;
}
afterEach(() => {
  for (const d of roots.splice(0)) rmSync(d, { recursive: true, force: true });
});

/* every file and its hash: proof a folder was left exactly as it was */
function fingerprint(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string, rel: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      const r = rel ? rel + '/' + n : n;
      if (statSync(p).isDirectory()) walk(p, r);
      else out[r] = createHash('sha1').update(readFileSync(p)).digest('hex');
    }
  };
  walk(dir, '');
  return out;
}

const note = (id: string, time: number, comments: [string, string][], image?: string) => ({
  id,
  time,
  text: comments[0]?.[1] ?? '',
  author: 'Joe',
  comments: comments.map(([cid, text]) => ({ id: cid, author: 'Joe', text, at: 1 })),
  ...(image ? { image } : {})
});

/* A Video Notes vault in every layout it has written: per-coach files with drawings,
   a summary and clips; two coaches on one session; a Drive conflicted copy; and the
   old single session.json. */
function videoNotesVault(): string {
  const root = temp();
  const joe = new FolderStore(root, 'joe-1111');
  joe.set('vnotes:index', JSON.stringify([
    { key: 'vnotes:a.mp4_1', kind: 'file', customName: 'Round one', folder: 'Comp 2026', lastOpened: 5 },
    { key: 'vnotes:b.mp4_2', kind: 'file', lastOpened: 4 }
  ]));
  joe.set('vnotes:a.mp4_1', JSON.stringify([note('n1', 1, [['c1', 'Hips low']], PNG), note('n2', 9, [['c2', 'Pass']])]));
  joe.moveSession('vnotes:a.mp4_1', 'Comp 2026');
  joe.set('vnotes:summary:vnotes:a.mp4_1', JSON.stringify({ text: 'Good round', updated: 10, author: 'Joe' }));
  joe.set('vnotes:clips:vnotes:a.mp4_1', JSON.stringify({ clips: [{ id: 'k1', start: 1, end: 3 }] }));

  /* a second coach on the same session, and a fork Drive made of Joe's file */
  const sam = new FolderStore(root, 'sam-2222');
  /* a save is the whole list, as the window sends it */
  sam.set('vnotes:a.mp4_1', JSON.stringify([...JSON.parse(sam.get('vnotes:a.mp4_1')), note('n3', 4, [['c3', 'Grip']])]));
  const dir = join(root, 'Comp 2026', readdirSync(join(root, 'Comp 2026'))[0]!);
  writeFileSync(join(dir, "notes.joe-1111 (Joe's conflicted copy 2026-09-05).json"), JSON.stringify({ key: 'vnotes:a.mp4_1', notes: [note('n4', 6, [['c4', 'Forked']])] }));

  /* the oldest layout: one session.json */
  mkdirSync(join(root, 'Old one'));
  writeFileSync(join(root, 'Old one', 'session.json'), JSON.stringify({ key: 'vnotes:b.mp4_2', notes: [{ id: 'o1', time: 2, text: 'Before threads' }] }));

  /* something that is not a session, which an import leaves where it is */
  writeFileSync(join(root, 'Comp 2026', 'random.mp4'), 'video');
  return root;
}

describe('import from Video Notes', () => {
  it('counts what a Video Notes vault holds, without writing to it', () => {
    const src = videoNotesVault();
    const print = fingerprint(src);
    expect(count(openReadOnly(src))).toEqual({ sessions: 2, notes: 5, comments: 5, drawings: 1, summaries: 1, clips: 1 });
    expect(fingerprint(src)).toEqual(print);
    expect(() => openReadOnly(join(src, 'nope'))).toThrow();
  });

  it('copies every session at its folder path, checks it, and leaves Video Notes alone', () => {
    const src = videoNotesVault();
    const print = fingerprint(src);
    const vault = temp();
    const target = new FolderStore(join(vault, 'Sessions'), 'joe-1111');

    const check = checkImport(openReadOnly(src), target);
    expect(check).toMatchObject({ fresh: 2, existing: 0, target: { sessions: 0 } });

    const r = runImport(openReadOnly(src), target);
    expect(r.ok).toBe(true);
    expect(r.done).toBe(2);
    expect(r.after).toEqual(r.source);
    expect(fingerprint(src)).toEqual(print);

    /* the same folders, the same drawings, the index; not the stray video */
    const comp = readdirSync(join(vault, 'Sessions', 'Comp 2026'));
    expect(comp).toHaveLength(1);
    const sess = join(vault, 'Sessions', 'Comp 2026', comp[0]!);
    expect(readdirSync(join(sess, 'drawings'))).toHaveLength(1);
    expect(readdirSync(join(vault, 'Sessions', 'Old one'))).toEqual(['session.json']);
    const lib = JSON.parse(target.get('vnotes:index'));
    expect(lib.map((e: { key: string }) => e.key).sort()).toEqual(['vnotes:a.mp4_1', 'vnotes:b.mp4_2']);
    expect(JSON.parse(target.get('vnotes:a.mp4_1')).find((n: { id: string }) => n.id === 'n1').image).toMatch(/^data:image\/png/);

    /* twice copies nothing more */
    const again = runImport(openReadOnly(src), target);
    expect(again).toMatchObject({ ok: true, copied: 0, besides: 0 });
    expect(again.after).toEqual(r.after);
  });

  it('merges into a session already in Mat Notes: never overwrites, keeps deletions', () => {
    const src = videoNotesVault();
    const vault = temp();
    const target = new FolderStore(join(vault, 'Sessions'), 'joe-1111');
    /* Joe already used Mat Notes on this session: moved it, added a note, deleted n2 */
    target.set('vnotes:a.mp4_1', JSON.stringify([note('m1', 3, [['cm', 'Made in Mat Notes']]), note('n2', 9, [['c2', 'Pass']])]));
    target.moveSession('vnotes:a.mp4_1', 'Moved here');
    target.set('vnotes:a.mp4_1', JSON.stringify([note('m1', 3, [['cm', 'Made in Mat Notes']])]));
    target.set('vnotes:summary:vnotes:a.mp4_1', JSON.stringify({ text: 'My own words', updated: 20, author: 'Joe' }));
    /* and a different session sits where the old one would go */
    mkdirSync(join(vault, 'Sessions', 'Old one'));
    writeFileSync(join(vault, 'Sessions', 'Old one', 'session.json'), JSON.stringify({ key: 'vnotes:other_9', notes: [{ id: 'x', time: 1 }] }));
    const mineBefore = fingerprint(join(vault, 'Sessions'));

    const r = runImport(openReadOnly(src), target);
    expect(r.ok).toBe(true);
    expect(r.existing).toBe(1);
    expect(r.stillDeleted).toBe(1);
    expect(r.besides).toBeGreaterThan(0);

    /* every file that was there is byte for byte the same */
    const after = fingerprint(join(vault, 'Sessions'));
    for (const [f, h] of Object.entries(mineBefore)) if (f !== 'paths.json') expect(after[f], f).toBe(h);

    /* merged where Mat Notes keeps it, not at the old path */
    expect(readdirSync(join(vault, 'Sessions'))).not.toContain('Comp 2026');
    const ids = JSON.parse(target.get('vnotes:a.mp4_1')).map((n: { id: string }) => n.id).sort();
    expect(ids).toEqual(['m1', 'n1', 'n3', 'n4']); /* n2 stays deleted */
    const sums = JSON.parse(target.get('vnotes:summaries:vnotes:a.mp4_1')).map((s: { text: string }) => s.text).sort();
    expect(sums).toEqual(['Good round', 'My own words']);
    expect(JSON.parse(target.get('vnotes:summary:vnotes:a.mp4_1')).text).toBe('My own words');

    /* the other session keeps its folder; the old one goes beside it */
    expect(readdirSync(join(vault, 'Sessions', 'Old one (from Video Notes)'))).toEqual(['session.json']);
    expect(JSON.parse(target.get('vnotes:other_9'))).toHaveLength(1);
  });

  it('a session with only a summary, known to Video Notes from its paths index, comes across', () => {
    /* found in a real shared vault: a summary written before any note, so the folder
       holds no file that names its session; only Video Notes' paths.json does */
    const src = temp();
    mkdirSync(join(src, 'Comp', 'Match 1'), { recursive: true });
    writeFileSync(join(src, 'Comp', 'Match 1', 'summary.me.md'), 'Absolutely brilliant');
    writeFileSync(join(src, 'Comp', 'Match 1', 'summary.me.meta.json'), JSON.stringify({ updated: 5, author: 'Carel' }));
    writeFileSync(join(src, 'Comp', 'Match 1', 'desktop.ini'), '[.ShellClassInfo]');
    writeFileSync(join(src, 'paths.json'), JSON.stringify({ 'vnotes:m1.mp4_9': join('Comp', 'Match 1') }));
    expect(count(openReadOnly(src))).toMatchObject({ sessions: 1, summaries: 1 });

    const vault = temp();
    const target = new FolderStore(join(vault, 'Sessions'), 'carel-1');
    const r = runImport(openReadOnly(src), target);
    expect(r.problem).toBeUndefined();
    expect(r.after).toMatchObject({ sessions: 1, summaries: 1 });
    expect(readdirSync(join(vault, 'Sessions', 'Comp', 'Match 1')).sort()).toEqual(['summary.me.md', 'summary.me.meta.json']);

    /* and the vault still knows it when opened fresh */
    const reopened = new FolderStore(join(vault, 'Sessions'), 'carel-1');
    expect(JSON.parse(reopened.get('vnotes:summary:vnotes:m1.mp4_9')).text).toBe('Absolutely brilliant');
  });

  it("finds Video Notes' vaults and settings", () => {
    const data = temp();
    mkdirSync(join(data, 'Notes'));
    writeFileSync(join(data, 'vaults.json'), JSON.stringify({ default: 'v1', vaults: [{ id: 'v1', name: 'My notes', path: join(data, 'Notes') }, { id: 'v2', name: 'Team', path: join(data, 'gone') }] }));
    writeFileSync(join(data, 'prefs.json'), JSON.stringify({ userName: 'Joe', authorId: 'ab12', legacyAuthor: 'Joe', theme: 'ember', volume: 1 }));
    expect(videoNotesVaults(data)).toEqual([
      { name: 'My notes', path: join(data, 'Notes'), available: true },
      { name: 'Team', path: join(data, 'gone'), available: false }
    ]);
    expect(videoNotesPrefs(data)).toEqual({ userName: 'Joe', authorId: 'ab12', legacyAuthor: 'Joe', theme: 'ember' });
    expect(videoNotesPrefs(temp())).toBeNull();
    expect(overlaps('C:\\a\\b', 'C:\\a')).toBe(true);
    expect(overlaps('C:\\a', 'C:\\ab')).toBe(false);
  });
});
