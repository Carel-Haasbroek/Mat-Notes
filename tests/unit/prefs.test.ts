import { describe, expect, it } from 'vitest';
import { THEMES, authorFile, mergePrefs, newAuthorId, parsePrefs } from '../../src/shared/prefs';

describe('parsePrefs', () => {
  it('reads a Video Notes prefs file', () => {
    const raw = JSON.stringify({ userName: 'Carel', authorId: 'x7k2', theme: 'paper', vaultView: 'v2', overlayHold: 1.5 });
    const { prefs, changed } = parsePrefs(raw);
    expect(prefs).toMatchObject({ userName: 'Carel', authorId: 'x7k2', legacyAuthor: '', theme: 'paper', vaultView: 'v2' });
    /* saved once, to add when this computer first ran Mat Notes (for the backup reminder) */
    expect(changed).toBe(true);
    expect(prefs.firstSeen).toBeGreaterThan(0);
    /* after that, nothing to save */
    expect(parsePrefs(JSON.stringify({ ...JSON.parse(raw), firstSeen: prefs.firstSeen })).changed).toBe(false);
    expect(mergePrefs(JSON.parse(raw), prefs)).toMatchObject({ overlayHold: 1.5, firstSeen: prefs.firstSeen });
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
  it('are Calm dark first (the default), then the eight from Video Notes', () => {
    expect(THEMES.map((t) => t.name)).toEqual(['Calm dark', 'Neo retro', 'MS-DOS', 'Windows 95', 'Amber CRT', 'Game Boy', 'Blueprint', 'Paper', 'Vaporwave']);
    expect(THEMES[0]!.id).toBe('');
    expect(THEMES[1]!.id).toBe('neo');
  });
  it('new settings read leniently, with safe defaults', () => {
    const p = parsePrefs(JSON.stringify({ theme: 'neo', lastBackup: 'soon', backupRemindDays: -3, treeOpen: { 'v|A': true, 'v|B': 'yes' } })).prefs;
    expect(p.theme).toBe('neo');
    expect(p.lastBackup).toBe(0);
    expect(p.backupRemindDays).toBe(30);
    expect(p.treeOpen).toEqual({ 'v|A': true });
    expect(p.dismissedUpdate).toBe('');
  });
  it('a new install id is four characters', () => {
    expect(newAuthorId()).toMatch(/^[a-z0-9]{4}$/);
  });
});
