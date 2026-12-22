/**
 * @file world/star.ts
 * The one lamp in the case. It goes where it is sent, by the pen writing the
 * title or by the visitor, and wanders when nobody has sent it anywhere lately.
 */

import type { View } from '../light/scene.ts';
import type { Creature } from './creature.ts';

/** How long it waits before it wanders, before and after a visitor has moved it. */
const UNCLAIMED_SECONDS = 7;
const CLAIMED_SECONDS = 25;

export class Star {
  x: number;
  y: number;
  power = 0;
  /** 0 is an even lamp; larger values narrow it to a beam. */
  focus = 0;
  /** Unit direction of the beam. */
  readonly aim = { x: 1, y: 0 };
  readonly velocity = { x: 0, y: 0 };
  /** Where it is headed. */
  readonly goal: { x: number; y: number };
  /** True once a visitor has moved it; from then on it is theirs. */
  claimed = false;

  private idleFor = 0;
  private focusGoal = 0;

  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
    this.goal = { x, y };
  }

  sendTo(x: number, y: number): void {
    this.goal.x = x;
    this.goal.y = y;
    this.idleFor = 0;
  }

  /** Be somewhere at once, without crossing the space between. */
  place(x: number, y: number): void {
    this.sendTo(x, y);
    this.x = x;
    this.y = y;
  }

  /** Start wandering `seconds` from now if nobody has claimed it by then. */
  wanderIn(seconds: number): void {
    this.idleFor = UNCLAIMED_SECONDS - seconds;
  }

  /** Keep the same place in a case of another size. */
  rescale(sx: number, sy: number): void {
    this.x *= sx;
    this.y *= sy;
    this.goal.x *= sx;
    this.goal.y *= sy;
  }

  /** Narrow (positive) or widen the light. */
  narrow(amount: number): void {
    this.focusGoal = Math.min(1, Math.max(0, this.focusGoal + amount));
  }

  /** Drift through `room` on its own, if it has been left alone long enough. */
  wander(dt: number, room: View, timeS: number, calm: number): void {
    this.idleFor += dt;
    const patience = this.claimed ? CLAIMED_SECONDS : UNCLAIMED_SECONDS;
    if (this.idleFor <= patience) return;
    const t = timeS * 0.16 * calm;
    const ease = Math.min(1, (this.idleFor - patience) / 4);
    const x = room.width * (0.5 + 0.4 * Math.sin(t * 1.3 + 0.6));
    const y = room.height * (0.52 + 0.4 * Math.sin(t * 1.9 + 2.2));
    const k = ease * (1 - Math.exp(-dt * 0.9));
    this.goal.x += (x - this.goal.x) * k;
    this.goal.y += (y - this.goal.y) * k;
  }

  /** Move toward the goal. A star that is drawing stays close to the hand. */
  update(dt: number, drawing: boolean): void {
    // It pours itself into the glass it is laying, then recovers.
    const power = drawing ? 0.16 : 1;
    this.power += (power - this.power) * (1 - Math.exp(-dt / (drawing ? 0.12 : 0.9)));

    const pull = 1 - Math.exp(-dt * (drawing ? 40 : 15));
    const dx = (this.goal.x - this.x) * pull;
    const dy = (this.goal.y - this.y) * pull;
    this.x += dx;
    this.y += dy;
    const blend = 1 - Math.exp(-dt * 18);
    this.velocity.x += (dx / dt - this.velocity.x) * blend;
    this.velocity.y += (dy / dt - this.velocity.y) * blend;

    const target = this.focusGoal <= 0.001 ? 0 : 0.6 * 1500 ** this.focusGoal;
    this.focus += (target - this.focus) * (1 - Math.exp(-dt * 7));
  }

  /** Turn the beam toward the nearest glass, or onward if there is none. */
  swing(dt: number, creatures: readonly Creature[]): void {
    let want: number | null = null;
    let nearest = Infinity;
    for (const c of creatures) {
      if (c.leaving) continue;
      const d = Math.hypot(c.x - this.x, c.y - this.y) - c.reach;
      if (d >= nearest) continue;
      nearest = d;
      want = Math.atan2(c.y - this.y, c.x - this.x);
    }
    if (want === null && Math.hypot(this.velocity.x, this.velocity.y) > 25) {
      want = Math.atan2(this.velocity.y, this.velocity.x);
    }
    if (want === null) return;
    const now = Math.atan2(this.aim.y, this.aim.x);
    const turn = Math.atan2(Math.sin(want - now), Math.cos(want - now));
    const angle = now + turn * (1 - Math.exp(-dt * 5));
    this.aim.x = Math.cos(angle);
    this.aim.y = Math.sin(angle);
  }
}
