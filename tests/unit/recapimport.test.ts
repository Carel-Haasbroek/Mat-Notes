import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { convertRecap, importRecap, listRecaps, mermaidToDoc } from '../../src/main/recapImport';
import { Systems } from '../../src/main/systems';
import { parseCanvas } from '../../src/shared/canvas';
import { contentsOf } from '../../src/shared/mapGroups';

const temps: string[] = [];
function temp(): string {
  const d = mkdtempSync(join(tmpdir(), 'mat-notes-recap-'));
  temps.push(d);
  return d;
}
afterEach(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});

/* shaped like a real Recap Tool recap: two graphs, a nested group, a question, steps, a picture */
const RECAP = {
  id: 'fa3b6f6f',
  title: 'Front headlock system',
  modified: '2026-10-25T10:00:00',
  doc: {
    frames: [
      { id: 'g1', title: 'Defending', x: 0, y: 0, direction: 'TB', parent: '', collapsed: false, color: '#05d9e8' },
      { id: 'g2', title: 'Attack', x: 900, y: 0, direction: 'TB', parent: '', collapsed: false, color: '#ff2a6d' },
      { id: 'g3', title: 'Chokes', x: 900, y: 300, direction: 'TB', parent: 'g2', collapsed: false, color: '' }
    ],
    nodes: [
      { id: 'n1', frame: 'g1', label: 'Turtle', shape: 'rect', x: 200, y: 100, color: '', media: { file: 'media/turtle-abc123.png', kind: 'image' } },
      { id: 'd1', frame: 'g1', label: 'Does my opponent have their hands on me?', shape: 'diamond', x: 200, y: 300, color: '', media: {} },
      { id: 'n2', frame: 'g2', label: 'Snap down', shape: 'stadium', x: 1000, y: 100, color: '#39ff88', media: {} },
      { id: 'n3', frame: 'g3', label: 'Guillotine', shape: 'rect', x: 1000, y: 400, color: '', media: {} },
      { id: 'n4', frame: 'g3', label: 'Darce: arm-in', shape: 'hexagon', x: 1250, y: 400, color: '', media: {} }
    ],
    edges: [
      { id: 'e1', src: 'n1', dst: 'd1', label: '', style: 'solid', arrow: 'end', color: '' },
      { id: 'e2', src: 'n2', dst: 'n3', label: 'they posture', style: 'dotted', arrow: 'both', color: '#ff9e3d' },
      { id: 'e3', src: 'n2', dst: 'n4', label: '', style: 'thick', arrow: 'none', color: '' },
      { id: 'e4', src: 'n2', dst: 'gone', label: '', style: 'solid', arrow: 'end', color: '' }
    ]
  },
  steps: [
    { t: 0, node: 'n1' },
    { t: 2.5, node: 'd1' },
    { t: 5, node: 'n2' }
  ],
  audio_duration: 9
};

function recapTool(): string {
  const root = temp();
  const folder = join(root, 'recaps', 'front-headlock-system-fa3b6f6f');
  mkdirSync(join(folder, 'media'), { recursive: true });
  writeFileSync(join(folder, 'recap.json'), JSON.stringify(RECAP));
  writeFileSync(join(folder, 'media', 'turtle-abc123.png'), 'PNGDATA');
  mkdirSync(join(root, 'recaps', 'old-mermaid'), { recursive: true });
  writeFileSync(join(root, 'recaps', 'old-mermaid', 'recap.json'), JSON.stringify({ id: 'old1', title: 'Old one', mermaid: 'graph TD; A[Arm drag]-->B[Back take]' }));
  return root;
}

const fingerprint = (dir: string) => {
  const out: Record<string, string> = {};
  const walk = (d: string, r: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p, r + n + '/');
      else out[r + n] = createHash('sha1').update(readFileSync(p)).digest('hex');
    }
  };
  walk(dir, '');
  return out;
};

