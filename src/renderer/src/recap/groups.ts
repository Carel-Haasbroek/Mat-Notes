/*
 * Groups and Tidy. A JSON Canvas group holds nothing by reference: a node belongs to a
 * group when its box lies inside the group's box, as in Obsidian. So moving a group
 * moves what lies inside it, and a node dragged out of a group leaves it.
 *
 * Pure functions from canvas to canvas, like mapEdits.ts.
 */
import dagre from '@dagrejs/dagre';
import type { Canvas, CanvasNode } from '@shared/canvas';
import { addNode } from './mapEdits';

export const GROUP_PAD = 30;
/* room above a group's contents for its label, which Obsidian draws above the box */
export const GROUP_TOP = 20;

const inside = (n: CanvasNode, g: CanvasNode) =>
  n.id !== g.id && n.x >= g.x && n.y >= g.y && n.x + n.width <= g.x + g.width && n.y + n.height <= g.y + g.height;

const area = (n: CanvasNode) => n.width * n.height;

/** The smallest group a node lies inside, or null. */
export function containerOf(c: Canvas, n: CanvasNode): CanvasNode | null {
  let best: CanvasNode | null = null;
  for (const g of c.nodes) if (g.type === 'group' && inside(n, g) && area(g) > area(n) && (!best || area(g) < area(best))) best = g;
  return best;
}

/** Everything lying inside a group, nested groups and their contents included. */
export function contentsOf(c: Canvas, groupId: string): string[] {
  const g = c.nodes.find((n) => n.id === groupId);
  if (!g || g.type !== 'group') return [];
  return c.nodes.filter((n) => inside(n, g) && area(n) < area(g)).map((n) => n.id);
}

export function bounds(nodes: CanvasNode[]): { x: number; y: number; width: number; height: number } | null {
  if (!nodes.length) return null;
  const x = Math.min(...nodes.map((n) => n.x));
  const y = Math.min(...nodes.map((n) => n.y));
  const r = Math.max(...nodes.map((n) => n.x + n.width));
  const b = Math.max(...nodes.map((n) => n.y + n.height));
  return { x, y, width: r - x, height: b - y };
}

/** A group drawn round some nodes, with room for its label. */
export function groupAround(c: Canvas, ids: string[], label: string): { canvas: Canvas; id: string | null } {
  const box = bounds(c.nodes.filter((n) => ids.includes(n.id)));
  if (!box) return { canvas: c, id: null };
  return addNode(c, {
    type: 'group',
    label: label || undefined,
    x: box.x - GROUP_PAD,
    y: box.y - GROUP_PAD - GROUP_TOP,
    width: box.width + GROUP_PAD * 2,
    height: box.height + GROUP_PAD * 2 + GROUP_TOP
  });
}

export type Direction = 'TB' | 'LR';

