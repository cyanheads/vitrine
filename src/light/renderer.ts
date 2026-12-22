/**
 * @file light/renderer.ts
 * WebGPU light table: rasterises glass to a distance field, traces the star's
 * spectrum through it, and composes the picture. One `render` call is one frame.
 */

import { MAX_RAYS, type Tier } from './quality.ts';
import type { Moment, View } from './scene.ts';
import blurSource from './shaders/blur.wgsl?raw';
import composeSource from './shaders/compose.wgsl?raw';
import directSource from './shaders/direct.wgsl?raw';
import dustSource from './shaders/dust.wgsl?raw';
import fieldSource from './shaders/field.wgsl?raw';
import frameSource from './shaders/frame.wgsl?raw';
import linesSource from './shaders/lines.wgsl?raw';
import screenSource from './shaders/screen.wgsl?raw';
import settleSource from './shaders/settle.wgsl?raw';
import toneSource from './shaders/tone.wgsl?raw';
import traceSource from './shaders/trace.wgsl?raw';
import { buildSpectrum, LAMBDA_COUNT } from './spectrum.ts';

export const MAX_BODIES = 64;
const MAX_NODES = 4096;
const MAX_EMITTERS = 512;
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
const STAR_RADIUS = 5;
const STAR_FLUX = 300;
const HOT_FLUX = 900;
const SETTLE_SECONDS = 0.075;
/** How far past SDR white highlights may go on a display that can show it. */
const HDR_PEAK = 3.2;

const HDR: GPUTextureFormat = 'rgba16float';

/** Raised when this browser or GPU cannot run the piece. */
export class UnsupportedError extends Error {
  readonly reason: 'no-webgpu' | 'no-adapter';
  constructor(reason: 'no-webgpu' | 'no-adapter') {
    super(
      reason === 'no-webgpu'
        ? 'This browser does not expose WebGPU.'
        : 'WebGPU is present but no graphics adapter was offered.',
    );
    this.name = 'UnsupportedError';
    this.reason = reason;
  }
}

interface Targets {
  canvasWidth: number;
  canvasHeight: number;
  lightWidth: number;
  lightHeight: number;
  fresh: GPUTexture;
  held: [GPUTexture, GPUTexture];
  surface: GPUTexture;
  body: GPUTexture;
  depth: GPUTexture;
  down: GPUTexture[];
  up: GPUTexture[];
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
  private readonly emitterData = new Float32Array(MAX_EMITTERS * 8);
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

  private targets: Targets | null = null;
  private view: View = { width: 1, height: 1 };
  private frameIndex = 0;
  private flip: 0 | 1 = 0;
  private emitterCount = 0;
  private hotPower = 0;

  /**
   * Light arriving at each owner's glass, from a frame or a few ago. Keyed by
   * owner because by the time a count is read back the bodies have moved up.
   */
  readonly received = new Map<number, number>();

