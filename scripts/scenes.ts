/**
 * @file scripts/scenes.ts
 * The sessions `scripts/shoot.ts` can play. Coordinates are fractions of the
 * viewport.
 */

export type Spot = readonly [number, number];

export interface Stage {
  wait(seconds: number): Promise<void>;
  /** Hover. Only a mouse can. */
  move(x: number, y: number): Promise<void>;
  /** Press, follow the points and let go, with the mouse or, in a touch scene, a finger. */
  draw(points: readonly Spot[], seconds?: number): Promise<void>;
  /** A double-click, or a double tap. */
  doubleClick(x: number, y: number): Promise<void>;
  /** Put two fingers down and move them to new places. */
  twoFingers(
    from: readonly [Spot, Spot],
    to: readonly [Spot, Spot],
    seconds?: number,
  ): Promise<void>;
  wheel(x: number, y: number, deltaY: number): Promise<void>;
  /** Hold keys down together. Held past 0.4 s, the last one repeats. */
  keys(held: readonly string[], seconds?: number): Promise<void>;
  /** Resize the window, or turn the phone. */
  resize(width: number, height: number): Promise<void>;
  reduceMotion(on: boolean): Promise<void>;
  /** Run an expression in the page. Throws what it throws. */
  evaluate(expression: string): Promise<unknown>;
  /** Wait for an expression to come true. */
  until(expression: string, seconds?: number): Promise<void>;
  shoot(label?: string): Promise<void>;
  log(text: string): void;
}

export interface Scene {
  readonly width: number;
  readonly height: number;
  readonly scale?: number;
  readonly touch?: boolean;
  readonly reducedMotion?: boolean;
  /** Added to the address, `#` included. */
  readonly fragment?: string;
  /** Script to run in the page before any of its own. */
  readonly before?: string;
  play(stage: Stage): Promise<void>;
}

const DESK = { width: 1512, height: 950 } as const;
const PHONE = { width: 390, height: 844, scale: 3, touch: true } as const;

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

const phoneRing = curve(40, (u) => [
  0.62 + Math.cos(u * TAU) * 0.17,
  0.3 + Math.sin(u * TAU) * 0.08,
]);
async function drawOnPhone(s: Stage): Promise<void> {
  await s.draw(phoneRing, 0.4);
  await s.draw(wave(0.15, 0.6, 0.6, 0.03, 1.5), 0.4);
  await s.draw([[0.3, 0.2]], 0.1);
}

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

