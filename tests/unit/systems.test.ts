import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { newCanvasId, pagesOnMap, parseCanvas, serializeCanvas, withoutTrailingCommas } from '../../src/shared/canvas';
import { cleanTitle, linksIn, resolvePage, titleOf, titleProblem } from '../../src/shared/pages';
import { Systems } from '../../src/main/systems';

const temps: string[] = [];
function temp(): string {
  const d = mkdtempSync(join(tmpdir(), 'mat-notes-systems-'));
  temps.push(d);
  return d;
}
afterEach(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});

/* a canvas as Obsidian writes one, with keys from a plugin and from a later version */
const OBSIDIAN = JSON.stringify(
  {
    nodes: [
      { id: 'a1b2c3d4e5f60718', type: 'file', file: 'Pages/Kimura.md', x: -120.4, y: 40, width: 250, height: 60, color: '4', shape: 'diamond' },
      { id: '0f0f0f0f0f0f0f0f', type: 'group', label: 'Top side', x: -200, y: -40, width: 600, height: 300 },
      { id: '1111111111111111', type: 'text', text: 'Grip first', x: 300, y: 40, width: 200, height: 60, styleAttributes: { border: 'dashed' } }
    ],
    edges: [{ id: 'eeeeeeeeeeeeeeee', fromNode: 'a1b2c3d4e5f60718', fromSide: 'right', toNode: '1111111111111111', toSide: 'left', label: 'then', step: 2 }],
    metadata: { version: '1.0-1.0' }
  },
  null,
  '\t'
);

describe('canvas files', () => {
  it('reads a canvas and writes it back with every key it did not know', () => {
    const { canvas, problems } = parseCanvas(OBSIDIAN);
    expect(problems).toEqual([]);
    expect(canvas.nodes).toHaveLength(3);
    const back = JSON.parse(serializeCanvas(canvas));
    expect(back.metadata).toEqual({ version: '1.0-1.0' });
    expect(back.nodes[0]).toMatchObject({ shape: 'diamond', color: '4', x: -120 });
    expect(back.nodes[2].styleAttributes).toEqual({ border: 'dashed' });
    expect(back.edges[0]).toMatchObject({ step: 2, label: 'then', fromSide: 'right' });
    /* written as Obsidian writes: tab-indented */
    expect(serializeCanvas(canvas)).toContain('\n\t"nodes"');
  });

  it('reads a map exactly as Obsidian saved it, trailing comma and all, keeping our extra keys', () => {
    /* saved by Obsidian (December 2026) after moving one box in a map that had extra keys */
    const text = readFileSync(join(__dirname, '../fixtures/obsidian-saved.canvas'), 'utf8');
    expect(() => JSON.parse(text)).toThrow();
    const { canvas, problems } = parseCanvas(text);
    expect(problems).toEqual([]);
    const byId = Object.fromEntries(canvas.nodes.map((n) => [n.id, n]));
    expect(byId.aaaaaaaaaaaaaaaa).toMatchObject({ shape: 'diamond', matnotes: { step: 1, note: 'kept?' }, color: '5' });
    expect(byId.bbbbbbbbbbbbbbbb).toMatchObject({ shape: 'stadium', y: 100 });
    expect(byId.cccccccccccccccc).toMatchObject({ matnotesGroup: { direction: 'LR' } });
    expect(canvas.edges[0]).toMatchObject({ style: 'dotted', step: 2 });
    expect(canvas.matnotes).toEqual({ version: 1, steps: ['aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb'] });
    /* only commas outside strings go */
    expect(withoutTrailingCommas('{"a":"x,}", "b":[1,2,],}')).toBe('{"a":"x,}", "b":[1,2]}');

    /* and Mat Notes can save over it */
    const vault = temp();
    mkdirSync(join(vault, 'Systems', 'Maps'), { recursive: true });
    copyFileSync(join(__dirname, '../fixtures/obsidian-saved.canvas'), join(vault, 'Systems', 'Maps', 'm.canvas'));
    const sys = new Systems(vault);
    const read = sys.readMap('Maps/m.canvas');
    expect(sys.writeMap('Maps/m.canvas', serializeCanvas(read.canvas), read.version).ok).toBe(true);
    expect(JSON.parse(readFileSync(join(vault, 'Systems', 'Maps', 'm.canvas'), 'utf8')).matnotes.version).toBe(1);
  });

  it('an empty file is an empty map, broken JSON is an error, bad parts are named', () => {
    expect(parseCanvas('').canvas).toEqual({ nodes: [], edges: [] });
    expect(() => parseCanvas('{"nodes": [')).toThrow();
    expect(() => parseCanvas('[1,2]')).toThrow();
    const { canvas, problems } = parseCanvas(
      JSON.stringify({
        nodes: [
          { id: 'a', type: 'text', text: 'x', x: 0, y: 0, width: 10, height: 10 },
          { id: 'a', type: 'text', x: 0, y: 0 },
          { id: 'b', type: 'file', x: 0, y: 0 },
          { id: 'c', type: 'blob' }
        ],
        edges: [
          { id: 'e', fromNode: 'a', toNode: 'zz' },
          { id: 'f', fromNode: 'a', toNode: 'a', toEnd: 'sideways' }
        ]
      })
    );
    expect(canvas.nodes.map((n) => n.id)).toEqual(['a']);
    expect(canvas.edges.map((e) => e.id)).toEqual(['f']);
    expect(canvas.edges[0]!.toEnd).toBeUndefined();
    expect(problems).toHaveLength(4);
  });

  it('new ids look like Obsidian’s and never repeat; pages on a map are listed once', () => {
    const { canvas } = parseCanvas(OBSIDIAN);
    const id = newCanvasId(canvas);
    expect(id).toMatch(/^[0-9a-f]{16}$/);
    let i = 0;
    const seq = [...'a1b2c3d4e5f60718'].map((c) => parseInt(c, 16) / 16);
    /* a random source that first repeats a used id, then gives a fresh one */
    const fresh = newCanvasId(canvas, () => (i < 16 ? seq[i++]! : 0.5));
    expect(fresh).toBe('8888888888888888');
    canvas.nodes.push({ id: 'x', type: 'file', file: 'Pages/Kimura.md', x: 0, y: 0, width: 1, height: 1 });
    expect(pagesOnMap(canvas)).toEqual(['Pages/Kimura.md']);
  });
});

