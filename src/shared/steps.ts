/*
 * The coach's step-through order for Study mode: box ids in a map's matnotes.steps, an
 * extra key Obsidian keeps when it saves. Ids of boxes no longer on the map are skipped.
 */
import type { Canvas } from './canvas';

export function stepsOf(c: Canvas): string[] {
  const raw = (c.matnotes as { steps?: unknown } | undefined)?.steps;
  if (!Array.isArray(raw)) return [];
  const ids = new Set(c.nodes.filter((n) => n.type !== 'group').map((n) => n.id));
  return raw.filter((s): s is string => typeof s === 'string' && ids.has(s));
}

export function withSteps(c: Canvas, steps: string[]): Canvas {
  const m = { ...((c.matnotes as Record<string, unknown> | undefined) ?? {}) };
  if (steps.length) m.steps = steps;
  else delete m.steps;
  const next: Canvas = { ...c };
  if (Object.keys(m).length) next.matnotes = m;
  else delete next.matnotes;
  return next;
}

/** Adds a box at the end, takes it out, or moves it one place earlier or later. */
export function editSteps(steps: string[], id: string, how: 'add' | 'remove' | 'earlier' | 'later'): string[] {
  const at = steps.indexOf(id);
  if (how === 'add') return at < 0 ? [...steps, id] : steps;
  if (at < 0) return steps;
  if (how === 'remove') return steps.filter((s) => s !== id);
  const to = how === 'earlier' ? at - 1 : at + 1;
  if (to < 0 || to >= steps.length) return steps;
  const next = [...steps];
  [next[at], next[to]] = [next[to]!, next[at]!];
  return next;
}

/*
 * Path highlighting: from a box, everything that leads to it and everything it leads to,
 * following connectors' arrows (a connector with no arrows counts both ways).
 */
export function pathThrough(c: Canvas, id: string): { nodes: Set<string>; edges: Set<string> } {
  const nodes = new Set([id]);
  const edges = new Set<string>();
  const walk = (start: string, forward: boolean) => {
    const queue = [start];
    const seen = new Set([start]);
    while (queue.length) {
      const cur = queue.shift()!;
      for (const e of c.edges) {
        const both = (e.toEnd ?? 'arrow') === 'none' && e.fromEnd !== 'arrow';
        const reversed = e.fromEnd === 'arrow' && (e.toEnd ?? 'arrow') === 'none';
        const from = reversed ? e.toNode : e.fromNode;
        const to = reversed ? e.fromNode : e.toNode;
        let next: string | null = null;
        if (forward ? from === cur : to === cur) next = forward ? to : from;
        else if (both && (forward ? to === cur : from === cur)) next = forward ? from : to;
        if (next === null) continue;
        edges.add(e.id);
        nodes.add(next);
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
  };
  walk(id, true);
  walk(id, false);
  return { nodes, edges };
}
