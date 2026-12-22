import { describe, expect, it } from 'vitest';
import { resample, shapeStroke, signedArea, strokeLength } from '../../src/world/stroke.ts';
import { heart, line, ring, spiral } from '../drawings.ts';

describe('reading a trail', () => {
  it('makes a pearl of a tap', () => {
    expect(shapeStroke([{ x: 40, y: 60 }]).form).toBe('pearl');
    expect(shapeStroke(line(0, 0, 6, 4)).form).toBe('pearl');
  });

  it('fills a loop, and leaves an open line open', () => {
    expect(shapeStroke(ring(200, 200, 80)).form).toBe('lens');
    expect(shapeStroke(heart(200, 200, 90)).form).toBe('lens');
    expect(shapeStroke(line(0, 0, 300, 40)).form).toBe('rod');
  });

  it('does not mistake a spiral or a retraced line for a loop', () => {
    expect(shapeStroke(spiral(300, 300, 130, 2.2)).form).toBe('rod');
    expect(shapeStroke([...line(0, 0, 300, 0), ...line(300, 0, 4, 0)]).form).toBe('rod');
  });

  it('winds every filled shape outward, whichever way it was drawn', () => {
    const clockwise = ring(200, 200, 80);
    for (const trail of [clockwise, [...clockwise].reverse(), [{ x: 5, y: 5 }]]) {
      expect(signedArea(shapeStroke(trail).points)).toBeGreaterThan(0);
    }
  });

  it('keeps loops that stop a little short of their start', () => {
    expect(shapeStroke(ring(200, 200, 80, 0.93)).form).toBe('lens');
  });
});

describe('resample', () => {
  it('spaces points evenly and keeps the ends', () => {
    const points = resample(
      [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 90, y: 0 },
      ],
      10,
      false,
    );
    expect(points.map((p) => Math.round(p.x))).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
  });

  it('does not repeat the start of a closed path', () => {
    const square = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ];
    expect(resample(square, 4, true)).toEqual(square);
    expect(strokeLength(square)).toBe(30);
  });
});