describe('page names and links', () => {
  it('cleans titles the way files and links can hold them', () => {
    expect(cleanTitle('  Kimura: from  side/control? ')).toBe('Kimura from side control');
    expect(cleanTitle('[[Arm bar]]')).toBe('Arm bar');
    expect(cleanTitle('...hidden.')).toBe('hidden');
    expect(titleProblem('Kimura')).toBeNull();
    expect(titleProblem('   ')).toMatch(/name/);
    expect(titleProblem('Kimura?')).toMatch(/can’t hold/);
    expect(titleProblem('con')).toMatch(/Windows/);
    expect(titleOf('Maps/Side control.canvas')).toBe('Side control');
  });

  it('finds links as Obsidian writes them, and resolves them as Obsidian does', () => {
    const md = 'See [[Kimura]], [[Arm bar|the arm bar]], ![[Grips#Wrist]] and `[[not a link]]`.\n```\n[[nor this]]\n```\n[[Kimura]]';
    expect(linksIn(md)).toEqual(['Kimura', 'Arm bar', 'Grips']);
    const pages = ['Pages/Kimura.md', 'Old/Pages/Kimura.md', 'Pages/Arm bar.md'];
    expect(resolvePage('kimura', pages)).toBe('Pages/Kimura.md');
    expect(resolvePage('Old/Pages/Kimura', pages)).toBe('Old/Pages/Kimura.md');
    expect(resolvePage('Omoplata', pages)).toBeNull();
  });
});

