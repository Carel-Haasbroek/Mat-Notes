/*
 * Edits to a map, as pure functions from one canvas to the next. The map editor keeps
 * the canvas as the truth and only ever changes it through these, so undo is a list of
 * canvases and every key Obsidian or a plugin put on a node or edge is carried along.
 */
import { newCanvasId, type Canvas, type CanvasEdge, type CanvasNode, type Side } from '@shared/canvas';

export const PAGE_W = 220;
export const PAGE_H = 64;

const centre = (n: CanvasNode) => ({ x: n.x + n.width / 2, y: n.y + n.height / 2 });

/** The sides an edge should leave and enter by, when the file doesn't say: facing each other. */
export function facingSides(a: CanvasNode, b: CanvasNode): { from: Side; to: Side } {
  const ca = centre(a);
  const cb = centre(b);
  const dx = cb.x - ca.x;
  const dy = cb.y - ca.y;
  if (Math.abs(dx) * a.height > Math.abs(dy) * a.width) return dx >= 0 ? { from: 'right', to: 'left' } : { from: 'left', to: 'right' };
  return dy >= 0 ? { from: 'bottom', to: 'top' } : { from: 'top', to: 'bottom' };
}

export function addNode(c: Canvas, node: Omit<CanvasNode, 'id'>): { canvas: Canvas; id: string } {
  const id = newCanvasId(c);
  /* groups go first, so they sit behind what they hold, as in Obsidian */
  const n = { ...node, id } as CanvasNode;
  const nodes = n.type === 'group' ? [n, ...c.nodes] : [...c.nodes, n];
  return { canvas: { ...c, nodes }, id };
}

export function addPage(c: Canvas, file: string, x: number, y: number): { canvas: Canvas; id: string } {
  return addNode(c, { type: 'file', file, x: x - PAGE_W / 2, y: y - PAGE_H / 2, width: PAGE_W, height: PAGE_H });
}

export function addText(c: Canvas, text: string, x: number, y: number): { canvas: Canvas; id: string } {
  return addNode(c, { type: 'text', text, x: x - PAGE_W / 2, y: y - PAGE_H / 2, width: PAGE_W, height: PAGE_H });
}

/** Moves nodes to new top-left corners; nothing else about them changes. */
export function moveNodes(c: Canvas, to: Record<string, { x: number; y: number }>): Canvas {
  if (!Object.keys(to).length) return c;
  return { ...c, nodes: c.nodes.map((n) => (to[n.id] ? { ...n, x: Math.round(to[n.id]!.x), y: Math.round(to[n.id]!.y) } : n)) };
}

export function resizeNode(c: Canvas, id: string, box: { x: number; y: number; width: number; height: number }): Canvas {
  return { ...c, nodes: c.nodes.map((n) => (n.id === id ? { ...n, x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) } : n)) };
}

export function updateNode(c: Canvas, id: string, patch: Partial<CanvasNode>): Canvas {
  return { ...c, nodes: c.nodes.map((n) => (n.id === id ? dropUndefined({ ...n, ...patch }) : n)) };
}

export function updateEdge(c: Canvas, id: string, patch: Partial<CanvasEdge>): Canvas {
  return { ...c, edges: c.edges.map((e) => (e.id === id ? dropUndefined({ ...e, ...patch }) : e)) };
}

function dropUndefined<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
}

/** Connects two nodes; a second connector between the same two sides is not added. */
export function connect(c: Canvas, from: string, to: string, fromSide?: Side, toSide?: Side): { canvas: Canvas; id: string | null } {
  if (from === to) return { canvas: c, id: null };
  const a = c.nodes.find((n) => n.id === from);
  const b = c.nodes.find((n) => n.id === to);
  if (!a || !b) return { canvas: c, id: null };
  const sides = facingSides(a, b);
  const fs = fromSide ?? sides.from;
  const ts = toSide ?? sides.to;
  if (c.edges.some((e) => e.fromNode === from && e.toNode === to && (e.fromSide ?? fs) === fs && (e.toSide ?? ts) === ts)) return { canvas: c, id: null };
  const id = newCanvasId(c);
  return { canvas: { ...c, edges: [...c.edges, { id, fromNode: from, fromSide: fs, toNode: to, toSide: ts }] }, id };
}

/** Removes nodes and edges; a removed node takes its edges with it. The pages stay. */
export function removeItems(c: Canvas, nodeIds: string[], edgeIds: string[]): Canvas {
  const gone = new Set(nodeIds);
  const goneEdges = new Set(edgeIds);
  return {
    ...c,
    nodes: c.nodes.filter((n) => !gone.has(n.id)),
    edges: c.edges.filter((e) => !goneEdges.has(e.id) && !gone.has(e.fromNode) && !gone.has(e.toNode))
  };
}

/** A copy of some nodes (and the edges among them) with fresh ids, offset, for paste. */
export function duplicate(c: Canvas, nodeIds: string[], dx = 40, dy = 40): { canvas: Canvas; ids: string[] } {
  let canvas = c;
  const map = new Map<string, string>();
  for (const n of c.nodes.filter((n) => nodeIds.includes(n.id))) {
    const { id: _old, ...rest } = n;
    const r = addNode(canvas, { ...rest, x: n.x + dx, y: n.y + dy });
    canvas = r.canvas;
    map.set(n.id, r.id);
  }
  for (const e of c.edges.filter((e) => map.has(e.fromNode) && map.has(e.toNode))) {
    const id = newCanvasId(canvas);
    canvas = { ...canvas, edges: [...canvas.edges, { ...e, id, fromNode: map.get(e.fromNode)!, toNode: map.get(e.toNode)! }] };
  }
  return { canvas, ids: [...map.values()] };
}

/** Undo history: a list of canvases and where we are in it. */
export interface History {
  past: Canvas[];
  future: Canvas[];
}
export const LIMIT = 100;
export const pushHistory = (h: History, before: Canvas): History => ({ past: [...h.past, before].slice(-LIMIT), future: [] });
