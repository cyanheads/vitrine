/**
 * @file sound/room.ts
 * The space the glass sounds in: a tall stone room, and the levels of what goes
 * into it.
 */

const REVERB_SECONDS = 5.2;
/** Below this the room blurs neighbouring low notes into one another. */
const ROOM_LOW_CUT_HZ = 260;

export interface Room {
  /** Everything passes through here on its way out. */
  readonly master: GainNode;
  readonly dry: AudioNode;
  readonly wet: AudioNode;
  /** Two seconds of white noise, for hiss and breakage. */
  readonly noise: AudioBuffer;
}

export function buildRoom(context: AudioContext): Room {
  const master = context.createGain();
  master.gain.value = 0;
  // Only the loudest pile-ups reach this: a case waking all at once, a break.
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -16;
  limiter.knee.value = 18;
  limiter.ratio.value = 5;
  limiter.attack.value = 0.004;
  limiter.release.value = 0.3;
  master.connect(limiter).connect(context.destination);

  const dry = context.createGain();
  dry.gain.value = 0.55;
  dry.connect(master);

  const wet = context.createBiquadFilter();
  wet.type = 'highpass';
  wet.frequency.value = ROOM_LOW_CUT_HZ;
  const send = context.createGain();
  send.gain.value = 0.8;
  const { sampleRate } = context;
  const response = context.createBuffer(2, Math.floor(sampleRate * REVERB_SECONDS), sampleRate);
  for (const channel of [0, 1]) fillResponse(response.getChannelData(channel), sampleRate);
  const walls = context.createConvolver();
  walls.buffer = response;
  wet.connect(send).connect(walls).connect(master);

  const noise = context.createBuffer(1, sampleRate * 2, sampleRate);
  const hiss = noise.getChannelData(0);
  for (let i = 0; i < hiss.length; i++) hiss[i] = Math.random() * 2 - 1;
  return { master, dry, wet, noise };
}

/** Noise that swells for a moment, then darkens as it fades. */
export function fillResponse(data: Float32Array, sampleRate: number): void {
  const fade = Math.exp(-1.25 / sampleRate);
  const dull = Math.exp(-0.95 / sampleRate);
  const swell = 0.035 * sampleRate;
  let loud = 1;
  let bright = 0.62;
  let smooth = 0;
  for (let i = 0; i < data.length; i++) {
    smooth += (Math.random() * 2 - 1 - smooth) * (bright + 0.05);
    data[i] = smooth * loud * Math.min(1, i / swell);
    loud *= fade;
    bright *= dull;
  }
}
