/**
 * @file world/shards.ts
 * Cuts a glass body into flat-faced pieces. Pieces remember where they came
 * from, so the body can be put back together.
 */

import type { GlassBody } from '../light/scene.ts';
import type { Random } from './random.ts';
import { type Point, signedArea } from './stroke.ts';

const SHARD_NODES = 6;
/** Gap left along each cut, in world units; touching facets would trap rays. */
const KERF = 0.8;

export class Shard {
  private homeX: number;
  private homeY: number;
  x: number;
  y: number;
  angle = 0;
  vx = 0;
  vy = 0;
  spin = 0;
  heat = 0;
  readonly body: GlassBody;
  private readonly local: readonly Point[];

  constructor(outline: readonly Point[], whole: Pick<GlassBody, 'owner' | 'tint'>) {
    const points = signedArea(outline) < 0 ? [...outline].reverse() : [...outline];
    let cx = 0;
    let cy = 0;
    for (const p of points) {
      cx += p.x / points.length;
      cy += p.y / points.length;
    }
    this.homeX = this.x = cx;
    this.homeY = this.y = cy;
    this.local = points.map((p) => {
      const dx = p.x - cx;
      const dy = p.y - cy;
      const shrink = Math.max(0.4, 1 - KERF / Math.max(Math.hypot(dx, dy), 1));
      return { x: dx * shrink, y: dy * shrink };
    });
    this.body = {
      owner: whole.owner,
      kind: 2,
      nodes: new Float32Array(points.length * 4),
      count: points.length,
      tint: whole.tint,
      sung: null,
      bevel: 5,
    };
    this.pose();
  }

  step(dt: number, drag: number): void {
    const keep = Math.exp(-drag * dt);
    this.vx *= keep;
    this.vy *= keep;
    this.spin *= keep;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.angle += this.spin * dt;
    this.pose();
  }

  /** Carry the piece, and the place it will return to, by an offset. */
  moveBy(dx: number, dy: number): void {
    this.homeX += dx;
    this.homeY += dy;
    this.x += dx;
    this.y += dy;
    this.pose();
  }

  /** Pull toward home; returns how far away the piece still is. */
  mend(dt: number, strength: number, driftX: number, driftY: number): number {
    const dx = this.homeX + driftX - this.x;
    const dy = this.homeY + driftY - this.y;
    this.vx += dx * strength * dt;
    this.vy += dy * strength * dt;
    this.angle = Math.atan2(Math.sin(this.angle), Math.cos(this.angle));
    this.spin -= this.angle * strength * dt;
    return Math.hypot(dx, dy) + Math.abs(this.angle) * 12;
  }

  private pose(): void {
    const c = Math.cos(this.angle);
    const s = Math.sin(this.angle);
    const { nodes } = this.body;
    this.local.forEach((p, i) => {
      nodes[i * 4] = this.x + p.x * c - p.y * s;
      nodes[i * 4 + 1] = this.y + p.x * s + p.y * c;
      nodes[i * 4 + 2] = 0;
      nodes[i * 4 + 3] = this.heat;
    });
  }
}

function nodeAt(body: GlassBody, i: number): Point & { r: number } {
  const o = i * 4;
  return {
    x: body.nodes[o] as number,
    y: body.nodes[o + 1] as number,
    r: body.nodes[o + 2] as number,
  };
}

/** A rod snaps across, at slanted cuts. */
function snapRod(body: GlassBody, pieces: number, random: Random): Point[][] {
  const last = body.count - 1;
  const faces: [Point, Point][] = [];
  for (let k = 0; k <= pieces; k++) {
    const jitter = k === 0 || k === pieces ? 0 : (random() - 0.5) * 0.5;
    const u = ((k + jitter) / pieces) * last;
    const lean = k === 0 || k === pieces ? 0 : (random() - 0.5) * 1.1;
    const side = (offset: number, sign: number): Point => {
      const i = Math.min(Math.max(Math.round(u + offset), 0), last);
      const p = nodeAt(body, i);
      const a = nodeAt(body, Math.max(i - 1, 0));
      const b = nodeAt(body, Math.min(i + 1, last));
      const l = Math.max(Math.hypot(b.x - a.x, b.y - a.y), 1e-3);
      return {
        x: p.x + ((b.y - a.y) / l) * p.r * sign,
        y: p.y - ((b.x - a.x) / l) * p.r * sign,
      };
    };
    faces.push([side(lean * 2, 1), side(-lean * 2, -1)]);
  }
  return faces.slice(1).map((far, k) => {
    const near = faces[k] as [Point, Point];
    return [near[0], far[0], far[1], near[1]];
  });
}

/** A lens cracks along spokes running out from where it was struck. */
function crackLens(body: GlassBody, pieces: number, struck: Point, random: Random): Point[][] {
  const cuts = Array.from({ length: pieces }, (_, k) =>
    Math.floor(((k + random() * 0.55) / pieces) * body.count),
  );
  return cuts.map((from, k) => {
    const to = (cuts[(k + 1) % pieces] as number) + (k === pieces - 1 ? body.count : 0);
    const span = Math.max(to - from, 1);
    const rim = Math.min(SHARD_NODES - 1, Math.max(2, Math.ceil(span / 4)));
    const arc = Array.from({ length: rim }, (_, j) =>
      nodeAt(body, (from + Math.round((j / (rim - 1)) * span)) % body.count),
    );
    return [struck, ...arc];
  });
}

/** Break a body where it was struck. */
export function shatter(body: GlassBody, length: number, struck: Point, random: Random): Shard[] {
  const outlines =
    body.kind === 0
      ? snapRod(body, Math.round(Math.min(12, Math.max(3, length / 42))), random)
      : crackLens(body, length < 180 ? 5 : length < 420 ? 8 : 11, struck, random);
  const shards = outlines
    .filter((o) => Math.abs(signedArea(o)) > 12)
    .map((o) => new Shard(o, body));
  for (const shard of shards) {
    const dx = shard.x - struck.x;
    const dy = shard.y - struck.y;
    const l = Math.max(Math.hypot(dx, dy), 8);
    const push = 90 + 150 * random() + 2600 / (l + 14);
    const swerve = (random() - 0.5) * 0.9;
    shard.vx = ((dx - dy * swerve) / l) * push;
    shard.vy = ((dy + dx * swerve) / l) * push;
    shard.spin = (random() - 0.5) * 9;
  }
  return shards;
}
