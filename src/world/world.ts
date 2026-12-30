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
import { Star } from './star.ts';
import { MAX_STROKE_LENGTH, type Outline, type Point, resample, shapeStroke } from './stroke.ts';
import { setTitle, type Title } from './title.ts';

export type WorldEvent =
  | {
      readonly type: 'note';
      readonly creature: Creature;
      readonly step: number;
      /** The star played it, rather than the creature singing by itself. */
      readonly played: boolean;
    }
  | { readonly type: 'wake'; readonly creature: Creature }
  | { readonly type: 'mend'; readonly creature: Creature }
  | { readonly type: 'shatter'; readonly creature: Creature }
  | { readonly type: 'clink'; readonly x: number; readonly strength: number };

interface Trail {
  readonly points: { x: number; y: number; bornS: number }[];
  length: number;
}

/** How near a press must come to take hold of something, in world units. */
export interface Grip {
  readonly glass: number;
  /** Within this of the star, a press picks up the star itself. */
  readonly star: number;
}

/** Share of the usual pace kept for someone who has asked for less motion. */
const CALM_PACE = 0.45;
const MAX_CREATURES = 20;
/** Seconds per grid beat: 66 bpm in eighths. */
const GRID_SECONDS = 60 / 66 / 2;
const TRAIL_DENSE = 160;
const WALL = 70;
const TITLE_HOLD_SECONDS = 16;
const PEN_SPEED = 780;
/** A cursor points exactly, and always has the star already. */
export const CURSOR_GRIP: Grip = { glass: 7, star: 0 };
/** Moving less than this with the star in hand counts as a tap. */
const TAP_UNITS = 16;
/** Glass this near the star's centre is touched by it. */
const TOUCH_UNITS = 5;
/** Slower than this, in units a second, the star is resting on a piece, not playing it. */
const TOUCH_SPEED = 40;
/** Shortest time between two notes played by touch. */
const TOUCH_GAP_SECONDS = 0.1;
/** How long a piece that has been played waits before it takes up its own song. */
const PLAYED_SECONDS = 1;
/** Clear space kept round a piece that is put somewhere. */
const BERTH = 12;

export class World {
  readonly creatures: Creature[] = [];
  readonly star: Star;
  timeS = 0;
  beat = 0;
  trail: Trail | null = null;
  view: View;
  /** A rectangle creatures steer around: where the card covers the case. If it
   * spans the case, its top is as good as the floor. */
  keepOut: { x: number; y: number; width: number; height: number } | null = null;

  /** How fast the case moves by itself: 1, or `CALM_PACE`. */
  private calm: number;
  /** What has happened since the last update returned, a blow between frames included. */
  private events: WorldEvent[] = [];
  private readonly trailNodes = new Float32Array(TRAIL_DENSE * 4);
  private readonly trailChain = new Float32Array(TRAIL_DENSE * 4);
  private held: { creature: Creature; node: number; x: number; y: number } | null = null;
  /** The star itself in hand: where it was picked up, and whether it has been moved. */
  private carried: { readonly from: Point; moved: boolean } | null = null;
  /** The piece the star stays with until it is steered away. */
  private visiting: Creature | null = null;
  /** The part of a piece the star is on, so each part answers once. */
  private touched: { readonly creature: Creature; readonly step: number } | null = null;
  private played: { readonly creature: Creature; readonly atS: number } | null = null;
  private script: { title: Title; stroke: number; at: number; pause: number } | null = null;
  private titleHeldFor = 0;
  private lastClinkS = 0;
  private lastId = 0;
  /** For each piece, those it is in contact with, so a touch sounds once and not
   * every frame. Weak, because pieces leave while touching. */
  private readonly touching = new WeakMap<Creature, WeakSet<Creature>>();

  constructor(view: View, options: { calm: boolean }) {
    this.view = view;
    this.calm = options.calm ? CALM_PACE : 1;
    this.star = new Star(view.width * 0.08, view.height * 0.3);
  }

  /**
   * Fit everything into a case of another size. A finished drawing keeps its
   * shape and its share of the case; a title still waiting is set again.
   */
  resize(view: View): void {
    const { width, height } = this.view;
    if (view.width === width && view.height === height) return;
    // A line in progress is finished where it is; nothing drawn is lost.
    this.carried = null;
    this.lift();
    this.view = view;
    // The card has moved too, and will be measured again.
    this.keepOut = null;
    const sx = view.width / width;
    const sy = view.height / height;
    this.star.rescale(sx, sy);
    this.resetTitle();
    for (const c of this.creatures) {
      if (c.leaving) c.moveBy(c.x * (sx - 1), c.y * (sy - 1));
      else if (c.phase !== 'held') this.put(c, c.x * sx, c.y * sy);
    }
  }

