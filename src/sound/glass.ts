/**
 * @file sound/glass.ts
 * What glass can do: be bowed, tapped, drawn, broken, and hum along with a star.
 * Every sound takes itself apart when it has died away.
 */

import type { Delivery } from './phrasing.ts';
import type { Room } from './room.ts';

/** Modes of a struck glass bar, relative to its fundamental. */
const BAR_MODES = [1, 2.756, 5.404, 8.933];
/** Harmonics of the star's hum and their levels. A small speaker hears the pitch
 * in the upper ones even where it cannot play the lowest. */
const HUM_HARMONICS = [
  [1, 0.4],
  [2, 1],
  [3, 0.3],
  [4, 0.18],
  [6, 0.06],
] as const;
/** The squeal is two tones this far apart. */
const PEN_TWIN = 1.006;
/** Partials that never rise above this are left out. */
const INAUDIBLE = 1e-4;
const HIGHEST_HZ = 14_000;
/** Time constants in the length given as a decay, and in the life of a partial. */
const DECAY_CONSTANTS = 4;
const LIFE_CONSTANTS = 7;

/** One sound at one place, disconnected when its last source ends. */
export class Sound {
  readonly input: GainNode;
  private readonly place: StereoPannerNode;
  private readonly ends = new Map<AudioScheduledSourceNode, number>();

  constructor(context: BaseAudioContext, pan: number, outputs: readonly AudioNode[]) {
    this.input = context.createGain();
    this.place = context.createStereoPanner();
    this.place.pan.value = Math.max(-1, Math.min(1, pan));
    this.input.connect(this.place);
    for (const output of outputs) this.place.connect(output);
  }

  /** Take charge of a source that has been started. */
  keep(source: AudioScheduledSourceNode, end: number): void {
    this.ends.set(source, end);
    source.stop(end);
    source.onended = () => {
      this.ends.delete(source);
      if (this.ends.size === 0) this.place.disconnect();
    };
  }

  /** Lay a finger on the glass: it dies away over about `decayS`. */
  damp(at: number, decayS: number): void {
    this.input.gain.setTargetAtTime(0, at, decayS / DECAY_CONSTANTS);
    const silent = at + (decayS * LIFE_CONSTANTS) / DECAY_CONSTANTS;
    for (const [source, end] of this.ends) if (end > silent) source.stop(silent);
  }
}

/** The line being drawn. */
export interface Pen {
  /** `drive` is 0..1, how fast the line is being laid. */
  follow(frequency: number, drive: number, at: number): void;
  lift(at: number): void;
}

export class Glass {
  private readonly context: BaseAudioContext;
  private readonly room: Room;
  private readonly star: GainNode;

  constructor(context: BaseAudioContext, room: Room) {
    this.context = context;
    this.room = room;
    this.star = context.createGain();
    this.star.gain.value = 0;
    this.star.connect(room.dry);
    this.star.connect(room.wet);
  }

  /** A wet finger on a glass rim: almost pure, slow to speak, slightly beating. */
  sing(pitchHz: number, pan: number, delivery: Delivery, cue: number): Sound {
    const { force, struck, attackS, lateS, beatHz, cents } = delivery;
    const frequency = pitchHz * 2 ** (cents / 1200);
    const at = cue + lateS;
    const sound = this.sound(pan);
    const level = 0.115 * force * Math.min(1, (520 / frequency) ** 0.35);
    // Big glass speaks more slowly, and with more of its harmonics. On a phone they
    // are all there is of it.
    const depth = Math.min(1, Math.max(0, Math.log2(440 / frequency) / 1.6));
    const attack = attackS * (1 + 0.4 * depth);
    const ring = 2.8 + 1.6 * Math.min(1, force);
    const add = (hz: number, share: number, rise: number, decay: number) =>
      this.partial(sound, hz, level * share, at, rise, decay);
    add(frequency, 1 - 0.4 * depth, attack, ring);
    add(frequency + beatHz, 0.45 - 0.18 * depth, attack * 1.3, ring);
    add(frequency * 2, 0.17 + 0.33 * depth, attack * 0.8, ring * 0.6);
    add(frequency * 3, 0.03 + 0.27 * depth, attack * 0.7, ring * 0.5);
    add(frequency * 4, 0.2 * depth, attack * 0.7, ring * 0.45);
    add(frequency * 5, 0.13 * depth, attack * 0.6, ring * 0.4);
    add(frequency * 2.756, 0.17 * struck, 0.003, 0.5);
    add(frequency * 5.404, 0.07 * struck, 0.002, 0.26);
    return sound;
  }

