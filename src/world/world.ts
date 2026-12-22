/**
 * @file world/world.ts
 * Everything in the case: the star, the line being drawn, and the creatures.
 * Pure simulation: it takes intent in, and hands back a moment to render and a
 * list of things worth hearing.
 */

import type { GlassBody, Moment, Received, View } from '../light/scene.ts';
import { noteColour } from '../light/spectrum.ts';
import { Creature, type Urge } from './creature.ts';
import type { Kept } from './link.ts';
import { refine } from './spline.ts';
import { MAX_STROKE_LENGTH, type Outline, type Point, resample, shapeStroke } from './stroke.ts';
import { setTitle, type Title } from './title.ts';

export type WorldEvent =
  | { readonly type: 'note'; readonly creature: Creature; readonly step: number }
  | { readonly type: 'wake'; readonly creature: Creature }
  | { readonly type: 'mend'; readonly creature: Creature }
  | { readonly type: 'shatter'; readonly creature: Creature }
  | { readonly type: 'clink'; readonly x: number; readonly strength: number };

interface Trail {
  readonly points: { x: number; y: number; bornS: number }[];
  length: number;
}

const MAX_CREATURES = 20;
/** Seconds per grid beat: 66 bpm in eighths. */
const GRID_SECONDS = 60 / 66 / 2;
const TRAIL_DENSE = 160;
const WALL = 70;
const STAR_IDLE_SECONDS = 7;
const TITLE_HOLD_SECONDS = 16;
const PEN_SPEED = 780;
const GRAB_SLACK = 7;

export class World {
  readonly creatures: Creature[] = [];
  readonly star = { x: 0, y: 0, power: 0 };
  readonly aim = { x: 1, y: 0 };
  focus = 0;
  timeS = 0;
  beat = 0;
  trail: Trail | null = null;
  view: View;
  /** A rectangle creatures steer around: where the card covers the case. */
  keepOut: { x: number; y: number; width: number; height: number } | null = null;

  private readonly calm: number;
  private readonly events: WorldEvent[] = [];
  private readonly trailNodes = new Float32Array(TRAIL_DENSE * 4);
  private readonly trailChain = new Float32Array(TRAIL_DENSE * 4);
  private goal = { x: 0, y: 0 };
  private starV = { x: 0, y: 0 };
  private idleFor = 0;
  private focusGoal = 0;
  private held: { creature: Creature; node: number; x: number; y: number } | null = null;
  private script: { title: Title; stroke: number; at: number; pause: number } | null = null;
  private titleHeldFor = 0;
  private lastClinkS = 0;
  private lastId = 0;
  /** For each piece, those it is in contact with, so a touch sounds once and not
   * every frame. Weak, because pieces leave while touching. */
  private readonly touching = new WeakMap<Creature, WeakSet<Creature>>();

  constructor(view: View, options: { calm: boolean }) {
    this.view = view;
    this.calm = options.calm ? 0.45 : 1;
    this.star.x = this.goal.x = view.width * 0.08;
    this.star.y = this.goal.y = view.height * 0.3;
  }

  /** Recentre on a resize so nothing is stranded outside the new frame. */
  resize(view: View): void {
    this.view = view;
  }

  // Intent ------------------------------------------------------------------

  /** Write the title in molten glass, then let it wake when touched or in time. */
  writeTitle(): void {
    const title = setTitle(this.view.width, this.view.height);
    const { strokes, girth } = title;
    if (this.calm < 1) {
      for (const stroke of strokes) this.lay(shapeStroke(stroke, girth), 'held', () => 0.35);
      return;
    }
    this.script = { title, stroke: 0, at: 0, pause: 0.7 };
    const first = strokes[0]?.[0];
    if (first) this.goal = { x: first.x - 120, y: first.y - 60 };
  }

  pointTo(x: number, y: number): void {
    if (this.script) return;
    this.goal = { x, y };
    this.idleFor = 0;
  }

  /** Skip whatever is still being written and set the title loose. */
  private wakeTitle(): void {
    if (this.script) {
      const { title, stroke } = this.script;
      this.trail = null;
      this.script = null;
      for (const rest of title.strokes.slice(stroke)) {
        this.lay(shapeStroke(rest, title.girth), 'held', () => 0.8);
      }
    }
    this.creatures
      .filter((c) => c.phase === 'held')
      .forEach((c, i) => {
        c.release(0.3 + i * 0.28);
      });
  }

