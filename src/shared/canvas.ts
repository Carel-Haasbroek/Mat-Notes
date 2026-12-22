/*
 * Maps are JSON Canvas files (https://jsoncanvas.org, MIT), the format Obsidian Canvas
 * reads and writes. A map node that is a technique points at that page's .md file, so
 * Kimura on two maps is one page.
 *
 * Reading keeps every key it does not know, on the canvas, its nodes and its edges, and
 * writing puts them back. Something Obsidian, a plugin or a later Mat Notes added is
 * never dropped just because this version doesn't use it.
 *
 * Pure code: both the main process and the window use it.
 */

export type NodeType = 'text' | 'file' | 'link' | 'group';
export type Side = 'top' | 'right' | 'bottom' | 'left';
export type End = 'none' | 'arrow';

/** A preset colour "1"-"6" (red, orange, yellow, green, cyan, purple) or "#rrggbb". */
export type CanvasColor = string;

export interface CanvasNode {
  id: string;
  type: NodeType;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: CanvasColor;
  /** text nodes */
  text?: string;
  /** file nodes: the path inside the Systems folder, e.g. "Pages/Kimura.md" */
  file?: string;
  subpath?: string;
  /** link nodes */
  url?: string;
  /** group nodes */
  label?: string;
  background?: string;
  backgroundStyle?: 'cover' | 'ratio' | 'repeat';
  [extra: string]: unknown;
}

export interface CanvasEdge {
  id: string;
  fromNode: string;
  toNode: string;
  fromSide?: Side;
  toSide?: Side;
  /** defaults: no arrow at the start, an arrow at the end */
  fromEnd?: End;
  toEnd?: End;
  color?: CanvasColor;
  label?: string;
  [extra: string]: unknown;
}

export interface Canvas {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  [extra: string]: unknown;
}

const TYPES = new Set<NodeType>(['text', 'file', 'link', 'group']);
const SIDES = new Set<string>(['top', 'right', 'bottom', 'left']);
const ENDS = new Set<string>(['none', 'arrow']);

export const emptyCanvas = (): Canvas => ({ nodes: [], edges: [] });

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/*
 * Obsidian can save a canvas with a comma before a closing brace (seen in a real save,
 * after a node's "color"), which strict JSON refuses. Such commas are dropped, outside
 * strings only; anything else that isn't JSON still fails.
 */
export function withoutTrailingCommas(text: string): string {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      out += ch;
      if (ch === '\\') out += text[++i] ?? '';
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === ',') {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j]!)) j++;
      if (text[j] === '}' || text[j] === ']') continue;
    }
    out += ch;
  }
  return out;
}

function readJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (err) {
    const relaxed = withoutTrailingCommas(text);
    if (relaxed === text) throw err;
    return JSON.parse(relaxed);
  }
}

export interface ParseResult {
  canvas: Canvas;
  /** what was wrong and left out, in words; empty when the file was clean */
  problems: string[];
}

/**
 * Reads a .canvas file's text. An empty file is an empty map, as in Obsidian. Text
 * that isn't JSON throws, so a broken file is never mistaken for an empty map and saved
 * over. Nodes or edges that can't be drawn are left out and named in `problems`.
 */
export function parseCanvas(text: string): ParseResult {
  const problems: string[] = [];
  if (!text.trim()) return { canvas: emptyCanvas(), problems };
  const raw: unknown = readJson(text);
  if (!isObj(raw)) throw new Error('not a canvas: the file holds no JSON object');

  const { nodes: rawNodes, edges: rawEdges, ...rest } = raw;
  const nodes: CanvasNode[] = [];
  const ids = new Set<string>();
  for (const n of Array.isArray(rawNodes) ? rawNodes : []) {
    if (!isObj(n) || typeof n.id !== 'string' || !n.id || !TYPES.has(n.type as NodeType)) {
      problems.push('a node with no id or an unknown type was left out');
      continue;
    }
    if (ids.has(n.id)) {
      problems.push('a second node with id ' + n.id + ' was left out');
      continue;
    }
    if (n.type === 'file' && typeof n.file !== 'string') {
      problems.push('file node ' + n.id + ' names no file and was left out');
      continue;
    }
    ids.add(n.id);
    nodes.push({ ...n, id: n.id, type: n.type as NodeType, x: num(n.x, 0), y: num(n.y, 0), width: num(n.width, 250), height: num(n.height, 60) });
  }
  const edges: CanvasEdge[] = [];
  const edgeIds = new Set<string>();
  for (const e of Array.isArray(rawEdges) ? rawEdges : []) {
    if (!isObj(e) || typeof e.id !== 'string' || typeof e.fromNode !== 'string' || typeof e.toNode !== 'string') {
      problems.push('an edge with no id or ends was left out');
      continue;
    }
    if (!ids.has(e.fromNode) || !ids.has(e.toNode)) {
      problems.push('edge ' + e.id + ' points at a missing node and was left out');
      continue;
    }
    if (edgeIds.has(e.id)) {
      problems.push('a second edge with id ' + e.id + ' was left out');
      continue;
    }
    edgeIds.add(e.id);
    const edge: CanvasEdge = { ...e, id: e.id, fromNode: e.fromNode, toNode: e.toNode };
    for (const k of ['fromSide', 'toSide'] as const) if (edge[k] !== undefined && !SIDES.has(String(edge[k]))) delete edge[k];
    for (const k of ['fromEnd', 'toEnd'] as const) if (edge[k] !== undefined && !ENDS.has(String(edge[k]))) delete edge[k];
    edges.push(edge);
  }
  return { canvas: { ...rest, nodes, edges }, problems };
}

