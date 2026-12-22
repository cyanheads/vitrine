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
  /** Rays shed by singing glass while any sings. */
  readonly voiceRays: number;
  /** Upper bound on light-buffer pixels. */
  readonly lightPixels: number;
  /** Upper bound on canvas pixels. */
  readonly canvasPixels: number;
  readonly dust: number;
}

export const TIERS: readonly Tier[] = [
  {
    starRays: 9_000,
    hotRays: 3_500,
    voiceRays: 1_600,
    lightPixels: 260_000,
    canvasPixels: 1_300_000,
    dust: 700,
  },
  {
    starRays: 18_000,
    hotRays: 6_500,
    voiceRays: 2_400,
    lightPixels: 450_000,
    canvasPixels: 2_600_000,
    dust: 1_400,
  },
  {
    starRays: 30_000,
    hotRays: 10_000,
    voiceRays: 3_000,
    lightPixels: 750_000,
    canvasPixels: 5_200_000,
    dust: 2_400,
  },
  {
    starRays: 60_000,
    hotRays: 16_000,
    voiceRays: 4_000,
    lightPixels: 1_200_000,
    canvasPixels: 8_300_000,
    dust: 3_600,
  },
];

/** Largest ray count any tier asks for; buffers are sized to it once. */
export const MAX_RAYS = Math.max(...TIERS.map((t) => t.starRays + t.hotRays + t.voiceRays));

/** Slower than this is too slow, unless the display itself runs no faster. */
const SLOW_FRAME_MS = 19.5;
/** Paces within this ratio of each other count as the same. */
const SAME_PACE = 1.17;
/** Frames ignored after a change: they pay for new textures and shaders. */
const WARM_UP_FRAMES = 8;
const SETTLE_FRAMES = 45;
const RETRY_AFTER_MS = 20_000;

/**
 * Tracks frame pacing and picks a tier.
 *
 * A long frame is not proof of an overloaded GPU: a phone saving power, or a slow
 * display, hands out frames at 30 Hz whatever is drawn. The way to tell is to draw
 * less. Once the cheapest tier is reached, its pace is the best to be had here, and
 * the tier returns to the highest one that kept that pace.
 */
export class Quality {
  level: number;
  private average = 0;
  private frames = 0;
  private sinceChangeMs = 0;
  private ceiling = TIERS.length - 1;
  /** The best pace the cheapest tier could reach, or 0 while that is untested. */
  private bestMs = 0;
  /** Pace at each tier passed on the present way down, highest first. */
  private descent: { readonly level: number; readonly paceMs: number }[] = [];
  /** The ceiling from before that way down. */
  private ceilingBefore = this.ceiling;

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
    this.frames++;
    this.sinceChangeMs += frameMs;
    const counted = this.frames - WARM_UP_FRAMES;
    if (counted < 1) return false;
    // A plain mean at first, so that it is right as soon as it is read. After that,
    // slow enough that a handful of dropped frames does not pass for a slow GPU.
    this.average += (frameMs - this.average) * Math.max(0.03, 1 / counted);
    if (this.frames < SETTLE_FRAMES) return false;

    // The display can speed up again: the phone is charged, the window moves.
    this.bestMs = Math.min(this.bestMs, this.average);
    const slowMs = Math.max(SLOW_FRAME_MS, this.bestMs * SAME_PACE);
    if (this.average > slowMs) return this.level > 0 ? this.stepDown() : this.settleForBest();
    this.descent = [];
    if (
      this.average < slowMs * 0.9 &&
      this.level < this.ceiling &&
      this.sinceChangeMs > RETRY_AFTER_MS
    ) {
      return this.change(this.level + 1);
    }
    return false;
  }

  private stepDown(): boolean {
    if (this.descent.length === 0) this.ceilingBefore = this.ceiling;
    this.descent.push({ level: this.level, paceMs: this.average });
    // Failing soon after a climb means the climb was the mistake.
    if (this.sinceChangeMs < RETRY_AFTER_MS / 2) this.ceiling = this.level - 1;
    return this.change(this.level - 1);
  }

  /** Nothing cheaper is left: go back up as far as it cost nothing to come down. */
  private settleForBest(): boolean {
    this.bestMs = this.average;
    const { descent } = this;
    this.descent = [];
    const free = descent.findIndex(({ paceMs }) => paceMs <= this.bestMs * SAME_PACE);
    const step = descent[free];
    if (!step) return false;
    this.ceiling = free === 0 ? this.ceilingBefore : step.level;
    return this.change(step.level);
  }

  private change(level: number): boolean {
    this.level = level;
    this.frames = 0;
    this.sinceChangeMs = 0;
    this.average = 0;
    return true;
  }
}
