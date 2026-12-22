/**
 * @file scripts/scenes.ts
 * The sessions `scripts/shoot.ts` can play. Coordinates are fractions of the
 * viewport.
 */

export type Spot = readonly [number, number];

export interface Stage {
  readonly width: number;
  readonly height: number;
  wait(seconds: number): Promise<void>;
  move(x: number, y: number): Promise<void>;
  draw(points: readonly Spot[], seconds?: number): Promise<void>;
  doubleClick(x: number, y: number): Promise<void>;
  wheel(x: number, y: number, deltaY: number): Promise<void>;
  evaluate(expression: string): Promise<unknown>;
  shoot(label?: string): Promise<void>;
  log(text: string): void;
}

export interface Scene {
  readonly width: number;
  readonly height: number;
  readonly scale?: number;
  readonly touch?: boolean;
  /** Script to run in the page before any of its own. */
  readonly before?: string;
  play(stage: Stage): Promise<void>;
}

const DESK = { width: 1512, height: 950 } as const;

/** Sample a parametric curve; `sx`, `sy` are fractions of the viewport. */
function curve(steps: number, at: (u: number) => Spot): Spot[] {
  return Array.from({ length: steps + 1 }, (_, i) => at(i / steps));
}

const TAU = Math.PI * 2;
const aspect = DESK.width / DESK.height;

const triangle = (x: number, y: number, r: number): Spot[] => {
  const corner = (k: number): Spot => [
    x + (Math.sin((k * TAU) / 3) * r) / aspect,
    y - Math.cos((k * TAU) / 3) * r,
  ];
  const corners = [corner(0), corner(1), corner(2), corner(0)];
  return curve(60, (u) => {
    const i = Math.min(2, Math.floor(u * 3));
    const t = u * 3 - i;
    const a = corners[i] as Spot;
    const b = corners[i + 1] as Spot;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  });
};
const circle = (x: number, y: number, r: number): Spot[] =>
  curve(48, (u) => [x + (Math.cos(u * TAU) * r) / aspect, y + Math.sin(u * TAU) * r]);
const spiral = (x: number, y: number, r: number, turns: number): Spot[] =>
  curve(90, (u) => {
    const a = u * TAU * turns;
    const d = r * (0.18 + 0.82 * u);
    return [x + (Math.cos(a) * d) / aspect, y + Math.sin(a) * d];
  });
const wave = (x: number, y: number, w: number, h: number, waves: number): Spot[] =>
  curve(70, (u) => [x + u * w, y + Math.sin(u * TAU * waves) * h]);
const heart = (x: number, y: number, r: number): Spot[] =>
  curve(60, (u) => {
    const a = u * TAU;
    return [
      x + (16 * Math.sin(a) ** 3 * r) / 16 / aspect,
      y -
        ((13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) * r) / 16,
    ];
  });

/** Frame pacing over one second, from the page's own clock. */
const pacing = `new Promise((done) => {
  const start = performance.now();
  let frames = 0;
  const tick = (now) => {
    frames++;
    if (now - start < 1000) requestAnimationFrame(tick);
    else done(((now - start) / frames).toFixed(1) + ' ms/frame, tier ' + (globalThis.vitrine?.quality.level ?? 'unknown'));
  };
  requestAnimationFrame(tick);
})`;

/** Skip the title and start from an empty case. */
async function clear(s: Stage): Promise<void> {
  await s.evaluate(`{
    const { world } = vitrine;
    world.press(world.view.width / 2, world.view.height / 2);
    world.cancel();
    world.creatures.length = 0;
  }`);
}

