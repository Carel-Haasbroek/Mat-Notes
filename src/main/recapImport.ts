/*
 * Import from the old BJJ Recap Tool: each recap (a folder holding recap.json) becomes a
 * map in a vault's Systems folder, and its boxes become pages.
 *
 * The Recap Tool's folder is only ever read. In the vault, nothing is replaced: a map
 * whose name is taken is written beside it as "… (from Recap Tool)", and a recap already
 * brought across is left alone; a page that already exists is used as it is, and a
 * picture is only copied into a page this import made.
 *
 *   graphs and groups  → groups (the Recap Tool drew a frame round each)
 *   boxes              → technique pages; decision diamonds (questions) → note boxes
 *   connectors         → connectors, with label, line style, arrows and colour
 *   narration order    → kept in the map as matnotes.steps, for Study mode
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

import { serializeCanvas, type Canvas, type CanvasEdge, type CanvasNode } from '../shared/canvas.ts';
import { cleanTitle, mapPath, titleOf } from '../shared/pages.ts';
import { tidy } from '../shared/mapGroups';
import { Systems } from './systems.ts';

export const RECAP_FILE = 'recap.json';
export const FROM = ' (from Recap Tool)';

interface OldFrame {
  id: string;
  title?: string;
  parent?: string;
  color?: string;
}
interface OldNode {
  id: string;
  frame?: string;
  label?: string;
  shape?: string;
  x?: number;
  y?: number;
  color?: string;
  media?: { file?: string; kind?: string };
}
interface OldEdge {
  id: string;
  src: string;
  dst: string;
  label?: string;
  style?: string;
  arrow?: string;
  color?: string;
}
interface OldRecap {
  id?: string;
  title?: string;
  modified?: string;
  /** the first Recap Tool versions kept a Mermaid flowchart instead of a drawn map */
  mermaid?: string;
  doc?: { frames?: OldFrame[]; nodes?: OldNode[]; edges?: OldEdge[] };
  steps?: { node: string; t?: number }[];
}

export interface RecapFound {
  folder: string;
  title: string;
  nodes: number;
  connectors: number;
  modified: string;
  /** why it can't be imported, if it can't */
  problem?: string;
}

/** The recaps in a Recap Tool data folder (its "recaps" folder, or the folder itself). */
export function listRecaps(dir: string): RecapFound[] {
  const root = fs.existsSync(path.join(dir, 'recaps')) ? path.join(dir, 'recaps') : dir;
  let names: string[];
  try {
    names = fs.readdirSync(root);
  } catch {
    return [];
  }
  const out: RecapFound[] = [];
  for (const name of names) {
    const folder = path.join(root, name);
    const file = path.join(folder, RECAP_FILE);
    if (!fs.existsSync(file)) continue;
    try {
      const r = JSON.parse(fs.readFileSync(file, 'utf8')) as OldRecap;
      const doc = r.doc ?? (typeof r.mermaid === 'string' ? mermaidToDoc(r.mermaid) : null);
      if (!doc) {
        out.push({ folder, title: r.title || name, nodes: 0, connectors: 0, modified: r.modified ?? '', problem: 'it holds no map' });
        continue;
      }
      out.push({ folder, title: r.title || name, nodes: doc.nodes?.length ?? 0, connectors: doc.edges?.length ?? 0, modified: r.modified ?? '' });
    } catch (err) {
      out.push({ folder, title: name, nodes: 0, connectors: 0, modified: '', problem: 'recap.json can’t be read: ' + String((err as Error).message) });
    }
  }
  return out.sort((a, b) => b.modified.localeCompare(a.modified));
}

/*
 * The first Recap Tool versions stored a Mermaid flowchart. This reads the parts those
 * used: boxes in their bracket shapes, connectors (-->, -.->, ==>, with -- text --> or
 * -->|text| labels), chains (a --> b --> c) and subgraphs. Positions come from Tidy.
 */
const BRACKETS: [RegExp, string][] = [
  [/^\(\(\((.*)\)\)\)$/s, 'dcircle'],
  [/^\(\((.*)\)\)$/s, 'circle'],
  [/^\(\[(.*)\]\)$/s, 'stadium'],
  [/^\[\[(.*)\]\]$/s, 'subroutine'],
  [/^\[\((.*)\)\]$/s, 'cylinder'],
  [/^\{\{(.*)\}\}$/s, 'hexagon'],
  [/^\{(.*)\}$/s, 'diamond'],
  [/^\((.*)\)$/s, 'round'],
  [/^\[(.*)\]$/s, 'rect'],
  [/^>(.*)\]$/s, 'asymmetric']
];

