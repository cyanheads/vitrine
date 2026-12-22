/**
 * @file main.ts
 * Wires the case together: world, light, sound, card, and the frame loop.
 */

import { Quality } from './light/quality.ts';
import { Renderer, UnsupportedError } from './light/renderer.ts';
import { fitView } from './light/scene.ts';
import { Choir } from './sound/choir.ts';
import { Placard } from './ui/placard.ts';
import { listen } from './ui/pointer.ts';
import { packCase, unpackCase } from './world/link.ts';
import { World } from './world/world.ts';

const LONGEST_STEP_S = 0.05;
const CARD_DELAY_S = 1.2;

const canvas = document.querySelector<HTMLCanvasElement>('#case');
if (!canvas) throw new Error('The page is missing #case.');

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const world = new World(fitView(innerWidth, innerHeight), { calm });
const choir = new Choir();
const quality = new Quality(matchMedia('(pointer: coarse)').matches ? 2 : 3);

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

try {
  const renderer = await Renderer.create(canvas, () => {
    placard.explain(
      'The light went out',
      'The graphics device was reset. Reload the page to start again.',
    );
  });
  run(renderer, canvas);
} catch (error) {
  if (!(error instanceof UnsupportedError)) throw error;
  placard.explain(
    'Vitrine needs WebGPU',
    error.reason === 'no-webgpu'
      ? 'This browser does not have it yet. Open this page in a current version of Chrome, Edge, Safari or Firefox.'
      : 'This browser has it, but no graphics hardware was offered. Turn on hardware acceleration and reload.',
  );
}

function run(renderer: Renderer, canvas: HTMLCanvasElement): void {
  const layOut = () => {
    const view = fitView(innerWidth, innerHeight);
    world.resize(view);
    renderer.resize(innerWidth, innerHeight, devicePixelRatio, view, quality.tier);
  };
  layOut();
  placard.onPlaced = (box) => {
    const scale = world.view.width / innerWidth;
    world.keepOut = {
      x: box.x * scale,
      y: box.y * scale,
      width: box.width * scale,
      height: box.height * scale,
    };
  };
  window.addEventListener('resize', layOut);
  // Pasting another case's link into this tab only changes the fragment.
  window.addEventListener('hashchange', () => location.reload());
  document.addEventListener('visibilitychange', () => choir.setHidden(document.hidden));
  window.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'm') placard.showSound(toggleSound());
    if (event.key === 'Escape') world.cancel();
  });
  listen(canvas, world, {
    onPress: () => {
      choir.start();
      placard.reveal();
    },
    onDrawn: () => placard.settle(),
  });

  const shared = unpackCase(location.hash.slice(1), world.view);
  if (shared) world.fill(shared);
  else world.writeTitle();

  let last = performance.now();
  let openFor = 0;
  const frame = (now: number) => {
    const elapsed = now - last;
    last = now;
    const dt = Math.min(Math.max(elapsed / 1000, 1e-3), LONGEST_STEP_S);
    if (quality.update(elapsed)) layOut();
    const events = world.update(dt, renderer.received);
    choir.update(world, events, dt);
    placard.update(world, dt);
    renderer.render(world.moment(dt), quality.tier);
    openFor = world.writing ? 0 : openFor + dt;
    if (openFor > CARD_DELAY_S) placard.reveal();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  // The capture scenes in scripts/scenes.ts drive the case through this.
  if (import.meta.env.DEV) Object.assign(window, { vitrine: { world, quality, choir } });
}
