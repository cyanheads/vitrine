/**
 * @file world/stroke.ts
 * Turns a raw pointer trail into the rest shape of a piece of glass.
 */

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** An open line becomes a rod, a closed one fills in, a tap makes a pearl. */
export type Form = 'rod' | 'lens' | 'pearl';

export interface Outline {
  readonly form: Form;
  /** Evenly spaced nodes. Closed forms are wound so (ty, -tx) points outward. */
  readonly points: readonly Point[];
  /** Thickness relative to glass drawn by hand; the title thins on small screens. */
  readonly girth: number;
}

const TAP_LENGTH = 16;
const PEARL_RADIUS = 21;
const ROD_SPACING = 15;
const LENS_SPACING = 13;
const MIN_NODES = 6;
const MAX_NODES = 56;
/**
 * Shapes are snapped to a grid of this many steps per world unit, measured from
 * their first node. A link stores exactly these steps, so a creature that has
 * been sent to someone is the same creature, with the same name and song.
 */
export const GRID_STEPS = 4;
/** Longest usable stroke; drawing past it simply stops laying glass. */
export const MAX_STROKE_LENGTH = ROD_SPACING * (MAX_NODES - 1) * 1.6;

export function strokeLength(points: readonly Point[]): number {
  let sum = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Point;
    const b = points[i] as Point;
    sum += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return sum;
}

/** `count` points evenly spaced along a polyline (or closed loop). */
export function resample(points: readonly Point[], count: number, closed: boolean): Point[] {
  const path = closed ? [...points, points[0] as Point] : points;
  const total = strokeLength(path);
  const step = total / (closed ? count : count - 1);
  const out: Point[] = [path[0] as Point];
  let walked = 0;
  for (let i = 1; i < path.length && out.length < count; i++) {
    const a = path[i - 1] as Point;
    const b = path[i] as Point;
    const span = Math.hypot(b.x - a.x, b.y - a.y);
    while (out.length < count && span > 0 && walked + span >= step * out.length - 1e-9) {
      const t = Math.min(1, (step * out.length - walked) / span);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
    walked += span;
  }
  while (out.length < count) out.push(path[path.length - 1] as Point);
  return out;
}

/** Hand jitter out, gesture kept: a few passes of a 1-2-1 kernel. */
function relax(points: readonly Point[], passes: number, closed: boolean): Point[] {
  let current = [...points];
  const n = current.length;
  for (let pass = 0; pass < passes; pass++) {
    current = current.map((p, i) => {
      if (!closed && (i === 0 || i === n - 1)) return p;
      const a = current[(i + n - 1) % n] as Point;
      const b = current[(i + 1) % n] as Point;
      return { x: (a.x + 2 * p.x + b.x) / 4, y: (a.y + 2 * p.y + b.y) / 4 };
    });
  }
  return current;
}

/** Shoelace area; positive when x→y turns are positive (clockwise on screen). */
export function signedArea(points: readonly Point[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i] as Point;
    const b = points[(i + 1) % points.length] as Point;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

function circle(center: Point, radius: number, count: number): Point[] {
  return Array.from({ length: count }, (_, i) => {
    const a = (i / count) * Math.PI * 2 - Math.PI / 2;
    return { x: center.x + Math.cos(a) * radius, y: center.y + Math.sin(a) * radius };
  });
}

/** Signed sum of the bends along a polyline, in full turns. */
function turns(points: readonly Point[]): number {
  let sum = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1] as Point;
    const p = points[i] as Point;
    const b = points[i + 1] as Point;
    const bend = Math.atan2(b.y - p.y, b.x - p.x) - Math.atan2(p.y - a.y, p.x - a.x);
    sum += Math.atan2(Math.sin(bend), Math.cos(bend));
  }
  return sum / (Math.PI * 2);
}

/**
 * Does the trail enclose something? Either it lands back on its start, or it
 * comes near after about one turn. A spiral comes near too, after several.
 */
function isClosed(points: readonly Point[], length: number): boolean {
  if (points.length < 4) return false;
  // A line retraced back on itself also ends near its start, but encloses nothing.
  if (Math.abs(signedArea(points)) < length * length * 0.012) return false;
  const a = points[0] as Point;
  const b = points[points.length - 1] as Point;
  const gap = Math.hypot(b.x - a.x, b.y - a.y);
  if (gap <= Math.min(24, length * 0.12)) return true;
  if (gap > length * 0.16) return false;
  const turned = Math.abs(turns(resample(points, 40, false)));
  return turned > 0.6 && turned < 1.3;
}

function snap(points: readonly Point[]): Point[] {
  const { x, y } = points[0] as Point;
  const near = (v: number) => Math.round(v * GRID_STEPS) / GRID_STEPS;
  return points.map((p) => ({ x: x + near(p.x - x), y: y + near(p.y - y) }));
}

/** Read a trail as glass. An empty trail is a caller error. */
export function shapeStroke(trail: readonly Point[], girth = 1): Outline {
  const first = trail[0];
  if (!first) throw new RangeError('A stroke needs at least one point.');
  const length = strokeLength(trail);
  if (length < TAP_LENGTH) {
    return { form: 'pearl', points: snap(circle(first, PEARL_RADIUS * girth, 20)), girth };
  }
  if (isClosed(trail, length)) {
    const count = Math.round(Math.min(MAX_NODES, Math.max(12, length / LENS_SPACING)));
    let points = relax(resample(trail, count, true), 2, true);
    if (signedArea(points) < 0) points = points.reverse();
    return { form: 'lens', points: snap(points), girth };
  }
  const count = Math.round(Math.min(MAX_NODES, Math.max(MIN_NODES, length / ROD_SPACING)));
  return { form: 'rod', points: snap(relax(resample(trail, count, false), 2, false)), girth };
}
