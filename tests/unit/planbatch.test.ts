/*
 * The planned batch of 2026-12-28: the Systems tree and its file actions, the pooled
 * reads, tags, help kept true, the logs and the backup reminder. Everything runs in
 * temp folders.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Log, CRUMBS } from '../../src/main/log';
import { pooled, walk } from '../../src/main/pool';
import { BIN_DIR, Systems } from '../../src/main/systems';
import { buildTree, filterTree, foldersAbove } from '../../src/shared/fileTree';
import { SHORTCUTS, TOOL_HELP, helpPlaces, isKey } from '../../src/shared/help';
import { cleanTag, tagCounts, tagsOf, withTag, withoutTag, type Note } from '../../src/shared/notes';
import { backupDue } from '../../src/shared/prefs';
import { layoutGraph } from '../../src/shared/graphLayout';

const temps: string[] = [];
function temp(): string {
  const d = mkdtempSync(join(tmpdir(), 'mat-notes-batch-'));
  temps.push(d);
  return d;
}
afterEach(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});

/* a Systems folder with pages, a map, a picture, an empty folder and hidden ones */
function vault(): Systems {
  const sys = new Systems(temp());
  const put = (rel: string, text = 'x'): void => {
    mkdirSync(join(sys.root, rel, '..'), { recursive: true });
    writeFileSync(join(sys.root, rel), text);
  };
  put('Pages/Kimura.md', '# Kimura');
  put('Pages/Guard/Hip bump.md', 'from [[Kimura]]');
  put('Maps/Closed guard.canvas', '{"nodes":[],"edges":[]}');
  put('Attachments/grip.png');
  put('.obsidian/app.json', '{}');
  put('Pages/.Kimura.md.lock', '{}');
  mkdirSync(join(sys.root, 'Empty folder'), { recursive: true });
  return sys;
}

describe('the Systems listing', () => {
  it('has every folder (empty ones too) and every file, never dot ones', async () => {
    const sys = vault();
    const l = await sys.listAsync();
    expect(l.folders).toEqual(['Attachments', 'Empty folder', 'Maps', 'Pages', 'Pages/Guard']);
    expect(l.pages.map((p) => p.path).sort()).toEqual(['Pages/Guard/Hip bump.md', 'Pages/Kimura.md']);
    expect(l.maps.map((p) => p.path)).toEqual(['Maps/Closed guard.canvas']);
    expect(l.files.map((p) => p.path)).toEqual(['Attachments/grip.png']);
    /* the plain walk and the pooled one agree */
    const sync = sys.list();
    expect({ ...sync, pages: sync.pages.map((p) => p.path) }).toMatchObject({ ...l, pages: l.pages.map((p) => p.path) });
  });

  it('the pooled walk reads deep and wide folders, a few at a time', async () => {
    const root = temp();
    for (let a = 0; a < 6; a++)
      for (let b = 0; b < 6; b++) {
        mkdirSync(join(root, 'a' + a, 'b' + b, 'c'), { recursive: true });
        writeFileSync(join(root, 'a' + a, 'b' + b, 'c', 'f.md'), '');
      }
    const w = await walk(root, 3);
    expect(w.dirs.length).toBe(6 + 36 + 36);
    expect(w.files.length).toBe(36);
    let inFlight = 0;
    let most = 0;
    const out = await pooled([...Array(40).keys()], async (i) => {
      most = Math.max(most, ++inFlight);
      await new Promise((r) => setTimeout(r, 2));
      inFlight--;
      return i * 2;
    }, 5);
    expect(most).toBeLessThanOrEqual(5);
    expect(out[39]).toBe(78);
  });
});

describe('the tree', () => {
  it('folders first, then files, A–Z; filtered to matches and the folders above them', async () => {
    const t = buildTree(await vault().listAsync());
    expect(t.folders.map((f) => f.name)).toEqual(['Attachments', 'Empty folder', 'Maps', 'Pages']);
    const pages = t.folders.find((f) => f.name === 'Pages')!;
    expect(pages.folders.map((f) => f.name)).toEqual(['Guard']);
    expect(pages.files.map((f) => [f.title, f.kind])).toEqual([['Kimura', 'page']]);
    expect(t.folders.find((f) => f.name === 'Attachments')!.files[0]).toMatchObject({ title: 'grip.png', kind: 'picture' });
    const hit = filterTree(t, 'hip')!;
    expect(hit.folders.map((f) => f.name)).toEqual(['Pages']);
    expect(hit.folders[0]!.folders[0]!.files.map((f) => f.title)).toEqual(['Hip bump']);
    expect(filterTree(t, 'nothing like it')!.folders).toEqual([]);
    expect(foldersAbove('A/B/c.md')).toEqual(['A', 'A/B']);
  });
});

