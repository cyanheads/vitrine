import { afterEach, describe, expect, it, vi } from 'vitest';
import { Quality } from '../../src/light/quality.ts';
import { Renderer } from '../../src/light/renderer.ts';
import { fitView } from '../../src/light/scene.ts';
import {
  buildSpectrum,
  LAMBDA_COUNT,
  noteColour,
  refractiveIndex,
} from '../../src/light/spectrum.ts';

describe('the spectrum', () => {
  const table = buildSpectrum();
  const channel = (c: number) =>
    Array.from({ length: LAMBDA_COUNT }, (_, i) => table[i * 4 + c] as number);

  it('adds up to white', () => {
    for (const c of [0, 1, 2]) {
      const mean = channel(c).reduce((a, b) => a + b, 0) / LAMBDA_COUNT;
      expect(mean).toBeCloseTo(1, 4);
    }
  });

  it('runs blue to red and bends blue hardest', () => {
    expect(channel(2).indexOf(Math.max(...channel(2)))).toBeLessThan(80);
    expect(channel(0).indexOf(Math.max(...channel(0)))).toBeGreaterThan(150);
    expect(refractiveIndex(430)).toBeGreaterThan(refractiveIndex(550));
    expect(refractiveIndex(550)).toBeGreaterThan(refractiveIndex(680));
  });

  it('colours low notes red and high notes blue', () => {
    const [lowR, , lowB] = noteColour(0);
    const [highR, , highB] = noteColour(1);
    expect(lowR).toBe(1);
    expect(lowB).toBeLessThan(0.1);
    expect(highB).toBe(1);
    expect(highR).toBeLessThan(0.6);
  });
});

describe('quality', () => {
  const feed = (quality: Quality, ms: number, frames: number) => {
    for (let i = 0; i < frames; i++) quality.update(ms);
  };

  it('steps down when frames run long and holds when they do not', () => {
    const slow = new Quality(3);
    feed(slow, 30, 60);
    expect(slow.level).toBe(2);
    const steady = new Quality(3);
    feed(steady, 16.7, 4000);
    expect(steady.level).toBe(3);
  });

  it('ignores the gap left by a hidden tab', () => {
    const quality = new Quality(3);
    feed(quality, 16.7, 100);
    feed(quality, 5000, 100);
    expect(quality.level).toBe(3);
  });

  it('climbs back once, and stops trying after a climb fails', () => {
    const quality = new Quality(1);
    feed(quality, 16, 1400);
    expect(quality.level).toBe(2);
    feed(quality, 30, 20);
    expect(quality.level).toBe(1);
    feed(quality, 16, 4000);
    expect(quality.level).toBe(1);
  });

  /** Run for a while on a machine that takes `paceOf(level)` over each frame. */
  const play = (quality: Quality, seconds: number, paceOf: (level: number) => number) => {
    const seen = new Set<number>();
    for (let ms = 0; ms < seconds * 1000; ) {
      const pace = paceOf(quality.level);
      ms += pace;
      quality.update(pace);
      seen.add(quality.level);
    }
    return seen;
  };

  it('returns to where it was when drawing less does not help', () => {
    const phone = new Quality(2);
    expect(play(phone, 8, () => 33.3)).toContain(0);
    expect(phone.level).toBe(2);
    expect(play(phone, 12, () => 33.3)).toEqual(new Set([2]));
  });

  it('stays at the cheapest tier when each step down did help', () => {
    const quality = new Quality(3);
    play(quality, 20, (level) => [24, 31, 45, 60][level] as number);
    expect(quality.level).toBe(0);
  });

  it('goes back only as far as the pace holds', () => {
    // A 30 Hz display whose GPU can keep up at every tier but the top one.
    const quality = new Quality(3);
    play(quality, 12, (level) => (level === 3 ? 66.6 : 33.3));
    expect(quality.level).toBe(2);
    play(quality, 60, (level) => (level === 3 ? 66.6 : 33.3));
    expect(quality.level).toBe(2);
  });

  it('expects full speed again once a slow display speeds up', () => {
    const quality = new Quality(3);
    play(quality, 12, () => 33.3);
    expect(quality.level).toBe(3);
    play(quality, 5, () => 16.7);
    play(quality, 5, (level) => (level === 3 ? 30 : 16.7));
    expect(quality.level).toBe(2);
  });
});

describe('starting the renderer', () => {
  afterEach(() => vi.unstubAllGlobals());

  const start = (gpu: unknown) => {
    vi.stubGlobal('navigator', { gpu });
    return Renderer.create({} as HTMLCanvasElement, () => {});
  };

  it('says why there is no light to be had', async () => {
    await expect(start(undefined)).rejects.toMatchObject({ reason: 'no-webgpu' });
    await expect(start({ requestAdapter: async () => null })).rejects.toMatchObject({
      reason: 'no-adapter',
    });
  });

  it('reports an adapter that will not give up a device, and keeps the cause', async () => {
    const cause = new Error('out of memory');
    const requestDevice = () => Promise.reject(cause);
    await expect(start({ requestAdapter: async () => ({ requestDevice }) })).rejects.toMatchObject({
      name: 'UnsupportedError',
      reason: 'no-device',
      cause,
    });
  });
});

it('fits the world to a screen by area, but never shrinks glass below touch size', () => {
  const desk = fitView(1600, 1000);
  expect(desk.width * desk.height).toBeCloseTo(1_000_000, -1);
  expect(fitView(390, 844).width).toBeCloseTo(500, 0);
});
