/**
 * @file light/renderer.ts
 * WebGPU light table: rasterises glass to a distance field, traces the star's
 * spectrum through it, and composes the picture. One `render` call is one frame.
 */

import { MAX_RAYS, type Tier } from './quality.ts';
import type { GlassBody, Moment, View } from './scene.ts';
import blurSource from './shaders/blur.wgsl?raw';
import composeSource from './shaders/compose.wgsl?raw';
import directSource from './shaders/direct.wgsl?raw';
import dustSource from './shaders/dust.wgsl?raw';
import fieldSource from './shaders/field.wgsl?raw';
import frameSource from './shaders/frame.wgsl?raw';
import laySource from './shaders/lay.wgsl?raw';
import linesSource from './shaders/lines.wgsl?raw';
import screenSource from './shaders/screen.wgsl?raw';
import settleSource from './shaders/settle.wgsl?raw';
import toneSource from './shaders/tone.wgsl?raw';
import traceSource from './shaders/trace.wgsl?raw';
import { buildSpectrum, LAMBDA_COUNT } from './spectrum.ts';

export const MAX_BODIES = 64;
const MAX_NODES = 4096;
/** Slots the hot stretches of glass are resampled into. */
const HOT_SLOTS = 512;
const BINS = 8192;
/** Mean legs per ray the line buffer is sized for; traces past it are dropped. */
const LEGS_PER_RAY = 5;
const LEG_BYTES = 32;
const SHAPE_WORDS = 16;
const FRAME_WORDS = 32;
const TALLY_WORDS = 4 + MAX_BODIES;
const FIELD_PAD = 80;
const FIELD_UNITS_PER_TEXEL = 1.3;
const PYRAMID_LEVELS = 6;
/** Coarser copies of the traced light, for where it is too grainy to read sharp. */
const GRAIN_LEVELS = 4;
/** Least width and height of the light buffer that has room for those copies. */
const MIN_LIGHT_PIXELS = 2 ** GRAIN_LEVELS;
const STAR_RADIUS = 5;
const STAR_FLUX = 300;
const HOT_FLUX = 700;
const VOICE_FLUX = 16;
/** How long light lingers: longest while the star rests or is dim, so that grain
 * averages out, and briefest while it moves, so that nothing trails behind it. */
const SETTLE_SECONDS = { still: 0.15, moving: 0.04 };
/** World units per second at which the star counts as fully moving. */
const STAR_FAST = 160;
/** How far past SDR white highlights may go on a display that can show it. */
const HDR_PEAK = 3.2;

const HDR: GPUTextureFormat = 'rgba16float';
const BODY: GPUTextureFormat = 'rg16float';

const UNSUPPORTED = {
  'no-webgpu': 'This browser does not expose WebGPU.',
  'no-adapter': 'WebGPU is present but no graphics adapter was offered.',
  'no-device': 'A graphics adapter was offered but would not start.',
} as const;

/** Raised when this browser or GPU cannot run the piece. */
export class UnsupportedError extends Error {
  readonly reason: keyof typeof UNSUPPORTED;
  constructor(reason: keyof typeof UNSUPPORTED, options?: ErrorOptions) {
    super(UNSUPPORTED[reason], options);
    this.name = 'UnsupportedError';
    this.reason = reason;
  }
}

/** One fullscreen pass: how it draws, where, and what it reads. */
interface Step {
  readonly pipeline: GPURenderPipeline;
  readonly target: GPUTextureView;
  readonly group: GPUBindGroup;
}

/** Everything that depends on the size of the drawing. Rebuilt on resize only. */
interface Stage {
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly lightWidth: number;
  readonly lightHeight: number;
  readonly textures: readonly GPUTexture[];
  readonly surface: GPUTextureView;
  readonly body: GPUTextureView;
  readonly depth: GPUTextureView;
  readonly fresh: GPUTextureView;
  readonly field: GPUBindGroup;
  readonly sweep: GPUBindGroup;
  readonly tally: GPUBindGroup;
  readonly trace: GPUBindGroup;
  readonly direct: GPUBindGroup;
  readonly lines: GPUBindGroup;
  /** From this frame's rays to the light on the ground. One list per light buffer:
   * a frame reads one and writes the other. */
  readonly develop: readonly [readonly Step[], readonly Step[]];
  /** The blur pyramid of that light, down and back up. */
  readonly blur: readonly Step[];
  readonly compose: GPUBindGroup;
  readonly dust: GPUBindGroup;
}