  /** Slow everything that moves by itself, or stop slowing it. */
  setCalm(calm: boolean): void {
    this.calm = calm ? CALM_PACE : 1;
    if (calm) this.finishTitle();
  }

  // Intent ------------------------------------------------------------------

  /** Write the title in molten glass, then let it wake when touched or in time. */
  writeTitle(): void {
    const { width, height } = this.view;
    const title = setTitle(width, height);
    this.script = { title, stroke: 0, at: 0, pause: 0.7 };
    if (this.calm < 1) {
      // No pen crossing the case: the word is there at once, hot, and cools in place.
      this.finishTitle();
      this.star.place(width * 0.6, height * 0.24);
      return;
    }
    const first = title.strokes[0]?.[0];
    if (first) this.star.sendTo(first.x - 120, first.y - 60);
  }

  /** Send the star somewhere. From the first time on, it is the visitor's. */
  pointTo(x: number, y: number): void {
    this.star.claimed = true;
    this.visiting = null;
    this.star.sendTo(x, y);
  }

  /** Push the star by a step, inside the case, with whatever is in hand. */
  steer(dx: number, dy: number): void {
    const { width, height } = this.view;
    const { goal } = this.star;
    this.drag(
      Math.min(width, Math.max(0, goal.x + dx)),
      Math.min(height, Math.max(0, goal.y + dy)),
    );
  }

  /** Send the star to the next piece and keep it there. Returns the piece, if there is one. */
  visitNext(): Creature | null {
    this.wakeTitle();
    const here = this.visiting ?? this.creatureAt(this.star.goal.x, this.star.goal.y);
    const all = this.creatures.filter((c) => !c.leaving);
    const next = all[((here ? all.indexOf(here) : -1) + 1) % all.length] ?? null;
    if (next) this.pointTo(next.x, next.y);
    this.visiting = next;
    return next;
  }

  /** Put whatever is still being written in the case, waiting with the rest. */
  private finishTitle(): void {
    if (!this.script) return;
    const { title, stroke } = this.script;
    this.trail = null;
    this.script = null;
    for (const rest of title.strokes.slice(stroke)) {
      this.lay(shapeStroke(rest, title.girth), 'held', () => 0.9);
    }
  }

  /** Skip whatever is still being written and set the title loose. */
  private wakeTitle(): void {
    this.finishTitle();
    this.creatures
      .filter((c) => c.phase === 'held')
      .forEach((c, i) => {
        c.release(0.3 + i * 0.28);
      });
  }

  /** Set a waiting title again at the case's present size, as far as it has got. */
  private resetTitle(): void {
    const waiting = this.creatures.filter((c) => c.phase === 'held');
    if (!this.script && waiting.length === 0) return;
    const title = setTitle(this.view.width, this.view.height);
    waiting.forEach((letter, i) => {
      const stroke = title.strokes[i] as readonly Point[];
      const { maxHeat } = letter;
      const again = this.blow(shapeStroke(stroke, title.girth), 'held', () => maxHeat);
      this.creatures[this.creatures.indexOf(letter)] = again;
    });
    if (!this.script) return;
    const was = this.script.title;
    const grown = title.scale / was.scale;
    if (this.trail) {
      for (const p of this.trail.points) {
        p.x = title.origin.x + (p.x - was.origin.x) * grown;
        p.y = title.origin.y + (p.y - was.origin.y) * grown;
      }
      this.trail.length *= grown;
    }
    this.script.title = title;
  }

  /**
   * Press: take hold of the glass here, or of the star if the grip reaches it,
   * otherwise start a line.
   */
  press(x: number, y: number, grip: Grip = CURSOR_GRIP): 'hold' | 'carry' | 'draw' {
    // A mouse can press while the keyboard has something in hand.
    if (this.busy) this.lift();
    const onStar = Math.hypot(x - this.star.x, y - this.star.y) < grip.star;
    if (onStar && !this.creatureAt(x, y, grip.glass)) {
      this.pointTo(x, y);
      this.carried = { from: { x, y }, moved: false };
      return 'carry';
    }
    this.wakeTitle();
    this.pointTo(x, y);
    const creature = this.creatureAt(x, y, grip.glass);
    if (creature) {
      if (creature.leaving) {
        // Caught on its way out, it stays, and is the last to be crowded out again.
        this.creatures.splice(this.creatures.indexOf(creature), 1);
        this.admit(creature);
      }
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
    } else if (this.carried) {
      const { from } = this.carried;
      if (Math.hypot(x - from.x, y - from.y) > TAP_UNITS) this.carried.moved = true;
    } else if (this.trail && !this.script) {
      this.extend(this.trail, x, y);
    }
  }

