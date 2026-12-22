/**
 * @file sound/choir.ts
 * Listens to the world and gives it a voice, for as long as there is someone to
 * hear. Everything is synthesised; `glass.ts` holds the sounds themselves.
 */

import type { Creature } from '../world/creature.ts';
import type { World, WorldEvent } from '../world/world.ts';
import { Glass, type Pen, type Sound } from './glass.ts';
import { frequencyOf, nearestTone, pitchOf, rootOf } from './harmony.ts';
import { played, remember, type Sung, sung } from './phrasing.ts';
import { buildRoom } from './room.ts';

const MASTER_LEVEL = 1.5;
/** Time constant of the whole piece fading in or out. */
const FADE_S = 0.06;
/** Long enough for that fade to be inaudible before the clock stops. */
const FADED_MS = 350;
/** How long a creature's last note takes to give way to its next. */
const LEGATO_S = 0.8;
/** Events a browser counts as permission to make sound. For a finger, pressing
 * down is not one: permission comes when it lifts. */
const GESTURES = ['pointerup', 'touchend', 'click', 'keydown'] as const;
const CLINK_LOWEST = 86;
const CLINK_RANGE = 13;
/** Drawn length, in world units, of a piece that breaks as grandly as any. */
const GRAND_LENGTH = 700;
const HIGHEST_SHARD = 119;

export class Choir {
  private context: AudioContext | null = null;
  private master!: GainNode;
  private glass!: Glass;
  private started = false;
  private hidden = false;
  /** Sound was turned on with the button, not merely left on. */
  private asked = false;
  private sleep: ReturnType<typeof setTimeout> | undefined;
  private pen: Pen | null = null;
  private lastTip: { x: number; y: number } | null = null;
  private root = -1;
  /** What each creature last sang by itself. */
  private readonly memory = new WeakMap<Creature, Sung>();
  /** The note each creature is sounding: a piece of glass has only one voice. */
  private readonly sounding = new WeakMap<Creature, Sound>();
  muted = false;

  constructor() {
    // Opening the audio device blocks for a tenth of a second or more. Before the
    // first picture that is a slightly longer dark; during a press it is a stutter.
    setTimeout(() => this.open());
    for (const gesture of GESTURES) addEventListener(gesture, () => this.resume(), true);
  }

  /** Someone has touched the case: sound is welcome from here on. */
  start(): void {
    this.started = true;
    this.open();
    this.settle();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.asked = !muted;
    this.settle();
  }