describe('file actions never overwrite or delete', () => {
  it('rename, move and new folder refuse a name already used', () => {
    const sys = vault();
    expect(sys.renamePath('Pages/Kimura.md', 'Hip bump.md')).toMatchObject({ ok: true, path: 'Pages/Hip bump.md' });
    expect(sys.movePath('Pages/Hip bump.md', 'Pages/Guard')).toMatchObject({ ok: false });
    expect(readFileSync(join(sys.root, 'Pages/Guard/Hip bump.md'), 'utf8')).toBe('from [[Kimura]]');
    expect(sys.createFolder('', 'Pages')).toMatchObject({ ok: false });
    expect(sys.createFolder('Pages', 'Sweeps')).toMatchObject({ ok: true, path: 'Pages/Sweeps' });
    expect(sys.movePath('Pages/Hip bump.md', 'Pages/Sweeps')).toMatchObject({ ok: true, path: 'Pages/Sweeps/Hip bump.md' });
    expect(sys.movePath('Pages', 'Pages/Sweeps')).toMatchObject({ ok: false });
    expect(sys.renamePath('Maps/Closed guard.canvas', 'Closed Guard.canvas')).toMatchObject({ ok: true });
    expect(readdirSync(join(sys.root, 'Maps'))).toEqual(['Closed Guard.canvas']);
    expect(sys.renamePath('Pages/Kimura.md', 'a/b')).toMatchObject({ ok: false });
    expect(sys.renamePath('Pages/Sweeps', '.hidden')).toMatchObject({ ok: false });
  });

  it('the bin is Obsidian’s .trash, and Undo brings it back unless the place is taken', () => {
    const sys = vault();
    const r = sys.binPath('Pages/Kimura.md');
    expect(r).toMatchObject({ ok: true, from: 'Pages/Kimura.md' });
    if (!r.ok) return;
    expect(existsSync(join(sys.root, 'Pages/Kimura.md'))).toBe(false);
    expect(readFileSync(join(sys.root, BIN_DIR, r.binned), 'utf8')).toBe('# Kimura');
    expect(sys.list().pages.map((p) => p.path)).not.toContain('Pages/Kimura.md');
    /* a second one of the same name keeps the first */
    writeFileSync(join(sys.root, 'Pages/Kimura.md'), 'second');
    const r2 = sys.binPath('Pages/Kimura.md');
    expect(r2.ok && r2.binned).toBe('Kimura 2.md');
    writeFileSync(join(sys.root, 'Pages/Kimura.md'), 'third');
    expect(sys.unbinPath(r.binned, r.from)).toMatchObject({ ok: false });
    expect(readFileSync(join(sys.root, 'Pages/Kimura.md'), 'utf8')).toBe('third');
    rmSync(join(sys.root, 'Pages/Kimura.md'));
    expect(sys.unbinPath(r.binned, r.from)).toMatchObject({ ok: true });
    expect(readFileSync(join(sys.root, 'Pages/Kimura.md'), 'utf8')).toBe('# Kimura');
    /* a folder goes whole */
    const f = sys.binPath('Pages/Guard');
    expect(f.ok && readdirSync(join(sys.root, BIN_DIR, f.binned))).toEqual(['Hip bump.md']);
  });

  it('a page someone else is editing stays where it is', () => {
    const sys = vault();
    sys.lock('Pages/Kimura.md', 'Joe', 'other-session');
    expect(sys.movePath('Pages/Kimura.md', 'Maps')).toMatchObject({ ok: false });
    expect(sys.binPath('Pages/Kimura.md')).toMatchObject({ ok: false });
    expect(existsSync(join(sys.root, 'Pages/Kimura.md'))).toBe(true);
  });

  it('a new page goes into the folder asked for', () => {
    const sys = vault();
    expect(sys.ensurePage('Armbar', 'Pages/Guard')).toMatchObject({ ok: true, created: true, path: 'Pages/Guard/Armbar.md' });
    expect(() => sys.ensurePage('Elsewhere', '../out')).toThrow();
  });
});

describe('tags', () => {
  const note = (tags?: unknown): Note => ({ id: 'n', time: 1, tags: tags as string[] });
  it('are cleaned, kept once, and counted across notes', () => {
    expect(cleanTag('  #guard   pass ')).toBe('guard pass');
    expect(tagsOf(note(['Sweep', 'sweep', 3, '', 'mistake']))).toEqual(['Sweep', 'mistake']);
    const a = withTag(withTag(note(), 'Guard pass'), 'guard PASS');
    expect(a.tags).toEqual(['Guard pass']);
    expect(withoutTag(a, 'guard pass')).not.toHaveProperty('tags');
    expect(tagCounts([a, withTag(note(), 'sweep'), withTag(note(), 'guard pass')])).toEqual([
      { tag: 'Guard pass', count: 2 },
      { tag: 'sweep', count: 1 }
    ]);
    /* a note from before tags is fine as it is */
    expect(tagsOf({ id: 'old', time: 2 })).toEqual([]);
  });
});