  /** Press: take hold of glass if there is some here, otherwise start a line. */
  press(x: number, y: number): 'hold' | 'draw' {
    this.wakeTitle();
    this.pointTo(x, y);
    const creature = this.creatureAt(x, y);
    if (creature) {
      this.held = { creature, node: creature.nearestNode(x, y), x, y };
      return 'hold';
    }
    this.trail = { points: [{ x, y, bornS: this.timeS }], length: 0 };
    return 'draw';
  }

  drag(x: number, y: number): void {
    this.pointTo(x, y);
    if (this.held) {
      this.held.x = x;
      this.held.y = y;
      return;
    }
    if (this.trail) this.extend(this.trail, x, y);
  }

  /** Let go. Returns the creature a finished line became. */
  lift(): Creature | null {
    if (this.held) {
      const { creature } = this.held;
      this.held = null;
      const speed = Math.hypot(creature.vx, creature.vy);
      const outward =
        (creature.vx < 0 && creature.x < this.view.width * 0.3) ||
        (creature.vx > 0 && creature.x > this.view.width * 0.7) ||
        (creature.vy < 0 && creature.y < this.view.height * 0.3) ||
        (creature.vy > 0 && creature.y > this.view.height * 0.7);
      if (speed > 420 && outward) creature.leaving = true;
      return null;
    }
    const { trail } = this;
    this.trail = null;
    if (!trail) return null;
    const born = trail.points.map((p) => p.bornS);
    const now = this.timeS;
    return this.lay(shapeStroke(trail.points), 'cooling', (u) =>
      this.trailHeat(now - (born[Math.round(u * (born.length - 1))] as number)),
    );
  }

  /** Abandon a line without making anything of it. */
  cancel(): void {
    this.trail = null;
    this.held = null;
  }

  /** Break the glass at a point, if there is any. */
  strike(x: number, y: number): boolean {
    const creature = this.creatureAt(x, y);
    if (!creature || this.creatures.filter((c) => c.phase === 'broken').length >= 3) return false;
    if (!creature.shatter({ x, y })) return false;
    this.held = null;
    this.events.push({ type: 'shatter', creature });
    return true;
  }

  /** Narrow (positive) or widen the star's light. */
  focusBy(amount: number): void {
    this.focusGoal = Math.min(1, Math.max(0, this.focusGoal + amount));
  }

  /** Is the title still being written? */
  get writing(): boolean {
    return this.script !== null;
  }

  /** What a link to this case should carry, where everything is now. */
  kept(): Kept[] {
    return this.creatures
      .filter((c) => !c.leaving)
      .map((c) => ({ outline: c.placedOutline(), drawnAt: c.drawnAt }));
  }

  /** Fill the case from a link, one piece after another, still hot. */
  fill(kept: readonly Kept[]): void {
    kept.forEach(({ outline, drawnAt }, i) => {
      this.lay(outline, 'held', () => 1, drawnAt).release(0.6 + i * 0.22);
    });
  }

  /** True while the title is still being written or waiting to be touched. */
  get opening(): boolean {
    return this.script !== null || this.creatures.some((c) => c.phase === 'held');
  }

  /** Send everything out of the case. */
  empty(): void {
    this.wakeTitle();
    this.cancel();
    for (const c of this.creatures) c.leaving = true;
  }

  /** Put a finished shape in the case. */
  lay(
    outline: Outline,
    phase: 'held' | 'cooling',
    heatAt: (u: number) => number,
    drawnAt?: Date,
  ): Creature {
    const creature = new Creature(outline, {
      id: ++this.lastId,
      phase,
      heatAt,
      ...(drawnAt ? { drawnAt } : {}),
    });
    this.creatures.push(creature);
    const staying = this.creatures.filter((c) => !c.leaving);
    if (staying.length > MAX_CREATURES) (staying[0] as Creature).leaving = true;
    return creature;
  }

