import { describe, expect, it } from 'vitest';
import type { Canvas, CanvasNode } from '../../src/shared/canvas';
import { addPage, connect, duplicate, facingSides, moveNodes, removeItems, updateEdge } from '../../src/shared/mapEdits';
import { containerOf, contentsOf, followGroup, groupAround, tidy } from '../../src/shared/mapGroups';
import { editSteps, pathThrough, stepsOf, withSteps } from '../../src/shared/steps';

const box = (id: string, x: number, y: number, extra: Partial<CanvasNode> = {}): CanvasNode => ({ id, type: 'file', file: 'Pages/' + id + '.md', x, y, width: 200, height: 60, ...extra });
const overlap = (a: CanvasNode, b: CanvasNode) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe('map edits', () => {
  it('adds, connects, moves and removes, keeping keys it does not know', () => {
    let c: Canvas = { nodes: [box('a', 0, 0, { shape: 'diamond', plugin: { x: 1 } })], edges: [], matnotes: { tidy: 'LR' } };
    const added = addPage(c, 'Pages/Kimura.md', 500, 30);
    c = added.canvas;
    expect(c.nodes[1]).toMatchObject({ type: 'file', file: 'Pages/Kimura.md', width: 220, height: 64 });
    const e = connect(c, 'a', added.id);
    expect(e.id).not.toBeNull();
    c = e.canvas;
    expect(c.edges[0]).toMatchObject({ fromSide: 'right', toSide: 'left' });
    /* the same connector again is not added; a box can't connect to itself */
    expect(connect(c, 'a', added.id).id).toBeNull();
    expect(connect(c, 'a', 'a').id).toBeNull();
    c = updateEdge(c, e.id!, { label: 'then', color: '4' });
    c = moveNodes(c, { a: { x: 10.4, y: 19.6 } });
    expect(c.nodes[0]).toMatchObject({ x: 10, y: 20, shape: 'diamond', plugin: { x: 1 } });
    expect(c.matnotes).toEqual({ tidy: 'LR' });
    c = removeItems(c, ['a'], []);
    expect(c.nodes.map((n) => n.id)).toEqual([added.id]);
    expect(c.edges).toEqual([]);
  });

  it('picks facing sides by where the boxes are', () => {
    expect(facingSides(box('a', 0, 0), box('b', 0, 300))).toEqual({ from: 'bottom', to: 'top' });
    expect(facingSides(box('a', 0, 0), box('b', -400, 10))).toEqual({ from: 'left', to: 'right' });
  });

  it('duplicates boxes with the connectors among them, under new ids', () => {
    let c: Canvas = { nodes: [box('a', 0, 0), box('b', 400, 0), box('c', 800, 0)], edges: [] };
    c = connect(c, 'a', 'b').canvas;
    c = connect(c, 'b', 'c').canvas;
    const d = duplicate(c, ['a', 'b']);
    expect(d.canvas.nodes).toHaveLength(5);
    expect(d.canvas.edges).toHaveLength(3);
    const copyEdge = d.canvas.edges[2]!;
    expect(d.ids).toContain(copyEdge.fromNode);
    expect(d.ids).toContain(copyEdge.toNode);
  });
});

