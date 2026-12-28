/*
 * The Graph tab's layout, in its own thread: a big vault takes a moment to arrange, and
 * the window stays smooth meanwhile. Each answer carries the question's number, so a
 * late answer to an old question is ignored.
 */
import { layoutGraph } from '@shared/graphLayout';

self.onmessage = (e: MessageEvent<{ seq: number; ids: string[]; links: { from: string; to: string }[] }>) => {
  const { seq, ids, links } = e.data;
  const pos = layoutGraph(ids, links);
  (self as unknown as Worker).postMessage({ seq, pos: [...pos.entries()] });
};