/** Where a creature has got to. */
const placeOf = async (s: Stage, index: number): Promise<Spot> =>
  (await s.evaluate(`(() => {
    const { creatures, view } = vitrine.world;
    const c = creatures[${index}];
    return [c.x / view.width, c.y / view.height];
  })()`)) as Spot;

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
      await s.draw(triangle(0.5, 0.45, 0.22), 0.7);
      await s.wait(2.8);
      await s.move(0.26, 0.62);
      await s.wait(1.5);
      await s.shoot('lamp');
      for (let i = 0; i < 8; i++) await s.wheel(0.26, 0.62, -120);
      // The beam points the way the star last moved: along a line through the glass.
      await s.move(0.13, 0.73);
      await s.wait(0.8);
      for (const p of curve(12, (u) => [0.13 + 0.07 * u, 0.73 - 0.055 * u])) {
        await s.move(...p);
        await s.wait(0.03);
      }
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
      const at = await placeOf(s, 0);
      await s.doubleClick(...at);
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
      const at = await placeOf(s, 1);
      await s.doubleClick(...at);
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
  // A stranger's first minute with a thumb.
  phone: {
    ...PHONE,
    play: async (s) => {
      await s.wait(6);
      await s.shoot('title');
      await s.draw(phoneRing, 0.6);
      await s.wait(0.9);
      await s.shoot('first');
      await s.wait(6);
      await s.shoot('second');
      await clear(s);
      await drawOnPhone(s);
      await s.until("document.querySelector('.placard').dataset.part === 'none'", 30);
      await s.wait(0.6);
      await s.shoot('later');
      await s.evaluate("document.querySelector('#about').click()");
      await s.wait(0.8);
      await s.shoot('about');
    },
  },
  // What only fingers do: carry the star, pinch, double-tap.
  fingers: {
    ...PHONE,
    play: async (s) => {
      const star = async () =>
        (await s.evaluate(
          '[vitrine.world.star.x / vitrine.world.view.width, vitrine.world.star.y / vitrine.world.view.height]',
        )) as [number, number];
      const count = () => s.evaluate('vitrine.world.creatures.length');
      await clear(s);
      await s.draw(phoneRing, 0.5);
      await s.draw([[0.3, 0.62]], 0);
      await s.wait(3);
      const [x, y] = await star();
      s.log(`star at ${x.toFixed(2)}, ${y.toFixed(2)}; pieces ${await count()}`);
      await s.evaluate(
        'vitrine.world.star.place(vitrine.world.view.width * 0.5, vitrine.world.view.height * 0.75)',
      );
      await s.wait(0.1);
      await s.draw(
        curve(20, (u) => [0.5 - 0.3 * u, 0.75 - 0.25 * u]),
        0.6,
      );
      await s.wait(0.4);
      s.log(
        `carried to ${(await star()).map((v) => v.toFixed(2)).join(', ')}; pieces ${await count()}`,
      );
      await s.shoot('carried');
      await s.twoFingers(
        [
          [0.15, 0.7],
          [0.85, 0.5],
        ],
        [
          [0.42, 0.68],
          [0.58, 0.62],
        ],
      );
      await s.wait(0.8);
      s.log(
        `pinched to focus ${((await s.evaluate('vitrine.world.star.focus')) as number).toFixed(0)}, star ${(await star()).map((v) => v.toFixed(2)).join(', ')}; pieces ${await count()}`,
      );
      await s.shoot('pinched');
      const at = await placeOf(s, 0);
      await s.doubleClick(...at);
      await s.wait(0.4);
      s.log(
        `double tap: ${await s.evaluate('vitrine.world.creatures.map((c) => c.phase).join(", ")')}`,
      );
      await s.shoot('broken');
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
      await s.resize(PHONE.width, PHONE.height);
      await s.wait(0.5);
      await s.shoot('phone');
    },
  },
  // Opened in a background tab by a browser that gives such a page no size, then looked at.
  background: {
    ...PHONE,
    before: `{
      const { get } = Object.getOwnPropertyDescriptor(window, 'innerWidth');
      let seen = false;
      setTimeout(() => { seen = true; }, 1000);
      Object.defineProperty(window, 'innerWidth', { get: () => (seen ? get.call(window) : 0) });
    }`,
    play: async (s) => {
      await s.wait(6);
      await s.shoot();
    },
  },
  // Turn a phone while the title is up, while it is being written, and with a case drawn.
  rotate: {
    ...PHONE,
    play: async (s) => {
      await s.wait(1.6);
      await s.resize(844, 390);
      await s.wait(0.6);
      await s.shoot('writing');
      await s.wait(5);
      await s.shoot('title');
      await s.resize(390, 844);
      await s.wait(1);
      await s.shoot('title-back');
      await clear(s);
      await drawOnPhone(s);
      await s.wait(2.4);
      await s.resize(844, 390);
      await s.wait(1);
      await s.shoot('drawn');
      const outside = await s.evaluate(`vitrine.world.creatures.filter((c) => {
        const { width, height } = vitrine.world.view;
        return c.x < 0 || c.y < 0 || c.x > width || c.y > height;
      }).length`);
      s.log(`pieces outside the frame: ${outside}`);
    },
  },
  // A stranger's first minute with a mouse.
  first: {
    ...DESK,
    play: async (s) => {
      await s.wait(1.4);
      await s.move(0.8, 0.76);
      await s.wait(0.9);
      await s.shoot('mine');
      await s.wait(3.6);
      for (const p of curve(24, (u) => [0.8 - 0.42 * u, 0.7 - 0.24 * u])) {
        await s.move(...p);
        await s.wait(0.03);
      }
      await s.shoot('across');
      await s.wait(1);
      await s.draw(heart(0.62, 0.76, 0.1), 0.8);
      await s.wait(0.5);
      await s.shoot('drawn');
      await s.wait(3);
      await s.shoot('awake');
    },
  },
  // The whole case from a keyboard: draw, name, take hold, break, narrow.
  keys: {
    ...DESK,
    play: async (s) => {
      const heard = () => s.evaluate("document.querySelector('.spoken').textContent");
      const sound = () => s.evaluate("document.querySelector('#sound').textContent");
      await clear(s);
      await s.keys(['Tab']);
      s.log(`tab reaches: ${await s.evaluate('document.activeElement.id')}`);
      await s.keys(['ArrowLeft'], 0.7);
      await s.keys([' ']);
      s.log(`space: ${await heard()}`);
      for (const k of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) await s.keys([k], 0.55);
      await s.shoot('drawing');
      await s.keys([' ']);
      await s.wait(0.6);
      s.log(`space again: ${await heard()}`);
      await s.keys(['ArrowRight'], 0.9);
      // Holding Space while steering draws too.
      await s.keys([' ', 'ArrowDown'], 0.9);
      await s.wait(2.4);
      await s.keys(['n']);
      await s.wait(0.8);
      s.log(`n: ${await heard()}`);
      await s.shoot('named');
      await s.keys(['b']);
      s.log(`b: ${await heard()}`);
      await s.wait(0.7);
      await s.shoot('broken');
      await s.keys(['n']);
      await s.wait(0.5);
      await s.keys([' ']);
      s.log(`space on a piece: ${await heard()}`);
      await s.keys(['ArrowRight'], 2.2);
      await s.keys([' ']);
      await s.wait(3);
      s.log(
        `pieces staying after one is carried off the edge: ${await s.evaluate('vitrine.world.creatures.filter((c) => !c.leaving).length')}`,
      );
      await s.keys(['ArrowLeft'], 0.8);
      await s.keys(['+'], 1.2);
      await s.wait(0.6);
      await s.shoot('narrow');
      const was = await sound();
      await s.keys(['m'], 1);
      s.log(`holding m for a second: ${was} to ${await sound()}`);
      await s.keys(['M']);
      s.log(`caps lock m: ${await sound()}`);
    },
  },
  // What reduced motion leaves: the word arrives hot and cools; everything else goes slowly.
  calm: {
    ...DESK,
    reducedMotion: true,
    play: async (s) => {
      await s.wait(0.5);
      await s.shoot('hot');
      await s.wait(2);
      await s.shoot('cool');
      await s.wait(9);
      await s.shoot('left alone');
      await s.draw(circle(0.5, 0.78, 0.1), 0.6);
      await s.wait(4);
      await s.shoot('drawn');
      // Someone changes their mind while the page is open.
      for (const [on, pace] of [
        [false, 1],
        [true, 0.45],
      ] as const) {
        await s.reduceMotion(on);
        await s.until(`vitrine.world.calm === ${pace}`, 2);
        s.log(`reduced motion ${on ? 'on' : 'off'} again: pace ${pace}`);
      }
    },
  },
  // A link that cannot be read.
  damaged: {
    ...DESK,
    fragment: '#AQEJ_____________________',
    play: async (s) => {
      await s.wait(3);
      await s.shoot();
    },
  },
  // The graphics device is lost twice: once it comes back, the second time it does not.
  lost: {
    ...DESK,
    before: `{
      const request = GPUAdapter.prototype.requestDevice;
      GPUAdapter.prototype.requestDevice = async function (...args) {
        const device = await request.apply(this, args);
        const lost = new Promise((lose) => {
          window.loseLight = () => lose({ reason: 'unknown', message: 'lost by the scene' });
        });
        Object.defineProperty(device, 'lost', { value: lost });
        return device;
      };
    }`,
    play: async (s) => {
      await clear(s);
      await s.draw(heart(0.5, 0.45, 0.16), 0.4);
      await s.wait(5);
      await s.evaluate('window.loseLight()');
      await s.wait(1.5);
      const goingOn = async () => {
        const time = () => s.evaluate('vitrine.world.timeS');
        const then = await time();
        await s.wait(0.5);
        return (await time()) === then ? 'has stopped' : 'goes on';
      };
      s.log(`relit: the world ${await goingOn()}`);
      await s.shoot('relit');
      await s.evaluate('window.loseLight()');
      await s.wait(1.6);
      s.log(`lost again at once: the world ${await goingOn()}`);
      await s.shoot('gone');
    },
  },
  // A case drawn on a desktop, opened from its link on a phone.
  arrive: {
    ...PHONE,
    fragment:
      '#AQYBLAHJP3Bk_Nb_LxXwHNwm4C3sMfkxCC0WJSIaKgww_jLyMOct4CjcJtoj2SPZI9ok3ifjJOgQ6PDj3N7Z2tzZ3dnd2t3c2uDY59Py0P7ODNAa1iXeLeox-DEHLRQmIBwkADgByT9wZAPd_0zrN9knywzJ79fW7cgExBvKLdY56T78PA81ISkwGjkJPvk_6DrbM88pxxvBDcH_wvDH48_X2c7kxvDC_cAKwRfDIcos0DPaOuQ-7kD6QAY-ETocNSUuLSY0HDoTPghA_kHzQOo84DnYM9EsyyXHIAAnAck_cGT6zgPUJi8oLi0nMxs3BTXvMN4q1SfSJtAn0irVMN417zcFMxstJyguJi8mLyguLSczGzcFNe8w3irVJ9Im0CfSKtUw3jXvNwUzGy0nKC4mLwEdAck_cGQB-Pz0-jLwMOYs3STWHdETzwjN_c_y1OnZ3-HY69L1zgDOC84V0h_YJ98s6THyM_0xCC8TKh0jJBosEDAACgHJP3Bk9_77tD4bPho_Gz4bPho-Gz8bPho-GwIUAck_cGQFvgMwGgQXDBMTDBcEGvwa9BftE-kM5gTm_On07e306fzmBOYM6RPtF_Q',
    play: async (s) => {
      await s.wait(1.5);
      await s.shoot('hot');
      await s.wait(5);
      await s.shoot('awake');
    },
  },
  // The card turning from its introduction to a label, a frame at a time.
  card: {
    width: 960,
    height: 600,
    play: async (s) => {
      await clear(s);
      await s.draw(circle(0.6, 0.45, 0.16), 0.3);
      await s.wait(6);
      await s.move(0.9, 0.9);
      await s.wait(4);
      const at = await placeOf(s, 0);
      await s.move(...at);
      for (let i = 0; i < 6; i++) {
        await s.wait(0.05);
        await s.shoot(String(i));
      }
    },
  },
  // The picture shown where the page is shared, at the size those places ask for.
  // Clear glass is hard to read at thumbnail size, so it is taken while the word
  // is still warm; with reduced motion the letters all cool together.
  og: {
    width: 1200,
    height: 630,
    reducedMotion: true,
    play: async (s) => {
      await s.evaluate("document.querySelector('.placard').style.display = 'none'");
      await s.move(0.5, 0.2);
      await s.wait(0.8);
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
