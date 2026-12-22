import { describe, expect, it } from 'vitest';
import {
  backupKeys,
  buildBackup,
  mergeLibraryEntries,
  mergeNoteLists,
  newClips,
  parseBackup,
  restoreKey,
  restoreSummary,
  safeFileName
} from '../../src/shared/backup';
import type { Note } from '../../src/shared/notes';

const vaults = [
  { id: 'v1', name: 'My notes' },
  { id: 'v2', name: 'Squad' }
];

describe('export all notes', () => {
  it('reads the session keys only', () => {
    expect(
      backupKeys(['vnotes:index', 'vnotes:prefs', 'vault:v2|vnotes:a_1', 'vault:v2|vnotes:trash:vnotes:a_1', 'vnotes:summary:vnotes:a_1', 'vnotes:summaries:vnotes:a_1', 'other'])
    ).toEqual(['vault:v2|vnotes:a_1', 'vnotes:summary:vnotes:a_1']);
  });

  it('collects notes, summaries and clips, in the Video Notes format', () => {
    const notes: Note[] = [{ id: 'n1', time: 3 }];
    const out = buildBackup(
      [
        { key: 'vault:v2|vnotes:a_1', value: JSON.stringify(notes) },
        { key: 'vault:v2|vnotes:empty_1', value: '[]' },
        { key: 'vault:v2|vnotes:summary:vnotes:a_1', value: JSON.stringify({ text: 'Good', author: 'Jo' }) },
        { key: 'vault:v2|vnotes:summary:vnotes:b_1', value: JSON.stringify({ text: '  ' }) },
        { key: 'vault:v2|vnotes:clips:vnotes:a_1', value: JSON.stringify({ clips: [{ id: 'c', start: 1, end: 2, exportedPath: 'D:\\x.mp4' }] }) }
      ],
      [{ key: 'vault:v2|vnotes:a_1', kind: 'file', vault: 'v2', vaultName: 'Squad' }],
      vaults,
      new Date('2026-12-22T10:00:00Z')
    );
    expect(out).toMatchObject({ notes: 1, sessions: 1, summaries: 1, clips: 1 });
    expect(out.backup).toMatchObject({ format: 'video-notes-backup', version: 1, vaults: { v1: 'My notes', v2: 'Squad' } });
    expect(out.backup.clips['vault:v2|vnotes:clips:vnotes:a_1']).toEqual([{ id: 'c', start: 1, end: 2 }]);
    expect(out.backup.library[0]).toEqual({ key: 'vault:v2|vnotes:a_1', kind: 'file' });
    expect(parseBackup(JSON.stringify(out.backup))?.videos).toEqual({ 'vault:v2|vnotes:a_1': notes });
  });

  it('refuses a file that is not a backup', () => {
    expect(parseBackup('{"format":"other","videos":{}}')).toBeNull();
    expect(parseBackup('not json')).toBeNull();
  });
});

describe('import backup only ever adds', () => {
  it('finds the vault by name, else the default', () => {
    expect(restoreKey('vault:x9|vnotes:a_1', { vaults: { x9: 'Squad' } }, vaults, 'v1')).toBe('vault:v2|vnotes:a_1');
    expect(restoreKey('vault:x9|vnotes:a_1', { vaults: { x9: 'Gone' } }, vaults, 'v1')).toBe('vault:v1|vnotes:a_1');
    expect(restoreKey('vnotes:a_1', { vaults: {} }, vaults, 'v1')).toBe('vault:v1|vnotes:a_1');
  });

  it('adds missing notes and missing comments, and changes nothing else', () => {
    const mine: Note[] = [{ id: 'n1', time: 5, text: 'mine', comments: [{ id: 'c1', author: 'A', text: 'mine', at: 1 }] }];
    const theirs: Note[] = [
      { id: 'n1', time: 5, text: 'EDITED', comments: [{ id: 'c1', author: 'A', text: 'EDITED', at: 1 }, { id: 'c2', author: 'B', text: 'reply', at: 2 }] },
      { id: 'n0', time: 1 }
    ];
    const r = mergeNoteLists(mine, theirs);
    expect(r).toMatchObject({ addedNotes: 1, addedComments: 1 });
    expect(r.notes.map((n) => n.id)).toEqual(['n0', 'n1']);
    expect(r.notes[1]!.comments!.map((c) => c.text)).toEqual(['mine', 'reply']);
    expect(mine[0]!.comments).toHaveLength(1); /* the list it was given is left alone */
  });

  it('a summary with text is never overwritten', () => {
    expect(restoreSummary(null, { text: 'x' })).toBe('add');
    expect(restoreSummary({ text: ' ' }, { text: 'x' })).toBe('add');
    expect(restoreSummary({ text: 'x' }, { text: 'x ' })).toBe('same');
    expect(restoreSummary({ text: 'mine' }, { text: 'theirs' })).toBe('kept');
  });

  it('clips and sessions are added by id, never replaced', () => {
    expect(newClips([{ id: 'a', start: 0, end: 1 }], [{ id: 'a', start: 5, end: 6 }, { id: 'b', start: 1, end: 2 }])).toEqual([{ id: 'b', start: 1, end: 2 }]);
    const lib = mergeLibraryEntries(
      [{ key: 'vault:v1|vnotes:a_1', kind: 'file', customName: 'Mine', lastOpened: 5 }],
      [
        { key: 'vault:x|vnotes:a_1', kind: 'file', customName: 'Theirs', lastOpened: 9 },
        { key: 'vault:x|vnotes:b_1', kind: 'file', lastOpened: 7 }
      ],
      (k) => 'vault:v1|' + k.split('|')[1]
    );
    expect(lib.map((e) => [e.key, e.customName])).toEqual([
      ['vault:v1|vnotes:b_1', undefined],
      ['vault:v1|vnotes:a_1', 'Mine']
    ]);
  });

  it('file names Windows accepts', () => {
    expect(safeFileName('Joe: round 1?.')).toBe('Joe round 1');
    expect(safeFileName('???')).toBe('notes');
  });
});