  /** @throws {UnsupportedError} when WebGPU is missing or offers no adapter. */
  static async create(canvas: HTMLCanvasElement, onLost: () => void): Promise<Renderer> {
    if (!navigator.gpu) throw new UnsupportedError('no-webgpu');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new UnsupportedError('no-adapter');
    const device = await adapter.requestDevice();
    void device.lost.then((info) => {
      if (info.reason !== 'destroyed') onLost();
    });
    device.addEventListener('uncapturederror', (event) => console.error(event.error.message));
    return new Renderer(device, canvas);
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

    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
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
    this.view = view;
    const wanted = cssWidth * cssHeight * pixelRatio * pixelRatio;
    const canvasScale = pixelRatio * Math.min(1, Math.sqrt(tier.canvasPixels / wanted));
    const canvasWidth = Math.max(1, Math.round(cssWidth * canvasScale));
    const canvasHeight = Math.max(1, Math.round(cssHeight * canvasScale));
    const lightScale = Math.min(1, Math.sqrt(tier.lightPixels / (canvasWidth * canvasHeight)));
    const lightWidth = Math.max(2, Math.round(canvasWidth * lightScale));
    const lightHeight = Math.max(2, Math.round(canvasHeight * lightScale));

    this.canvas.width = canvasWidth;
    this.canvas.height = canvasHeight;
    if (this.targets) destroyTargets(this.targets);

    const texture = (width: number, height: number, format: GPUTextureFormat = HDR) =>
      this.device.createTexture({
        size: [width, height],
        format,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
    const fieldWidth = Math.ceil((view.width + 2 * FIELD_PAD) / FIELD_UNITS_PER_TEXEL);
    const fieldHeight = Math.ceil((view.height + 2 * FIELD_PAD) / FIELD_UNITS_PER_TEXEL);
    const level = (i: number) =>
      [Math.max(1, lightWidth >> (i + 1)), Math.max(1, lightHeight >> (i + 1))] as const;
    this.targets = {
      canvasWidth,
      canvasHeight,
      lightWidth,
      lightHeight,
      fresh: texture(lightWidth, lightHeight),
      held: [texture(lightWidth, lightHeight), texture(lightWidth, lightHeight)],
      surface: texture(fieldWidth, fieldHeight),
      body: texture(fieldWidth, fieldHeight),
      depth: texture(fieldWidth, fieldHeight, 'depth32float'),
      down: Array.from({ length: PYRAMID_LEVELS }, (_, i) => texture(...level(i))),
      up: Array.from({ length: PYRAMID_LEVELS - 1 }, (_, i) => texture(...level(i))),
    };
  }

  render(moment: Moment, tier: Tier): void {
    const t = this.targets;
    if (!t) return;
    const { device, pipelines: pipe } = this;
    const bodyCount = this.uploadBodies(moment);
    this.uploadFrame(moment, tier, t);
    device.queue.writeBuffer(this.tally, 0, this.tallyReset);

    const bind = (pipeline: GPURenderPipeline | GPUComputePipeline, entries: Binding[]) =>
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: entries.map(([binding, resource]) => ({
          binding,
          resource: resource instanceof GPUBuffer ? { buffer: resource } : resource,
        })),
      });
    const encoder = device.createCommandEncoder();
    const draw = (
      target: GPUTextureView,
      pipeline: GPURenderPipeline,
      entries: Binding[],
      load: GPULoadOp = 'clear',
    ) => {
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: target, loadOp: load, storeOp: 'store' }],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bind(pipeline, entries));
      pass.draw(3);
      pass.end();
    };

    const surface = t.surface.createView();
    const body = t.body.createView();
    const field = encoder.beginRenderPass({
      colorAttachments: [
        { view: surface, loadOp: 'clear', storeOp: 'store', clearValue: [72, 0, 0, 0] },
        { view: body, loadOp: 'clear', storeOp: 'store', clearValue: [1, 0, 0, 0] },
      ],
      depthStencilAttachment: {
        view: t.depth.createView(),
        depthLoadOp: 'clear',
        depthClearValue: 1,
        depthStoreOp: 'discard',
      },
    });
    if (bodyCount > 0) {
      field.setPipeline(pipe.field);
      field.setBindGroup(
        0,
        bind(pipe.field, [
          [0, this.frame],
          [1, this.shapes],
          [2, this.nodes],
        ]),
      );
      field.draw(6, bodyCount);
    }
    field.end();

    const compute = encoder.beginComputePass();
    compute.setPipeline(pipe.sweep);
    compute.setBindGroup(
      0,
      bind(pipe.sweep, [
        [0, this.frame],
        [1, surface],
        [2, this.sampler],
        [3, this.horizon],
      ]),
    );
    compute.dispatchWorkgroups(BINS / 64);
    compute.setPipeline(pipe.tally);
    compute.setBindGroup(
      0,
      bind(pipe.tally, [
        [0, this.frame],
        [3, this.horizon],
      ]),
    );
    compute.dispatchWorkgroups(1);
    compute.setPipeline(pipe.trace);
    compute.setBindGroup(
      0,
      bind(pipe.trace, [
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
    );
    const hotRays = this.emitterCount > 0 ? tier.hotRays : 0;
    compute.dispatchWorkgroups(Math.ceil((tier.starRays + hotRays) / 64));
    compute.end();

    const freshView = t.fresh.createView();
    const deposit = encoder.beginRenderPass({
      colorAttachments: [{ view: freshView, loadOp: 'clear', storeOp: 'store' }],
    });
    deposit.setPipeline(pipe.direct);
    deposit.setBindGroup(
      0,
      bind(pipe.direct, [
        [0, this.frame],
        [1, this.horizon],
      ]),
    );
    deposit.draw(3);
    deposit.setPipeline(pipe.lines);
    deposit.setBindGroup(
      0,
      bind(pipe.lines, [
        [0, this.frame],
        [1, this.legs],
      ]),
    );
    deposit.drawIndirect(this.tally, 0);
    deposit.end();

    const previous = t.held[this.flip].createView();
    this.flip = this.flip === 0 ? 1 : 0;
    const light = t.held[this.flip].createView();
    draw(light, pipe.settle, [
      [0, this.frame],
      [1, freshView],
      [2, previous],
    ]);

    let source = light;
    const down = t.down.map((texture) => texture.createView());
    for (const target of down) {
      draw(target, pipe.down, [
        [1, source],
        [2, this.sampler],
      ]);
      source = target;
    }
    const up = t.up.map((texture) => texture.createView());
    for (let i = up.length - 1; i >= 0; i--) {
      const target = up[i] as GPUTextureView;
      draw(target, pipe.up, [
        [1, down[i] as GPUTextureView],
        [2, this.sampler],
        [3, source],
      ]);
      source = target;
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
    screen.setBindGroup(
      0,
      bind(pipe.compose, [
        [0, this.frame],
        [1, light],
        [2, up[0] as GPUTextureView],
        [3, down[1] as GPUTextureView],
        [4, surface],
        [5, body],
        [6, this.sampler],
        [7, this.shapes],
        [8, down[0] as GPUTextureView],
      ]),
    );
    screen.draw(3);
    screen.setPipeline(pipe.dust);
    screen.setBindGroup(
      0,
      bind(pipe.dust, [
        [0, this.frame],
        [1, light],
        [2, this.sampler],
      ]),
    );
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

  private uploadFrame(moment: Moment, tier: Tier, t: Targets): void {
    const { star, aim, focus } = moment;
    // Mean of exp(-(1 - cos x) f) over the circle, by a short numeric average.
    let mean = 0;
    for (let i = 0; i < 128; i++) {
      mean += Math.exp(-(1 - Math.cos((i / 128) * Math.PI * 2)) * focus) / 128;
    }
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
      t.lightWidth,
      t.lightHeight,
      t.lightWidth / this.view.width,
      this.frameIndex % 4096,
      tier.starRays,
      this.emitterCount > 0 ? tier.hotRays : 0,
      this.hotPower,
      1 - Math.exp(-moment.dtS / SETTLE_SECONDS),
      t.canvasWidth,
      t.canvasHeight,
      this.hdr ? HDR_PEAK : 1,
      this.emitterCount,
      tier.dust,
    ]);
    this.device.queue.writeBuffer(this.frame, 0, this.frameData);
  }

  /** Packs bodies, and gathers the hot stretches of glass that act as lamps. */
  private uploadBodies(moment: Moment): number {
    let cursor = 0;
    let heatSum = 0;
    const count = Math.min(moment.bodies.length, MAX_BODIES);
    const hot: number[] = [];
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
      this.shapeFloats.set([r * strength, g * strength, bl * strength, sung?.place ?? 0], o + 8);
      this.shapeInts.set([cursor, n, body.kind], o + 12);
      cursor += n;
    }

    // Systematic resampling: each slot stands for an equal share of the heat.
    this.emitterCount = hot.length > 0 ? MAX_EMITTERS : 0;
    this.hotPower = (HOT_FLUX * heatSum) / (heatSum + 700);
    let at = 0;
    let reached = hot[7] ?? 0;
    for (let i = 0; i < this.emitterCount; i++) {
      const goal = ((i + 0.5) / MAX_EMITTERS) * heatSum;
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
    if (this.emitterCount > 0) queue.writeBuffer(this.emitters, 0, this.emitterData);
    return count;
  }
}

type Binding = readonly [number, GPUBuffer | GPUTextureView | GPUSampler];

function destroyTargets(t: Targets): void {
  for (const texture of [t.fresh, ...t.held, t.surface, t.body, t.depth, ...t.down, ...t.up]) {
    texture.destroy();
  }
}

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
      fragment: { module: field, entryPoint: 'body', targets: [{ format: HDR }, { format: HDR }] },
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
    down: fullscreen(blurSource, 'down', HDR),
    up: fullscreen(blurSource, 'up', HDR),
    compose: fullscreen(`${toneSource}\n${composeSource}`, 'compose', format),
  };
}