describe('the Systems folder', () => {
  it('makes maps and pages without ever replacing one, and lists them', () => {
    const vault = temp();
    const sys = new Systems(vault);
    expect(sys.list()).toMatchObject({ exists: false, maps: [], pages: [] });
    expect(sys.createMap('Side control')).toEqual({ ok: true, path: 'Maps/Side control.canvas' });
    expect(sys.createMap('side CONTROL')).toMatchObject({ ok: false });
    expect(sys.createMap('a/b')).toMatchObject({ ok: false });

    expect(sys.ensurePage('Kimura')).toEqual({ ok: true, path: 'Pages/Kimura.md', created: true });
    writeFileSync(join(vault, 'Systems', 'Pages', 'Kimura.md'), 'My notes on the kimura');
    /* asked again, it is the same page, and what was written in it stays */
    expect(sys.ensurePage('kimura')).toEqual({ ok: true, path: 'Pages/Kimura.md', created: false });
    expect(readFileSync(join(vault, 'Systems', 'Pages', 'Kimura.md'), 'utf8')).toBe('My notes on the kimura');

    /* a page made in Obsidian, in a folder of its own, is found by its name */
    mkdirSync(join(vault, 'Systems', 'Guard'), { recursive: true });
    writeFileSync(join(vault, 'Systems', 'Guard', 'Omoplata.md'), '');
    expect(sys.ensurePage('Omoplata')).toMatchObject({ path: 'Guard/Omoplata.md', created: false });

    /* Obsidian's settings folders and half-written files are never listed */
    mkdirSync(join(vault, 'Systems', '.obsidian-joe'), { recursive: true });
    writeFileSync(join(vault, 'Systems', '.obsidian-joe', 'workspace.md'), '');
    writeFileSync(join(vault, 'Systems', 'Maps', 'x.canvas.123.part'), '');
    const list = sys.list();
    expect(list.exists).toBe(true);
    expect(list.writable).toBe(true);
    expect(list.maps.map((m) => m.path)).toEqual(['Maps/Side control.canvas']);
    expect(list.pages.map((p) => p.title)).toEqual(['Kimura', 'Omoplata']);
  });

  it('saves a map only over the version that was opened', () => {
    const vault = temp();
    const sys = new Systems(vault);
    const { path } = sys.createMap('Mount') as { path: string };
    const opened = sys.readMap(path);
    expect(opened.canvas).toEqual({ nodes: [], edges: [] });

    const one = { nodes: [{ id: 'n1', type: 'text', text: 'Mount', x: 0, y: 0, width: 200, height: 60 }], edges: [] };
    const saved = sys.writeMap(path, JSON.stringify(one), opened.version);
    expect(saved.ok).toBe(true);
    expect(sys.readMap(path).canvas.nodes).toHaveLength(1);

    /* a save from a copy opened before that one is refused, and the newer file stays */
    expect(sys.writeMap(path, JSON.stringify({ nodes: [], edges: [] }), opened.version)).toEqual({ ok: false, reason: 'changed' });
    expect(sys.readMap(path).canvas.nodes).toHaveLength(1);

    /* the same if it was changed outside, e.g. in Obsidian */
    const now = sys.readMap(path);
    writeFileSync(join(vault, 'Systems', path), OBSIDIAN);
    expect(sys.writeMap(path, JSON.stringify(one), now.version)).toEqual({ ok: false, reason: 'changed' });
    expect(sys.readMap(path).canvas.nodes).toHaveLength(3);

    /* text that isn't a canvas is never written over a map */
    expect(() => sys.writeMap(path, 'not json', sys.readMap(path).version)).toThrow();
    expect(sys.readMap(path).canvas.nodes).toHaveLength(3);
    rmSync(join(vault, 'Systems', path));
    expect(sys.writeMap(path, JSON.stringify(one), now.version)).toEqual({ ok: false, reason: 'gone' });
  });

  it('one editor at a time: a lock that others respect, that goes stale, and can be taken over', () => {
    const vault = temp();
    const sys = new Systems(vault);
    const { path } = sys.createMap('Mount') as { path: string };
    const t0 = Date.now() - 100_000;
    expect(sys.lock(path, 'Joe', 'joe-run', false, t0)).toEqual({ ok: true });
    /* the lock file is hidden from Obsidian and from the lists */
    expect(readFileSync(join(vault, 'Systems', 'Maps', '.Mount.canvas.lock'), 'utf8')).toContain('Joe');
    expect(sys.list().maps).toHaveLength(1);
    /* another coach is refused while it's fresh, and told who has it */
    const r = sys.lock(path, 'Sam', 'sam-run', false, t0 + 60_000);
    expect(r).toMatchObject({ ok: false, holder: { who: 'Joe', since: t0 } });
    /* Joe refreshing keeps it; Sam's save is refused while Joe holds it */
    expect(sys.lock(path, 'Joe', 'joe-run', false, t0 + 90_000)).toEqual({ ok: true });
    const v = sys.readMap(path).version;
    expect(sys.writeMap(path, '{"nodes":[],"edges":[]}', v, 'sam-run')).toEqual({ ok: false, reason: 'locked' });
    /* two minutes without a refresh and it's free */
    expect(sys.lock(path, 'Sam', 'sam-run', false, t0 + 90_000 + 2 * 60_000 + 1)).toEqual({ ok: true });
    /* Joe can't let go of Sam's lock; taking over needs force */
    expect(sys.unlock(path, 'joe-run')).toBe(false);
    expect(sys.lock(path, 'Joe', 'joe-run', true)).toEqual({ ok: true });
    expect(sys.unlock(path, 'joe-run')).toBe(true);
    expect(sys.lockHolder(path)).toBeNull();
  });

  it('pages: safe saves, files found by name, backlinks, attachments that never replace', () => {
    const vault = temp();
    const sys = new Systems(vault);
    const kimura = sys.ensurePage('Kimura') as { path: string };
    const guard = sys.ensurePage('Closed guard') as { path: string };
    mkdirSync(join(vault, 'Systems', 'Deep', 'Er'), { recursive: true });
    writeFileSync(join(vault, 'Systems', 'Deep', 'Er', 'grip.png'), 'x');
    writeFileSync(join(vault, 'Systems', 'grip.png'), 'top');
    /* saves need the version read; another change in between is refused */
    const r0 = sys.readPage(guard.path);
    const r1 = sys.writePage(guard.path, 'Sweep to [[Kimura]] or [[kimura|the kimura]]. ![[grip.png]]', r0.version, 'me');
    expect(r1.ok).toBe(true);
    expect(sys.writePage(guard.path, 'stale', r0.version, 'me')).toEqual({ ok: false, reason: 'changed' });
    /* another session's lock refuses a save */
    sys.lock(guard.path, 'Sam', 'sam');
    expect(sys.writePage(guard.path, 'x', sys.readPage(guard.path).version, 'me')).toEqual({ ok: false, reason: 'locked' });
    sys.unlock(guard.path, 'sam');
    /* names resolve as Obsidian does: nearest the top first; no extension means a page */
    expect(sys.resolveFile('grip.png')).toBe('grip.png');
    expect(sys.resolveFile('Deep/Er/grip.png')).toBe('Deep/Er/grip.png');
    expect(sys.resolveFile('kimura')).toBe(kimura.path);
    expect(sys.resolveFile('nothing.png')).toBeNull();
    /* backlinks: pages that link here, and maps it is on */
    const map = sys.createMap('Guard') as { path: string };
    const v = sys.readMap(map.path).version;
    sys.writeMap(map.path, JSON.stringify({ nodes: [{ id: 'a', type: 'file', file: kimura.path, x: 0, y: 0, width: 200, height: 60 }], edges: [] }), v);
    const back = sys.backlinks(kimura.path);
    expect(back.pages.map((p) => p.title)).toEqual(['Closed guard']);
    expect(back.maps.map((m) => m.title)).toEqual(['Guard']);
    expect(sys.backlinks(guard.path)).toEqual({ pages: [], maps: [] });
    /* attachments: copied under a name not used anywhere in the folder */
    const src = join(temp(), 'grip.png');
    writeFileSync(src, 'new picture');
    const name = sys.addAttachment(src);
    expect(name).toBe('grip 2.png');
    expect(readFileSync(join(vault, 'Systems', 'Attachments', name), 'utf8')).toBe('new picture');
    expect(readFileSync(join(vault, 'Systems', 'grip.png'), 'utf8')).toBe('top');
    expect(readFileSync(src, 'utf8')).toBe('new picture');
  });

  it('never reaches outside the Systems folder', () => {
    const sys = new Systems(temp());
    for (const bad of ['../secret.canvas', 'Maps/../../x.canvas', '.obsidian/app.canvas', '', 'Maps//x.canvas']) {
      expect(() => sys.full(bad)).toThrow();
    }
    expect(() => sys.readPage('Maps/x.canvas')).toThrow();
    expect(() => sys.readMap('Pages/x.md')).toThrow();
  });
});
