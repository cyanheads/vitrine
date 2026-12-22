/**
 * @file sound/phrasing.ts
 * How a creature delivers one note of its phrase. The shape decides the pitches;
 * this decides how they are spoken, from the shape, the light, and what the
 * creature last sang. Nothing here is random: a shape always sings one way.
 */

import type { Creature } from '../world/creature.ts';

export interface Delivery {
  /** 0..1 loudness. */
  readonly force: number;
  /** 0..1 how much the note is struck rather than bowed. */
  readonly struck: number;
  readonly attackS: number;
  /** Seconds after its cue that the glass starts to move. */
  readonly lateS: number;
  /** How fast the two nearly equal modes of the glass drift past each other. */
  readonly beatHz: number;
  /** A few hundredths of a semitone, this piece's own. */
  readonly cents: number;
}

export type Singer = Pick<Creature, 'id' | 'voice' | 'offset' | 'light' | 'step'>;

/** What a creature last sang. */
export interface Sung {
  readonly step: number;
  readonly light: number;
  /** Passes through the phrase so far. */
  readonly round: number;
}

/** Most `offset` can be; it comes from a hash modulo seven. */
const OFFSETS = 6;
const LATEST_S = 0.072;
/** Twins share every note, so they start this far apart and this far out of tune at
 * most. Exactly together they would add up to one voice, four times as loud for four. */
const TWIN_LATEST_S = 0.02;
const TWIN_CENTS = 7;
const PLAYED_ATTACK_S = 0.05;
/** How steeply loudness follows light. */
const SWELL = 1.1;
/** Every second pass comes back as an echo, this much quieter. */
const ECHO = 0.6;

/** What to remember of this note. Singing on from the start again is a new pass;
 * the star playing the glass only moves the place it will sing on from. */
export function remember({ step, light }: Singer, last: Sung | undefined, byStar: boolean): Sung {
  const again = !byStar && last !== undefined && step <= last.step;
  return { step, light, round: (last?.round ?? 0) + (again ? 1 : 0) };
}

/** A creature singing by itself, in its own time. */
export function sung(singer: Singer, note: number, now: Sung, last: Sung | undefined): Delivery {
  const { light } = now;
  // Light that arrives strikes the glass. Light that stays only bows it.
  const arrival = Math.min(1, Math.max(0, light - (last?.light ?? 0)) * 2.2);
  return {
    force: emphasis(singer, note) * light ** SWELL * (now.round % 2 === 1 ? ECHO : 1),
    struck: light ** 2 * (0.2 + 0.8 * arrival),
    attackS: 0.34 - 0.2 * light,
    // Voices that share a beat arrive as a choir would, not as one block.
    lateS: (LATEST_S * singer.offset) / OFFSETS + TWIN_LATEST_S * ownShare(singer),
    ...tuning(singer),
  };
}

/** The star drawn across the glass: it answers at once, and rings. */
export function played(singer: Singer, note: number): Delivery {
  return {
    force: emphasis(singer, note) * singer.light ** SWELL,
    struck: singer.light,
    attackS: PLAYED_ATTACK_S,
    lateS: 0,
    ...tuning(singer),
  };
}

/** A line leans into its high notes. */
function emphasis({ voice }: Singer, note: number): number {
  const notes = voice.phrase.filter((n) => n !== null);
  const low = Math.min(...notes);
  return 0.72 + (0.28 * (note - low)) / Math.max(1, Math.max(...notes) - low);
}

function tuning(singer: Singer): Pick<Delivery, 'beatHz' | 'cents'> {
  return {
    beatHz: 0.6 + 0.15 * singer.offset,
    cents: TWIN_CENTS * (ownShare(singer) - 0.5),
  };
}

/** 0..1, spread evenly over neighbouring ids. */
function ownShare({ id }: Singer): number {
  return (id * 0.618034) % 1;
}
