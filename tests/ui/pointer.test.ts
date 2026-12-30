import { describe, expect, it } from 'vitest';
import { listen } from '../../src/ui/pointer.ts';
import { World } from '../../src/world/world.ts';

/** One CSS pixel to a world unit, so places read the same in both. */
const VIEW = { width: 1000, height: 800 };
const STAR = { x: 500, y: 400 };

/** A case under a visitor's fingers. */
function atTheGlass() {
  const world = new World(VIEW, { calm: false });
  world.star.place(STAR.x, STAR.y);
  const canvas = Object.assign(new EventTarget(), {
    clientWidth: VIEW.width,
    dataset: {},
    getBoundingClientRect: () => ({ left: 0, top: 0, ...VIEW }),
    setPointerCapture: () => {},
  });
  listen(
    canvas as unknown as HTMLCanvasElement,
    world,
    { onPress: () => {}, onRelease: () => {}, onHand: () => {} },
    new AbortController().signal,
  );
  const send = (type: string) => (pointerId: number, clientX: number, clientY: number) => {
    const touch = { pointerId, clientX, clientY, pointerType: 'touch', button: 0 };
    canvas.dispatchEvent(Object.assign(new Event(type), touch));
  };
  return {
    world,
    down: send('pointerdown'),
    move: send('pointermove'),
    up: send('pointerup'),
  };
}

describe('two fingers', () => {
  it('carry the star from where it was, and leave no glass', () => {
    const { world, down, move, up } = atTheGlass();
    down(1, 100, 700);
    down(2, 300, 700);
    expect(world.star.goal).toEqual(STAR);
    move(1, 100, 600);
    move(2, 300, 600);
    expect(world.star.goal).toEqual({ x: 500, y: 300 });
    up(1, 100, 600);
    up(2, 300, 600);
    expect(world.creatures).toHaveLength(0);
  });

  it('go on from where they were when one is lifted and put back', () => {
    const { world, down, move, up } = atTheGlass();
    down(1, 100, 700);
    down(2, 300, 700);
    move(1, 100, 600);
    move(2, 300, 600);
    up(2, 300, 600);
    down(2, 320, 580);
    expect(world.star.goal).toEqual({ x: 500, y: 300 });
  });

  it('do not jump when they are the last two of three', () => {
    const { world, down, move, up } = atTheGlass();
    down(1, 100, 700);
    down(2, 300, 700);
    down(3, 800, 200);
    up(1, 100, 700);
    move(3, 800, 210);
    expect(world.star.goal).toEqual({ x: 500, y: 405 });
  });
});
