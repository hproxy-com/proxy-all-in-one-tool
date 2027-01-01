/* A smooth line through measured points that never goes past them (monotone cubic, Fritsch and Carlson). The
   Dashboard's speed chart drew a plain spline before, which dipped under zero just ahead of every rise: a speed
   that was never there. */

export type Point = readonly [x: number, y: number];

/** The slope at each point: flat where the line turns, the two sides' harmonic mean elsewhere. */
function slopes(p: readonly Point[]): number[] {
  const n = p.length;
  const step = (i: number) => p[i + 1][0] - p[i][0] || 1;
  const rise = (i: number) => (p[i + 1][1] - p[i][1]) / step(i);
  const t = new Array<number>(n).fill(0);
  if (n < 2) return t;
  t[0] = rise(0);
  t[n - 1] = rise(n - 2);
  for (let i = 1; i < n - 1; i++) {
    const a = rise(i - 1);
    const b = rise(i);
    if (a * b <= 0) continue;
    const w1 = 2 * step(i) + step(i - 1);
    const w2 = step(i) + 2 * step(i - 1);
    t[i] = (w1 + w2) / (w1 / a + w2 / b);
  }
  // The ends keep within three times their only side, or the first curve could still overshoot.
  for (const [i, m] of [
    [0, rise(0)],
    [n - 1, rise(n - 2)],
  ] as const)
    if (m === 0) t[i] = 0;
  return t;
}

/** The curves' control points, for a test and for the path. */
export function curves(p: readonly Point[]): { c1: Point; c2: Point; to: Point }[] {
  const t = slopes(p);
  return p.slice(1).map((to, i) => {
    const from = p[i];
    const third = (to[0] - from[0]) / 3;
    return { c1: [from[0] + third, from[1] + t[i] * third], c2: [to[0] - third, to[1] - t[i + 1] * third], to };
  });
}

/** The line as an SVG path. */
export function smoothLine(p: readonly Point[]): string {
  if (p.length === 0) return "";
  const at = (q: Point) => `${q[0].toFixed(1)},${q[1].toFixed(1)}`;
  return `M${at(p[0])}${curves(p)
    .map((c) => ` C${at(c.c1)} ${at(c.c2)} ${at(c.to)}`)
    .join("")}`;
}
