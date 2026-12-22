/**
 * @file ui/pointer.ts
 * Mouse, pen and touch into the world's few verbs. One finger draws or drags;
 * two fingers pinch the light.
 */

import type { World } from '../world/world.ts';

const DOUBLE_MS = 340;
const DOUBLE_PX = 26;
const WHEEL_RANGE_PX = 1100;

export interface PointerHooks {
  /** First chance to start audio: runs on every press. */
  onPress(): void;
  onDrawn(): void;
}

export function listen(canvas: HTMLCanvasElement, world: World, hooks: PointerHooks): void {
  const fingers = new Map<number, { x: number; y: number }>();
  let active: number | null = null;
  let spread = 0;
  let lastPress = { at: -Infinity, x: 0, y: 0 };

  const locate = (event: { clientX: number; clientY: number }) => {
    const box = canvas.getBoundingClientRect();
    return [
      ((event.clientX - box.left) / box.width) * world.view.width,
      ((event.clientY - box.top) / box.height) * world.view.height,
    ] as const;
  };
  const pinch = () => {
    const [a, b] = [...fingers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };

  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    hooks.onPress();
    canvas.setPointerCapture(event.pointerId);
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (fingers.size === 2) {
      world.cancel();
      active = null;
      spread = pinch();
      return;
    }
    if (fingers.size > 2) return;

    const [x, y] = locate(event);
    const quick =
      event.timeStamp - lastPress.at < DOUBLE_MS &&
      Math.hypot(event.clientX - lastPress.x, event.clientY - lastPress.y) < DOUBLE_PX;
    lastPress = { at: event.timeStamp, x: event.clientX, y: event.clientY };
    if (quick && world.strike(x, y)) return;
    active = event.pointerId;
    canvas.dataset.mode = world.press(x, y);
  });

  canvas.addEventListener('pointermove', (event) => {
    const finger = fingers.get(event.pointerId);
    if (finger) {
      finger.x = event.clientX;
      finger.y = event.clientY;
    }
    if (fingers.size === 2) {
      const now = pinch();
      // Fingers closing together gather the light into a beam.
      world.focusBy((spread - now) / 260);
      spread = now;
      return;
    }
    if (event.pointerId === active) {
      // Coalesced samples keep a fast stroke round on slow displays.
      for (const sample of event.getCoalescedEvents?.() ?? []) world.drag(...locate(sample));
      world.drag(...locate(event));
    } else if (fingers.size === 0) {
      const [x, y] = locate(event);
      world.pointTo(x, y);
      canvas.dataset.mode = world.creatureAt(x, y) ? 'over' : 'idle';
    }
  });

  const release = (event: PointerEvent) => {
    fingers.delete(event.pointerId);
    if (event.pointerId !== active) return;
    active = null;
    canvas.dataset.mode = 'idle';
    if (event.type === 'pointercancel') world.cancel();
    else if (world.lift()) hooks.onDrawn();
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);

  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      const px = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 32 : event.deltaY;
      world.focusBy(-px / WHEEL_RANGE_PX);
    },
    { passive: false },
  );
}
