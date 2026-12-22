import { describe, expect, it } from 'vitest';
import { THEMES, authorFile, mergePrefs, newAuthorId, parsePrefs } from '../../src/shared/prefs';

describe('parsePrefs', () => {
  it('reads a Video Notes prefs file', () => {
    const raw = JSON.stringify({ userName: 'Carel', authorId: 'x7k2', theme: 'paper', vaultView: 'v2', overlayHold: 1.5 });
    const { prefs, changed } = parsePrefs(raw);
    expect(prefs).toMatchObject({ userName: 'Carel', authorId: 'x7k2', legacyAuthor: '', theme: 'paper', vaultView: 'v2' });
    expect(changed).toBe(false);
  });

  it('starts fresh from nothing, or from a file that does not parse, with a new install id to save', () => {
    for (const raw of [null, '', 'not json', '[1,2]', 'null']) {
      const { prefs, changed } = parsePrefs(raw, () => 0.123456);
      expect(prefs.userName).toBe('');
      expect(prefs.theme).toBe('');
      expect(prefs.authorId).toMatch(/^[a-z0-9]{4}$/);
      expect(changed).toBe(true);
    }
  });

  it('falls back to the default look for a theme it does not know', () => {
    expect(parsePrefs('{"theme":"neon-2099"}').prefs.theme).toBe('');
  });

  it('ignores fields of the wrong type', () => {
    const { prefs } = parsePrefs('{"userName":42,"theme":["dos"],"vaultView":{}}');
    expect(prefs.userName).toBe('');
    expect(prefs.theme).toBe('');
    expect(prefs.vaultView).toBe('');
  });
});

describe('mergePrefs', () => {
  it('keeps every field Mat Notes does not use, and the ones it reads come back as they were', () => {
    const stored = { overlayHold: 1.5, volume: 0.4, downloadDir: 'D:\\clips', theme: 'dos' };
    const read = parsePrefs(JSON.stringify(stored)).prefs;
    const merged = mergePrefs(stored, { ...read, userName: 'Jo', authorId: 'ab12', legacyAuthor: 'Jo', theme: 'paper' });
    expect(merged).toMatchObject({ overlayHold: 1.5, volume: 0.4, downloadDir: 'D:\\clips', theme: 'paper', userName: 'Jo' });
  });
});

describe('authorFile', () => {
  it('matches Video Notes: a readable name plus the install id', () => {
    expect(authorFile('Carel Haasbroek', 'x7k2')).toBe('carel-haasbroek-x7k2');
    expect(authorFile('  Joé & Ana!! ', 'ab12')).toBe('jo-ana-ab12');
    expect(authorFile('', 'ab12')).toBe('me-ab12');
    expect(authorFile('???', '')).toBe('me-0000');
    expect(authorFile('a'.repeat(60), 'zz99')).toBe('a'.repeat(24) + '-zz99');
  });
});

describe('themes', () => {
  it('are the eight from Video Notes, Neo retro first', () => {
    expect(THEMES.map((t) => t.name)).toEqual(['Neo retro', 'MS-DOS', 'Windows 95', 'Amber CRT', 'Game Boy', 'Blueprint', 'Paper', 'Vaporwave']);
    expect(THEMES[0]!.id).toBe('');
  });
  it('a new install id is four characters', () => {
    expect(newAuthorId()).toMatch(/^[a-z0-9]{4}$/);
  });
});