export function mermaidToDoc(text: string): NonNullable<OldRecap['doc']> {
  const nodes = new Map<string, OldNode>();
  const edges: OldEdge[] = [];
  const frames: OldFrame[] = [{ id: 'g1', title: '' }];
  const stack: string[] = ['g1'];
  const unquote = (l: string) => l.trim().replace(/^"(.*)"$/s, '$1');
  /* one node reference: id, optionally followed by a bracketed label */
  const node = (ref: string): string | null => {
    const m = ref.trim().match(/^([A-Za-z0-9_\-.]+)\s*(.*)$/s);
    if (!m) return null;
    const id = m[1]!;
    const rest = m[2]!.trim();
    let label: string | undefined;
    let shape = 'rect';
    for (const [re, sh] of BRACKETS) {
      const b = rest.match(re);
      if (b) {
        label = unquote(b[1]!);
        shape = sh;
        break;
      }
    }
    const had = nodes.get(id);
    if (had) {
      if (label !== undefined) Object.assign(had, { label, shape });
      /* as in Mermaid, a box mentioned inside a subgraph belongs to it */
      if (stack.length > 1) had.frame = stack[stack.length - 1];
    } else nodes.set(id, { id, frame: stack[stack.length - 1], label: label ?? id, shape, x: 0, y: 0 });
    return id;
  };
  const ARROW = /\s*(-->|---|-\.->|-\.-|==>|===|--\s*[^-]+?\s*-->|-\.\s*[^-]+?\s*\.->|==\s*[^=]+?\s*==>)\s*(?:\|([^|]*)\|)?\s*/;
  for (const raw of text.split(/\r?\n|;/)) {
    const line = raw.replace(/%%.*$/, '').trim();
    if (!line || /^(flowchart|graph)\b/i.test(line) || /^(classDef|class|style|linkStyle|click|direction)\b/.test(line)) continue;
    const sub = line.match(/^subgraph\s+([^\s[]+)?\s*(?:\[(.*)\])?\s*(.*)$/);
    if (sub) {
      const id = 'sg' + frames.length;
      frames.push({ id, title: unquote(sub[2] ?? sub[3] ?? sub[1] ?? ''), parent: stack[stack.length - 1] });
      stack.push(id);
      continue;
    }
    if (line === 'end') {
      if (stack.length > 1) stack.pop();
      continue;
    }
    /* a chain: node (arrow node)* */
    const parts: string[] = [];
    const arrows: { kind: string; label?: string }[] = [];
    let rest = line;
    for (;;) {
      const m = rest.match(ARROW);
      if (!m || m.index === undefined) {
        parts.push(rest);
        break;
      }
      parts.push(rest.slice(0, m.index));
      const a = m[1]!;
      const inline = a.match(/^(?:--|-\.|==)\s*(.+?)\s*(?:-->|\.->|==>)$/);
      arrows.push({ kind: a, label: m[2]?.trim() || inline?.[1]?.trim() });
      rest = rest.slice(m.index + m[0].length);
    }
    const ids = parts.map(node);
    for (let i = 0; i < arrows.length; i++) {
      const a = ids[i];
      const b = ids[i + 1];
      if (!a || !b) continue;
      const k = arrows[i]!.kind;
      edges.push({
        id: 'e' + (edges.length + 1),
        src: a,
        dst: b,
        label: arrows[i]!.label ?? '',
        style: k.startsWith('-.') ? 'dotted' : k.startsWith('==') ? 'thick' : 'solid',
        arrow: /---$|-\.-$|===$/.test(k) ? 'none' : 'end'
      });
    }
  }
  /* the top frame only frames something if subgraphs don't hold everything */
  return { frames, nodes: [...nodes.values()], edges };
}

/* the Recap Tool sized boxes by their text; this follows its rules closely enough */
function wrap(label: string, width = 24): string[] {
  const words = label.replace(/<br\s*\/?>/gi, ' ').split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (cur && (cur + ' ' + w).length > width) {
      lines.push(cur);
      cur = w;
    } else cur = cur ? cur + ' ' + w : w;
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

function sizeOf(shape: string, label: string): { w: number; h: number } {
  const lines = wrap(label);
  const tw = Math.max(...lines.map((l) => l.length)) * 8.5;
  const th = 22 * lines.length;
  let w = tw + 48;
  let h = th + 30;
  if (shape === 'diamond') {
    w = tw * 1.6 + 30;
    h = th * 2.4 + 26;
  } else if (shape === 'circle' || shape === 'dcircle') w = h = Math.hypot(tw, th) + 26;
  else if (shape === 'hexagon') w += h * 0.5;
  else if (shape === 'stadium') w += h * 0.35;
  return { w: Math.max(120, Math.round(w)), h: Math.max(48, Math.round(h)) };
}

const SHAPE: Record<string, string> = { rect: 'rect', round: 'round', stadium: 'stadium', diamond: 'diamond', circle: 'circle', dcircle: 'circle', hexagon: 'hexagon' };

/* the Recap Tool's frames: graphs had more room round them than groups */
const PAD_TOP_LEVEL = 44;
const PAD_GROUP = 26;
const LABEL_ROOM = 20;

export interface Converted {
  title: string;
  canvas: Canvas;
  /** node id → the page title it should point at, for the boxes that are pages */
  pages: Map<string, string>;
  /** node id → a picture or clip, relative to the recap folder */
  media: Map<string, string>;
}

/** Turns an old recap into a canvas. Page paths are filled in by the caller. */
export function convertRecap(r: OldRecap, fallbackTitle: string): Converted {
  const frames = r.doc?.frames ?? [];
  const oldNodes = r.doc?.nodes ?? [];
  const oldEdges = r.doc?.edges ?? [];
  const nodes: CanvasNode[] = [];
  const pages = new Map<string, string>();
  const media = new Map<string, string>();
  const frameIds = new Set(frames.map((f) => f.id));

  for (const n of oldNodes) {
    const label = (n.label ?? '').replace(/<br\s*\/?>/gi, ' ').replace(/\s+/g, ' ').trim();
    const shape = n.shape ?? 'rect';
    const { w, h } = sizeOf(shape, label);
    const base = { id: n.id, x: Math.round((n.x ?? 0) - w / 2), y: Math.round((n.y ?? 0) - h / 2), width: w, height: h };
    const extras: Partial<CanvasNode> = {};
    if (SHAPE[shape]) extras.shape = SHAPE[shape];
    if (n.color) extras.color = n.color;
    const title = cleanTitle(label);
    /* a question isn't a technique: decision boxes, and boxes with no usable name, are notes */
    if (shape === 'diamond' || shape === 'text' || !title) {
      nodes.push({ ...base, type: 'text', text: label, ...extras });
    } else {
      nodes.push({ ...base, type: 'file', file: '', ...extras });
      pages.set(n.id, title);
      if (n.media?.file) media.set(n.id, n.media.file);
    }
  }

  /* frames, innermost first, sized round what they hold */
  const parentOf = new Map(frames.map((f) => [f.id, f.parent && frameIds.has(f.parent) && f.parent !== f.id ? f.parent : '']));
  const depth = (id: string) => {
    let d = 0;
    let cur = parentOf.get(id) ?? '';
    const seen = new Set([id]);
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      d++;
      cur = parentOf.get(cur) ?? '';
    }
    return d;
  };
  const groups = new Map<string, CanvasNode>();
  for (const f of [...frames].sort((a, b) => depth(b.id) - depth(a.id))) {
    const inner = [
      ...nodes.filter((n) => oldNodes.find((o) => o.id === n.id)?.frame === f.id),
      ...frames.filter((c) => parentOf.get(c.id) === f.id).map((c) => groups.get(c.id)).filter((g): g is CanvasNode => !!g)
    ];
    if (!inner.length) continue;
    const pad = depth(f.id) === 0 ? PAD_TOP_LEVEL : PAD_GROUP;
    const x = Math.min(...inner.map((n) => n.x)) - pad;
    const y = Math.min(...inner.map((n) => n.y)) - pad - LABEL_ROOM;
    const r = Math.max(...inner.map((n) => n.x + n.width)) + pad;
    const b = Math.max(...inner.map((n) => n.y + n.height)) + pad;
    const g: CanvasNode = { id: 'group-' + f.id, type: 'group', x, y, width: r - x, height: b - y };
    if (f.title) g.label = f.title;
    if (f.color) g.color = f.color;
    groups.set(f.id, g);
  }
  /* outermost groups first, so they sit behind */
  const groupList = [...frames].sort((a, b) => depth(a.id) - depth(b.id)).map((f) => groups.get(f.id)).filter((g): g is CanvasNode => !!g);

  const ids = new Set(nodes.map((n) => n.id));
  const edges: CanvasEdge[] = [];
  for (const e of oldEdges) {
    if (!ids.has(e.src) || !ids.has(e.dst)) continue;
    const edge: CanvasEdge = { id: e.id, fromNode: e.src, toNode: e.dst };
    if (e.label) edge.label = e.label;
    if (e.color) edge.color = e.color;
    if (e.style === 'dotted' || e.style === 'thick') edge.style = e.style;
    if (e.arrow === 'none') edge.toEnd = 'none';
    if (e.arrow === 'both') edge.fromEnd = 'arrow';
    edges.push(edge);
  }

  const steps = (r.steps ?? []).map((s) => s.node).filter((id) => ids.has(id));
  const canvas: Canvas = { nodes: [...groupList, ...nodes], edges };
  canvas.matnotes = { importedFrom: 'BJJ Recap Tool', ...(steps.length ? { steps } : {}) };
  return { title: cleanTitle(r.title || fallbackTitle) || 'Recap', canvas, pages, media };
}

export interface RecapImportResult {
  folder: string;
  title: string;
  /** what happened: made a map, or why not */
  outcome: 'made' | 'already' | 'failed';
  map?: string;
  pagesMade: number;
  pagesUsed: number;
  pictures: number;
  reason?: string;
}

/* a file name not yet used in a folder: "name.png", "name 2.png", … */
function freeName(dir: string, name: string): string {
  const ext = path.extname(name);
  const stem = path.basename(name, ext);
  let candidate = name;
  for (let i = 2; fs.existsSync(path.join(dir, candidate)); i++) candidate = stem + ' ' + i + ext;
  return candidate;
}

/** Imports one recap folder into a vault's Systems folder. */
export function importRecap(folder: string, sys: Systems): RecapImportResult {
  const res: RecapImportResult = { folder, title: path.basename(folder), outcome: 'failed', pagesMade: 0, pagesUsed: 0, pictures: 0 };
  let old: OldRecap;
  try {
    old = JSON.parse(fs.readFileSync(path.join(folder, RECAP_FILE), 'utf8')) as OldRecap;
  } catch (err) {
    return { ...res, reason: 'recap.json can’t be read: ' + String((err as Error).message) };
  }
  const fromMermaid = !old.doc && typeof old.mermaid === 'string';
  if (fromMermaid) old = { ...old, doc: mermaidToDoc(old.mermaid!) };
  if (!old.doc) return { ...res, reason: 'it holds no map' };
  const conv = convertRecap(old, path.basename(folder));
  /* a Mermaid recap has no positions: lay it out */
  if (fromMermaid) conv.canvas = tidy(conv.canvas, 'TB');
  res.title = conv.title;

  /* already brought across? the same recap id in a map from this import */
  const maps = sys.list().maps;
  for (const m of maps) {
    try {
      const doc = sys.readMap(m.path).canvas;
      const from = doc.matnotes as { importedFrom?: string; recapId?: string } | undefined;
      if (from?.importedFrom === 'BJJ Recap Tool' && from.recapId && from.recapId === (old.id ?? folder)) return { ...res, outcome: 'already', map: m.path };
    } catch {
      /* a map that can't be read isn't this one */
    }
  }
  (conv.canvas.matnotes as Record<string, unknown>).recapId = old.id ?? path.basename(folder);

  /* pages: an existing page of that name is used as it is; a new one gets the picture */
  for (const [nodeId, title] of conv.pages) {
    const page = sys.ensurePage(title);
    if (!page.ok) return { ...res, reason: '“' + title + '”: ' + page.reason };
    const node = conv.canvas.nodes.find((n) => n.id === nodeId)!;
    node.file = page.path;
    if (page.created) res.pagesMade++;
    else res.pagesUsed++;
    const pic = conv.media.get(nodeId);
    if (page.created && pic) {
      const src = path.join(folder, pic);
      if (fs.existsSync(src)) {
        const dir = path.join(sys.root, 'Attachments');
        fs.mkdirSync(dir, { recursive: true });
        const name = freeName(dir, path.basename(src));
        fs.copyFileSync(src, path.join(dir, name), fs.constants.COPYFILE_EXCL);
        fs.writeFileSync(sys.full(page.path), '![[' + name + ']]\n', 'utf8');
        res.pictures++;
      }
    }
  }

  /* the map, under its own name, or beside a map of that name */
  const taken = (rel: string) => maps.some((m) => m.path.toLowerCase() === rel.toLowerCase()) || fs.existsSync(sys.full(rel));
  let rel = mapPath(conv.title);
  if (taken(rel)) rel = mapPath(conv.title + FROM);
  for (let i = 2; taken(rel); i++) rel = mapPath(conv.title + FROM + ' ' + i);
  const file = sys.full(rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, serializeCanvas(conv.canvas), { encoding: 'utf8', flag: 'wx' });
  return { ...res, outcome: 'made', map: rel, title: titleOf(rel) };
}
