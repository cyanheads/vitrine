/**
 * @file sound/harmony.ts
 * The notes glass may sing. Everyone shares one slowly turning chord, so any
 * set of drawings is in tune with any other.
 */

/** Pitch classes, root first. Dm9, B♭maj7♯11, Fmaj9, C6/9. */
const CHORDS: readonly (readonly number[])[] = [
  [2, 5, 9, 0, 4],
  [10, 2, 5, 9, 4],
  [5, 9, 0, 4, 7],
  [0, 4, 7, 9, 2],
];

/** Grid beats each chord lasts: a little under fifteen seconds. */
export const CHORD_BEATS = 32;

/** Tones of a chord a low voice may sing: its triad. Down there a second is a growl. */
const LOW_TONES = 3;

const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
/** Lowest pitch of the middle register, D4. */
const MIDDLE = 62;

function chordAt(beat: number): readonly number[] {
  return CHORDS[Math.floor(beat / CHORD_BEATS) % CHORDS.length] as readonly number[];
}

/** MIDI pitch of the `step`th chord tone at or above a register's floor. */
export function pitchOf(step: number, register: -1 | 0 | 1, beat: number): number {
  const chord = chordAt(beat);
  const tones = register < 0 ? chord.slice(0, LOW_TONES) : chord;
  const floor = MIDDLE + register * 12;
  let seen = -1;
  for (let pitch = floor; ; pitch++) {
    if (tones.includes(pitch % 12)) seen++;
    if (seen === step) return pitch;
  }
}

/** The chord tone nearest a pitch, for glass that is knocked rather than sung. */
export function nearestTone(pitch: number, beat: number): number {
  const chord = chordAt(beat);
  const middle = Math.round(pitch);
  for (let away = 0; ; away++) {
    if (chord.includes((middle - away) % 12)) return middle - away;
    if (chord.includes((middle + away) % 12)) return middle + away;
  }
}

/** Root of the current chord in the octave above A1, for the drone. */
export function rootOf(beat: number): number {
  const root = chordAt(beat)[0] as number;
  return 33 + ((root - 9 + 12) % 12);
}

export function frequencyOf(pitch: number): number {
  return 440 * 2 ** ((pitch - 69) / 12);
}

/** Distinct note names of a phrase over the home chord, low to high. */
export function noteNames(phrase: readonly (number | null)[], register: -1 | 0 | 1): string[] {
  const pitches = phrase.filter((s) => s !== null).map((s) => pitchOf(s, register, 0));
  const ordered = [...new Set(pitches)].sort((a, b) => a - b);
  return [...new Set(ordered.map((p) => NAMES[p % 12] as string))];
}
