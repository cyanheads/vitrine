/**
 * @file world/voice.ts
 * Reads a melody off a drawn shape. Pitch follows the height of the line in the
 * order it was drawn; size sets the register.
 */

import type { Point } from './stroke.ts';

export interface Voice {
  /** Scale steps from the voice's lowest note; `null` is a rest. */
  readonly phrase: readonly (number | null)[];
  /** Where along the body (0..1) each phrase step sits. */
  readonly places: readonly number[];
  /** Grid beats per phrase step. */
  readonly pace: 1 | 2 | 3;
  /** Octaves below (negative) or above the middle register. */
  readonly register: -1 | 0 | 1;
}

const RANGE_STEPS = 7;
/** Settles exact ties one way, so moving a shape can never change its tune. */
const TIE_BREAK = 1e-6;

export function readVoice(points: readonly Point[], length: number, seed: number): Voice {
  const notes = Math.max(2, Math.min(8, Math.round(length / 75)));
  let top = Infinity;
  let bottom = -Infinity;
  let left = Infinity;
  let right = -Infinity;
  for (const p of points) {
    top = Math.min(top, p.y);
    bottom = Math.max(bottom, p.y);
    left = Math.min(left, p.x);
    right = Math.max(right, p.x);
  }
  const height = Math.max(bottom - top, 1);
  const span = Math.max(height, right - left);
  // A nearly flat line should drone, not leap across the full range.
  const reach = RANGE_STEPS * Math.min(1, (height / span) * 1.6);
  const phrase: (number | null)[] = [];
  const places: number[] = [];
  for (let i = 0; i < notes; i++) {
    const u = notes === 1 ? 0 : i / (notes - 1);
    const p = points[Math.round(u * (points.length - 1))] as Point;
    phrase.push(Math.round(((bottom - p.y) / height) * reach + TIE_BREAK));
    places.push(u);
  }
  // Breathe before repeating, for as long as makes each phrase its own length.
  const rests = 2 + (seed % 4);
  for (let i = 0; i < rests; i++) {
    phrase.push(null);
    places.push(1);
  }
  return {
    phrase,
    places,
    pace: length > 520 ? 1 : length > 220 ? 2 : 3,
    register: span > 260 + TIE_BREAK ? -1 : span > 110 + TIE_BREAK ? 0 : 1,
  };
}