  /** A tap on a glass bar. */
  tap(frequency: number, level: number, decay: number, pan: number, at: number): void {
    const sound = this.sound(pan);
    BAR_MODES.forEach((mode, i) => {
      const share = level / (1 + i * 1.6);
      this.partial(sound, frequency * mode, share, at, 0.002, decay / (1 + i * 0.9));
    });
  }

  /** Hiss: quenched glass, or the air in a break. */
  hiss(level: number, decay: number, highpassHz: number, pan: number, at: number): void {
    const { context } = this;
    const sound = this.sound(pan);
    const source = context.createBufferSource();
    source.buffer = this.room.noise;
    const filter = context.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = highpassHz;
    const gain = context.createGain();
    gain.gain.setValueAtTime(level, at);
    gain.gain.setTargetAtTime(0, at, decay / DECAY_CONSTANTS);
    source.connect(filter).connect(gain).connect(sound.input);
    source.start(at, Math.random());
    sound.keep(source, at + decay * 2);
  }

  /** The star leans on a new chord, then lets it go before the next. */
  hum(root: number, at: number): void {
    const sound = new Sound(this.context, 0, [this.star]);
    for (const [harmonic, share] of HUM_HARMONICS) {
      this.partial(sound, root * harmonic, 0.03 * share, at, 3.2, 7);
    }
  }

  /** The hum is as strong as the star. */
  shine(power: number, at: number): void {
    this.star.gain.setTargetAtTime(power, at, 0.4);
  }

  /** The squeal and hiss of a line being laid. */
  draw(frequency: number, at: number): Pen {
    const { context, room } = this;
    const sound = new Sound(context, 0, [room.dry, room.wet]);
    const squeal = context.createGain();
    squeal.gain.value = 0;
    squeal.connect(sound.input);
    const tone = context.createOscillator();
    const twin = context.createOscillator();
    tone.frequency.value = frequency;
    twin.frequency.value = frequency * PEN_TWIN;
    tone.connect(squeal);
    twin.connect(squeal);
    const source = context.createBufferSource();
    source.buffer = room.noise;
    source.loop = true;
    const band = context.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 2.2;
    const steam = context.createGain();
    steam.gain.value = 0;
    source.connect(band).connect(steam).connect(sound.input);
    for (const node of [tone, twin, source]) node.start(at);
    return {
      follow: (to, drive, now) => {
        tone.frequency.setTargetAtTime(to, now, 0.05);
        twin.frequency.setTargetAtTime(to * PEN_TWIN, now, 0.06);
        squeal.gain.setTargetAtTime(0.008 + 0.03 * drive, now, 0.07);
        steam.gain.setTargetAtTime(0.003 + 0.014 * drive, now, 0.05);
        band.frequency.setTargetAtTime(2400 + 2600 * drive, now, 0.08);
      },
      lift: (now) => {
        squeal.gain.setTargetAtTime(0, now, 0.12);
        steam.gain.setTargetAtTime(0, now, 0.06);
        for (const node of [tone, twin, source]) sound.keep(node, now + 0.8);
      },
    };
  }

  private sound(pan: number): Sound {
    return new Sound(this.context, pan, [this.room.dry, this.room.wet]);
  }

  private partial(
    sound: Sound,
    frequency: number,
    level: number,
    at: number,
    attack: number,
    decay: number,
  ): void {
    if (frequency > HIGHEST_HZ || level < INAUDIBLE) return;
    const { context } = this;
    const oscillator = context.createOscillator();
    oscillator.frequency.value = frequency;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.setTargetAtTime(level, at, attack / 3);
    gain.gain.setTargetAtTime(0, at + attack, decay / DECAY_CONSTANTS);
    oscillator.connect(gain).connect(sound.input);
    oscillator.start(at);
    sound.keep(oscillator, at + attack + (decay * LIFE_CONSTANTS) / DECAY_CONSTANTS);
  }
}