describe('import from the Recap Tool', () => {
  it('reads the first versions’ Mermaid flowcharts', () => {
    const doc = mermaidToDoc(`flowchart TD
    start([Standing]) --> pull{Guard pull or takedown?}
    pull -- pull --> closed[Closed guard]
    pull -->|shoot| td[Double leg]
    closed --> sweep[Scissor sweep] --> mount[Mount]
    closed -.-> sub((Armbar))
    td ==> pass
    subgraph top [Top game]
      pass[Pass to side control]
    end
    %% a comment`);
    const byId = Object.fromEntries(doc.nodes!.map((n) => [n.id, n]));
    expect(byId.start).toMatchObject({ label: 'Standing', shape: 'stadium' });
    expect(byId.pull).toMatchObject({ label: 'Guard pull or takedown?', shape: 'diamond' });
    expect(byId.sub).toMatchObject({ label: 'Armbar', shape: 'circle' });
    expect(byId.pass).toMatchObject({ label: 'Pass to side control', frame: 'sg1' });
    expect(doc.frames!.find((f) => f.id === 'sg1')).toMatchObject({ title: 'Top game', parent: 'g1' });
    const e = (a: string, b: string) => doc.edges!.find((x) => x.src === a && x.dst === b);
    expect(e('pull', 'closed')).toMatchObject({ label: 'pull' });
    expect(e('pull', 'td')).toMatchObject({ label: 'shoot' });
    expect(e('sweep', 'mount')).toBeTruthy();
    expect(e('closed', 'sub')).toMatchObject({ style: 'dotted' });
    expect(e('td', 'pass')).toMatchObject({ style: 'thick' });
    expect(doc.edges).toHaveLength(7);
  });

  it('converts boxes, questions, graphs, groups, connectors and steps', () => {
    const c = convertRecap(RECAP, 'x');
    expect(c.title).toBe('Front headlock system');
    const byId = Object.fromEntries(c.canvas.nodes.map((n) => [n.id, n]));
    /* boxes become pages, a question becomes a note */
    expect([...c.pages.entries()]).toEqual([
      ['n1', 'Turtle'],
      ['n2', 'Snap down'],
      ['n3', 'Guillotine'],
      ['n4', 'Darce arm-in']
    ]);
    expect(byId.d1).toMatchObject({ type: 'text', text: 'Does my opponent have their hands on me?', shape: 'diamond' });
    expect(byId.n2).toMatchObject({ type: 'file', shape: 'stadium', color: '#39ff88' });
    /* centred where the Recap Tool drew them */
    expect(byId.n1!.x + byId.n1!.width / 2).toBeCloseTo(200, 0);
    /* graphs and the nested group become groups round what they held, outermost first */
    const groups = c.canvas.nodes.filter((n) => n.type === 'group');
    expect(groups.map((g) => g.label)).toEqual(['Defending', 'Attack', 'Chokes']);
    expect(contentsOf(c.canvas, 'group-g1').sort()).toEqual(['d1', 'n1']);
    expect(contentsOf(c.canvas, 'group-g2').sort()).toEqual(['group-g3', 'n2', 'n3', 'n4']);
    expect(contentsOf(c.canvas, 'group-g3').sort()).toEqual(['n3', 'n4']);
    /* connectors keep label, style, arrows, colour; one to a missing box is left out */
    expect(c.canvas.edges.map((e) => e.id)).toEqual(['e1', 'e2', 'e3']);
    expect(c.canvas.edges[1]).toMatchObject({ label: 'they posture', style: 'dotted', fromEnd: 'arrow', color: '#ff9e3d' });
    expect(c.canvas.edges[2]).toMatchObject({ style: 'thick', toEnd: 'none' });
    expect(c.canvas.matnotes).toMatchObject({ importedFrom: 'BJJ Recap Tool', steps: ['n1', 'd1', 'n2'] });
  });

  it('imports into a vault without touching the Recap Tool or replacing anything', () => {
    const tool = recapTool();
    const before = fingerprint(tool);
    const list = listRecaps(tool);
    expect(list.map((r) => r.title).sort()).toEqual(['Front headlock system', 'Old one']);
    expect(list.find((r) => r.title === 'Old one')).toMatchObject({ nodes: 2, connectors: 1 });

    const vault = temp();
    const sys = new Systems(vault);
    /* a page and a map of the same names are already there */
    sys.ensurePage('Guillotine');
    writeFileSync(join(vault, 'Systems', 'Pages', 'Guillotine.md'), 'My guillotine notes');
    sys.createMap('Front headlock system');

    const folder = list.find((r) => r.title === 'Front headlock system')!.folder;
    const r = importRecap(folder, sys);
    expect(r).toMatchObject({ outcome: 'made', map: 'Maps/Front headlock system (from Recap Tool).canvas', pagesMade: 3, pagesUsed: 1, pictures: 1 });
    expect(readFileSync(join(vault, 'Systems', 'Pages', 'Guillotine.md'), 'utf8')).toBe('My guillotine notes');
    expect(readFileSync(join(vault, 'Systems', 'Pages', 'Turtle.md'), 'utf8')).toBe('![[turtle-abc123.png]]\n');
    expect(readFileSync(join(vault, 'Systems', 'Attachments', 'turtle-abc123.png'), 'utf8')).toBe('PNGDATA');
    expect(parseCanvas(readFileSync(join(vault, 'Systems', 'Maps', 'Front headlock system.canvas'), 'utf8')).canvas.nodes).toEqual([]);
    const map = sys.readMap(r.map!).canvas;
    expect(map.nodes.find((n) => n.id === 'n3')!.file).toBe('Pages/Guillotine.md');

    /* a second import of the same recap leaves everything as it is */
    const again = importRecap(folder, sys);
    expect(again).toMatchObject({ outcome: 'already', map: r.map });
    expect(sys.list().maps).toHaveLength(2);
    /* the Recap Tool's folder is byte for byte as it was */
    expect(fingerprint(tool)).toEqual(before);
  });
});