  /** Nobody can see the page, or somebody can again. */
  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    this.settle();
  }

  /** Follow the world for one frame. */
  update(world: World, events: readonly WorldEvent[], dt: number): void {
    if (!this.audible || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    this.followPen(world, dt, now);

    const root = rootOf(world.beat);
    if (root !== this.root) {
      this.root = root;
      this.glass.hum(frequencyOf(root), now);
    }
    this.glass.shine(world.star.power, now);

    for (const event of events) {
      switch (event.type) {
        case 'note':
          this.sing(event.creature, event.step, event.played, world, now);
          break;
        case 'wake':
          this.wake(event.creature, world, now);
          break;
        case 'clink': {
          const pitch = nearestTone(CLINK_LOWEST + Math.random() * CLINK_RANGE, world.beat);
          this.glass.tap(frequencyOf(pitch), 0.028 * event.strength, 0.5, event.x * 2 - 1, now);
          break;
        }
        case 'shatter':
          this.shatter(event.creature, world, now);
          break;
        case 'mend':
          this.mend(event.creature, world, now);
          break;
        default:
          event satisfies never;
      }
    }
  }

  private get audible(): boolean {
    return this.started && !this.muted && !this.hidden;
  }

  private open(): void {
    if (this.context) return;
    // The balanced hint trades a few milliseconds nobody can hear for a deadline
    // the audio thread can keep while the case is busy.
    const context = new AudioContext({ latencyHint: 'balanced' });
    this.context = context;
    const room = buildRoom(context);
    this.master = room.master;
    this.glass = new Glass(context, room);
    // A call or an alarm can stop the clock without asking.
    context.onstatechange = () => this.resume();
    this.settle();
  }

  /** Let the audio clock run only while someone can hear it. */
  private settle(): void {
    const { context, audible } = this;
    if (!context) return;
    clearTimeout(this.sleep);
    this.master.gain.setTargetAtTime(audible ? MASTER_LEVEL : 0, context.currentTime, FADE_S);
    if (audible) {
      this.resume();
      return;
    }
    this.pen?.lift(context.currentTime);
    this.pen = null;
    this.sleep = setTimeout(() => {
      context.suspend().then(() => askForSpeaker(this.audible && this.asked));
    }, FADED_MS);
  }

  private resume(): void {
    const { context } = this;
    if (!context || !this.audible) return;
    askForSpeaker(this.asked);
    if (context.state === 'running') return;
    // Refused without a gesture, or during a call; the next gesture asks again.
    context.resume().catch(() => {});
  }

  private panOf(x: number, world: World): number {
    return Math.max(-0.9, Math.min(0.9, (x / world.view.width) * 1.7 - 0.85));
  }

  private sing(creature: Creature, note: number, byStar: boolean, world: World, at: number): void {
    const last = this.memory.get(creature);
    const now = remember(creature, last, byStar);
    this.memory.set(creature, now);
    const delivery = byStar ? played(creature, note) : sung(creature, note, now, last);
    const frequency = frequencyOf(pitchOf(note, creature.voice.register, world.beat));
    this.sounding.get(creature)?.damp(at + delivery.lateS, LEGATO_S);
    this.sounding.set(
      creature,
      this.glass.sing(frequency, this.panOf(creature.x, world), delivery, at),
    );
  }

  /** It wakes trying over the first notes of its own tune. */
  private wake(creature: Creature, world: World, at: number): void {
    const { phrase, register } = creature.voice;
    const pan = this.panOf(creature.x, world);
    phrase
      .filter((note) => note !== null)
      .slice(0, 3)
      .forEach((note, i) => {
        const pitch = pitchOf(note, register, world.beat) + (register > 0 ? 0 : 12);
        this.glass.tap(frequencyOf(pitch), 0.03, 1.1, pan, at + i * 0.085);
      });
  }

  /**
   * The piece's own note cracks, then a crash of any pitch at all, whose last
   * shards land in the chord. Big glass breaks lower, into more, for longer.
   */
  private shatter(creature: Creature, world: World, at: number): void {
    const { beat } = world;
    const size = Math.min(1, creature.length / GRAND_LENGTH);
    const level = 0.6 + 0.3 * size;
    const pan = this.panOf(creature.x, world);
    this.sounding.get(creature)?.damp(at, 0.2);
    const crack = frequencyOf(pitchOf(0, creature.voice.register, beat));
    this.glass.tap(crack, 0.1 * level, 0.35, pan, at);
    this.glass.hiss(0.2 * level, 0.16, 2600, pan, at);
    this.glass.hiss(0.07 * level, 0.5 + 0.4 * size, 5200, pan, at + 0.02);
    const shards = Math.round(7 + 13 * size);
    const lowest = 98 - 14 * size;
    for (let i = 0; i < shards; i++) {
      const fall = Math.random() ** 1.8;
      const wild = lowest + Math.random() * (HIGHEST_SHARD - lowest);
      this.glass.tap(
        frequencyOf(fall > 0.35 ? nearestTone(wild, beat) : wild),
        0.05 * level * (1 - 0.6 * fall),
        0.35 + Math.random() * 0.5,
        pan + (Math.random() - 0.5) * 0.9,
        at + (0.5 + size) * fall,
      );
    }
  }

  /** The shards run together again, up through the chord. Gentler than the break. */
  private mend(creature: Creature, world: World, at: number): void {
    const pan = this.panOf(creature.x, world);
    this.glass.hiss(0.02, 1.1, 3800, pan, at);
    const delivery = { force: 0.3, struck: 0.3, attackS: 0.2, lateS: 0, beatHz: 0.9, cents: 0 };
    for (let i = 0; i < 5; i++) {
      const frequency = frequencyOf(pitchOf(i, creature.voice.register, world.beat));
      this.glass.sing(frequency, pan, delivery, at + i * 0.09);
    }
  }

  /** The pen squeals at the height it is at, louder the faster it moves. */
  private followPen(world: World, dt: number, now: number): void {
    const { trail } = world;
    if (!trail) {
      if (this.pen) {
        this.pen.lift(now);
        this.pen = null;
        this.glass.hiss(0.025, 0.9, 3000, this.panOf(this.lastTip?.x ?? 0, world), now);
      }
      this.lastTip = null;
      return;
    }
    const tip = trail.points[trail.points.length - 1] as { x: number; y: number };
    const speed = this.lastTip
      ? Math.hypot(tip.x - this.lastTip.x, tip.y - this.lastTip.y) / Math.max(dt, 1e-3)
      : 0;
    this.lastTip = { x: tip.x, y: tip.y };
    const step = Math.max(0, Math.round((1 - tip.y / world.view.height) * 9));
    const frequency = frequencyOf(pitchOf(step, 0, world.beat));
    this.pen ??= this.glass.draw(frequency, now);
    this.pen.follow(frequency, Math.min(1, speed / 700), now);
  }
}

/**
 * On iPhones a page's sound obeys the silent switch unless the page asks to be a
 * player, and being one pauses other apps' music. Nobody expects either from a
 * first touch, so it is asked for only once someone has turned the sound on by
 * hand, and given back in silence.
 */
function askForSpeaker(wanted: boolean): void {
  const { audioSession } = navigator as Navigator & { audioSession?: { type: string } };
  if (audioSession) audioSession.type = wanted ? 'playback' : 'auto';
}