  creatureAt(x: number, y: number, slack = GRAB_SLACK): Creature | null {
    let best: Creature | null = null;
    let bestD = slack;
    for (const c of this.creatures) {
      const d = c.distance(x, y);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  }

  // Time --------------------------------------------------------------------

  /** Advance the world. `received` is keyed by creature id. */
  update(dt: number, received: Received): readonly WorldEvent[] {
    this.events.length = 0;
    this.timeS += dt;
    // The star pours itself into the glass it is laying, then recovers.
    const drawing = this.trail !== null;
    const power = drawing ? 0.16 : 1;
    this.star.power += (power - this.star.power) * (1 - Math.exp(-dt / (drawing ? 0.12 : 0.9)));
    this.write(dt);
    this.moveStar(dt);
    this.shareLight(dt, received);

    const { creatures } = this;
    if (this.held) {
      const { creature, node, x, y } = this.held;
      creature.tug(node, x, y, dt);
    }
    for (const c of creatures) {
      const stirred = Math.min(Math.hypot(this.starV.x, this.starV.y), 900);
      if (stirred > 60 && this.held?.creature !== c) {
        c.stir(this.star.x, this.star.y, this.starV.x * dt * 2.2, this.starV.y * dt * 2.2, 58);
      }
      const news = c.update(dt, this.urgeOf(c), this.calm);
      if (news) this.events.push({ type: news, creature: c });
    }
    this.collide(dt);
    this.beatTime(dt);

    const { width, height } = this.view;
    for (let i = creatures.length - 1; i >= 0; i--) {
      const c = creatures[i] as Creature;
      const out = c.reach + 60;
      const gone = c.x < -out || c.y < -out || c.x > width + out || c.y > height + out;
      if (c.leaving && gone) creatures.splice(i, 1);
    }

    const held = creatures.some((c) => c.phase === 'held');
    this.titleHeldFor = held && !this.script ? this.titleHeldFor + dt : 0;
    if (this.titleHeldFor > TITLE_HOLD_SECONDS) this.wakeTitle();
    return this.events;
  }

  /** The current state as the renderer wants it. */
  moment(dtS: number): Moment {
    const bodies: GlassBody[] = this.creatures.flatMap((c) => [...c.bodies]);
    const trail = this.trailBody();
    if (trail) bodies.push(trail);
    return {
      bodies,
      star: this.star,
      aim: this.aim,
      focus: this.focus,
      timeS: this.timeS,
      dtS,
    };
  }

  private write(dt: number): void {
    const { script } = this;
    if (!script) return;
    if (script.pause > 0) {
      script.pause -= dt;
      const next = script.title.strokes[script.stroke]?.[0];
      if (next) this.goal = { x: next.x, y: next.y };
      return;
    }
    const stroke = script.title.strokes[script.stroke];
    if (!stroke) {
      this.script = null;
      this.goal = { x: this.view.width * 0.5, y: this.view.height * 0.82 };
      this.idleFor = STAR_IDLE_SECONDS - 1.5;
      return;
    }
    if (!this.trail) {
      const first = stroke[0] as Point;
      this.trail = { points: [{ ...first, bornS: this.timeS }], length: 0 };
      script.at = 0;
    }
    let budget = PEN_SPEED * dt;
    while (budget > 0 && script.at < stroke.length - 1) {
      const a = this.trail.points[this.trail.points.length - 1] as Point;
      const b = stroke[script.at + 1] as Point;
      const span = Math.hypot(b.x - a.x, b.y - a.y);
      if (span <= budget) {
        this.extend(this.trail, b.x, b.y, 0);
        script.at++;
      } else {
        this.extend(
          this.trail,
          a.x + ((b.x - a.x) * budget) / span,
          a.y + ((b.y - a.y) * budget) / span,
          0,
        );
      }
      budget -= span;
    }
    const tip = this.trail.points[this.trail.points.length - 1] as Point;
    this.goal = { x: tip.x, y: tip.y };
    if (script.at >= stroke.length - 1) {
      const { points } = this.trail;
      const now = this.timeS;
      this.trail = null;
      this.lay(shapeStroke(stroke, script.title.girth), 'held', (u) =>
        this.trailHeat(
          now - (points[Math.round(u * (points.length - 1))] as { bornS: number }).bornS,
        ),
      );
      script.stroke++;
      script.pause = 0.09;
    }
  }

  private extend(trail: Trail, x: number, y: number, minimum = 3): void {
    const last = trail.points[trail.points.length - 1] as Point;
    const span = Math.hypot(x - last.x, y - last.y);
    if (span < minimum || trail.length > MAX_STROKE_LENGTH) return;
    trail.points.push({ x, y, bornS: this.timeS });
    trail.length += span;
  }

  /** Fresh glass is white-hot; the start of a long line has begun to cool. */
  private trailHeat(ageS: number): number {
    return 0.62 + 0.38 * Math.exp(-ageS / 0.8);
  }

  private trailBody(): GlassBody | null {
    const { trail } = this;
    if (!trail) return null;
    const points =
      trail.points.length > 1 ? trail.points : [trail.points[0] as Point, trail.points[0] as Point];
    const coarse = Math.max(2, Math.min(TRAIL_DENSE, Math.ceil(trail.length / 9) + 1));
    const even = resample(points, coarse, false);
    even.forEach((p, i) => {
      const u = i / (coarse - 1);
      const source = trail.points[Math.round(u * (trail.points.length - 1))] as { bornS: number };
      this.trailChain[i * 4] = p.x + (i === 0 && trail.length < 1 ? 0.5 : 0);
      this.trailChain[i * 4 + 1] = p.y;
      this.trailChain[i * 4 + 2] =
        11.5 * (this.script?.title.girth ?? 1) * Math.min(1, 0.62 + u * 1.3);
      this.trailChain[i * 4 + 3] = this.trailHeat(this.timeS - source.bornS);
    });
    const dense = Math.min(TRAIL_DENSE, Math.max(2, coarse * 2 - 1));
    refine(this.trailChain, coarse, false, dense, this.trailNodes);
    return {
      owner: 0,
      kind: 0,
      nodes: this.trailNodes,
      count: dense,
      tint: [0, 0, 0],
      sung: null,
      bevel: 12,
    };
  }

  private moveStar(dt: number): void {
    this.idleFor += dt;
    const { width, height } = this.view;
    if (this.idleFor > STAR_IDLE_SECONDS && !this.script && !this.trail && !this.held) {
      const t = this.timeS * 0.16 * this.calm;
      const ease = Math.min(1, (this.idleFor - STAR_IDLE_SECONDS) / 4);
      const x = width * (0.5 + 0.4 * Math.sin(t * 1.3 + 0.6));
      const y = height * (0.52 + 0.4 * Math.sin(t * 1.9 + 2.2));
      const k = ease * (1 - Math.exp(-dt * 0.9));
      this.goal.x += (x - this.goal.x) * k;
      this.goal.y += (y - this.goal.y) * k;
    }
    const pull = 1 - Math.exp(-dt * (this.trail || this.script ? 40 : 15));
    const dx = (this.goal.x - this.star.x) * pull;
    const dy = (this.goal.y - this.star.y) * pull;
    this.star.x += dx;
    this.star.y += dy;
    const blend = 1 - Math.exp(-dt * 18);
    this.starV.x += (dx / dt - this.starV.x) * blend;
    this.starV.y += (dy / dt - this.starV.y) * blend;

    this.swingBeam(dt);
    const target = this.focusGoal <= 0.001 ? 0 : 0.6 * 1500 ** this.focusGoal;
    this.focus += (target - this.focus) * (1 - Math.exp(-dt * 7));
  }

  /** Turn the beam toward the nearest glass, or onward if there is none. */
  private swingBeam(dt: number): void {
    let want: number | null = null;
    let nearest = Infinity;
    for (const c of this.creatures) {
      const d = Math.hypot(c.x - this.star.x, c.y - this.star.y) - c.reach;
      if (d >= nearest) continue;
      nearest = d;
      want = Math.atan2(c.y - this.star.y, c.x - this.star.x);
    }
    if (want === null && Math.hypot(this.starV.x, this.starV.y) > 25) {
      want = Math.atan2(this.starV.y, this.starV.x);
    }
    if (want === null) return;
    const now = Math.atan2(this.aim.y, this.aim.x);
    const turn = Math.atan2(Math.sin(want - now), Math.cos(want - now));
    const angle = now + turn * (1 - Math.exp(-dt * 5));
    this.aim.x = Math.cos(angle);
    this.aim.y = Math.sin(angle);
  }

  private shareLight(dt: number, received: Received): void {
    const blend = 1 - Math.exp(-dt * 6);
    for (const c of this.creatures) {
      // A piece too new to have been counted is still in the dark.
      const share = received.get(c.id) ?? 0;
      c.light += (1 - Math.exp(-share * 13) - c.light) * blend;
    }
  }

  private urgeOf(c: Creature): Urge {
    const { width, height } = this.view;
    if (c.leaving) {
      const dx = c.x - width / 2;
      const dy = c.y - height / 2;
      const l = Math.max(Math.hypot(dx, dy), 1);
      return { x: dx / l, y: dy / l, strength: 3 };
    }
    const t = this.timeS * 0.21 + c.offset * 13.7;
    let x = Math.cos(t + 1.7 * Math.sin(t * 0.63)) * 0.55;
    let y = Math.sin(t * 0.83 + 1.3 * Math.sin(t * 0.41)) * 0.55;

    const sx = this.star.x - c.x;
    const sy = this.star.y - c.y;
    const sd = Math.max(Math.hypot(sx, sy), 1);
    // Bold ones come to the light but stop short of it; shy ones back away.
    const comfort = c.reach + 95;
    const want = c.boldness > 0 ? Math.tanh((sd - comfort) / 90) : -Math.exp(-sd / 190);
    const pull = Math.abs(c.boldness) * want * 0.8;
    x += (sx / sd) * pull;
    y += (sy / sd) * pull;

    const margin = WALL + Math.min(c.reach * 0.7, width * 0.2);
    const wall = (near: number) => (near < margin ? ((margin - near) / margin) * 4.2 : 0);
    x += wall(c.x) - wall(width - c.x);
    y += wall(c.y) - wall(height - c.y);

    if (this.keepOut) {
      const k = this.keepOut;
      const nx = Math.min(Math.max(c.x, k.x), k.x + k.width);
      const ny = Math.min(Math.max(c.y, k.y), k.y + k.height);
      const room = c.reach * 0.8 + 34;
      const d = Math.hypot(c.x - nx, c.y - ny);
      if (d < room) {
        // From underneath, leave by the open side: up and away from the corner.
        const ax = d > 1 ? (c.x - nx) / d : 0.7;
        const ay = d > 1 ? (c.y - ny) / d : -0.7;
        const w = (1 - d / room) * 3;
        x += ax * w;
        y += ay * w;
      }
    }

    for (const other of this.creatures) {
      if (other === c || other.phase === 'broken') continue;
      const dx = c.x - other.x;
      const dy = c.y - other.y;
      const d = Math.max(Math.hypot(dx, dy), 1);
      const room = (c.reach + other.reach) * 0.85 + 30;
      if (d < room) {
        const w = ((room - d) / room) * 1.7;
        x += (dx / d) * w;
        y += (dy / d) * w;
      }
    }
    const l = Math.hypot(x, y);
    return l < 1e-3
      ? { x: 1, y: 0, strength: 0 }
      : { x: x / l, y: y / l, strength: Math.min(l, 1.6) };
  }

  private collide(dt: number): void {
    const { creatures } = this;
    for (let i = 0; i < creatures.length; i++) {
      const a = creatures[i] as Creature;
      if (a.phase === 'broken' || a.phase === 'held') continue;
      const touching = this.touching.get(a) ?? new WeakSet<Creature>();
      this.touching.set(a, touching);
      for (let j = i + 1; j < creatures.length; j++) {
        const b = creatures[j] as Creature;
        if (b.phase === 'broken' || b.phase === 'held') continue;
        const impact = a.jostle(b, dt);
        const fresh = !touching.has(b);
        if (impact > 0) touching.add(b);
        else if (Math.hypot(a.x - b.x, a.y - b.y) > (a.reach + b.reach) * 0.9) touching.delete(b);
        if (fresh && impact > 12 && this.timeS - this.lastClinkS > 0.4) {
          this.lastClinkS = this.timeS;
          this.events.push({
            type: 'clink',
            x: (a.x + b.x) / 2 / this.view.width,
            strength: Math.min(1, impact / 90),
          });
        }
      }
    }
  }

  private beatTime(dt: number): void {
    const before = Math.floor(this.beat);
    this.beat += dt / GRID_SECONDS;
    const now = Math.floor(this.beat);
    if (now === before) return;
    // A crowd takes turns: the more voices, the longer each one waits.
    const crowd = 1 + Math.floor(this.creatures.length / 5);
    for (const c of this.creatures) {
      if (c.phase !== 'awake' || (now + c.offset) % (c.voice.pace * crowd) !== 0) continue;
      c.step = (c.step + 1) % c.voice.phrase.length;
      const note = c.voice.phrase[c.step];
      if (note === null || note === undefined || c.light < 0.05) continue;
      const height = (c.voice.register + 1) / 3 + note / 24;
      c.sing(c.voice.places[c.step] as number, 0.25 + 0.75 * c.light, noteColour(height));
      this.events.push({ type: 'note', creature: c, step: note });
    }
  }
}
