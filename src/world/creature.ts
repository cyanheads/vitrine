/**
 * @file world/creature.ts
 * One piece of living glass. Its drawn shape is its skeleton: a soft body pulled
 * toward that shape, a wave running down it, and drag that is stronger sideways
 * than lengthwise. Swimming comes out of those three.
 */

import type { GlassBody } from '../light/scene.ts';
import { nameCreature, type Traits } from './names.ts';
import { hashNumbers, type Random, seededRandom } from './random.ts';
import { type Shard, shatter } from './shards.ts';
import { refine } from './spline.ts';
import { GRID_STEPS, type Outline, type Point, strokeLength } from './stroke.ts';
import { readVoice, type Voice } from './voice.ts';

/** held: a finished shape waiting. cooling: too hot to move. */
export type Phase = 'held' | 'cooling' | 'awake' | 'broken';

export interface CreatureOptions {
  /** Tells it apart from every other piece in the case, twins included. */
  readonly id: number;
  readonly phase: Phase;
  /** Heat along the body, 0 at the start of the line and 1 at its end. */
  readonly heatAt: (u: number) => number;
  readonly drawnAt?: Date;
}

export interface Urge {
  /** Unit direction it would like to travel. */
  readonly x: number;
  readonly y: number;
  /** 0..1 how badly. */
  readonly strength: number;
}

const ROD_RADIUS = 11.5;
const COOL_SECONDS = 1.15;
const STIFFNESS = 150;
/** Filled shapes hold their outline more firmly than rods hold their line. */
const STIFFNESS_COMPACT = 330;
const INNER_DAMPING = 5.5;
const DRAG_ALONG = 1.15;
const DRAG_ACROSS = 2.7;
const DRAG_COMPACT = 1.3;
const THRUST = 58;
const BROKEN_SECONDS = 3.1;
const DENSE_SPACING = 7;
const DENSE_MAX = 120;

const TINTS: readonly (readonly [number, number, number])[] = [
  [0.0016, 0.0008, 0.0006],
  [0.0105, 0.0022, 0.001],
  [0.0012, 0.0064, 0.0085],
  [0.0058, 0.0085, 0.0009],
  [0.0008, 0.0034, 0.0125],
  [0.0016, 0.0008, 0.0006],
];

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

export class Creature {
  readonly id: number;
  readonly outline: Outline;
  readonly name: string;
  readonly voice: Voice;
  readonly length: number;
  /** Radius of the circle that holds the rest shape. */
  readonly reach: number;
  readonly drawnAt: Date;
  /** Offsets this creature's phrase from the others'. */
  readonly offset: number;
  /** -1 keeps away from the star, +1 seeks it out. */
  readonly boldness: number;

  phase: Phase;
  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  angle = 0;
  /** 0..1 smoothed light falling on it. */
  light = 0;
  glow = 0;
  /** Colour of the last sung note: low is red, high is violet. */
  hue: readonly [number, number, number] = [1, 1, 1];
  /** Set when thrown or crowded out: it may cross the edge and not return. */
  leaving = false;
  age = 0;
  step = -1;

  private readonly random: Random;
  private readonly count: number;
  private readonly closed: boolean;
  private readonly rest: Float32Array;
  private readonly restNormal: Float32Array;
  private readonly pose: Float32Array;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly chain: Float32Array;
  private readonly heat: Float32Array;
  private readonly girth: Float32Array;
  private readonly dense: Float32Array;
  private readonly denseCount: number;
  private readonly tint: readonly [number, number, number];
  private readonly heading: number;
  /** 0: stays the way up it was drawn. 1: turns freely to face where it goes. */
  private readonly freedom: number;
  private readonly rate: number;
  private readonly waves: number;
  private readonly sway: number;
  private gait: number;
  private wake = 0;
  private shiver = 0;
  private bulge = { place: 0, age: 9, strength: 0 };
  private shards: Shard[] = [];
  private brokenFor = 0;

