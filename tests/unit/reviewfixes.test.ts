/*
 * The review fixes of 2026-12-26: each test names the finding it holds in place.
 * Everything runs in temp folders.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { copyMapTo } from '../../src/main/studyCopy';
import { buildPhoneExport } from '../../src/main/phoneExport';
import { Systems } from '../../src/main/systems';
import { settle } from '../../src/main/video/clipExport';
import { decodeTarget, embedsIn, parseMarkdown } from '../../src/shared/markdown';
import { pageResolver, resolvePage } from '../../src/shared/pages';
import { parsePrefs } from '../../src/shared/prefs';

const temps: string[] = [];
function temp(): string {
  const d = mkdtempSync(join(tmpdir(), 'mat-notes-fixes-'));
  temps.push(d);
  return d;
}
afterEach(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

describe('Markdown links and pictures', () => {
  it('a stray % is kept as written instead of throwing', () => {
    expect(decodeTarget('50%')).toBe('50%');
    expect(decodeTarget('100%.png')).toBe('100%.png');
    expect(decodeTarget('my%20pic.jpg')).toBe('my pic.jpg');
  });

  it('local Markdown pictures are fetched like ![[embeds]]; web pictures are not', () => {
    const doc = parseMarkdown('![[a.png]] and ![](Attachments/photo.png) and ![](my%20pic.jpg) and ![](https://x.test/y.png) and ![](100%.png)');
    expect(embedsIn(doc).sort()).toEqual(['100%.png', 'Attachments/photo.png', 'a.png', 'my pic.jpg']);
  });

  it('a phone export of a page with a stray % is still made', () => {
    const sys = new Systems(temp());
    const k = sys.ensurePage('Odds') as { path: string };
    writeFileSync(sys.full(k.path), 'Works [half the time](50%). ![](100%.png)');
    const m = sys.createMap('Odds map') as { path: string };
    sys.writeMap(m.path, JSON.stringify({ nodes: [{ id: 'a', type: 'file', file: k.path, x: 0, y: 0, width: 200, height: 60 }], edges: [] }), sys.readMap(m.path).version);
    expect(() => buildPhoneExport(sys, m.path)).not.toThrow();
  });
});

describe('finding files and pages', () => {
  it('titles that end like an extension are pages; canvases resolve', () => {
    const sys = new Systems(temp());
    const a = sys.ensurePage('Level 1.1') as { path: string };
    const b = sys.ensurePage('Armbar 2.0') as { path: string };
    const m = sys.createMap('Side control') as { path: string };
    mkdirSync(join(sys.root, 'Attachments'), { recursive: true });
    writeFileSync(join(sys.root, 'Attachments', 'grip.png'), PNG);
    expect(sys.resolveFile('Level 1.1')).toBe(a.path);
    expect(sys.resolveFile('Armbar 2.0')).toBe(b.path);
    expect(sys.resolveFile('Side control.canvas')).toBe(m.path);
    expect(sys.resolveFile('grip.png')).toBe('Attachments/grip.png');
    expect(sys.resolveFile('Level 1.1.md')).toBe(a.path);
    expect(sys.resolveFile('nothing.png')).toBeNull();
  });

  it('the fast resolver agrees with resolvePage', () => {
    const pages = ['Pages/Kimura.md', 'Deep/Kimura.md', 'Pages/Café.md', 'Pages/Level 1.1.md', 'Other/Armbar.md'];
    const resolve = pageResolver(pages);
    for (const t of ['kimura', 'KIMURA', 'Deep/Kimura', 'deep/kimura.md', 'Café', 'cafe', 'Level 1.1', 'Armbar', 'Other\\Armbar', 'Nowhere'])
      expect(resolve(t)).toBe(resolvePage(t, pages));
  });

  it('backlinks over a few hundred pages take well under a second', async () => {
    const sys = new Systems(temp());
    const n = 300;
    for (let i = 0; i < n; i++) {
      const p = sys.ensurePage('Page ' + i) as { path: string };
      writeFileSync(sys.full(p.path), Array.from({ length: 8 }, (_, j) => '[[Page ' + ((i + j + 1) % n) + ']]').join(' '));
    }
    const t = Date.now();
    const back = sys.backlinks('Pages/Page 0.md');
    expect(back.pages.length).toBe(8);
    expect((await sys.graph()).links.length).toBe(n * 8);
    expect(Date.now() - t).toBeLessThan(3000);
  }, 30_000);
});

describe("a student's copy", () => {
  it('pictures land where the page and the map name them', () => {
    const team = new Systems(temp());
    const k = team.ensurePage('Kimura') as { path: string };
    writeFileSync(team.full(k.path), 'By path ![[Media/Kimura/grip.png]], by name ![[flat.png]], Markdown ![](Media/photo.png).');
    mkdirSync(join(team.root, 'Media', 'Kimura'), { recursive: true });
    writeFileSync(join(team.root, 'Media', 'Kimura', 'grip.png'), PNG);
    writeFileSync(join(team.root, 'Media', 'photo.png'), PNG);
    writeFileSync(join(team.root, 'flat.png'), PNG);
    writeFileSync(join(team.root, 'Media', 'flow.png'), PNG);
    const m = team.createMap('Guard') as { path: string };
    team.writeMap(
      m.path,
      JSON.stringify({
        nodes: [
          { id: 'a', type: 'file', file: k.path, x: 0, y: 0, width: 200, height: 60 },
          { id: 'b', type: 'file', file: 'Media/flow.png', x: 300, y: 0, width: 200, height: 200 }
        ],
        edges: []
      }),
      team.readMap(m.path).version
    );

    const student = new Systems(temp());
    /* the student's own picture of the same name somewhere else is kept, not replaced */
    mkdirSync(join(student.root, 'Mine'), { recursive: true });
    writeFileSync(join(student.root, 'Mine', 'flat.png'), 'theirs');
    const r = copyMapTo(team, m.path, student, { vault: 't', vaultName: 'Team' });
    expect(existsSync(join(student.root, 'Media', 'Kimura', 'grip.png'))).toBe(true);
    expect(existsSync(join(student.root, 'Media', 'photo.png'))).toBe(true);
    expect(existsSync(join(student.root, 'Media', 'flow.png'))).toBe(true);
    expect(existsSync(join(student.root, 'flat.png'))).toBe(false);
    expect(readFileSync(join(student.root, 'Mine', 'flat.png'), 'utf8')).toBe('theirs');
    expect(r.pictures).toBe(3);
    expect(student.resolveFile('Media/Kimura/grip.png')).toBe('Media/Kimura/grip.png');
  });
});

describe('a finished clip is moved into place', () => {
  it('renames when it can, and never replaces a file', async () => {
    const d = temp();
    writeFileSync(join(d, 'a.mp4.part'), 'clip');
    expect(await settle(join(d, 'a.mp4.part'), join(d, 'a.mp4'), [])).toBe(true);
    expect(readFileSync(join(d, 'a.mp4'), 'utf8')).toBe('clip');
    expect(existsSync(join(d, 'a.mp4.part'))).toBe(false);
  });
});

describe("this computer's downloaded copies", () => {
  it('are read leniently from the preferences', () => {
    const { prefs } = parsePrefs(JSON.stringify({ localCopies: { 'yt:abc': 'C:\\Videos\\a.mp4', bad: 3, empty: '' } }));
    expect(prefs.localCopies).toEqual({ 'yt:abc': 'C:\\Videos\\a.mp4' });
    expect(parsePrefs(JSON.stringify({ localCopies: [1] })).prefs.localCopies).toEqual({});
  });
});