/** A copy of one frame's tally on its way back from the GPU. */
interface Readback {
  readonly buffer: GPUBuffer;
  /** Owner of each body in the frame it was copied from. */
  owners: readonly number[];
  busy: boolean;
}

export class Renderer {
  private readonly device: GPUDevice;
  private readonly context: GPUCanvasContext;
  private readonly canvas: HTMLCanvasElement;
  private readonly hdr: boolean;
  private readonly sampler: GPUSampler;
  private readonly pipelines: ReturnType<typeof buildPipelines>;

  private readonly frameData = new Float32Array(FRAME_WORDS);
  private readonly shapeData = new ArrayBuffer(MAX_BODIES * SHAPE_WORDS * 4);
  private readonly shapeFloats = new Float32Array(this.shapeData);
  private readonly shapeInts = new Uint32Array(this.shapeData);
  private readonly nodeData = new Float32Array(MAX_NODES * 4);
  private readonly emitterData = new Float32Array((HOT_SLOTS + MAX_BODIES) * 8);
  private readonly tallyReset = new Uint32Array(TALLY_WORDS);

  private readonly frame: GPUBuffer;
  private readonly shapes: GPUBuffer;
  private readonly nodes: GPUBuffer;
  private readonly emitters: GPUBuffer;
  private readonly spectrum: GPUBuffer;
  private readonly horizon: GPUBuffer;
  private readonly legs: GPUBuffer;
  private readonly tally: GPUBuffer;
  private readonly readbacks: Readback[];

  private stage: Stage | null = null;
  private view: View = { width: 1, height: 1 };
  private frameIndex = 0;
  private flip: 0 | 1 = 0;
  private emitterCount = 0;
  private voiceCount = 0;
  private hotPower = 0;
  private lost = false;
  /** Set while the held light is blank, so that the next frame is taken whole. */
  private unlit = true;
  private lastStar = { x: 0, y: 0 };

  /**
   * Light arriving at each owner's glass, from a frame or a few ago. Keyed by
   * owner because by the time a count is read back the bodies have moved up.
   */
  readonly received = new Map<number, number>();

  /** @throws {UnsupportedError} when WebGPU is missing or yields no usable device. */
  static async create(canvas: HTMLCanvasElement, onLost: () => void): Promise<Renderer> {
    if (!navigator.gpu) throw new UnsupportedError('no-webgpu');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new UnsupportedError('no-adapter');
    const device = await adapter.requestDevice().catch((cause: unknown) => {
      throw new UnsupportedError('no-device', { cause });
    });
    const renderer = new Renderer(device, canvas);
    void device.lost.then((info) => {
      renderer.lost = true;
      if (info.reason !== 'destroyed') onLost();
    });
    device.addEventListener('uncapturederror', (event) => console.error(event.error.message));
    return renderer;
  }

