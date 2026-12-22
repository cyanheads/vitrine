/**
 * @file world/title.ts
 * The word "vitrine" as pen strokes, so the title is made of the same glass as
 * everything drawn after it. Units: x-height 100, baseline 0, y down.
 */

import type { Point } from './stroke.ts';

type Cubic = readonly [number, number, number, number, number, number];

interface Pen {
  /** Where the letter's own origin sits along the baseline. */
  readonly at: number;
  readonly from: readonly [number, number];
  readonly curves: readonly Cubic[];
}

/** Pen strokes in writing order. A stroke without curves is a dot. */
const STROKES: readonly Pen[] = [
  // v
  {
    at: 0,
    from: [-14, -132],
    curves: [
      [6, -152, 26, -128, 33, -94],
      [42, -52, 48, -18, 58, 0],
      [78, -26, 104, -84, 106, -130],
      [107, -152, 124, -156, 138, -142],
    ],
  },
  // i
  {
    at: 168,
    from: [0, -98],
    curves: [
      [-3, -60, -9, -26, 0, -9],
      [9, 7, 28, -2, 42, -24],
    ],
  },
  // t
  {
    at: 250,
    from: [8, -164],
    curves: [
      [2, -104, -8, -40, 0, -12],
      [8, 10, 32, 0, 46, -26],
    ],
  },
  { at: 250, from: [-32, -98], curves: [[-8, -106, 22, -106, 48, -100]] },
  // r
  {
    at: 338,
    from: [-4, 2],
    curves: [
      [0, -28, -2, -44, 4, -62],
      [12, -96, 34, -106, 56, -90],
    ],
  },
  // i
  {
    at: 432,
    from: [0, -98],
    curves: [
      [-3, -60, -9, -26, 0, -9],
      [9, 7, 28, -2, 42, -24],
    ],
  },
  // n
  {
    at: 516,
    from: [-4, 2],
    curves: [
      [0, -26, -4, -48, 4, -66],
      [14, -106, 60, -112, 64, -66],
      [66, -46, 60, -26, 66, -10],
      [72, 6, 90, -4, 100, -26],
    ],
  },
  // e
  {
    at: 652,
    from: [-2, -48],
    curves: [
      [26, -44, 62, -56, 58, -80],
      [54, -106, 14, -104, 2, -66],
      [-10, -24, 10, 2, 38, 0],
      [60, -2, 76, -18, 86, -38],
    ],
  },
  { at: 168, from: [4, -146], curves: [] },
  { at: 432, from: [4, -146], curves: [] },
];

const WIDTH = 746;
const LEFT = -14;
const TOP = -164;
const STEPS = 22;

function flatten(pen: Pen): Point[] {
  let [x, y] = pen.from;
  const out: Point[] = [{ x: x + pen.at, y }];
  for (const [x1, y1, x2, y2, x3, y3] of pen.curves) {
    for (let i = 1; i <= STEPS; i++) {
      const t = i / STEPS;
      const u = 1 - t;
      const a = u * u * u;
      const b = 3 * u * u * t;
      const c = 3 * u * t * t;
      const d = t * t * t;
      out.push({
        x: a * x + b * x1 + c * x2 + d * x3 + pen.at,
        y: a * y + b * y1 + c * y2 + d * y3,
      });
    }
    x = x3;
    y = y3;
  }
  return out;
}

export interface Title {
  readonly strokes: readonly (readonly Point[])[];
  /** Rod thickness that suits the size it is set at. */
  readonly girth: number;
  /** Where the pen's own units start, and how large each one is. */
  readonly origin: Point;
  readonly scale: number;
}

/** The title, centred and scaled to a world of the given size. */
export function setTitle(width: number, height: number): Title {
  const share = width < height ? 0.86 : 0.74;
  const scale = Math.min((width * share) / WIDTH, 1.5, (height * 0.34) / -TOP);
  const origin = {
    x: width / 2 - (LEFT + WIDTH / 2) * scale,
    y: height * 0.47 - (TOP / 2) * scale,
  };
  const strokes = STROKES.map((pen) =>
    flatten(pen).map((p) => ({ x: origin.x + p.x * scale, y: origin.y + p.y * scale })),
  );
  return { strokes, girth: Math.min(1, scale), origin, scale };
}