  constructor(outline: Outline, options: CreatureOptions) {
    this.id = options.id;
    this.outline = outline;
    this.phase = options.phase;
    this.drawnAt = options.drawnAt ?? new Date();
    const { points, form } = outline;
    const n = points.length;
    this.count = n;
    this.closed = form !== 'rod';

    for (const p of points) {
      this.x += p.x / n;
      this.y += p.y / n;
    }
    this.rest = new Float32Array(n * 2);
    this.restNormal = new Float32Array(n * 2);
    this.pose = new Float32Array(n * 2);
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    let reach = 0;
    points.forEach((p, i) => {
      const dx = p.x - this.x;
      const dy = p.y - this.y;
      this.rest[i * 2] = dx;
      this.rest[i * 2 + 1] = dy;
      sxx += dx * dx;
      syy += dy * dy;
      sxy += dx * dy;
      reach = Math.max(reach, Math.hypot(dx, dy));
    });
    this.reach = reach + ROD_RADIUS;
    let turning = 0;
    for (let i = 0; i < n; i++) {
      const a = points[this.closed ? (i + n - 1) % n : Math.max(i - 1, 0)] as Point;
      const p = points[i] as Point;
      const b = points[this.closed ? (i + 1) % n : Math.min(i + 1, n - 1)] as Point;
      const l = Math.max(Math.hypot(b.x - a.x, b.y - a.y), 1e-3);
      this.restNormal[i * 2] = (b.y - a.y) / l;
      this.restNormal[i * 2 + 1] = -(b.x - a.x) / l;
      if (this.closed || (i > 0 && i < n - 1)) {
        turning += Math.abs(
          wrapAngle(Math.atan2(b.y - p.y, b.x - p.x) - Math.atan2(p.y - a.y, p.x - a.x)),
        );
      }
    }

    const mean = (sxx + syy) / 2;
    const spread = Math.hypot((sxx - syy) / 2, sxy);
    const elongation = Math.sqrt((mean + spread) / Math.max(mean - spread, mean * 0.004));
    this.length = strokeLength(points);
    const origin = points[0] as Point;
    const seed = hashNumbers(
      points.flatMap((p) => [(p.x - origin.x) * GRID_STEPS, (p.y - origin.y) * GRID_STEPS]),
    );
    this.random = seededRandom(seed);
    const { random } = this;
    const traits: Traits = { form, turning, elongation, length: this.length };
    this.name = nameCreature(seed, traits);
    this.voice = readVoice(points, this.length, seed);
    this.offset = seed % 7;
    this.boldness = random() * 1.5 - 0.45;
    this.tint = TINTS[Math.floor(random() * TINTS.length)] as (typeof TINTS)[number];

    const nose = this.closed ? 0 : n - 1;
    this.heading = Math.atan2(this.rest[nose * 2 + 1] as number, this.rest[nose * 2] as number);
    const slender = Math.min(1, Math.max(0, (elongation - 2) / 1.8));
    this.freedom = this.closed ? 0 : slender * slender * (3 - 2 * slender);
    this.rate = Math.PI * 2 * (0.32 + 0.28 * random()) * (this.length < 200 ? 1.35 : 1);
    this.waves = this.closed ? 2 + Math.floor(random() * 2) : 0.8 + this.length / 420;
    this.sway = this.closed ? Math.min(9, reach * 0.085) : Math.min(15, 4 + this.length * 0.022);
    this.gait = random() * 6;

    this.pos = new Float32Array(n * 2);
    this.vel = new Float32Array(n * 2);
    this.chain = new Float32Array(n * 4);
    this.heat = Float32Array.from({ length: n }, (_, i) => options.heatAt(i / Math.max(n - 1, 1)));
    this.girth = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      this.pos[i * 2] = (points[i] as Point).x;
      this.pos[i * 2 + 1] = (points[i] as Point).y;
      const u = i / Math.max(n - 1, 1);
      // Rods taper to the tail, where the drawing began, and swell at the head.
      const tail = Math.min(1, u / 0.3);
      const head = Math.exp(-(((u - 0.93) / 0.09) ** 2));
      this.girth[i] = ROD_RADIUS * outline.girth * (0.62 + 0.38 * tail * (2 - tail) + 0.2 * head);
    }
    this.denseCount = Math.round(Math.min(DENSE_MAX, Math.max(n, 16, this.length / DENSE_SPACING)));
    this.dense = new Float32Array(this.denseCount * 4);
    this.present();
  }

  /** The bodies to draw this frame: itself, or its pieces. */
  get bodies(): readonly GlassBody[] {
    if (this.phase === 'broken') return this.shards.map((s) => s.body);
    return [this.body];
  }

  get maxHeat(): number {
    return Math.max(...this.heat);
  }

  private get body(): GlassBody {
    return {
      owner: this.id,
      kind: this.closed ? 1 : 0,
      nodes: this.dense,
      count: this.denseCount,
      tint: this.tint,
      sung: { colour: this.hue, strength: this.glow, place: this.bulge.place },
      bevel: Math.min(22, this.reach * 0.62),
    };
  }

  /** A place on its glass, as near its middle as there is. */
  get perch(): Point {
    const { x, y } = this;
    return this.phase === 'broken' ? { x, y } : this.onGlass({ x, y });
  }

  /** The point itself if it is in the glass, otherwise the nearest node. */
  private onGlass({ x, y }: Point): Point {
    if (this.distance(x, y) < 0) return { x, y };
    const i = this.nearestNode(x, y);
    return { x: this.pos[i * 2] as number, y: this.pos[i * 2 + 1] as number };
  }

  /** Carry it, whole or in pieces, by an offset. */
  moveBy(dx: number, dy: number): void {
    this.x += dx;
    this.y += dy;
    for (let i = 0; i < this.count; i++) {
      this.pos[i * 2] = (this.pos[i * 2] as number) + dx;
      this.pos[i * 2 + 1] = (this.pos[i * 2 + 1] as number) + dy;
    }
    for (const shard of this.shards) shard.moveBy(dx, dy);
    this.present();
  }

  /** Let a held creature go; it stirs after `delay` seconds. */
  release(delay: number): void {
    if (this.phase !== 'held') return;
    this.phase = 'cooling';
    this.age = COOL_SECONDS - delay;
  }

  /** Its drawn shape, moved to where it is now. */
  placedOutline(): Outline {
    const points = Array.from({ length: this.count }, (_, i) => ({
      x: this.x + (this.rest[i * 2] as number),
      y: this.y + (this.rest[i * 2 + 1] as number),
    }));
    return { ...this.outline, points };
  }

  /** Sound a phrase step: the body swells where the note sits. */
  sing(place: number, strength: number, hue: readonly [number, number, number]): void {
    this.hue = hue;
    this.bulge = { place, age: 0, strength };
    this.glow = Math.max(this.glow, strength);
  }

  /** Break at a point. Mends by itself. */
  shatter(at: Point): boolean {
    if (this.phase === 'broken') return false;
    // A blow can land a little beside the glass; the cracks still start in it.
    this.shards = shatter(this.body, this.length, this.onGlass(at), this.random);
    if (this.shards.length === 0) return false;
    this.phase = 'broken';
    this.brokenFor = 0;
    return true;
  }

  /** Distance from a point to the glass surface; negative inside. */
  distance(px: number, py: number): number {
    if (this.phase === 'broken') return Infinity;
    if (Math.hypot(px - this.x, py - this.y) > this.reach * 1.5 + 40) return Infinity;
    let best = Infinity;
    let inside = false;
    const n = this.denseCount;
    for (let i = 0; i < (this.closed ? n : n - 1); i++) {
      const a = i * 4;
      const b = ((i + 1) % n) * 4;
      const ax = this.dense[a] as number;
      const ay = this.dense[a + 1] as number;
      const ex = (this.dense[b] as number) - ax;
      const ey = (this.dense[b + 1] as number) - ay;
      const h = Math.min(
        1,
        Math.max(0, ((px - ax) * ex + (py - ay) * ey) / (ex * ex + ey * ey + 1e-6)),
      );
      const d = Math.hypot(px - ax - ex * h, py - ay - ey * h);
      best = Math.min(best, this.closed ? d : d - (this.dense[a + 2] as number));
      if (this.closed && ay > py !== ay + ey > py && px < ax + ((py - ay) / ey) * ex)
        inside = !inside;
    }
    return inside ? -best : best;
  }

  /** Index of the simulated node closest to a point. */
  nearestNode(px: number, py: number): number {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < this.count; i++) {
      const d = Math.hypot((this.pos[i * 2] as number) - px, (this.pos[i * 2 + 1] as number) - py);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  /** The step of its phrase that sits nearest a point on it. Never a rest. */
  stepAt(px: number, py: number): number {
    const u = this.nearestNode(px, py) / (this.closed ? this.count : this.count - 1);
    // Notes come first in a phrase, then the breath before it repeats.
    const notes = this.voice.phrase.filter((note) => note !== null).length;
    return Math.round(u * (notes - 1));
  }

  /** Draw a node toward a point, as when held by the pointer. */
  tug(node: number, px: number, py: number, dt: number): void {
    const gain = 1 - Math.exp(-16 * dt);
    for (let i = 0; i < this.count; i++) {
      const apart = Math.abs(i - node);
      const near = Math.exp(
        -((Math.min(apart, this.closed ? this.count - apart : apart) / 3) ** 2),
      );
      const pull = 0.22 + 0.78 * near;
      const tx = px + (this.pos[i * 2] as number) - (this.pos[node * 2] as number);
      const ty = py + (this.pos[i * 2 + 1] as number) - (this.pos[node * 2 + 1] as number);
      const wantX = (tx - (this.pos[i * 2] as number)) * 14;
      const wantY = (ty - (this.pos[i * 2 + 1] as number)) * 14;
      this.vel[i * 2] =
        (this.vel[i * 2] as number) + (wantX - (this.vel[i * 2] as number)) * gain * pull;
      this.vel[i * 2 + 1] =
        (this.vel[i * 2 + 1] as number) + (wantY - (this.vel[i * 2 + 1] as number)) * gain * pull;
    }
  }

  /** Push nodes within `radius` of a point: a stirred current. */
  stir(px: number, py: number, dvx: number, dvy: number, radius: number): void {
    if (this.phase === 'held') return;
    for (let i = 0; i < this.count; i++) {
      const d = Math.hypot((this.pos[i * 2] as number) - px, (this.pos[i * 2 + 1] as number) - py);
      if (d > radius) continue;
      const w = (1 - d / radius) ** 2;
      this.vel[i * 2] = (this.vel[i * 2] as number) + dvx * w;
      this.vel[i * 2 + 1] = (this.vel[i * 2 + 1] as number) + dvy * w;
    }
  }

  /** Keep apart from another body. Returns closing speed at contact, or 0. */
  jostle(other: Creature, dt: number): number {
    const gap = Math.hypot(other.x - this.x, other.y - this.y);
    if (gap > this.reach + other.reach + 24) return 0;
    let impact = 0;
    const clear = ROD_RADIUS * 2 + 9;
    for (let i = 0; i < this.count; i++) {
      for (let j = 0; j < other.count; j++) {
        const dx = (other.pos[j * 2] as number) - (this.pos[i * 2] as number);
        const dy = (other.pos[j * 2 + 1] as number) - (this.pos[i * 2 + 1] as number);
        const d2 = dx * dx + dy * dy;
        if (d2 > clear * clear || d2 < 1e-4) continue;
        const d = Math.sqrt(d2);
        const closing =
          (((this.vel[i * 2] as number) - (other.vel[j * 2] as number)) * dx +
            ((this.vel[i * 2 + 1] as number) - (other.vel[j * 2 + 1] as number)) * dy) /
          d;
        if (d < ROD_RADIUS * 2 + 2) impact = Math.max(impact, closing);
        // Glass does not pass through glass: kill most of the closing speed.
        if (closing > 0) {
          const stop = (closing / d) * 0.3 * (1 - d / clear);
          this.vel[i * 2] = (this.vel[i * 2] as number) - dx * stop;
          this.vel[i * 2 + 1] = (this.vel[i * 2 + 1] as number) - dy * stop;
          other.vel[j * 2] = (other.vel[j * 2] as number) + dx * stop;
          other.vel[j * 2 + 1] = (other.vel[j * 2 + 1] as number) + dy * stop;
        }
        const push = ((clear - d) / d) * 95 * dt;
        this.vel[i * 2] = (this.vel[i * 2] as number) - dx * push;
        this.vel[i * 2 + 1] = (this.vel[i * 2 + 1] as number) - dy * push;
        other.vel[j * 2] = (other.vel[j * 2] as number) + dx * push;
        other.vel[j * 2 + 1] = (other.vel[j * 2 + 1] as number) + dy * push;
      }
    }
    return impact;
  }

  /** Advance by dt. Returns a phase change worth hearing about. */
  update(dt: number, urge: Urge, calm: number): 'wake' | 'mend' | null {
    this.age += dt;
    this.glow *= Math.exp(-2.6 * dt);
    this.bulge.age += dt;
    let news: 'wake' | 'mend' | null = null;

    if (this.phase === 'broken') return this.updateShards(dt);

    const cooling = Math.exp(-dt / COOL_SECONDS);
    for (let i = 0; i < this.count; i++) this.heat[i] = (this.heat[i] as number) * cooling;

    if (this.phase === 'cooling' && this.age > COOL_SECONDS * 1.35) {
      this.phase = 'awake';
      // Waking with a tremble is the one fast shake here; a calm case skips it.
      this.shiver = calm < 1 ? 0 : 1;
      news = 'wake';
    }
    if (this.phase === 'awake') this.wake += (1 - this.wake) * (1 - Math.exp(-dt / 1.4));
    this.shiver *= Math.exp(-3.4 * dt);

    const steps = Math.max(1, Math.ceil(dt / (1 / 110)));
    for (let k = 0; k < steps; k++) this.integrate(dt / steps, urge, calm);
    this.present();
    return news;
  }

  /**
   * The pose the body is pulled toward: its drawn shape with the swimming wave on
   * it, recentred. A body cannot push on itself, so the pose may not carry the
   * centre of mass; travel has to come from drag.
   */
  private flex(bend: number, awake: number): void {
    const { count: n, closed, rest, restNormal, pose } = this;
    let mx = 0;
    let my = 0;
    for (let i = 0; i < n; i++) {
      const u = closed ? i / n : i / (n - 1);
      let offset: number;
      if (closed) {
        const ripple = Math.sin(this.gait * 0.7 + u * Math.PI * 2 * this.waves);
        offset = this.sway * awake * (0.55 * Math.sin(this.gait) + 0.6 * ripple);
      } else {
        // The wave runs from the head (u = 1) and grows toward the tail (u = 0).
        const loose = 0.3 + 0.7 * (1 - u) ** 1.2;
        offset = this.sway * awake * loose * Math.sin(this.gait + u * Math.PI * 2 * this.waves);
        offset += bend * this.length * 0.09 * ((u - 0.5) ** 2 * 4 - 0.33);
      }
      offset += this.shiver * 3.2 * Math.sin(this.age * 46 + u * 21);
      const qx = (rest[i * 2] as number) + (restNormal[i * 2] as number) * offset;
      const qy = (rest[i * 2 + 1] as number) + (restNormal[i * 2 + 1] as number) * offset;
      pose[i * 2] = qx;
      pose[i * 2 + 1] = qy;
      mx += qx / n;
      my += qy / n;
    }
    for (let i = 0; i < n; i++) {
      pose[i * 2] = (pose[i * 2] as number) - mx;
      pose[i * 2 + 1] = (pose[i * 2 + 1] as number) - my;
    }
  }

  private integrate(dt: number, urge: Urge, calm: number): void {
    const { count: n, pose, restNormal, pos, vel, closed } = this;
    this.gait += this.rate * dt * calm * (0.55 + 0.45 * this.wake + 0.5 * this.light);

    const awake = this.phase === 'awake' ? this.wake : 0;
    const facing = this.angle + this.heading;
    const miss = wrapAngle(Math.atan2(urge.y, urge.x) - facing);
    const keen = Math.min(urge.strength, 1.2);
    this.flex(this.freedom * awake * Math.max(-1, Math.min(1, miss)) * keen, awake);

    // Best-fit rigid motion of the current nodes against that pose.
    let cx = 0;
    let cy = 0;
    let vx = 0;
    let vy = 0;
    for (let i = 0; i < n; i++) {
      cx += (pos[i * 2] as number) / n;
      cy += (pos[i * 2 + 1] as number) / n;
      vx += (vel[i * 2] as number) / n;
      vy += (vel[i * 2 + 1] as number) / n;
    }
    let dotSum = 0;
    let crossSum = 0;
    let momentum = 0;
    let inertia = 1e-3;
    for (let i = 0; i < n; i++) {
      const rx = (pos[i * 2] as number) - cx;
      const ry = (pos[i * 2 + 1] as number) - cy;
      const qx = pose[i * 2] as number;
      const qy = pose[i * 2 + 1] as number;
      dotSum += qx * rx + qy * ry;
      crossSum += qx * ry - qy * rx;
      momentum += rx * ((vel[i * 2 + 1] as number) - vy) - ry * ((vel[i * 2] as number) - vx);
      inertia += rx * rx + ry * ry;
    }
    const angle = Math.atan2(crossSum, dotSum);
    const turn = momentum / inertia;
    const c = Math.cos(angle);
    const s = Math.sin(angle);

    const upright = wrapAngle(-angle + 0.22 * urge.x * keen);
    const torque = awake * (this.freedom * miss * 3.2 * keen + (1 - this.freedom) * upright * 2.2);
    const surge = 0.62 + 0.38 * Math.sin(this.gait * (closed ? 1 : 2));
    const push = THRUST * awake * calm * urge.strength * surge;
    // Slender bodies drive where they face, easing off while they come about;
    // compact ones drift where they like.
    const drive = this.freedom * Math.max(0, Math.cos(miss));
    const drift = 1 - this.freedom * 0.62;
    const fx = push * (drive * Math.cos(facing) + drift * urge.x);
    const fy = push * (drive * Math.sin(facing) + drift * urge.y);

    const hold = closed ? STIFFNESS_COMPACT : STIFFNESS;
    const settle = 1 - Math.exp(-INNER_DAMPING * dt);
    const still = this.phase === 'awake' ? 1 : 4;
    const keepAlong = Math.exp(-(closed ? DRAG_COMPACT : DRAG_ALONG) * still * dt);
    const keepAcross = Math.exp(-(closed ? DRAG_COMPACT : DRAG_ACROSS) * still * dt);
    for (let i = 0; i < n; i++) {
      const px = pos[i * 2] as number;
      const py = pos[i * 2 + 1] as number;
      const qx = pose[i * 2] as number;
      const qy = pose[i * 2 + 1] as number;
      let ux = vel[i * 2] as number;
      let uy = vel[i * 2 + 1] as number;
      ux += (cx + c * qx - s * qy - px) * hold * dt;
      uy += (cy + s * qx + c * qy - py) * hold * dt;
      // Damp only motion that deforms it, not motion that carries it.
      const rx = px - cx;
      const ry = py - cy;
      ux += (vx - turn * ry - ux) * settle;
      uy += (vy + turn * rx - uy) * settle;
      ux += (fx - torque * ry) * dt;
      uy += (fy + torque * rx) * dt;

      const nx = c * (restNormal[i * 2] as number) - s * (restNormal[i * 2 + 1] as number);
      const ny = s * (restNormal[i * 2] as number) + c * (restNormal[i * 2 + 1] as number);
      const across = ux * nx + uy * ny;
      ux = (ux - across * nx) * keepAlong + across * nx * keepAcross;
      uy = (uy - across * ny) * keepAlong + across * ny * keepAcross;
      vel[i * 2] = ux;
      vel[i * 2 + 1] = uy;
      pos[i * 2] = px + ux * dt;
      pos[i * 2 + 1] = py + uy * dt;
    }
    this.x = cx;
    this.y = cy;
    this.vx = vx;
    this.vy = vy;
    this.angle = angle;
  }

  private updateShards(dt: number): 'mend' | null {
    this.brokenFor += dt;
    const mending = this.brokenFor - BROKEN_SECONDS;
    let farthest = 0;
    for (const shard of this.shards) {
      if (mending > 0) {
        farthest = Math.max(farthest, shard.mend(dt, 4 + mending * mending * 26, 0, 0));
        shard.heat = Math.min(1, mending * 0.42);
      }
      shard.step(dt, mending > 0 ? 2.4 + mending * 5 : 1.15);
    }
    if (mending <= 0 || (farthest > 2.5 && mending < 4)) return null;
    this.shards = [];
    this.phase = 'cooling';
    this.age = 0;
    this.wake = 0;
    this.heat.fill(1);
    this.vel.fill(0);
    this.present();
    return 'mend';
  }

  /** Rebuild the dense, smooth nodes the renderer sees. */
  private present(): void {
    const { count: n, chain } = this;
    const age = this.bulge.age;
    const swell = this.bulge.strength * Math.exp(-age * 2.4) * Math.min(1, age * 14);
    for (let i = 0; i < n; i++) {
      const u = i / (this.closed ? n : n - 1);
      let near = Math.abs(u - this.bulge.place);
      if (this.closed) near = Math.min(near, 1 - near);
      const lump = swell * Math.exp(-((near / (this.closed ? 0.13 : 0.075)) ** 2));
      let px = this.pos[i * 2] as number;
      let py = this.pos[i * 2 + 1] as number;
      if (this.closed) {
        // An outline has no girth to swell, so its rim moves out instead.
        const c = Math.cos(this.angle);
        const s = Math.sin(this.angle);
        const nx = this.restNormal[i * 2] as number;
        const ny = this.restNormal[i * 2 + 1] as number;
        const lift = lump * Math.min(11, this.reach * 0.16);
        px += (c * nx - s * ny) * lift;
        py += (s * nx + c * ny) * lift;
      }
      chain[i * 4] = px;
      chain[i * 4 + 1] = py;
      chain[i * 4 + 2] = (this.girth[i] as number) * (1 + 0.5 * lump);
      chain[i * 4 + 3] = this.heat[i] as number;
    }
    refine(chain, n, this.closed, this.denseCount, this.dense);
  }
}
