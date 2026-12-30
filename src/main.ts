/**
 * @file main.ts
 * Wires the case together: world, light, sound, card, and the frame loop.
 */

import { Quality } from './light/quality.ts';
import { Renderer, UnsupportedError } from './light/renderer.ts';
import { fitView } from './light/scene.ts';
import { Choir } from './sound/choir.ts';
import { Keys } from './ui/keys.ts';
import { Placard } from './ui/placard.ts';
import { listen } from './ui/pointer.ts';
import { packCase, unpackCase } from './world/link.ts';
import { World } from './world/world.ts';

const LONGEST_STEP_S = 0.05;
const CARD_DELAY_S = 1.2;
/** A graphics device lost sooner than this after it was made is not worth another try. */
const SHORTEST_LIGHT_MS = 5000;

type Notice = readonly [title: string, detail: string];
const LIGHT_LOST: Notice = [
  'The light went out',
  'The graphics device was lost. Reload the page to start again.',
];
const UNSUPPORTED: Record<UnsupportedError['reason'], Notice> = {
  'no-webgpu': [
    'Vitrine needs WebGPU',
    'This browser does not have it yet. Open this page in a current version of Chrome, Edge, Safari or Firefox.',
  ],
  'no-adapter': [
    'Vitrine needs WebGPU',
    'This browser has it, but no graphics hardware was offered. Turn on hardware acceleration and reload.',
  ],
  'no-device': [
    'Vitrine needs WebGPU',
    'This browser has it, but the graphics hardware would not start. Reload the page, or restart the browser.',
  ],
};

const canvas = document.querySelector<HTMLCanvasElement>('#case');
if (!canvas) throw new Error('The page is missing #case.');

// Firefox on Android gives a page opened in a background tab no size, and nothing can
// be laid out in it. Frames only come once someone looks.
while (innerWidth === 0 || innerHeight === 0) await new Promise(requestAnimationFrame);

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const coarse = matchMedia('(pointer: coarse)').matches;
const world = new World(fitView(innerWidth, innerHeight), { calm: calm.matches });
const choir = new Choir();
const quality = new Quality(coarse ? 2 : 3);

/** The words on the card fit whatever the visitor is using. */
const showHand = (hand: 'mouse' | 'touch' | 'keys') => {
  document.documentElement.dataset.hand = hand;
};
showHand(coarse ? 'touch' : 'mouse');

const toggleSound = () => {
  choir.start();
  choir.setMuted(!choir.muted);
  return !choir.muted;
};
const placard = new Placard({
  toggleSound,
  copyLink: async () => {
    const kept = world.kept();
    if (kept.length === 0) return 'empty';
    const url = new URL(location.href);
    url.hash = packCase(kept, world.view);
    try {
      await navigator.clipboard.writeText(url.href);
      return 'copied';
    } catch {
      // Clipboard access can be refused; the address bar is always there to copy from.
      history.replaceState(null, '', url);
      return 'address';
    }
  },
  empty: () => world.empty(),
});

placard.onPlaced = (box) => {
  const scale = world.view.width / innerWidth;
  world.keepOut = {
    x: box.x * scale,
    y: box.y * scale,
    width: box.width * scale,
    height: box.height * scale,
  };
};

/** Ends every listener that only makes sense while there is a case to play with. */
const closed = new AbortController();
let keys: Keys | null = null;
try {
  await keepLit(canvas);
  goDark(canvas, LIGHT_LOST);
} catch (error) {
  if (!(error instanceof UnsupportedError)) throw error;
  goDark(canvas, keys ? LIGHT_LOST : UNSUPPORTED[error.reason]);
}

/** Close the case and say why. */
function goDark(canvas: HTMLCanvasElement, [title, detail]: Notice): void {
  closed.abort();
  choir.setHidden(true);
  canvas.inert = true;
  placard.explain(title, detail);
}

/**
 * Light the case, and light it again if the graphics device is lost, which can
 * happen to a page that has been in the background. The world waits meanwhile, so
 * nobody loses a drawing. Returns when the device will not stay.
 * @throws {UnsupportedError} when there is no device to be had.
 */
async function keepLit(canvas: HTMLCanvasElement): Promise<void> {
  for (;;) {
    const lost = Promise.withResolvers<void>();
    const renderer = await Renderer.create(canvas, lost.resolve);
    const since = performance.now();
    keys ??= open(canvas);
    const stop = run(renderer);
    await lost.promise;
    stop();
    if (performance.now() - since < SHORTEST_LIGHT_MS) return;
  }
}

/** Put something in the case and hand it to the visitor. */
function open(canvas: HTMLCanvasElement): Keys {
  const { signal } = closed;
  // Lit, the case is something to operate, not only a picture. The role hands
  // arrow keys to the page where a screen reader would otherwise keep them.
  canvas.role = 'application';
  canvas.tabIndex = 0;
  // Arriving by Tab is the first sign of a keyboard.
  canvas.addEventListener('focus', () => canvas.matches(':focus-visible') && showHand('keys'), {
    signal,
  });
  listen(
    canvas,
    world,
    {
      onHand: showHand,
      onPress: () => {
        choir.start();
        placard.reveal();
        placard.stepAside();
      },
      onRelease: (drew) => placard.settle(drew),
    },
    signal,
  );
  // Pasting another case's link into this tab only changes the fragment.
  window.addEventListener('hashchange', () => location.reload(), { signal });
  document.addEventListener('visibilitychange', () => choir.setHidden(document.hidden), {
    signal,
  });
  calm.addEventListener('change', () => world.setCalm(calm.matches), { signal });

  const fragment = location.hash.slice(1);
  const shared = unpackCase(fragment, world.view);
  if (shared) world.fill(shared);
  else world.writeTitle();
  if (fragment && !shared) {
    placard.note('This link was cut short or damaged, so the glass in it can’t be shown.');
  }
  // The capture scenes in scripts/scenes.ts drive the case through this.
  if (import.meta.env.DEV) Object.assign(window, { vitrine: { world, quality, choir } });
  return new Keys(
    window,
    world,
    {
      onKey: () => {
        showHand('keys');
        choir.start();
        placard.reveal();
        if (document.activeElement === document.body) canvas.focus();
      },
      onRelease: (drew) => placard.settle(drew),
      toggleSound: () => placard.showSound(toggleSound()),
      say: (text) => placard.say(text),
    },
    signal,
  );
}

/** Show the case, frame by frame, until told to stop. */
function run(renderer: Renderer): () => void {
  const layOut = () => {
    const view = fitView(innerWidth, innerHeight);
    world.resize(view);
    renderer.resize(innerWidth, innerHeight, devicePixelRatio, view, quality.tier);
    placard.measure();
  };
  layOut();
  window.addEventListener('resize', layOut);

  let last = performance.now();
  let openFor = 0;
  const frame = (now: number) => {
    const elapsed = now - last;
    last = now;
    const dt = Math.min(Math.max(elapsed / 1000, 1e-3), LONGEST_STEP_S);
    if (quality.update(elapsed)) layOut();
    keys?.update(dt);
    const events = world.update(dt, renderer.received);
    choir.update(world, events, dt);
    placard.update(world, dt);
    renderer.render(world.moment(dt), quality.tier);
    // The card waits for the title, unless the visitor already has the star.
    openFor = world.writing && !world.star.claimed ? 0 : openFor + dt;
    if (openFor > CARD_DELAY_S) placard.reveal();
    next = requestAnimationFrame(frame);
  };
  let next = requestAnimationFrame(frame);
  return () => {
    cancelAnimationFrame(next);
    window.removeEventListener('resize', layOut);
  };
}