/*
 * Written the way Obsidian writes a canvas: tab-indented, nodes then edges, positions
 * and sizes as whole numbers. Keeping to its layout means a map saved by Mat Notes and
 * then by Obsidian shows only the real changes in a diff or on Drive.
 */
export function serializeCanvas(c: Canvas): string {
  const { nodes, edges, ...rest } = c;
  const round = (n: CanvasNode): CanvasNode => ({
    ...n,
    x: Math.round(n.x),
    y: Math.round(n.y),
    width: Math.max(1, Math.round(n.width)),
    height: Math.max(1, Math.round(n.height))
  });
  return JSON.stringify({ nodes: nodes.map(round), edges, ...rest }, null, '\t');
}

/** A new id in Obsidian's style: 16 hex characters, unused in this canvas. */
export function newCanvasId(c: Canvas, random: () => number = Math.random): string {
  const used = new Set<string>([...c.nodes.map((n) => n.id), ...c.edges.map((e) => e.id)]);
  for (;;) {
    let id = '';
    for (let i = 0; i < 16; i++) id += Math.floor(random() * 16).toString(16);
    if (!used.has(id)) return id;
  }
}

/** Every page path the map's file nodes point at, once each. */
export function pagesOnMap(c: Canvas): string[] {
  const out = new Set<string>();
  for (const n of c.nodes) if (n.type === 'file' && typeof n.file === 'string' && /\.md$/i.test(n.file)) out.add(n.file);
  return [...out];
}

/* Obsidian's six preset colours, as it draws them; a hex colour is used as it is */
const PRESETS: Record<string, string> = { '1': '#fb464c', '2': '#e9973f', '3': '#e0de71', '4': '#44cf6e', '5': '#53dfdd', '6': '#a882ff' };
export const PRESET_COLORS = Object.entries(PRESETS).map(([id, css]) => ({ id, css }));

/** A canvas colour as CSS, or undefined for none / one this can't read. */
export function colorValue(c: CanvasColor | undefined): string | undefined {
  if (!c) return undefined;
  if (PRESETS[c]) return PRESETS[c];
  return /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(c) ? c : undefined;
}

/*
 * Mat Notes' extras, kept as extra keys Obsidian leaves alone (checked: it keeps them
 * when it saves). Obsidian draws every box as a rectangle and every line solid.
 */
export const SHAPES = [
  { id: 'rect', name: 'Box' },
  { id: 'round', name: 'Rounded' },
  { id: 'stadium', name: 'Pill' },
  { id: 'diamond', name: 'Decision' },
  { id: 'circle', name: 'Circle' },
  { id: 'hexagon', name: 'Hexagon' }
] as const;
export type ShapeId = (typeof SHAPES)[number]['id'];
export const shapeOf = (n: CanvasNode): ShapeId => (SHAPES.some((s) => s.id === n.shape) ? (n.shape as ShapeId) : 'round');

export const LINE_STYLES = [
  { id: 'solid', name: 'Solid' },
  { id: 'dotted', name: 'Dotted' },
  { id: 'thick', name: 'Thick' }
] as const;
export type LineStyle = (typeof LINE_STYLES)[number]['id'];
export const lineOf = (e: CanvasEdge): LineStyle => (e.style === 'dotted' || e.style === 'thick' ? e.style : 'solid');

/* a box's outline as an SVG path, so every shape takes the same colour and border */
export function shapePath(shape: ShapeId, w: number, h: number): string {
  const b = 2;
  const W = w - b;
  const H = h - b;
  const r = (rad: number) =>
    `M${b + rad},${b} H${W - rad} Q${W},${b} ${W},${b + rad} V${H - rad} Q${W},${H} ${W - rad},${H} H${b + rad} Q${b},${H} ${b},${H - rad} V${b + rad} Q${b},${b} ${b + rad},${b} Z`;
  switch (shape) {
    case 'rect':
      return r(2);
    case 'stadium':
      return r(Math.min(W, H) / 2 - 1);
    case 'circle':
      return `M${w / 2},${b} A${(W - b) / 2},${(H - b) / 2} 0 1 1 ${w / 2 - 0.01},${b} Z`;
    case 'diamond':
      return `M${w / 2},${b} L${W},${h / 2} L${w / 2},${H} L${b},${h / 2} Z`;
    case 'hexagon': {
      const k = Math.min(H / 2, W / 4);
      return `M${b + k},${b} H${W - k} L${W},${h / 2} L${W - k},${H} H${b + k} L${b},${h / 2} Z`;
    }
    default:
      return r(Math.min(10, H / 3));
  }
}
