/*
 * Lays out the graph view: linked pages pull together, all pages push apart, and a weak
 * pull to the middle keeps islands near. Starts from a fixed spiral, so the same vault
 * always lays out the same way. Plain JavaScript, fast enough for a few hundred pages.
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
  for (let it = 0; it < iterations; it++) {
    const t = 1 - it / iterations;
    const step = 12 * t + 0.5;
    dx.fill(0);
    dy.fill(0);
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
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