  /** Let go. Returns the creature a finished line became. */
  lift(): Creature | null {
    if (this.held) {
      const { creature, x, y } = this.held;
      this.held = null;
      const { width, height } = this.view;
      const speed = Math.hypot(creature.vx, creature.vy);
      const outward =
        (creature.vx < 0 && creature.x < width * 0.3) ||
        (creature.vx > 0 && creature.x > width * 0.7) ||
        (creature.vy < 0 && creature.y < height * 0.3) ||
        (creature.vy > 0 && creature.y > height * 0.7);
      const past = x < 1 || y < 1 || x > width - 1 || y > height - 1;
      if (past || (speed > 420 && outward)) creature.leaving = true;
      return null;
    }
    if (this.carried) {
      const { from, moved } = this.carried;
      this.carried = null;
      if (moved) return null;
      // A tap is a pearl, on the star as anywhere else.
      this.wakeTitle();
      this.trail = { points: [{ ...from, bornS: this.timeS }], length: 0 };
    }
    // The title's own line is not the visitor's to finish.
    if (!this.trail || this.script) return null;
    const { points } = this.trail;
    this.trail = null;
    const now = this.timeS;
    return this.lay(shapeStroke(points), 'cooling', (u) =>
      this.trailHeat(
        now - (points[Math.round(u * (points.length - 1))] as { bornS: number }).bornS,
      ),
    );
  }

  /** Abandon a line, or let go of what is in hand, without making anything of it. */
  cancel(): void {
    if (!this.script) this.trail = null;
    this.held = null;
    this.carried = null;
  }

  /** Break the glass at a point, if there is any. */
  strike(x: number, y: number, slack = CURSOR_GRIP.glass): boolean {
    const creature = this.creatureAt(x, y, slack);
    if (!creature || this.creatures.filter((c) => c.phase === 'broken').length >= 3) return false;
    if (!creature.shatter({ x, y })) return false;
    // A word with a broken letter is no longer a title waiting to be set again.
    this.wakeTitle();
    this.held = null;
    this.events.push({ type: 'shatter', creature });
    return true;
  }

  /** Narrow (positive) or widen the star's light. */
  focusBy(amount: number): void {
    this.star.narrow(amount);
  }

  /** Has the visitor a line, a piece or the star in hand? */
  get busy(): boolean {
    return this.held !== null || this.carried !== null || (this.trail !== null && !this.script);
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
    const pieces = kept.map(({ outline, drawnAt }, i) => {
      const piece = this.lay(outline, 'held', () => 1, drawnAt);
      piece.release(0.6 + i * 0.22);
      return piece;
    });
    // Drawn in a larger case, some would open outside this one: bring them
    // closer together, each still the size it was drawn.
    const { width, height } = this.view;
    const squeeze = (half: number, offsets: number[]) =>
      Math.min(1, (half - WALL) / Math.max(1, ...offsets.map(Math.abs)));
    const kx = squeeze(
      width / 2,
      pieces.map((c) => c.x - width / 2),
    );
    const ky = squeeze(
      height / 2,
      pieces.map((c) => c.y - height / 2),
    );
    for (const c of pieces) {
      this.put(c, width / 2 + (c.x - width / 2) * kx, height / 2 + (c.y - height / 2) * ky);
    }
    this.star.sendTo(width * 0.5, height * 0.42);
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
    const creature = this.blow(outline, phase, heatAt, drawnAt);
    this.admit(creature);
    return creature;
  }

  /** Take a piece in to stay, and send the oldest out if that is one too many. */
  private admit(creature: Creature): void {
    creature.leaving = false;
    this.creatures.push(creature);
    const staying = this.creatures.filter((c) => !c.leaving);
    if (staying.length > MAX_CREATURES) (staying[0] as Creature).leaving = true;
  }

  /** Make a piece without putting it in the case. */
  private blow(
    outline: Outline,
    phase: 'held' | 'cooling',
    heatAt: (u: number) => number,
    drawnAt?: Date,
  ): Creature {
    return new Creature(outline, {
      id: ++this.lastId,
      phase,
      heatAt,
      ...(drawnAt ? { drawnAt } : {}),
    });
  }

  /** Centre a piece at a point, or as near as keeps the whole of it in the case. */
  private put(c: Creature, x: number, y: number): void {
    const within = (at: number, size: number) => {
      const room = Math.min(c.reach + BERTH, size / 2);
      return Math.min(size - room, Math.max(room, at));
    };
    c.moveBy(within(x, this.view.width) - c.x, within(y, this.floor) - c.y);
  }

  /** How far down the case is open. */
  private get floor(): number {
    const { keepOut, view } = this;
    return keepOut && keepOut.width > view.width * 0.6 ? keepOut.y : view.height;
  }

