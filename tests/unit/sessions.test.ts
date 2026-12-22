import { describe, expect, it } from 'vitest';
import {
  buildTree,
  cleanRel,
  clipKey,
  entryName,
  fileKey,
  fmt,
  innerOf,
  parseClock,
  parseLibrary,
  parseYouTube,
  renameFolderIn,
  siblingKey,
  touchLibrary,
  vaultOf,
  withVault,
  youtubeKey,
  type LibraryEntry
} from '../../src/shared/sessions';

describe('keys, as Video Notes makes them', () => {
  it('a file is keyed by name and size, in its vault', () => {
    expect(fileKey('Joe round 1.mp4', 65939131, 'v2')).toBe('vault:v2|vnotes:Joe_round_1.mp4_65939131');
    expect(fileKey('a.mp4', 1, '')).toBe('vnotes:a.mp4_1');
  });
  it('YouTube videos and segments', () => {
    expect(youtubeKey('dQw4w9WgXcQ', 'v1')).toBe('vault:v1|vnotes:yt:dQw4w9WgXcQ');
    expect(clipKey('dQw4w9WgXcQ', 90, 240.5, 'v1')).toBe('vault:v1|vnotes:yt:dQw4w9WgXcQ@90.00-240.50');
  });
  it('splits and re-attaches the vault', () => {
    const k = 'vault:v2|vnotes:a.mp4_1';
    expect(vaultOf(k)).toBe('v2');
    expect(innerOf(k)).toBe('vnotes:a.mp4_1');
    expect(vaultOf('vnotes:a.mp4_1')).toBe('');
    expect(siblingKey(k, 'vnotes:summary:')).toBe('vault:v2|vnotes:summary:vnotes:a.mp4_1');
    expect(withVault('', 'x')).toBe('x');
  });
});

describe('YouTube links', () => {
  it('reads the usual shapes', () => {
    const id = 'dQw4w9WgXcQ';
    expect(parseYouTube(id)).toEqual({ videoId: id, startAt: 0 });
    expect(parseYouTube('https://www.youtube.com/watch?v=' + id + '&t=90')).toEqual({ videoId: id, startAt: 90 });
    expect(parseYouTube('youtu.be/' + id + '?t=1m30s')).toEqual({ videoId: id, startAt: 90 });
    expect(parseYouTube('https://m.youtube.com/shorts/' + id)?.videoId).toBe(id);
    expect(parseYouTube('https://www.youtube.com/embed/' + id)?.videoId).toBe(id);
  });
  it('refuses what is not one', () => {
    expect(parseYouTube('https://vimeo.com/123')).toBeNull();
    expect(parseYouTube('hello')).toBeNull();
    expect(parseYouTube('')).toBeNull();
  });
});

describe('times', () => {
  it('reads what people type', () => {
    expect(parseClock('90')).toBe(90);
    expect(parseClock('1:30')).toBe(90);
    expect(parseClock('1:02:03')).toBe(3723);
    expect(parseClock('2:05.5')).toBe(125.5);
    expect(parseClock('1h2m3s')).toBe(3723);
    expect(parseClock('')).toBeNull();
    expect(parseClock('1:75')).toBeNull();
    expect(parseClock('soon')).toBeNull();
  });
  it('writes them back', () => {
    expect(fmt(5)).toBe('0:05');
    expect(fmt(90)).toBe('1:30');
    expect(fmt(3723)).toBe('1:02:03');
  });
});

