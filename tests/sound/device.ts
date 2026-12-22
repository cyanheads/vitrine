/** A stand-in for the browser's audio: a clock that runs on request, and silent nodes. */

const param = () => ({ value: 0, setValueAtTime() {}, setTargetAtTime() {} });

export class FakeNode {
  readonly gain = param();
  readonly frequency = param();
  readonly pan = param();
  readonly Q = param();
  readonly threshold = param();
  readonly knee = param();
  readonly ratio = param();
  readonly attack = param();
  readonly release = param();
  buffer: unknown = null;
  startedAt: number | null = null;
  endsAt = Infinity;
  connect<T>(to: T): T {
    return to;
  }
  disconnect() {}
  start(at = 0) {
    this.startedAt = at;
  }
  stop(at = 0) {
    this.endsAt = at;
  }
}

export class FakeDevice {
  static opened: FakeDevice[] = [];
  /** What the browser says when asked to run. */
  static allowed = true;

  readonly sampleRate = 8000;
  readonly destination = new FakeNode();
  /** Oscillators and noise made so far, oldest first. */
  readonly sources: FakeNode[] = [];
  currentTime = 0;
  state: AudioContextState = 'suspended';
  onstatechange: (() => void) | null = null;

  constructor() {
    FakeDevice.opened.push(this);
  }

  async resume() {
    if (!FakeDevice.allowed) throw new DOMException('No gesture.', 'NotAllowedError');
    this.become('running');
  }
  async suspend() {
    this.become('suspended');
  }
  become(state: AudioContextState) {
    if (this.state === state) return;
    this.state = state;
    this.onstatechange?.();
  }

  createGain = () => new FakeNode();
  createStereoPanner = () => new FakeNode();
  createBiquadFilter = () => new FakeNode();
  createConvolver = () => new FakeNode();
  createDynamicsCompressor = () => new FakeNode();
  createOscillator = () => this.source();
  createBufferSource = () => this.source();
  createBuffer = (channels: number, length: number) => {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { getChannelData: (channel: number) => data[channel] };
  };

  private source(): FakeNode {
    const node = new FakeNode();
    this.sources.push(node);
    return node;
  }
}
