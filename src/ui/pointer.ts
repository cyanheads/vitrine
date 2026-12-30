/**
 * @file ui/pointer.ts
 * Mouse, pen and touch into the world's few verbs. A mouse carries the star by
 * hovering. A finger cannot hover, so it picks the star up: one finger on the
 * star, or two anywhere, which also pinch the light.
 */

import { CURSOR_GRIP, type Grip, type World } from '../world/world.ts';

const DOUBLE_MS = 340;
const DOUBLE_PX = 26;
const WHEEL_RANGE_PX = 1100;
/** A page can open under a resting mouse; it has to move this far to take the star. */
const STIR_PX = 6;
/** A fingertip covers what it is aiming at, so it reaches further. */
const FINGER_GRIP: Grip = { glass: 18, star: 34 };

export interface PointerHooks {
  /** First chance to start audio: runs on every press. */
  onPress(): void;
  /** Let go of anything. `drawn` when a line became glass. */
  onRelease(drawn: boolean): void;
  /** Runs whenever the pointer is used, so words can fit the hand. */
  onHand(hand: 'mouse' | 'touch'): void;
}

export function listen(
  canvas: HTMLCanvasElement,
  world: World,
  hooks: PointerHooks,
  signal: AbortSignal,
): void {
  const fingers = new Map<number, { x: number; y: number }>();
  let active: number | null = null;
  let pair = { spread: 0, x: 0, y: 0 };
  let lastPress = { at: -Infinity, x: 0, y: 0 };
  /** Where the star was before the first finger of a pair landed. */
  let before = { x: 0, y: 0 };
  let firstSeen: { x: number; y: number } | null = null;
  let stirred = false;

  const locate = (event: { clientX: number; clientY: number }) => {
    const box = canvas.getBoundingClientRect();
    return [
      ((event.clientX - box.left) / box.width) * world.view.width,
      ((event.clientY - box.top) / box.height) * world.view.height,
    ] as const;
  };
  const measurePair = () => {
    const [a, b] = [...fingers.values()];
    if (!a || !b) return pair;
    return {
      spread: Math.hypot(a.x - b.x, a.y - b.y),
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
    };
  };
  const handOf = (event: PointerEvent) => (event.pointerType === 'touch' ? 'touch' : 'mouse');

  canvas.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0) return;
      const hand = handOf(event);
      const grip = hand === 'touch' ? FINGER_GRIP : CURSOR_GRIP;
      hooks.onHand(hand);
      hooks.onPress();
      stirred = true;
      canvas.setPointerCapture(event.pointerId);
      fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (fingers.size === 2) {
        // What the first finger began was only the start of a pair. A finger left over
        // from an earlier pair began nothing, and the star is where that pair took it.
        if (active !== null) {
          world.cancel();
          world.pointTo(before.x, before.y);
          active = null;
        }
        pair = measurePair();
        return;
      }
      if (fingers.size > 2) return;

      before = { ...world.star.goal };
      const [x, y] = locate(event);
      const quick =
        event.timeStamp - lastPress.at < DOUBLE_MS &&
        Math.hypot(event.clientX - lastPress.x, event.clientY - lastPress.y) < DOUBLE_PX;
      lastPress = { at: event.timeStamp, x: event.clientX, y: event.clientY };
      if (quick && world.strike(x, y, grip.glass)) return;
      active = event.pointerId;
      canvas.dataset.mode = world.press(x, y, grip);
    },
    { signal },
  );

  canvas.addEventListener(
    'pointermove',
    (event) => {
      const finger = fingers.get(event.pointerId);
      if (finger) {
        finger.x = event.clientX;
        finger.y = event.clientY;
      }
      if (fingers.size === 2) {
        const now = measurePair();
        // Fingers closing together gather the light into a beam; moving together, they carry it.
        world.focusBy((pair.spread - now.spread) / 260);
        const scale = world.view.width / canvas.clientWidth;
        world.steer((now.x - pair.x) * scale, (now.y - pair.y) * scale);
        pair = now;
        return;
      }
      if (event.pointerId === active) {
        // Coalesced samples keep a fast stroke round on slow displays.
        for (const sample of event.getCoalescedEvents?.() ?? []) world.drag(...locate(sample));
        world.drag(...locate(event));
      } else if (fingers.size === 0) {
        firstSeen ??= { x: event.clientX, y: event.clientY };
        stirred ||= Math.hypot(event.clientX - firstSeen.x, event.clientY - firstSeen.y) > STIR_PX;
        if (!stirred) return;
        hooks.onHand(handOf(event));
        const [x, y] = locate(event);
        world.pointTo(x, y);
        canvas.dataset.mode = world.creatureAt(x, y) ? 'over' : 'idle';
      }
    },
    { signal },
  );

  const release = (event: PointerEvent) => {
    fingers.delete(event.pointerId);
    // The two left of three may not be the two last measured.
    if (fingers.size === 2) pair = measurePair();
    if (event.pointerId !== active) return;
    active = null;
    canvas.dataset.mode = 'idle';
    if (event.type === 'pointercancel') world.cancel();
    else hooks.onRelease(world.lift() !== null);
  };
  canvas.addEventListener('pointerup', release, { signal });
  canvas.addEventListener('pointercancel', release, { signal });

  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      const px = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 32 : event.deltaY;
      world.focusBy(-px / WHEEL_RANGE_PX);
    },
    { passive: false, signal },
  );
}
