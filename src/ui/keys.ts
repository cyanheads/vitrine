/**
 * @file ui/keys.ts
 * The case from a keyboard. Arrows carry the star, Space puts it to work, and it
 * draws with the same verbs a pointer uses.
 *
 * Space works two ways, because holding it and an arrow at once is beyond some
 * hands and some keyboards: tap it to start a line and again to end it, or hold
 * it while steering and let go.
 */

import type { Grip, World } from '../world/world.ts';
import { NOTICE_UNITS } from './placard.ts';

/** Whatever the card has named, a key can take hold of. */
const KEY_GRIP: Grip = { glass: NOTICE_UNITS, star: 0 };
/** A tap nudges the star; holding an arrow brings it up to speed. */
const SLOW = 150;
const FAST = 900;
const FAST_DRAWING = 460;
const RAMP_SECONDS = 0.9;
/** How quickly the star takes a new direction. Slow enough to round off corners. */
const TURN_RATE = 9;
/** Space let go of sooner than this was a tap, and what it started goes on. */
const TAP_SECONDS = 0.25;
/** Light narrowed per second, of its whole range. */
const NARROW_RATE = 0.7;

type Held = 'left' | 'right' | 'up' | 'down' | 'narrow' | 'widen';

/** Both characters of a key share a meaning, so releasing Shift first cannot leave it down. */
const HELD_KEYS = new Map<string, Held>([
  ['ArrowLeft', 'left'],
  ['ArrowRight', 'right'],
  ['ArrowUp', 'up'],
  ['ArrowDown', 'down'],
  ['+', 'narrow'],
  ['=', 'narrow'],
  ['-', 'widen'],
  ['_', 'widen'],
]);

export interface KeyHooks {
  /** Runs before a key takes effect: a chance to start audio and show the focus. */
  onKey(): void;
  onRelease(drawn: boolean): void;
  toggleSound(): void;
  /** Words for someone who cannot see what a key just did. */
  say(text: string): void;
}

export class Keys {
  private readonly world: World;
  private readonly hooks: KeyHooks;
  private readonly held = new Set<Held>();
  private readonly velocity = { x: 0, y: 0 };
  private steeredFor = 0;
  /** Space has started something that is not finished. */
  private busy = false;
  private busyFor = 0;
  private moved = false;

  constructor(target: EventTarget, world: World, hooks: KeyHooks, signal: AbortSignal) {
    this.world = world;
    this.hooks = hooks;
    target.addEventListener('keydown', (event) => this.down(event as KeyboardEvent), { signal });
    target.addEventListener('keyup', (event) => this.up(event as KeyboardEvent), { signal });
    // A key let go of in another window is never heard here.
    target.addEventListener('blur', () => this.held.clear(), { signal });
  }

  /** Carry the star for one frame. */
  update(dt: number): void {
    const { held, velocity, world } = this;
    this.busyFor += dt;
    const way = (minus: Held, plus: Held) => Number(held.has(plus)) - Number(held.has(minus));
    const x = way('left', 'right');
    const y = way('up', 'down');
    this.steeredFor = x || y ? this.steeredFor + dt : 0;
    const fast = this.busy ? FAST_DRAWING : FAST;
    const speed = SLOW + (fast - SLOW) * Math.min(1, this.steeredFor / RAMP_SECONDS) ** 2;
    const share = speed / Math.max(1, Math.hypot(x, y));
    const blend = 1 - Math.exp(-dt * TURN_RATE);
    velocity.x += (x * share - velocity.x) * blend;
    velocity.y += (y * share - velocity.y) * blend;
    if (Math.hypot(velocity.x, velocity.y) > 4) {
      this.moved = true;
      world.steer(velocity.x * dt, velocity.y * dt);
    }
    const narrowing = way('widen', 'narrow');
    if (narrowing) world.focusBy(narrowing * NARROW_RATE * dt);
  }

  private down(event: KeyboardEvent): void {
    // Browser shortcuts pass through; on a Mac, releases under Command are never sent.
    if (event.metaKey || event.ctrlKey || event.altKey) {
      this.held.clear();
      return;
    }
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    // On a button, Space presses the button.
    if (key === ' ' && (event.target as Element | null)?.tagName === 'BUTTON') return;
    const held = HELD_KEYS.get(key);
    if (!held && !(key === ' ' || key === 'b' || key === 'n' || key === 'm' || key === 'Escape')) {
      return;
    }
    event.preventDefault();
    if (event.repeat) return;
    if (key === 'm') {
      this.hooks.toggleSound();
      return;
    }
    if (key === 'Escape') {
      this.busy = false;
      this.world.cancel();
      return;
    }
    this.hooks.onKey();
    if (held) this.held.add(held);
    else if (key === ' ') this.useStar();
    else if (this.busy) return;
    else if (key === 'b') this.breakPiece();
    else if (!this.world.visitNext()) this.hooks.say('The case is empty.');
  }

  private up(event: KeyboardEvent): void {
    const held = HELD_KEYS.get(event.key);
    if (held) this.held.delete(held);
    if (event.key === ' ' && this.busy && this.moved && this.busyFor > TAP_SECONDS) {
      this.finish();
    }
  }

  private useStar(): void {
    if (this.busy) {
      this.finish();
      return;
    }
    const { goal } = this.world.star;
    const piece = this.world.creatureAt(goal.x, goal.y, KEY_GRIP.glass);
    this.busy = true;
    this.busyFor = 0;
    this.moved = false;
    this.world.press(goal.x, goal.y, KEY_GRIP);
    this.hooks.say(piece ? `Holding ${piece.name}.` : 'Drawing.');
  }

  private finish(): void {
    this.busy = false;
    this.hooks.onRelease(this.world.lift() !== null);
  }

  private breakPiece(): void {
    const { goal } = this.world.star;
    const piece = this.world.creatureAt(goal.x, goal.y, KEY_GRIP.glass);
    if (!piece) this.hooks.say('No glass here to break.');
    else if (this.world.strike(goal.x, goal.y, KEY_GRIP.glass)) {
      this.hooks.say(`${piece.name} broke. It will mend.`);
    } else this.hooks.say('Wait for the other pieces to mend.');
  }
}
