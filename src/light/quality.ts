/**
 * @file light/quality.ts
 * Steps rendering cost down when frames run long, and cautiously back up.
 */

export interface Tier {
  /** Spectral rays traced from the star each frame; a multiple of the shader's
   * six-wavelength bundle. */
  readonly starRays: number;
  /** Rays shed by molten glass while any is hot. */
  readonly hotRays: number;
  /** Upper bound on light-buffer pixels. */
  readonly lightPixels: number;
  /** Upper bound on canvas pixels. */
  readonly canvasPixels: number;
  readonly dust: number;
}

export const TIERS: readonly Tier[] = [
  { starRays: 15_000, hotRays: 5_000, lightPixels: 350_000, canvasPixels: 1_300_000, dust: 700 },
  { starRays: 30_000, hotRays: 9_000, lightPixels: 700_000, canvasPixels: 2_600_000, dust: 1_400 },
  {
    starRays: 60_000,
    hotRays: 16_000,
    lightPixels: 1_300_000,
    canvasPixels: 5_200_000,
    dust: 2_400,
  },
  {
    starRays: 120_000,
    hotRays: 26_000,
    lightPixels: 2_100_000,
    canvasPixels: 8_300_000,
    dust: 3_600,
  },
];

/** Largest ray count any tier asks for; buffers are sized to it once. */
export const MAX_RAYS = Math.max(...TIERS.map((t) => t.starRays + t.hotRays));

const SLOW_FRAME_MS = 19.5;
const SETTLE_FRAMES = 45;
const RETRY_AFTER_MS = 20_000;

/** Tracks frame pacing and picks a tier. */
export class Quality {
  level: number;
  private average = 16;
  private frames = 0;
  private sinceChangeMs = 0;
  private ceiling = TIERS.length - 1;

  constructor(start: number) {
    this.level = start;
  }

  get tier(): Tier {
    return TIERS[this.level] as Tier;
  }

  /** Feed one frame interval; returns true when the tier changed. */
  update(frameMs: number): boolean {
    // A hidden tab or a debugger pause says nothing about rendering cost.
    if (frameMs > 250) return false;
    this.average += (frameMs - this.average) * 0.06;
    this.frames++;
    this.sinceChangeMs += frameMs;
    if (this.frames < SETTLE_FRAMES) return false;

    if (this.average > SLOW_FRAME_MS && this.level > 0) {
      // Failing soon after a climb means the climb was the mistake.
      if (this.sinceChangeMs < RETRY_AFTER_MS / 2) this.ceiling = this.level - 1;
      return this.change(this.level - 1);
    }
    if (
      this.average < SLOW_FRAME_MS * 0.9 &&
      this.level < this.ceiling &&
      this.sinceChangeMs > RETRY_AFTER_MS
    ) {
      return this.change(this.level + 1);
    }
    return false;
  }

  private change(level: number): boolean {
    this.level = level;
    this.frames = 0;
    this.sinceChangeMs = 0;
    this.average = 16;
    return true;
  }
}