  creatureAt(x: number, y: number, slack = CURSOR_GRIP.glass): Creature | null {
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

  /**
   * Advance the world. `received` is keyed by creature id. Returns everything
   * worth hearing since the last call.
   */
  update(dt: number, received: Received): readonly WorldEvent[] {
    this.timeS += dt;
    this.write(dt);
    this.moveStar(dt);
    this.shareLight(dt, received);

    const { creatures } = this;
    const { velocity } = this.star;
    if (this.held) {
      const { creature, node, x, y } = this.held;
      creature.tug(node, x, y, dt);
    }
    for (const c of creatures) {
      if (Math.hypot(velocity.x, velocity.y) > 60 && this.held?.creature !== c) {
        c.stir(this.star.x, this.star.y, velocity.x * dt * 2.2, velocity.y * dt * 2.2, 58);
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
    const { events } = this;
    this.events = [];
    return events;
  }

  /** The current state as the renderer wants it. */
  moment(dtS: number): Moment {
    const bodies: GlassBody[] = this.creatures.flatMap((c) => [...c.bodies]);
    const trail = this.trailBody();
    if (trail) bodies.push(trail);
    return {
      bodies,
      star: this.star,
      aim: this.star.aim,
      focus: this.star.focus,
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
      if (next && !this.star.claimed) this.star.sendTo(next.x, next.y);
      return;
    }
    const stroke = script.title.strokes[script.stroke];
    if (!stroke) {
      this.script = null;
      if (!this.star.claimed) {
        this.star.sendTo(this.view.width * 0.5, this.floor * 0.82);
        this.star.wanderIn(1.5);
      }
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
    if (!this.star.claimed) this.star.sendTo(tip.x, tip.y);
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
    const { star, visiting, view } = this;
    if (visiting) {
      // A piece on its way out would take the only light with it.
      if (visiting.leaving) this.visiting = null;
      else star.sendTo(visiting.perch.x, visiting.perch.y);
    }
    // A claimed star has left the title's pen; the glass runs on without it.
    const drawing = this.trail !== null && !(this.script && star.claimed);
    if (!drawing && !this.held && !this.carried && !this.writing) {
      star.wander(dt, { width: view.width, height: this.floor }, this.timeS, this.calm);
    }
    const from = { x: star.x, y: star.y };
    star.update(dt, drawing);
    star.swing(dt, this.creatures);
    if (drawing) this.touched = null;
    else this.play(from);
  }

  /**
   * Glass answers the star at once: drawn along a piece, it plays that piece's
   * phrase note by note, in the order the line was drawn.
   */
  private play(from: Point): void {
    const { star } = this;
    const moving = Math.hypot(star.velocity.x, star.velocity.y) > TOUCH_SPEED;
    const steps = Math.min(
      16,
      Math.max(1, Math.ceil(Math.hypot(star.x - from.x, star.y - from.y) / 14)),
    );
    // Look along the way it came, or a fast star would step over thin glass.
    for (let k = 1; k <= steps; k++) {
      const x = from.x + ((star.x - from.x) * k) / steps;
      const y = from.y + ((star.y - from.y) * k) / steps;
      const creature = this.creatureAt(x, y, TOUCH_UNITS);
      if (!creature || creature.phase === 'cooling') {
        this.touched = null;
        continue;
      }
      const step = creature.stepAt(x, y);
      if (this.touched?.creature === creature && this.touched.step === step) continue;
      this.touched = { creature, step };
      if (!moving || this.timeS - (this.played?.atS ?? -1) < TOUCH_GAP_SECONDS) continue;
      this.played = { creature, atS: this.timeS };
      // Its own song goes on from here.
      creature.step = step;
      // The star is on it, whatever the last count of light said.
      creature.light = Math.max(creature.light, 0.6);
      this.sound(creature, step, creature.light, true);
    }
  }

  /** Sound one step of a piece's phrase, unless it is a rest. */
  private sound(c: Creature, step: number, strength: number, played: boolean): void {
    const note = c.voice.phrase[step];
    if (note === null || note === undefined) return;
    const height = (c.voice.register + 1) / 3 + note / 24;
    c.sing(c.voice.places[step] as number, strength, noteColour(height));
    this.events.push({ type: 'note', creature: c, step: note, played });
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
    const { width } = this.view;
    const height = this.floor;
    if (c.leaving) {
      const dx = c.x - width / 2;
      const dy = c.y - this.view.height / 2;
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

    if (this.keepOut && height === this.view.height) {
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
      if (this.played?.creature === c && this.timeS - this.played.atS < PLAYED_SECONDS) continue;
      c.step = (c.step + 1) % c.voice.phrase.length;
      if (c.light >= 0.05) this.sound(c, c.step, 0.25 + 0.75 * c.light, false);
    }
  }
}
