import { describe, expect, it } from 'vitest';
import { played, remember, type Singer, sung } from '../../src/sound/phrasing.ts';

const singer = (change: Partial<Singer> = {}): Singer => ({
  id: 1,
  offset: 3,
  light: 0.8,
  step: 0,
  voice: {
    phrase: [0, 4, 2, null, null],
    places: [0, 0.5, 1, 1, 1],
    pace: 2,
    register: 0,
  },
  ...change,
});

/** Sing a phrase of given steps, returning how each note was delivered. */
function perform(steps: readonly number[], change: Partial<Singer> = {}) {
  let last: ReturnType<typeof remember> | undefined;
  return steps.map((step) => {
    const now = singer({ ...change, step });
    const memory = remember(now, last, false);
    const delivery = sung(now, now.voice.phrase[step] as number, memory, last);
    last = memory;
    return delivery;
  });
}

describe('a creature singing', () => {
  it('comes back quieter on every second pass', () => {
    const [first, , , echo, , , third] = perform([0, 1, 2, 0, 1, 2, 0]).map((d) => d.force);
    expect(echo).toBeLessThan((first as number) * 0.7);
    expect(third).toBe(first);
  });

  it('leans into the high notes of its line', () => {
    const [low, high, middle] = perform([0, 1, 2]).map((d) => d.force) as [number, number, number];
    expect(high).toBeGreaterThan(middle);
    expect(middle).toBeGreaterThan(low);
  });

  it('is struck by light that arrives and bowed by light that stays', () => {
    const [arriving, staying] = perform([0, 1]).map((d) => d.struck) as [number, number];
    expect(arriving).toBeGreaterThan(0.6);
    expect(staying).toBeLessThan(0.2);
  });

  it('is louder and quicker to speak in more light', () => {
    const [dim] = perform([0], { light: 0.2 });
    const [bright] = perform([0], { light: 0.9 });
    expect(bright?.force).toBeGreaterThan(dim?.force as number);
    expect(bright?.attackS).toBeLessThan(dim?.attackS as number);
  });

  it('keeps a twin close, but never exactly together', () => {
    const [one] = perform([0], { id: 1 });
    const [two] = perform([0], { id: 2 });
    if (!one || !two) throw new Error('No note.');
    expect(two.force).toBe(one.force);
    expect(two.beatHz).toBe(one.beatHz);
    expect(two.lateS).not.toBe(one.lateS);
    expect(Math.abs(two.lateS - one.lateS)).toBeLessThan(0.021);
    // A fifth of a semitone would be heard as out of tune.
    expect(two.cents).not.toBe(one.cents);
    expect(Math.abs(two.cents - one.cents)).toBeLessThan(8);
  });
});

describe('glass played by the star', () => {
  it('is not turned into an echo by being played backwards', () => {
    const passes = [2, 1, 0].reduce<ReturnType<typeof remember> | undefined>(
      (last, step) => remember(singer({ step }), last, true),
      undefined,
    );
    expect(passes?.round).toBe(0);
    expect(remember(singer({ step: 1 }), passes, false).round).toBe(0);
  });

  it('answers at once, however late that piece sings by itself', () => {
    expect(perform([0], { offset: 6 })[0]?.lateS).toBeGreaterThan(0.05);
    const answer = played(singer({ offset: 6 }), 4);
    expect(answer.lateS).toBe(0);
    expect(answer.attackS).toBeLessThan(0.1);
  });
});