  private constructor(device: GPUDevice, canvas: HTMLCanvasElement) {
    this.device = device;
    this.canvas = canvas;
    const context = canvas.getContext('webgpu');
    if (!context) throw new UnsupportedError('no-webgpu');
    this.context = context;
    this.hdr = matchMedia('(dynamic-range: high)').matches;
    const format = this.hdr ? HDR : navigator.gpu.getPreferredCanvasFormat();
    context.configure({
      device,
      format,
      colorSpace: 'display-p3',
      ...(this.hdr ? { toneMapping: { mode: 'extended' as const } } : {}),
    });

    this.sampler = device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
    });
    this.pipelines = buildPipelines(device, format);

    const make = (size: number, usage: number) =>
      device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST });
    this.frame = make(FRAME_WORDS * 4, GPUBufferUsage.UNIFORM);
    this.shapes = make(this.shapeData.byteLength, GPUBufferUsage.STORAGE);
    this.nodes = make(this.nodeData.byteLength, GPUBufferUsage.STORAGE);
    this.emitters = make(this.emitterData.byteLength, GPUBufferUsage.STORAGE);
    this.spectrum = make(LAMBDA_COUNT * 16, GPUBufferUsage.STORAGE);
    this.horizon = make((BINS + 1) * 8, GPUBufferUsage.STORAGE);
    this.legs = make(MAX_RAYS * LEGS_PER_RAY * LEG_BYTES, GPUBufferUsage.STORAGE);
    this.tally = make(
      TALLY_WORDS * 4,
      GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_SRC,
    );
    this.readbacks = Array.from({ length: 3 }, () => ({
      buffer: make(TALLY_WORDS * 4, GPUBufferUsage.MAP_READ),
      owners: [],
      busy: false,
    }));
    device.queue.writeBuffer(this.spectrum, 0, buildSpectrum());
    this.tallyReset[1] = 1;
  }

  /** Match the drawing surfaces to a viewport and quality tier. */
  resize(cssWidth: number, cssHeight: number, pixelRatio: number, view: View, tier: Tier): void {
    if (this.lost) return;
    this.view = view;
    const wanted = cssWidth * cssHeight * pixelRatio * pixelRatio;
    const canvasScale = pixelRatio * Math.min(1, Math.sqrt(tier.canvasPixels / wanted));
    const canvasWidth = Math.max(1, Math.round(cssWidth * canvasScale));
    const canvasHeight = Math.max(1, Math.round(cssHeight * canvasScale));
    const lightScale = Math.min(1, Math.sqrt(tier.lightPixels / (canvasWidth * canvasHeight)));
    const lightWidth = Math.max(MIN_LIGHT_PIXELS, Math.round(canvasWidth * lightScale));
    const lightHeight = Math.max(MIN_LIGHT_PIXELS, Math.round(canvasHeight * lightScale));

    this.canvas.width = canvasWidth;
    this.canvas.height = canvasHeight;
    for (const texture of this.stage?.textures ?? []) texture.destroy();
    this.stage = this.build(canvasWidth, canvasHeight, lightWidth, lightHeight);
    this.unlit = true;
  }

  private build(
    canvasWidth: number,
    canvasHeight: number,
    lightWidth: number,
    lightHeight: number,
  ): Stage {
    const { device, pipelines: pipe, view: world } = this;
    const textures: GPUTexture[] = [];
    const texture = (width: number, height: number, mips = 1, format: GPUTextureFormat = HDR) => {
      const made = device.createTexture({
        size: [width, height],
        format,
        mipLevelCount: mips,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      textures.push(made);
      return made;
    };
    const level = (of: GPUTexture, mip: number) =>
      of.createView({ baseMipLevel: mip, mipLevelCount: 1 });
    const bind = (pipeline: GPURenderPipeline | GPUComputePipeline, entries: Binding[]) =>
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: entries.map(([binding, resource]) => ({
          binding,
          resource: resource instanceof GPUBuffer ? { buffer: resource } : resource,
        })),
      });

    const fieldWidth = Math.ceil((world.width + 2 * FIELD_PAD) / FIELD_UNITS_PER_TEXEL);
    const fieldHeight = Math.ceil((world.height + 2 * FIELD_PAD) / FIELD_UNITS_PER_TEXEL);
    const surface = texture(fieldWidth, fieldHeight).createView();
    const body = texture(fieldWidth, fieldHeight, 1, BODY).createView();
    const depth = texture(fieldWidth, fieldHeight, 1, 'depth32float').createView();
    const fresh = texture(lightWidth, lightHeight).createView();
    const levels = Math.min(
      PYRAMID_LEVELS,
      Math.floor(Math.log2(Math.min(lightWidth, lightHeight))),
    );
    const held = [0, 1].map(() => texture(lightWidth, lightHeight, GRAIN_LEVELS + 1));
    const ground = texture(lightWidth, lightHeight, levels + 1);
    const bloom = texture(lightWidth >> 1, lightHeight >> 1, levels - 1);

    const step = (
      pipeline: GPURenderPipeline,
      target: GPUTextureView,
      entries: Binding[],
    ): Step => ({ pipeline, target, group: bind(pipeline, entries) });
    const down = (of: GPUTexture, count: number) =>
      Array.from({ length: count }, (_, i) =>
        step(pipe.down, level(of, i + 1), [
          [1, level(of, i)],
          [2, this.sampler],
        ]),
      );
    const develop = (index: 0 | 1) => {
      const light = held[index] as GPUTexture;
      return [
        step(pipe.settle, level(light, 0), [
          [0, this.frame],
          [1, fresh],
          [2, level(held[1 - index] as GPUTexture, 0)],
          [3, this.sampler],
        ]),
        ...down(light, GRAIN_LEVELS),
        step(pipe.lay, level(ground, 0), [
          [0, this.frame],
          [1, light.createView()],
          [2, this.sampler],
        ]),
      ];
    };
    // From the coarsest level back up, each adding what the one below it holds.
    const up = Array.from({ length: levels - 1 }, (_, i) => {
      const to = levels - 2 - i;
      return step(pipe.up, level(bloom, to), [
        [1, level(ground, to + 1)],
        [2, this.sampler],
        [3, i === 0 ? level(ground, levels) : level(bloom, to + 1)],
      ]);
    });

    return {
      canvasWidth,
      canvasHeight,
      lightWidth,
      lightHeight,
      textures,
      surface,
      body,
      depth,
      fresh,
      field: bind(pipe.field, [
        [0, this.frame],
        [1, this.shapes],
        [2, this.nodes],
      ]),
      sweep: bind(pipe.sweep, [
        [0, this.frame],
        [1, surface],
        [2, this.sampler],
        [3, this.horizon],
      ]),
      tally: bind(pipe.tally, [
        [0, this.frame],
        [3, this.horizon],
      ]),
      trace: bind(pipe.trace, [
        [0, this.frame],
        [1, surface],
        [2, this.sampler],
        [3, this.horizon],
        [4, this.shapes],
        [5, this.emitters],
        [6, this.legs],
        [7, this.tally],
        [8, this.spectrum],
      ]),
      direct: bind(pipe.direct, [
        [0, this.frame],
        [1, this.horizon],
      ]),
      lines: bind(pipe.lines, [
        [0, this.frame],
        [1, this.legs],
      ]),
      develop: [develop(0), develop(1)],
      blur: [...down(ground, levels), ...up],
      compose: bind(pipe.compose, [
        [0, this.frame],
        [1, ground.createView()],
        [2, level(bloom, 0)],
        [3, surface],
        [4, body],
        [5, this.sampler],
        [6, this.shapes],
      ]),
      dust: bind(pipe.dust, [
        [0, this.frame],
        [1, ground.createView()],
        [2, this.sampler],
      ]),
    };
  }

  /** Draw one frame. Does nothing before the first `resize` or once the device is lost. */
  render(moment: Moment, tier: Tier): void {
    const { device, pipelines: pipe, stage } = this;
    if (!stage || this.lost) return;
    const bodyCount = this.uploadBodies(moment);
    this.uploadFrame(moment, tier, stage);
    this.unlit = false;
    device.queue.writeBuffer(this.tally, 0, this.tallyReset);
    const encoder = device.createCommandEncoder();

    const field = encoder.beginRenderPass({
      colorAttachments: [
        { view: stage.surface, loadOp: 'clear', storeOp: 'store', clearValue: [72, 0, 0, 0] },
        { view: stage.body, loadOp: 'clear', storeOp: 'store', clearValue: [1, 0, 0, 0] },
      ],
      depthStencilAttachment: {
        view: stage.depth,
        depthLoadOp: 'clear',
        depthClearValue: 1,
        depthStoreOp: 'discard',
      },
    });
    if (bodyCount > 0) {
      field.setPipeline(pipe.field);
      field.setBindGroup(0, stage.field);
      field.draw(6, bodyCount);
    }
    field.end();

    const compute = encoder.beginComputePass();
    compute.setPipeline(pipe.sweep);
    compute.setBindGroup(0, stage.sweep);
    compute.dispatchWorkgroups(BINS / 64);
    compute.setPipeline(pipe.tally);
    compute.setBindGroup(0, stage.tally);
    compute.dispatchWorkgroups(1);
    compute.setPipeline(pipe.trace);
    compute.setBindGroup(0, stage.trace);
    const hotRays = this.emitterCount > 0 ? tier.hotRays : 0;
    const voiceRays = this.voiceCount > 0 ? tier.voiceRays : 0;
    compute.dispatchWorkgroups(Math.ceil((tier.starRays + hotRays + voiceRays) / 64));
    compute.end();

    const deposit = encoder.beginRenderPass({
      colorAttachments: [{ view: stage.fresh, loadOp: 'clear', storeOp: 'store' }],
    });
    deposit.setPipeline(pipe.direct);
    deposit.setBindGroup(0, stage.direct);
    deposit.draw(3);
    deposit.setPipeline(pipe.lines);
    deposit.setBindGroup(0, stage.lines);
    deposit.drawIndirect(this.tally, 0);
    deposit.end();

    this.flip = this.flip === 0 ? 1 : 0;
    for (const { pipeline, target, group } of [...stage.develop[this.flip], ...stage.blur]) {
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: target, loadOp: 'clear', storeOp: 'store' }],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.draw(3);
      pass.end();
    }

    const screen = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.context.getCurrentTexture().createView(),
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    });
    screen.setPipeline(pipe.compose);
    screen.setBindGroup(0, stage.compose);
    screen.draw(3);
    screen.setPipeline(pipe.dust);
    screen.setBindGroup(0, stage.dust);
    screen.draw(6, tier.dust);
    screen.end();

    const readback = this.readbacks.find((r) => !r.busy);
    if (readback) encoder.copyBufferToBuffer(this.tally, 0, readback.buffer, 0, TALLY_WORDS * 4);
    device.queue.submit([encoder.finish()]);
    if (readback) {
      readback.owners = moment.bodies.slice(0, bodyCount).map((b) => b.owner);
      this.collect(readback);
    }
    this.frameIndex++;
  }

  private collect(readback: Readback): void {
    readback.busy = true;
    readback.buffer.mapAsync(GPUMapMode.READ).then(
      () => {
        const words = new Uint32Array(readback.buffer.getMappedRange());
        const { received } = this;
        received.clear();
        readback.owners.forEach((owner, i) => {
          received.set(owner, (received.get(owner) ?? 0) + (words[4 + i] as number) / 4e6);
        });
        readback.buffer.unmap();
        readback.busy = false;
      },
      // Mapping only fails when the device is gone, which `onLost` handles.
      () => {},
    );
  }

  private uploadFrame(moment: Moment, tier: Tier, stage: Stage): void {
    const { star, aim, focus } = moment;
    // Mean of exp(-(1 - cos x) f) over the circle, by a short numeric average.
    let mean = 0;
    for (let i = 0; i < 128; i++) {
      mean += Math.exp(-(1 - Math.cos((i / 128) * Math.PI * 2)) * focus) / 128;
    }
    const speed = Math.hypot(star.x - this.lastStar.x, star.y - this.lastStar.y) / moment.dtS;
    this.lastStar = { x: star.x, y: star.y };
    const { still, moving } = SETTLE_SECONDS;
    const settle = still + (moving - still) * Math.min(1, speed / STAR_FAST) * star.power;
    this.frameData.set([
      this.view.width,
      this.view.height,
      FIELD_PAD,
      moment.timeS,
      star.x,
      star.y,
      STAR_RADIUS,
      STAR_FLUX * star.power,
      aim.x,
      aim.y,
      focus,
      // A focused star gains intensity, but less than it physically would.
      mean ** -0.62,
      stage.lightWidth,
      stage.lightHeight,
      stage.lightWidth / this.view.width,
      this.frameIndex % 4096,
      tier.starRays,
      this.emitterCount > 0 ? tier.hotRays : 0,
      this.hotPower,
      this.unlit ? 1 : 1 - Math.exp(-moment.dtS / settle),
      stage.canvasWidth,
      stage.canvasHeight,
      this.hdr ? HDR_PEAK : 1,
      this.emitterCount,
      tier.dust,
      this.voiceCount,
      this.voiceCount > 0 ? tier.voiceRays : 0,
    ]);
    this.device.queue.writeBuffer(this.frame, 0, this.frameData);
  }

  /** Packs bodies, and gathers the hot stretches of glass that act as lamps. */
  private uploadBodies(moment: Moment): number {
    let cursor = 0;
    let heatSum = 0;
    const count = Math.min(moment.bodies.length, MAX_BODIES);
    const hot: number[] = [];
    const voices: number[] = [];
    for (let b = 0; b < count; b++) {
      const body = moment.bodies[b] as (typeof moment.bodies)[number];
      const n = Math.min(body.count, MAX_NODES - cursor);
      const { nodes } = body;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < n; i++) {
        const x = nodes[i * 4] as number;
        const y = nodes[i * 4 + 1] as number;
        const r = body.kind === 0 ? (nodes[i * 4 + 2] as number) : 0;
        const heat = nodes[i * 4 + 3] as number;
        minX = Math.min(minX, x - r);
        minY = Math.min(minY, y - r);
        maxX = Math.max(maxX, x + r);
        maxY = Math.max(maxY, y + r);
        if (heat > 0.04) {
          const j = body.kind === 0 ? Math.min(i + 1, n - 1) : (i + 1) % n;
          const k = body.kind === 0 ? Math.max(i - 1, 0) : (i + n - 1) % n;
          const tx = (nodes[j * 4] as number) - (nodes[k * 4] as number);
          const ty = (nodes[j * 4 + 1] as number) - (nodes[k * 4 + 1] as number);
          const span = Math.hypot(tx, ty);
          if (span > 1e-3) {
            const weight = heat * heat * span;
            heatSum += weight;
            hot.push(x, y, ty / span, -tx / span, heat, r, span * 0.5, weight);
          }
        }
      }
      this.nodeData.set(nodes.subarray(0, n * 4), cursor * 4);
      const o = b * SHAPE_WORDS;
      this.shapeFloats.set([minX, minY, maxX, maxY, ...body.tint, body.bevel], o);
      const { sung } = body;
      const strength = sung?.strength ?? 0;
      const [r, g, bl] = sung?.colour ?? [0, 0, 0];
      this.shapeFloats.set([r * strength, g * strength, bl * strength], o + 8);
      this.shapeInts.set([cursor, n, body.kind], o + 11);
      if (sung && strength > 0.02) voices.push(...placeVoice(body, n, sung));
      cursor += n;
    }

    // Systematic resampling: each slot stands for an equal share of the heat.
    this.emitterCount = hot.length > 0 ? HOT_SLOTS : 0;
    this.hotPower = (HOT_FLUX * heatSum) / (heatSum + 700);
    let at = 0;
    let reached = hot[7] ?? 0;
    for (let i = 0; i < this.emitterCount; i++) {
      const goal = ((i + 0.5) / HOT_SLOTS) * heatSum;
      while (reached < goal && at + 8 < hot.length) {
        at += 8;
        reached += hot[at + 7] as number;
      }
      for (let k = 0; k < 8; k++) this.emitterData[i * 8 + k] = hot[at + k] as number;
    }

    const { queue } = this.device;
    if (count > 0) {
      queue.writeBuffer(this.shapes, 0, this.shapeData, 0, count * SHAPE_WORDS * 4);
      queue.writeBuffer(this.nodes, 0, this.nodeData, 0, cursor * 4);
    }
    this.voiceCount = voices.length / 8;
    this.emitterData.set(voices, this.emitterCount * 8);
    const lamps = this.emitterCount + this.voiceCount;
    if (lamps > 0) queue.writeBuffer(this.emitters, 0, this.emitterData, 0, lamps * 8);
    return count;
  }
}

