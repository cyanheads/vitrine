/**
 * @file sound/choir.ts
 * Every sound in the case, synthesised: rubbed-glass voices, the squeal of the
 * line being drawn, breaking, mending, and the star's low hum.
 */

import type { World, WorldEvent } from '../world/world.ts';
import { frequencyOf, pitchOf, rootOf } from './harmony.ts';

const MASTER_LEVEL = 1.5;
const REVERB_SECONDS = 5.2;
/** Modes of a struck glass bar, relative to its fundamental. */
const BAR_MODES = [1, 2.756, 5.404, 8.933];

export class Choir {
  private context: AudioContext | null = null;
  private master!: GainNode;
  private dry!: GainNode;
  private wet!: GainNode;
  private noise!: AudioBuffer;
  private hum: { low: OscillatorNode; fifth: OscillatorNode; gain: GainNode } | null = null;
  private pen: {
    tone: OscillatorNode;
    twin: OscillatorNode;
    gain: GainNode;
    hiss: GainNode;
    band: BiquadFilterNode;
    stop: () => void;
  } | null = null;
  private lastTip: { x: number; y: number } | null = null;
  private root = -1;
  muted = false;

  /** Must be called from a user gesture; later calls resume a paused context. */
  start(): void {
    if (this.context) {
      void this.context.resume();
      return;
    }
    const context = new AudioContext({ latencyHint: 'interactive' });
    this.context = context;
    this.master = context.createGain();
    this.master.gain.value = this.muted ? 0 : MASTER_LEVEL;
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -16;
    limiter.knee.value = 18;
    limiter.ratio.value = 5;
    limiter.attack.value = 0.004;
    limiter.release.value = 0.3;
    this.master.connect(limiter).connect(context.destination);

    this.dry = context.createGain();
    this.dry.gain.value = 0.55;
    this.dry.connect(this.master);
    this.wet = context.createGain();
    this.wet.gain.value = 0.95;
    const room = context.createConvolver();
    room.buffer = buildRoom(context);
    this.wet.connect(room).connect(this.master);
    this.noise = buildNoise(context);
    this.startHum(context);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (!this.context) return;
    this.master.gain.setTargetAtTime(muted ? 0 : MASTER_LEVEL, this.context.currentTime, 0.08);
  }

  /** Quiet the audio thread while nobody can see the page. */
  setHidden(hidden: boolean): void {
    if (!this.context) return;
    void (hidden ? this.context.suspend() : this.context.resume());
  }

  /** Follow the world for one frame. */
  update(world: World, events: readonly WorldEvent[], dt: number): void {
    const { context } = this;
    if (context?.state !== 'running') return;
    const now = context.currentTime;
    this.followPen(world, dt, now);

    const root = rootOf(world.beat);
    if (this.hum && root !== this.root) {
      this.root = root;
      this.hum.low.frequency.setTargetAtTime(frequencyOf(root), now, 0.7);
      this.hum.fifth.frequency.setTargetAtTime(frequencyOf(root + 7) * 1.0015, now, 0.9);
    }
    this.hum?.gain.gain.setTargetAtTime(0.05 * world.star.power, now, 0.4);

    for (const event of events) {
      switch (event.type) {
        case 'note': {
          const { creature, step } = event;
          const { voice } = creature;
          this.sing(
            frequencyOf(pitchOf(step, voice.register, world.beat)),
            creature.light,
            this.panOf(creature.x, world),
            now,
          );
          break;
        }
        case 'wake': {
          const { creature } = event;
          const pan = this.panOf(creature.x, world);
          [0, 2, 4].forEach((step, i) => {
            const pitch = pitchOf(step, creature.voice.register, world.beat);
            this.strike(frequencyOf(pitch + 12), 0.05, 1.1, pan, now + i * 0.085);
          });
          break;
        }
        case 'clink':
          this.strike(
            1500 + Math.random() * 1700,
            0.05 * event.strength,
            0.5,
            event.x * 2 - 1,
            now,
          );
          break;
        case 'shatter':
          this.shatter(this.panOf(event.creature.x, world), now);
          break;
        case 'mend':
          this.mend(world.beat, this.panOf(event.creature.x, world), now);
          break;
        default:
          event satisfies never;
      }
    }
  }

