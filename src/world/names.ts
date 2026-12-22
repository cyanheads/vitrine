/**
 * @file world/names.ts
 * Gives each creature a two-word name in the manner of a species: the first
 * from its seed, the second from what it actually looks like.
 */

import { seededRandom } from './random.ts';
import type { Form } from './stroke.ts';

const ONSETS = [
  'Vel',
  'Lir',
  'Cal',
  'Or',
  'Sel',
  'Mir',
  'Tha',
  'Il',
  'Per',
  'Lum',
  'Cor',
  'Nav',
  'Ael',
  'Fen',
  'Hy',
  'Quil',
];
const MIDDLES = ['a', 'i', 'o', 'ae', 'e', 'u', 'ari', 'eni', 'olu', 'issi'];
const ENDINGS = ['ra', 'lla', 'na', 'via', 'dia', 'phora', 'thea', 'sma', 'ria', 'nea'];

export interface Traits {
  readonly form: Form;
  /** Total turning along the line, in radians, without sign. */
  readonly turning: number;
  /** Longest extent over shortest. */
  readonly elongation: number;
  readonly length: number;
}

function epithet({ form, turning, elongation, length }: Traits): string {
  if (form === 'pearl') return 'guttata';
  if (form === 'lens') {
    if (elongation > 2.2) return 'foliata';
    return turning > 9.5 ? 'undosa' : length > 520 ? 'ampla' : 'rotunda';
  }
  if (turning > 14) return 'intricata';
  if (turning > 7.5) return 'spiralis';
  if (turning > 3.4) return 'tortilis';
  if (turning > 1.4) return 'arcuata';
  return length < 160 ? 'brevis' : 'virgata';
}

export function nameCreature(seed: number, traits: Traits): string {
  const random = seededRandom(seed ^ 0x5f3759df);
  const pick = (list: readonly string[]) => list[Math.floor(random() * list.length)] as string;
  const genus = `${pick(ONSETS)}${pick(MIDDLES)}${pick(ENDINGS)}`;
  return `${genus} ${epithet(traits)}`;
}