/** Where in the glass a note sounds, how wide, and the light it gives off. */
function placeVoice(
  body: GlassBody,
  count: number,
  sung: NonNullable<GlassBody['sung']>,
): number[] {
  const { nodes, kind } = body;
  const i = Math.min(Math.round(sung.place * (kind === 0 ? count - 1 : count)), count - 1);
  let x = nodes[i * 4] as number;
  let y = nodes[i * 4 + 1] as number;
  let radius = nodes[i * 4 + 2] as number;
  if (kind !== 0) {
    // An outline's nodes lie on its edge: step in to where the glass is thick.
    const j = (i + 1) % count;
    const k = (i + count - 1) % count;
    const tx = (nodes[j * 4] as number) - (nodes[k * 4] as number);
    const ty = (nodes[j * 4 + 1] as number) - (nodes[k * 4 + 1] as number);
    const span = Math.max(Math.hypot(tx, ty), 1e-3);
    radius = body.bevel;
    x -= (ty / span) * radius;
    y += (tx / span) * radius;
  }
  const flux = VOICE_FLUX * sung.strength;
  return [x, y, radius * 0.6, 0, ...sung.colour.map((c) => c * flux), 0];
}

type Binding = readonly [number, GPUBuffer | GPUTextureView | GPUSampler];