  private panOf(x: number, world: World): number {
    return Math.max(-0.9, Math.min(0.9, (x / world.view.width) * 1.7 - 0.85));
  }

  private output(pan: number): StereoPannerNode {
    const panner = (this.context as AudioContext).createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    panner.connect(this.dry);
    panner.connect(this.wet);
    return panner;
  }

  private partial(
    frequency: number,
    level: number,
    at: number,
    attack: number,
    decay: number,
    to: AudioNode,
  ): void {
    const context = this.context as AudioContext;
    if (frequency > 14_000) return;
    const oscillator = context.createOscillator();
    oscillator.frequency.value = frequency;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(level, at + attack);
    gain.gain.setTargetAtTime(0, at + attack, decay / 4);
    oscillator.connect(gain).connect(to);
    oscillator.start(at);
    oscillator.stop(at + attack + decay * 1.7);
    oscillator.onended = () => gain.disconnect();
  }

  /** A wet finger on a glass rim: almost pure, slow to speak, slightly beating. */
  private sing(frequency: number, light: number, pan: number, at: number): void {
    const to = this.output(pan);
    const level = 0.1 * light ** 1.25 * Math.min(1, (520 / frequency) ** 0.35);
    const attack = 0.2 - 0.14 * light;
    const decay = 2.6 + 1.6 * light;
    this.partial(frequency, level, at, attack, decay, to);
    this.partial(frequency * 1.0027, level * 0.55, at, attack * 1.3, decay, to);
    this.partial(frequency * 2, level * 0.17, at, attack * 0.8, decay * 0.6, to);
    this.partial(frequency * 3.01, level * 0.05 * light, at, attack * 0.6, decay * 0.4, to);
    // The brighter the light, the more the note is struck rather than bowed.
    this.partial(frequency * 2.756, level * 0.16 * light * light, at, 0.003, 0.5, to);
    this.partial(frequency * 5.404, level * 0.07 * light * light, at, 0.002, 0.26, to);
  }

  /** A tap on a glass bar. */
  private strike(frequency: number, level: number, decay: number, pan: number, at: number): void {
    const to = this.output(pan);
    BAR_MODES.forEach((mode, i) => {
      this.partial(frequency * mode, level / (1 + i * 1.6), at, 0.002, decay / (1 + i * 0.9), to);
    });
  }

  private burst(level: number, decay: number, highpassHz: number, pan: number, at: number): void {
    const context = this.context as AudioContext;
    const source = context.createBufferSource();
    source.buffer = this.noise;
    const filter = context.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = highpassHz;
    const gain = context.createGain();
    gain.gain.setValueAtTime(level, at);
    gain.gain.setTargetAtTime(0, at, decay / 4);
    source.connect(filter).connect(gain).connect(this.output(pan));
    source.start(at, Math.random());
    source.stop(at + decay * 2);
    source.onended = () => gain.disconnect();
  }

  private shatter(pan: number, at: number): void {
    this.burst(0.3, 0.16, 2600, pan, at);
    this.burst(0.1, 0.7, 5200, pan, at + 0.02);
    for (let i = 0; i < 16; i++) {
      const later = 0.62 * Math.random() ** 1.8;
      const frequency = 1700 * 2 ** (Math.random() * 2.2);
      this.strike(
        frequency,
        0.075 * (1 - later),
        0.35 + Math.random() * 0.5,
        pan + (Math.random() - 0.5) * 0.9,
        at + later,
      );
    }
  }

  private mend(beat: number, pan: number, at: number): void {
    this.burst(0.03, 1.1, 3800, pan, at);
    for (let i = 0; i < 5; i++)
      this.sing(frequencyOf(pitchOf(i, 0, beat)), 0.6, pan, at + i * 0.07);
  }