export const SCENES: Record<string, Scene> = {
  title: {
    ...DESK,
    play: async (s) => {
      await s.wait(3.2);
      await s.shoot('writing');
      await s.wait(5.2);
      await s.shoot('written');
      await s.move(0.46, 0.44);
      await s.wait(1.2);
      await s.shoot('through');
      s.log(String(await s.evaluate(pacing)));
    },
  },
  prism: {
    ...DESK,
    play: async (s) => {
      await clear(s);
      await s.draw(triangle(0.55, 0.52, 0.2), 0.7);
      await s.wait(2.8);
      await s.move(0.2, 0.4);
      await s.wait(1.5);
      await s.shoot('lamp');
      for (let i = 0; i < 6; i++) await s.wheel(0.2, 0.4, -120);
      await s.move(0.26, 0.42);
      await s.wait(0.2);
      await s.move(0.32, 0.45);
      await s.wait(1.5);
      await s.shoot('beam');
    },
  },
  menagerie: {
    ...DESK,
    play: async (s) => {
      await clear(s);
      await s.draw(circle(0.72, 0.3, 0.1), 0.6);
      await s.draw(spiral(0.28, 0.32, 0.16, 2.2), 0.9);
      await s.draw(wave(0.34, 0.74, 0.34, 0.06, 2), 0.8);
      await s.shoot('molten');
      await s.draw(heart(0.82, 0.68, 0.11), 0.7);
      await s.draw([[0.52, 0.2]], 0.1);
      await s.draw([[0.6, 0.5]], 0.1);
      await s.draw([[0.14, 0.7]], 0.1);
      await s.wait(3.2);
      await s.move(0.5, 0.47);
      await s.wait(1.8);
      await s.shoot('lit');
      await s.move(0.62, 0.62);
      await s.wait(2.4);
      await s.shoot('later');
      s.log(String(await s.evaluate(pacing)));
    },
  },
  shatter: {
    ...DESK,
    play: async (s) => {
      await clear(s);
      await s.draw(circle(0.5, 0.5, 0.17), 0.6);
      await s.draw(wave(0.3, 0.82, 0.34, 0.05, 1.5), 0.6);
      await s.wait(3.4);
      await s.move(0.36, 0.42);
      await s.wait(0.8);
      const at = (await s.evaluate(
        '(() => { const c = vitrine.world.creatures[0]; return [c.x / vitrine.world.view.width, c.y / vitrine.world.view.height]; })()',
      )) as [number, number];
      await s.doubleClick(at[0], at[1]);
      await s.wait(0.25);
      await s.shoot('struck');
      await s.move(0.4, 0.4);
      await s.wait(1.5);
      await s.shoot('pieces');
      await s.wait(2.8);
      await s.shoot('mending');
    },
  },
  // Eight frames, 0.6 s apart: how things move, in one look.
  swim: {
    width: 960,
    height: 600,
    play: async (s) => {
      await clear(s);
      await s.draw(wave(0.1, 0.35, 0.5, 0.07, 1.6), 0.5);
      await s.draw(circle(0.75, 0.6, 0.13), 0.5);
      await s.draw(heart(0.5, 0.72, 0.12), 0.5);
      await s.wait(2.4);
      await s.move(0.6, 0.3);
      for (let i = 0; i < 8; i++) {
        await s.wait(0.55);
        await s.shoot(String(i));
      }
    },
  },
  // Not a picture: how loud a full case is, and whether it ever clips.
  sound: {
    width: 960,
    height: 600,
    play: async (s) => {
      await clear(s);
      await s.draw(wave(0.1, 0.35, 0.5, 0.07, 1.6), 0.4);
      await s.draw(circle(0.75, 0.6, 0.13), 0.4);
      await s.draw(spiral(0.3, 0.7, 0.18, 2), 0.4);
      await s.draw(heart(0.5, 0.72, 0.12), 0.4);
      await s.wait(2.2);
      await s.move(0.5, 0.5);
      const listen = (label: string, seconds: number) =>
        s
          .evaluate(`new Promise((done) => {
            const { context, master } = vitrine.choir;
            const ear = context.createAnalyser();
            ear.fftSize = 2048;
            master.connect(ear);
            const data = new Float32Array(2048);
            let peak = 0, sum = 0, n = 0;
            const until = performance.now() + ${seconds * 1000};
            const tick = () => {
              ear.getFloatTimeDomainData(data);
              for (const v of data) { peak = Math.max(peak, Math.abs(v)); sum += v * v; n++; }
              if (performance.now() < until) return setTimeout(tick, 20);
              const db = (v) => (20 * Math.log10(v)).toFixed(1);
              done(context.state + ', peak ' + db(peak) + ' dBFS, rms ' + db(Math.sqrt(sum / n)) + ' dBFS');
            };
            tick();
          })`)
          .then((r) => s.log(`${label}: ${r}`));
      await listen('singing', 5);
      const at = (await s.evaluate(
        '(() => { const { world } = vitrine; const c = world.creatures[1]; return [c.x / world.view.width, c.y / world.view.height]; })()',
      )) as [number, number];
      await s.doubleClick(at[0], at[1]);
      await listen('breaking', 1);
    },
  },
  lantern: {
    ...DESK,
    play: async (s) => {
      await clear(s);
      await s.draw(circle(0.52, 0.48, 0.2), 0.5);
      await s.draw(wave(0.62, 0.8, 0.26, 0.05, 1.5), 0.4);
      await s.draw(spiral(0.22, 0.3, 0.13, 1.8), 0.5);
      await s.draw(triangle(0.84, 0.3, 0.12), 0.4);
      await s.wait(2.6);
      await s.move(0.48, 0.42);
      await s.wait(1.6);
      await s.shoot();
    },
  },
  phone: {
    width: 390,
    height: 844,
    scale: 3,
    touch: true,
    play: async (s) => {
      await s.wait(7);
      await s.shoot('title');
      await clear(s);
      const ring = curve(40, (u) => [
        0.66 + Math.cos(u * TAU) * 0.17,
        0.3 + Math.sin(u * TAU) * 0.08,
      ]);
      await s.draw(ring, 0.4);
      await s.draw(wave(0.15, 0.6, 0.6, 0.03, 1.5), 0.4);
      await s.draw([[0.3, 0.2]], 0.1);
      await s.wait(2.6);
      await s.draw([[0.42, 0.42]], 0.1);
      await s.wait(1.2);
      await s.shoot('drawn');
    },
  },
  // Not a picture: frame pacing at 4K with a full case. Run it on its own.
  pace: {
    width: 3840,
    height: 2160,
    play: async (s) => {
      await clear(s);
      await s.draw(circle(0.72, 0.3, 0.1), 0.2);
      await s.draw(spiral(0.28, 0.32, 0.16, 2.2), 0.3);
      await s.draw(wave(0.34, 0.74, 0.34, 0.06, 2), 0.3);
      await s.draw(heart(0.82, 0.68, 0.11), 0.2);
      for (let i = 0; i < 6; i++) await s.draw(wave(0.15 + i * 0.11, 0.55, 0.07, 0.04, 1), 0.1);
      await s.wait(2.5);
      await s.move(0.5, 0.45);
      await s.wait(1);
      s.log(String(await s.evaluate(pacing)));
      await s.shoot();
    },
  },
  // The page without WebGPU: does it say so, and say what to do?
  unsupported: {
    ...DESK,
    before: "Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined })",
    play: async (s) => {
      await s.wait(1.8);
      await s.shoot();
    },
  },
  // A case packed into a link, opened again at another size.
  link: {
    ...DESK,
    play: async (s) => {
      await clear(s);
      await s.draw(heart(0.35, 0.45, 0.14), 0.3);
      await s.draw(spiral(0.68, 0.45, 0.16, 2), 0.4);
      await s.wait(0.5);
      // Refuse the clipboard: the link then lands in the address bar, where a reload opens it.
      await s.evaluate(
        `navigator.clipboard.writeText = () => Promise.reject(new Error('refused'))`,
      );
      await s.evaluate(`document.querySelector('#link').click()`);
      await s.wait(0.3);
      s.log(`button: ${await s.evaluate("document.querySelector('#link').textContent")}`);
      s.log(`hash: ${await s.evaluate('location.hash.length')} characters`);
      s.log(`packed: ${await s.evaluate('vitrine.world.creatures.map((c) => c.name).join(", ")')}`);
      await s.evaluate('location.reload()');
      await s.wait(3.6);
      s.log(
        `reopened: ${await s.evaluate('vitrine.world.creatures.map((c) => c.name).join(", ")')}`,
      );
      await s.shoot();
    },
  },
};