function buildPipelines(device: GPUDevice, format: GPUTextureFormat) {
  const module = (label: string, ...sources: string[]) =>
    device.createShaderModule({ label, code: [frameSource, ...sources].join('\n') });
  const trace = module('trace', traceSource);
  const compute = (entryPoint: string) =>
    device.createComputePipeline({
      label: entryPoint,
      layout: 'auto',
      compute: { module: trace, entryPoint },
    });
  const add: GPUBlendState = {
    color: { srcFactor: 'one', dstFactor: 'one' },
    alpha: { srcFactor: 'one', dstFactor: 'one' },
  };
  const fullscreen = (
    source: string,
    entryPoint: string,
    target: GPUTextureFormat,
    blend?: GPUBlendState,
  ) => {
    const shader = module(entryPoint, screenSource, source);
    return device.createRenderPipeline({
      label: entryPoint,
      layout: 'auto',
      vertex: { module: shader, entryPoint: 'screen' },
      fragment: {
        module: shader,
        entryPoint,
        targets: [{ format: target, ...(blend ? { blend } : {}) }],
      },
    });
  };
  const field = module('field', fieldSource);
  const lines = module('lines', linesSource);
  const dust = module('dust', toneSource, dustSource);
  return {
    sweep: compute('sweep'),
    tally: compute('tally'),
    trace: compute('trace'),
    field: device.createRenderPipeline({
      label: 'field',
      layout: 'auto',
      vertex: { module: field, entryPoint: 'quad' },
      fragment: { module: field, entryPoint: 'body', targets: [{ format: HDR }, { format: BODY }] },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    }),
    lines: device.createRenderPipeline({
      label: 'lines',
      layout: 'auto',
      primitive: { topology: 'line-list' },
      vertex: { module: lines, entryPoint: 'leg' },
      fragment: { module: lines, entryPoint: 'deposit', targets: [{ format: HDR, blend: add }] },
    }),
    dust: device.createRenderPipeline({
      label: 'dust',
      layout: 'auto',
      vertex: { module: dust, entryPoint: 'mote' },
      fragment: { module: dust, entryPoint: 'speck', targets: [{ format, blend: add }] },
    }),
    direct: fullscreen(directSource, 'direct', HDR, add),
    settle: fullscreen(settleSource, 'settle', HDR),
    lay: fullscreen(laySource, 'lay', HDR),
    down: fullscreen(blurSource, 'down', HDR),
    up: fullscreen(blurSource, 'up', HDR),
    compose: fullscreen(`${toneSource}\n${composeSource}`, 'compose', format),
  };
}
