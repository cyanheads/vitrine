/**
 * @file world/spline.ts
 * Refines a coarse simulated chain into the dense, smooth one that gets drawn.
 * Refraction shows every facet, so the renderer never sees the raw chain.
 */

/**
 * Catmull-Rom through `count` nodes of (x, y, a, b) into `dense` nodes. `a` and
 * `b` interpolate linearly. Returns the number of nodes written.
 */
export function refine(
  source: Float32Array,
  count: number,
  closed: boolean,
  dense: number,
  out: Float32Array,
): number {
  const last = count - 1;
  const at = (i: number) =>
    closed ? ((i % count) + count) % count : Math.min(Math.max(i, 0), last);
  for (let j = 0; j < dense; j++) {
    const u = closed ? (j / dense) * count : (j / (dense - 1)) * last;
    const i = Math.min(Math.floor(u), closed ? count - 1 : last - 1);
    const t = u - i;
    const p0 = at(i - 1) * 4;
    const p1 = at(i) * 4;
    const p2 = at(i + 1) * 4;
    const p3 = at(i + 2) * 4;
    for (let c = 0; c < 2; c++) {
      const a = source[p0 + c] as number;
      const b = source[p1 + c] as number;
      const d = source[p2 + c] as number;
      const e = source[p3 + c] as number;
      out[j * 4 + c] =
        b + 0.5 * t * (d - a + t * (2 * a - 5 * b + 4 * d - e + t * (3 * (b - d) + e - a)));
    }
    for (let c = 2; c < 4; c++) {
      const b = source[p1 + c] as number;
      const d = source[p2 + c] as number;
      out[j * 4 + c] = b + (d - b) * t;
    }
  }
  return dense;
}
