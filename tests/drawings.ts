/** Trails to draw in tests, in world units. */
import type { Point } from '../src/world/stroke.ts';

const sample = (steps: number, at: (u: number) => [number, number]): Point[] =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const [x, y] = at(i / steps);
    return { x, y };
  });

export const line = (x0: number, y0: number, x1: number, y1: number): Point[] =>
  sample(30, (u) => [x0 + (x1 - x0) * u, y0 + (y1 - y0) * u]);

/** `share` below 1 stops before the loop closes. */
export const ring = (x: number, y: number, r: number, share = 1): Point[] =>
  sample(48, (u) => [
    x + Math.cos(u * share * Math.PI * 2) * r,
    y + Math.sin(u * share * Math.PI * 2) * r,
  ]);

export const spiral = (x: number, y: number, r: number, turns: number): Point[] =>
  sample(90, (u) => {
    const d = r * (0.18 + 0.82 * u);
    return [x + Math.cos(u * turns * Math.PI * 2) * d, y + Math.sin(u * turns * Math.PI * 2) * d];
  });

export const heart = (x: number, y: number, r: number): Point[] =>
  sample(60, (u) => {
    const a = u * Math.PI * 2;
    const up = 13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a);
    return [x + Math.sin(a) ** 3 * r, y - (up * r) / 16];
  });

export const wave = (x: number, y: number, width: number, height: number, waves: number): Point[] =>
  sample(70, (u) => [x + u * width, y + Math.sin(u * waves * Math.PI * 2) * height]);
