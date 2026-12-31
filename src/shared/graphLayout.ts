/*
 * Lays out the graph view: linked pages pull together, all pages push apart, and a weak
 * pull to the middle keeps islands near. Starts from a fixed spiral, so the same vault
 * always lays out the same way.
 *
 * Pages push apart only within two link lengths, so each step sorts them into a grid of
 * cells that size and compares each page with the pages in its own and the eight cells
 * around it: the same answer as comparing every pair, at a fraction of the work for a
 * big vault. The Graph tab runs it in a worker, off the thread that draws the screen.
 */
export interface LayoutNode {
  id: string;
  x: number;
  y: number;
}

export function layoutGraph(ids: string[], links: { from: string; to: string }[], iterations = 300): Map<string, { x: number; y: number }> {
  const n = ids.length;
  const index = new Map(ids.map((id, i) => [id, i]));
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  /* a sunflower spiral: spread out evenly, and the same every time */
  for (let i = 0; i < n; i++) {
    const r = 30 * Math.sqrt(i + 0.5);
    const a = i * 2.399963;
    xs[i] = r * Math.cos(a);
    ys[i] = r * Math.sin(a);
  }
  const pairs = links.map((l) => [index.get(l.from), index.get(l.to)] as const).filter((p): p is readonly [number, number] => p[0] !== undefined && p[1] !== undefined);
  const k = 90; /* the length a link likes */
  const dx = new Float64Array(n);
  const dy = new Float64Array(n);
  const cell = 2 * k;
  const cells = new Map<number, number[]>();
  const cellKey = (cx: number, cy: number) => cx * 1_000_003 + cy;
  for (let it = 0; it < iterations; it++) {
    const t = 1 - it / iterations;
    const step = 12 * t + 0.5;
    dx.fill(0);
    dy.fill(0);
    cells.clear();
    for (let i = 0; i < n; i++) {
      const key = cellKey(Math.floor(xs[i]! / cell), Math.floor(ys[i]! / cell));
      const list = cells.get(key);
      if (list) list.push(i);
      else cells.set(key, [i]);
    }
    for (let i = 0; i < n; i++) {
      const cx = Math.floor(xs[i]! / cell);
      const cy = Math.floor(ys[i]! / cell);
      for (let ox = -1; ox <= 1; ox++)
        for (let oy = -1; oy <= 1; oy++) {
          const near = cells.get(cellKey(cx + ox, cy + oy));
          if (!near) continue;
          for (const j of near) {
            if (j <= i) continue;
            let ddx = xs[i]! - xs[j]!;
            let ddy = ys[i]! - ys[j]!;
            let d2 = ddx * ddx + ddy * ddy;
            if (d2 < 0.01) {
              ddx = 0.1 * (i - j);
              ddy = 0.1;
              d2 = ddx * ddx + ddy * ddy;
            }
            if (d2 > 4 * k * k) continue;
            const f = (k * k) / d2;
            dx[i] = dx[i]! + ddx * f;
            dy[i] = dy[i]! + ddy * f;
            dx[j] = dx[j]! - ddx * f;
            dy[j] = dy[j]! - ddy * f;
          }
        }
    }
    for (const [a, b] of pairs) {
      const ddx = xs[a]! - xs[b]!;
      const ddy = ys[a]! - ys[b]!;
      const d = Math.sqrt(ddx * ddx + ddy * ddy) || 0.01;
      const f = d / k;
      dx[a] = dx[a]! - ddx * f;
      dy[a] = dy[a]! - ddy * f;
      dx[b] = dx[b]! + ddx * f;
      dy[b] = dy[b]! + ddy * f;
    }
    for (let i = 0; i < n; i++) {
      dx[i] = dx[i]! - xs[i]! * 0.07;
      dy[i] = dy[i]! - ys[i]! * 0.07;
      const d = Math.sqrt(dx[i]! * dx[i]! + dy[i]! * dy[i]!) || 1;
      const m = Math.min(d, step);
      xs[i] = xs[i]! + (dx[i]! / d) * m;
      ys[i] = ys[i]! + (dy[i]! / d) * m;
    }
  }
  return new Map(ids.map((id, i) => [id, { x: xs[i]!, y: ys[i]! }]));
}
