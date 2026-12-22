import { describe, expect, it } from 'vitest';
import { fillResponse } from '../../src/sound/room.ts';

const RATE = 8000;
const response = new Float32Array(RATE * 5);
fillResponse(response, RATE);

const levelDb = (fromS: number, toS: number) => {
  const part = response.subarray(fromS * RATE, toS * RATE);
  return 10 * Math.log10(part.reduce((sum, v) => sum + v * v, 0) / part.length);
};

describe('the room', () => {
  it('swells before it fades, so nothing slaps back', () => {
    expect(levelDb(0, 0.005)).toBeLessThan(levelDb(0.04, 0.1) - 12);
  });

  it('has faded out by the time it is cut off', () => {
    expect(levelDb(4.8, 5)).toBeLessThan(levelDb(0.04, 0.2) - 50);
  });

  it('darkens as it fades', () => {
    // Differencing favours high frequencies, so its share of the energy is a brightness.
    const brightness = (fromS: number, toS: number) => {
      let rough = 0;
      let all = 0;
      for (let i = fromS * RATE + 1; i < toS * RATE; i++) {
        rough += ((response[i] as number) - (response[i - 1] as number)) ** 2;
        all += (response[i] as number) ** 2;
      }
      return rough / all;
    };
    expect(brightness(3, 4)).toBeLessThan(brightness(0, 1) / 3);
  });
});