describe('the library', () => {
  const file = { key: 'vault:v1|vnotes:a.mp4_1', kind: 'file' as const, label: 'a.mp4', fileName: 'a.mp4', fileSize: 1, filePath: 'C:\\v\\a.mp4' };

  it('reads leniently', () => {
    expect(parseLibrary('nope')).toEqual([]);
    expect(parseLibrary('[{"key":"k","kind":"file"},null,{"nokey":1}]')).toHaveLength(1);
  });

  it('a new session goes first, with the folder it was made for, waiting to be placed on disk', () => {
    const lib = touchLibrary([{ key: 'old', kind: 'file' }], file, { now: 5, folder: 'Comp/Day 1', name: 'Joe R1' });
    expect(lib[0]).toMatchObject({ key: file.key, folder: 'Comp/Day 1', placeIn: 'Comp/Day 1', customName: 'Joe R1', lastOpened: 5 });
    expect(lib[1]!.key).toBe('old');
  });

  it('reopening keeps every field it had, including ones only Video Notes knows', () => {
    const before: LibraryEntry[] = [{ key: 'x', kind: 'file' }, { ...file, customName: 'Mine', folder: 'F', clipFiles: { c1: 'p' }, noteCount: 7, missing: true }];
    const lib = touchLibrary(before, { ...file, filePath: 'D:\\moved\\a.mp4' }, { now: 9, folder: 'ignored for a known session' });
    expect(lib[0]).toMatchObject({ customName: 'Mine', folder: 'F', clipFiles: { c1: 'p' }, noteCount: 7, filePath: 'D:\\moved\\a.mp4', lastOpened: 9 });
    expect(lib[0]!.missing).toBeUndefined();
    expect(lib).toHaveLength(2);
  });

  it('names: what the user typed, else the file or video', () => {
    expect(entryName({ key: 'k', kind: 'file', fileName: 'a.mp4', customName: '  ' })).toBe('a.mp4');
    expect(entryName({ key: 'k', kind: 'youtube', videoId: 'id', label: 'Title', customName: 'Joe' })).toBe('Joe');
  });

  it('renaming a folder carries the sessions in and under it, in that vault only', () => {
    const lib: LibraryEntry[] = [
      { key: 'vault:v1|a', kind: 'file', folder: 'Comp' },
      { key: 'vault:v1|b', kind: 'file', folder: 'Comp/Day 1' },
      { key: 'vault:v1|c', kind: 'file', folder: 'Compass' },
      { key: 'vault:v2|d', kind: 'file', folder: 'Comp' }
    ];
    const out = renameFolderIn(lib, 'v1', 'v1', 'Comp', '2026');
    expect(out.map((e) => e.folder)).toEqual(['2026', '2026/Day 1', 'Compass', 'Comp']);
  });

  it('folder names are made safe', () => {
    expect(cleanRel(' Comp: 2026 / ../Day 1. ')).toBe('Comp 2026/Day 1');
    expect(cleanRel('a\\b')).toBe('a/b');
  });
});

describe('the tree', () => {
  const one = [{ id: 'v1', name: 'My notes', available: true }];
  const two = [...one, { id: 'v2', name: 'Squad', available: true }];
  const lib: LibraryEntry[] = [
    { key: 'vault:v1|a', kind: 'file', fileName: 'Joe R1', folder: 'Comp/Day 1' },
    { key: 'vault:v1|b', kind: 'file', fileName: 'Ana R2' },
    { key: 'vault:v2|c', kind: 'youtube', label: 'Seminar', vault: 'v2' }
  ];

  it('one vault: folders, empty ones too, and loose sessions', () => {
    const t = buildTree(lib.slice(0, 2), one, { v1: ['Comp', 'Comp/Day 1', 'Empty'] });
    expect(t.folders.map((f) => f.name)).toEqual(['Comp', 'Empty']);
    expect(t.folders[0]!.count).toBe(1);
    expect(t.folders[0]!.folders[0]).toMatchObject({ name: 'Day 1', folder: 'Comp/Day 1', vaultId: 'v1' });
    expect(t.folders[0]!.folders[0]!.sessions.map((s) => s.fileName)).toEqual(['Joe R1']);
    expect(t.loose.map((s) => s.fileName)).toEqual(['Ana R2']);
  });

  it('several vaults: each is a row of its own, even with nothing in it', () => {
    const t = buildTree(lib, [...two, { id: 'v3', name: 'Empty vault', available: true }], { v1: ['Comp', 'Comp/Day 1'], v2: [] });
    expect(t.folders.map((f) => [f.name, f.isVaultRoot, f.count])).toEqual([
      ['Empty vault', true, 0],
      ['My notes', true, 2],
      ['Squad', true, 1]
    ]);
    expect(t.loose).toEqual([]);
    const mine = t.folders[1]!;
    expect(mine.folders[0]).toMatchObject({ name: 'Comp', folder: 'Comp', isVaultRoot: false });
  });

  it('filters by name or folder, and by vault', () => {
    expect(buildTree(lib, one, {}, { filter: 'joe' }).folders[0]!.count).toBe(1);
    expect(buildTree(lib, one, {}, { filter: 'day 1' }).folders[0]!.count).toBe(1);
    const t = buildTree(lib, two, { v1: ['Comp'] }, { onlyVault: 'v2' });
    expect(t.folders.map((f) => f.name)).toEqual(['Squad']);
  });

  it('an unavailable vault contributes no empty folders', () => {
    const t = buildTree([], [{ id: 'v1', name: 'Gone', available: false }], { v1: ['X'] });
    expect(t.folders).toEqual([]);
  });
});
