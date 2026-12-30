import { describe, expect, it } from 'vitest';
import {
  CHORD_BEATS,
  frequencyOf,
  nearestTone,
  noteNames,
  pitchOf,
  rootOf,
} from '../../src/sound/harmony.ts';
import { shapeStroke } from '../../src/world/stroke.ts';
import { readVoice } from '../../src/world/voice.ts';
import { line } from '../drawings.ts';

describe('harmony', () => {
  it('climbs the home chord from D4', () => {
    expect([0, 1, 2, 3, 4, 5].map((step) => pitchOf(step, 0, 0))).toEqual([62, 64, 65, 69, 72, 74]);
  });

  it('keeps every step inside the chord of the moment', () => {
    const second = Array.from({ length: 8 }, (_, step) => pitchOf(step, -1, CHORD_BEATS) % 12);
    for (const pitch of second) expect([10, 2, 5, 9, 4]).toContain(pitch);
    expect(rootOf(0) % 12).toBe(2);
    expect(rootOf(CHORD_BEATS) % 12).toBe(10);
  });

  it('leaves room between low voices: a triad, never neighbouring tones', () => {
    expect([0, 1, 2, 3].map((step) => pitchOf(step, -1, 0))).toEqual([50, 53, 57, 62]);
    for (let chord = 0; chord < 4; chord++) {
      const low = Array.from({ length: 8 }, (_, step) => pitchOf(step, -1, chord * CHORD_BEATS));
      const gaps = low.slice(1).map((pitch, i) => pitch - (low[i] as number));
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(3);
    }
  });

  it('finds the nearest tone of the chord of the moment', () => {
    expect(nearestTone(90.4, 0)).toBe(89);
    expect(nearestTone(86, 0)).toBe(86);
    expect(nearestTone(94, 0)).toBe(93);
    expect(nearestTone(94, CHORD_BEATS)).toBe(94);
  });

  it('tunes A4 to 440 and names notes low to high', () => {
    expect(frequencyOf(69)).toBe(440);
    expect(noteNames([3, 0, null, 0], 0)).toEqual(['D', 'A']);
  });
});

describe('a voice', () => {
  it('rises with a rising line and drones on a flat one', () => {
    const rising = readVoice(line(0, 300, 200, 0), 360, 0).phrase.filter((s) => s !== null);
    expect(rising).toEqual([0, 2, 4, 5, 7].slice(0, rising.length));
    const flat = readVoice(line(0, 100, 360, 100), 360, 0).phrase.filter((s) => s !== null);
    expect(new Set(flat).size).toBe(1);
  });

  it('gives small things high voices and large things low ones', () => {
    expect(readVoice(line(0, 0, 60, 0), 60, 0).register).toBe(1);
    expect(readVoice(line(0, 0, 600, 0), 600, 0).register).toBe(-1);
  });

  it('does not depend on where the shape was drawn', () => {
    // These snap to 260 units wide, the edge of the low register, give or take a rounding.
    const registers = [100.1, 333.3, 411.7].map(
      (x) => readVoice(shapeStroke(line(x, 300, x + 259.9, 300)).points, 260, 0).register,
    );
    expect(registers).toEqual([0, 0, 0]);
  });
});
