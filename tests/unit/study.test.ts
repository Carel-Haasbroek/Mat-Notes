import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { copyMapTo } from '../../src/main/studyCopy';
import { buildPhoneExport } from '../../src/main/phoneExport';
import { Systems } from '../../src/main/systems';

const temps: string[] = [];
function temp(): string {
  const d = mkdtempSync(join(tmpdir(), 'mat-notes-study-'));
  temps.push(d);
  return d;
}
afterEach(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});

function teamVault(): Systems {
  const sys = new Systems(temp());
  const k = sys.ensurePage('Kimura') as { path: string };
  const g = sys.ensurePage('Closed guard') as { path: string };
  writeFileSync(sys.full(k.path), '# Grips\n\nFigure four. ![[grip.png]] See [[Closed guard]] and [[Nowhere]].\n\n![](https://youtu.be/dQw4w9WgXcQ?t=30)\n\n<script>alert(1)</script>');
  writeFileSync(sys.full(g.path), 'Break posture.');
  mkdirSync(join(sys.root, 'Attachments'), { recursive: true });
  writeFileSync(join(sys.root, 'Attachments', 'grip.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
  const m = sys.createMap('Guard system') as { path: string };
  sys.writeMap(
    m.path,
    JSON.stringify({
      nodes: [
        { id: 'grp', type: 'group', label: 'Attacks <b>', x: -20, y: -40, width: 600, height: 200 },
        { id: 'a', type: 'file', file: g.path, x: 0, y: 0, width: 200, height: 60 },
        { id: 'b', type: 'file', file: k.path, x: 300, y: 0, width: 200, height: 60, shape: 'diamond', color: '4' },
        { id: 'c', type: 'text', text: 'Is the arm <b>bent</b>?', x: 300, y: 120, width: 200, height: 60 }
      ],
      edges: [{ id: 'e', fromNode: 'a', toNode: 'b', label: 'they post' }],
      matnotes: { steps: ['a', 'c', 'b'] }
    }),
    sys.readMap(m.path).version
  );
  return sys;
}

describe('study', () => {
  it('a student copy adds to their vault, remembers its original, and keeps their own pages', () => {
    const team = teamVault();
    const mine = new Systems(temp());
    const own = mine.ensurePage('Closed guard') as { path: string };
    writeFileSync(mine.full(own.path), 'My own notes.');
    const before = team.allFiles().map((f) => f + ':' + readFileSync(team.full(f)).toString('base64'));

    const r = copyMapTo(team, 'Maps/Guard system.canvas', mine, { vault: 'team-id', vaultName: 'Team' });
    expect(r).toEqual({ path: 'Maps/Guard system.canvas', pagesCopied: 1, pagesKept: 1, pictures: 1 });
    expect(readFileSync(mine.full(own.path), 'utf8')).toBe('My own notes.');
    expect(readFileSync(mine.full('Pages/Kimura.md'), 'utf8')).toContain('Figure four.');
    expect(readFileSync(join(mine.root, 'Attachments', 'grip.png')).length).toBeGreaterThan(10);
    const copy = mine.readMap(r.path).canvas;
    expect(copy.matnotes).toMatchObject({ steps: ['a', 'c', 'b'], copyOf: { vault: 'team-id', vaultName: 'Team', path: 'Maps/Guard system.canvas', version: team.readMap('Maps/Guard system.canvas').version } });
    /* a second copy gets its own name; the first is left alone */
    expect(copyMapTo(team, 'Maps/Guard system.canvas', mine, { vault: 'team-id', vaultName: 'Team' }).path).toBe('Maps/Guard system (my copy).canvas');
    /* the team vault is only read */
    expect(team.allFiles().map((f) => f + ':' + readFileSync(team.full(f)).toString('base64'))).toEqual(before);
  });

  it('the phone export holds the map, its pages and steps, escaped, with no scripts', () => {
    const team = teamVault();
    const r = buildPhoneExport(team, 'Maps/Guard system.canvas');
    expect(r.pages).toBe(2);
    expect(r.pictures).toBe(1);
    const h = r.html;
    expect(h).toContain('<title>Guard system</title>');
    /* boxes link to their pages; the page links back and to the next step */
    expect(h).toMatch(/<a href="#p\d">/);
    expect(h).toContain('id="p1"');
    expect(h).toContain('Next step →');
    expect(h).toContain('<h2>Step through</h2>');
    /* a link to a page in the file goes there; one to a page not in it is plain text */
    expect(h).toMatch(/<a href="#p\d">Closed guard<\/a>/);
    expect(h).toContain('<span class="nolink">Nowhere</span>');
    expect(h).toContain('src="data:image/png;base64,');
    expect(h).toContain('href="https://www.youtube.com/watch?v=dQw4w9WgXcQ&amp;t=30"');
    /* nothing from the vault becomes markup */
    expect(h).not.toContain('<script');
    expect(h).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(h).toContain('Attacks &lt;b&gt;');
    expect(h).toContain('Is the arm &lt;b&gt;bent&lt;/b&gt;?');
    expect(h).toContain("default-src 'none'");
  });
});
