import { describe, expect, it } from 'vitest';
import { Quality } from '../../src/light/quality.ts';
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
});

it('fits the world to a screen by area, but never shrinks glass below touch size', () => {
  const desk = fitView(1600, 1000);
  expect(desk.width * desk.height).toBeCloseTo(1_000_000, -1);
  expect(fitView(390, 844).width).toBeCloseTo(500, 0);
});