describe('help is never out of date', () => {
  it('every tool and tab has a line', () => {
    for (const place of helpPlaces()) expect(TOOL_HELP[place], place).toBeTruthy();
  });
  it('every shortcut has a key, and the key handlers match what Help lists', () => {
    const ev = (key: string, mods: Partial<Record<'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey', boolean>> = {}) => ({
      key,
      code: key === ' ' ? 'Space' : '',
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      ...mods
    });
    expect(new Set(SHORTCUTS.map((s) => s.id)).size).toBe(SHORTCUTS.length);
    for (const s of SHORTCUTS) expect(s.keys.length).toBeGreaterThan(0);
    expect(isKey(ev(' '), 'review.play')).toBe(true);
    expect(isKey(ev('n'), 'review.nextNote')).toBe(true);
    expect(isKey(ev('N', { shiftKey: true }), 'review.nextNote')).toBe(true);
    expect(isKey(ev('n', { ctrlKey: true }), 'review.nextNote')).toBe(false);
    expect(isKey(ev('z', { ctrlKey: true }), 'map.undo')).toBe(true);
    expect(isKey(ev('z', { ctrlKey: true, shiftKey: true }), 'map.undo')).toBe(false);
    expect(isKey(ev('Z', { ctrlKey: true, shiftKey: true }), 'map.redo')).toBe(true);
    expect(isKey(ev('y', { metaKey: true }), 'map.redo')).toBe(true);
    expect(isKey(ev('F1'), 'app.help')).toBe(true);
  });
  it('no key handler in the window tests e.key itself any more', () => {
    for (const f of ['ReviewPage.tsx', 'VideoEditor.tsx', 'MapEditor.tsx']) {
      const src = readFileSync(join(__dirname, '../../src/renderer/src/components', f), 'utf8');
      const handler = src.slice(src.indexOf("addEventListener('keydown'") - 1500, src.indexOf("addEventListener('keydown'"));
      expect(handler, f).not.toMatch(/e\.key\s*===\s*'[a-zA-Z ]'|e\.key\.toLowerCase\(\)\s*===/);
    }
  });
});

describe('the error logs', () => {
  it('keep the last 10 things done, write them only beside an error, and shorten paths', () => {
    const dir = temp();
    const log = new Log(join(dir, 'logs'), '9.9.9');
    log.places([{ name: 'Team vault', path: 'G:\\My Drive\\Team' }]);
    for (let i = 0; i < 14; i++) log.crumb('clicked button-' + i);
    expect(existsSync(log.detailed)).toBe(false);
    expect(log.recent().length).toBe(CRUMBS);
    log.error('could not read G:\\My Drive\\Team\\Systems\\Pages\\Kimura.md', 'at g:\\my drive\\team\\x');
    const plain = readFileSync(log.plain, 'utf8');
    const detailed = readFileSync(log.detailed, 'utf8');
    expect(plain).toContain('<Team vault>\\Systems');
    expect(plain).not.toContain('My Drive');
    expect(plain).not.toContain('button-');
    expect(detailed).toContain('button-13');
    expect(detailed).toContain('button-4');
    expect(detailed).not.toContain('button-3\n');
    expect(detailed.toLowerCase()).not.toContain('my drive');
    expect(log.report({ platform: 'win32', arch: 'x64', electron: '45' })).toContain('Mat Notes 9.9.9 problem report');
  });
});

describe('the backup reminder', () => {
  const day = 86_400_000;
  it('waits the chosen days, from the last backup or from the first run', () => {
    const now = 100 * day;
    expect(backupDue({ lastBackup: 0, backupRemindDays: 30, firstSeen: now - 5 * day }, now)).toBeNull();
    expect(backupDue({ lastBackup: 0, backupRemindDays: 30, firstSeen: now - 31 * day }, now)).toBe(-1);
    expect(backupDue({ lastBackup: now - 40 * day, backupRemindDays: 30, firstSeen: 0 }, now)).toBe(40);
    expect(backupDue({ lastBackup: now - 3 * day, backupRemindDays: 30, firstSeen: 0 }, now)).toBeNull();
    expect(backupDue({ lastBackup: 0, backupRemindDays: 0, firstSeen: 0 }, now)).toBeNull();
  });
});

describe('the graph layout on a grid', () => {
  it('is the same every time, and quick for a big vault', () => {
    const ids = [...Array(1500).keys()].map((i) => 'p' + i);
    const links = ids.slice(1).map((id, i) => ({ from: ids[Math.floor(i / 3)]!, to: id }));
    const t = Date.now();
    const a = layoutGraph(ids, links);
    expect(Date.now() - t).toBeLessThan(20_000);
    const b = layoutGraph(ids, links);
    expect(a.get('p700')).toEqual(b.get('p700'));
    for (const p of a.values()) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
  }, 60_000);
});