describe('groups and Tidy', () => {
  it('a group holds what lies inside it, and its contents follow it', () => {
    let c: Canvas = { nodes: [box('a', 0, 0), box('b', 0, 200), box('far', 2000, 0)], edges: [] };
    const g = groupAround(c, ['a', 'b'], 'Top side');
    c = g.canvas;
    expect(c.nodes[0]).toMatchObject({ type: 'group', label: 'Top side' });
    expect(contentsOf(c, g.id!).sort()).toEqual(['a', 'b']);
    expect(containerOf(c, c.nodes.find((n) => n.id === 'far')!)).toBeNull();
    expect(followGroup(c, g.id!, 50, -10)).toEqual({ a: { x: 50, y: -10 }, b: { x: 50, y: 190 } });
  });

  it('Tidy lays out in connector order, inside groups first, with nothing overlapping', () => {
    let c: Canvas = { nodes: [box('a', 900, 900), box('b', 0, 0), box('c', 300, 40), box('x', 50, 400), box('y', 80, 420)], edges: [] };
    c = groupAround(c, ['x', 'y'], 'Escapes').canvas;
    c = connect(c, 'a', 'b').canvas;
    c = connect(c, 'b', 'c').canvas;
    c = connect(c, 'x', 'y').canvas;
    c = connect(c, 'c', 'x').canvas;
    const t = tidy(c, 'TB');
    const at = (id: string) => t.nodes.find((n) => n.id === id)!;
    /* top to bottom along the connectors */
    expect(at('a').y).toBeLessThan(at('b').y);
    expect(at('b').y).toBeLessThan(at('c').y);
    expect(at('x').y).toBeLessThan(at('y').y);
    /* the group still holds x and y, and sits after c */
    const group = t.nodes.find((n) => n.type === 'group')!;
    expect(contentsOf(t, group.id).sort()).toEqual(['x', 'y']);
    expect(group.y).toBeGreaterThan(at('c').y);
    const loose = ['a', 'b', 'c'].map(at);
    for (const n of loose) expect(overlap(n, group)).toBe(false);
    for (let i = 0; i < loose.length; i++) for (let j = i + 1; j < loose.length; j++) expect(overlap(loose[i]!, loose[j]!)).toBe(false);
    /* left to right */
    const lr = tidy(c, 'LR');
    expect(lr.nodes.find((n) => n.id === 'a')!.x).toBeLessThan(lr.nodes.find((n) => n.id === 'b')!.x);
  });

  it('Tidy on a selection moves only those boxes', () => {
    let c: Canvas = { nodes: [box('a', 0, 0), box('b', 0, 0), box('c', 700, 700)], edges: [] };
    c = connect(c, 'a', 'b').canvas;
    const t = tidy(c, 'LR', ['a', 'b']);
    expect(t.nodes.find((n) => n.id === 'c')).toMatchObject({ x: 700, y: 700 });
    expect(overlap(t.nodes[0]!, t.nodes[1]!)).toBe(false);
  });
});

describe('steps and paths', () => {
  const c: Canvas = {
    nodes: ['a', 'b', 'c', 'd', 'x'].map((id, i) => ({ id, type: 'text', text: id, x: i * 300, y: 0, width: 200, height: 60 })),
    edges: [
      { id: 'ab', fromNode: 'a', toNode: 'b' },
      { id: 'bc', fromNode: 'b', toNode: 'c' },
      { id: 'dc', fromNode: 'd', toNode: 'c', toEnd: 'none' },
      { id: 'xa', fromNode: 'x', toNode: 'a', fromEnd: 'arrow', toEnd: 'none' }
    ]
  };
  it('keeps a step order, skipping boxes that are gone', () => {
    const s = withSteps(c, ['b', 'gone', 'a']);
    expect(stepsOf(s)).toEqual(['b', 'a']);
    expect(editSteps(['a', 'b', 'c'], 'c', 'earlier')).toEqual(['a', 'c', 'b']);
    expect(editSteps(['a', 'b'], 'a', 'earlier')).toEqual(['a', 'b']);
    expect(editSteps(['a'], 'b', 'add')).toEqual(['a', 'b']);
    expect(editSteps(['a', 'b'], 'a', 'remove')).toEqual(['b']);
    expect(withSteps(withSteps(c, ['a']), []).matnotes).toBeUndefined();
  });
  it('lights the path through a box: what leads to it and where it leads', () => {
    const p = pathThrough(c, 'b');
    expect([...p.nodes].sort()).toEqual(['a', 'b', 'c', 'd']);
    expect([...p.edges].sort()).toEqual(['ab', 'bc', 'dc']);
    /* x→a only points back at x: from a, x is downstream */
    expect([...pathThrough(c, 'a').nodes].sort()).toEqual(['a', 'b', 'c', 'd', 'x']);
  });
});