  private startHum(context: AudioContext): void {
    const gain = context.createGain();
    gain.gain.value = 0;
    gain.connect(this.dry);
    gain.connect(this.wet);
    const low = context.createOscillator();
    const fifth = context.createOscillator();
    low.type = 'triangle';
    const quieter = context.createGain();
    quieter.gain.value = 0.42;
    low.connect(gain);
    fifth.connect(quieter).connect(gain);
    const drift = context.createOscillator();
    drift.frequency.value = 0.07;
    const depth = context.createGain();
    depth.gain.value = 0.016;
    drift.connect(depth).connect(gain.gain);
    low.start();
    fifth.start();
    drift.start();
    this.hum = { low, fifth, gain };
  }

  /** The pen squeals at the height it is at, louder the faster it moves. */
  private followPen(world: World, dt: number, now: number): void {
    const { trail } = world;
    if (!trail) {
      if (this.pen) {
        this.pen.stop();
        this.pen = null;
        this.burst(0.035, 0.9, 3000, this.panOf(this.lastTip?.x ?? 0, world), now);
      }
      this.lastTip = null;
      return;
    }
    const tip = trail.points[trail.points.length - 1] as { x: number; y: number };
    const pen = this.pen ?? this.startPen(now);
    this.pen = pen;
    const speed = this.lastTip
      ? Math.hypot(tip.x - this.lastTip.x, tip.y - this.lastTip.y) / Math.max(dt, 1e-3)
      : 0;
    this.lastTip = { x: tip.x, y: tip.y };
    const drive = Math.min(1, speed / 700);
    const step = Math.round((1 - tip.y / world.view.height) * 9);
    const frequency = frequencyOf(pitchOf(Math.max(0, step), 0, world.beat));
    pen.tone.frequency.setTargetAtTime(frequency, now, 0.05);
    pen.twin.frequency.setTargetAtTime(frequency * 1.006, now, 0.06);
    pen.gain.gain.setTargetAtTime(0.012 + 0.045 * drive, now, 0.07);
    pen.hiss.gain.setTargetAtTime(0.004 + 0.02 * drive, now, 0.05);
    pen.band.frequency.setTargetAtTime(2400 + 2600 * drive, now, 0.08);
  }

  private startPen(now: number): NonNullable<typeof this.pen> {
    const context = this.context as AudioContext;
    const to = context.createGain();
    to.connect(this.dry);
    to.connect(this.wet);
    const gain = context.createGain();
    gain.gain.value = 0;
    gain.connect(to);
    const tone = context.createOscillator();
    const twin = context.createOscillator();
    tone.connect(gain);
    twin.connect(gain);
    const source = context.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const band = context.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 2.2;
    const hiss = context.createGain();
    hiss.gain.value = 0;
    source.connect(band).connect(hiss).connect(to);
    tone.start(now);
    twin.start(now);
    source.start(now);
    const stop = () => {
      const end = context.currentTime;
      gain.gain.setTargetAtTime(0, end, 0.12);
      hiss.gain.setTargetAtTime(0, end, 0.06);
      for (const node of [tone, twin, source]) node.stop(end + 0.8);
      tone.onended = () => to.disconnect();
    };
    return { tone, twin, gain, hiss, band, stop };
  }
}

/** Two seconds of white noise, shared by every burst. */
function buildNoise(context: AudioContext): AudioBuffer {
  const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

/** A tall stone room: decaying stereo noise that darkens as it fades. */
function buildRoom(context: AudioContext): AudioBuffer {
  const rate = context.sampleRate;
  const length = Math.floor(rate * REVERB_SECONDS);
  const buffer = context.createBuffer(2, length, rate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    let smooth = 0;
    let energy = 0;
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      const open = 0.62 * Math.exp(-t * 0.95) + 0.05;
      smooth += (Math.random() * 2 - 1 - smooth) * open;
      const swell = Math.min(1, t / 0.035);
      data[i] = smooth * swell * Math.exp(-t * 1.25);
      energy += (data[i] as number) ** 2;
    }
    const scale = 1 / Math.sqrt(energy);
    for (let i = 0; i < length; i++) data[i] = (data[i] as number) * scale;
  }
  return buffer;
}