/* lays out boxes and the links among them with dagre; returns top-left corners from (0,0) */
function arrange(items: { id: string; width: number; height: number }[], links: [string, string][], dir: Direction): Map<string, { x: number; y: number }> {
  const g = new dagre.graphlib.Graph({ multigraph: false });
  g.setGraph({ rankdir: dir, nodesep: 50, ranksep: 80, marginx: 0, marginy: 0 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const it of items) g.setNode(it.id, { width: it.width, height: it.height });
  for (const [a, b] of links) if (a !== b && g.hasNode(a) && g.hasNode(b)) g.setEdge(a, b);
  dagre.layout(g);
  const out = new Map<string, { x: number; y: number }>();
  let minX = Infinity;
  let minY = Infinity;
  for (const it of items) {
    const p = g.node(it.id) as { x: number; y: number };
    const x = p.x - it.width / 2;
    const y = p.y - it.height / 2;
    out.set(it.id, { x, y });
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
  }
  for (const [id, p] of out) out.set(id, { x: p.x - minX, y: p.y - minY });
  return out;
}

/*
 * Tidy, as in the old Recap Tool: each group's contents are arranged inside it and the
 * group shrinks or grows to fit; then the groups and the loose boxes are arranged
 * together, a group moving with everything in it. Connectors decide the order. The
 * layout starts where the old one's top-left was, so the map doesn't jump.
 *
 * With `only`, just those boxes are arranged, among themselves, where they were.
 */
export function tidy(c: Canvas, dir: Direction, only?: string[]): Canvas {
  let canvas = c;
  const links = c.edges.map((e) => [e.fromNode, e.toNode] as [string, string]);

  if (only && only.length > 1) {
    const sel = canvas.nodes.filter((n) => only.includes(n.id) && n.type !== 'group');
    const start = bounds(sel)!;
    const pos = arrange(sel, links, dir);
    return {
      ...canvas,
      nodes: canvas.nodes.map((n) => (pos.has(n.id) ? { ...n, x: Math.round(start.x + pos.get(n.id)!.x), y: Math.round(start.y + pos.get(n.id)!.y) } : n))
    };
  }

  /* who holds whom, decided once before anything moves */
  const parent = new Map<string, string | null>();
  for (const n of canvas.nodes) parent.set(n.id, containerOf(canvas, n)?.id ?? null);
  const children = (gid: string | null) => canvas.nodes.filter((n) => parent.get(n.id) === gid);
  /* a connector counts between the two items that hold its ends at this level */
  const itemAt = (id: string, level: string | null): string | null => {
    let cur: string | null = id;
    while (cur && parent.get(cur) !== level) cur = parent.get(cur) ?? null;
    return cur;
  };
  const shift = (ids: Set<string>, dx: number, dy: number) => {
    canvas = { ...canvas, nodes: canvas.nodes.map((n) => (ids.has(n.id) ? { ...n, x: Math.round(n.x + dx), y: Math.round(n.y + dy) } : n)) };
  };
  const descendants = (gid: string): Set<string> => {
    const out = new Set<string>();
    const walk = (p: string) => {
      for (const n of canvas.nodes) if (parent.get(n.id) === p) {
        out.add(n.id);
        walk(n.id);
      }
    };
    walk(gid);
    return out;
  };

  /* inside out: lay out a level's items, then size the group round them */
  const layoutLevel = (gid: string | null) => {
    const kids = children(gid);
    for (const k of kids) if (k.type === 'group') layoutLevel(k.id);
    const items = children(gid).map((k) => canvas.nodes.find((n) => n.id === k.id)!);
    if (!items.length) return;
    const lvlLinks = links.map(([a, b]) => [itemAt(a, gid), itemAt(b, gid)] as [string | null, string | null]).filter((l): l is [string, string] => !!l[0] && !!l[1]);
    const pos = arrange(items, lvlLinks, dir);
    const group = gid ? canvas.nodes.find((n) => n.id === gid)! : null;
    const start = group ? { x: group.x + GROUP_PAD, y: group.y + GROUP_PAD + GROUP_TOP } : bounds(items)!;
    for (const it of items) {
      const p = pos.get(it.id)!;
      const now = canvas.nodes.find((n) => n.id === it.id)!;
      const dx = start.x + p.x - now.x;
      const dy = start.y + p.y - now.y;
      const move = new Set([it.id, ...(it.type === 'group' ? descendants(it.id) : [])]);
      shift(move, dx, dy);
    }
    if (group) {
      const box = bounds(children(gid).map((k) => canvas.nodes.find((n) => n.id === k.id)!))!;
      canvas = {
        ...canvas,
        nodes: canvas.nodes.map((n) =>
          n.id === gid
            ? { ...n, x: box.x - GROUP_PAD, y: box.y - GROUP_PAD - GROUP_TOP, width: box.width + GROUP_PAD * 2, height: box.height + GROUP_PAD * 2 + GROUP_TOP }
            : n
        )
      };
    }
  };
  layoutLevel(null);
  return canvas;
}

/** Positions for a group's contents while it is dragged: moved by the same amount. */
export function followGroup(c: Canvas, groupId: string, dx: number, dy: number): Record<string, { x: number; y: number }> {
  const out: Record<string, { x: number; y: number }> = {};
  for (const id of contentsOf(c, groupId)) {
    const n = c.nodes.find((m) => m.id === id)!;
    out[id] = { x: n.x + dx, y: n.y + dy };
  }
  return out;
}
