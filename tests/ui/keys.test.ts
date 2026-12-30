import { describe, expect, it } from 'vitest';
import { Keys } from '../../src/ui/keys.ts';
import { World } from '../../src/world/world.ts';

const FRAME = 1 / 60;
const NOTHING = new Map<number, number>();

/** A case with a keyboard on it, and what it has said. */
function atTheKeys() {
  const world = new World({ width: 1265, height: 790 }, { calm: false });
  world.star.place(400, 400);
  const target = new EventTarget();
  const said: string[] = [];
  const log = { toggles: 0, drawn: 0 };
  const stop = new AbortController();
  const keys = new Keys(
    target,
    world,
    {
      onKey: () => {},
      onRelease: (drew) => {
        if (drew) log.drawn++;
      },
      toggleSound: () => {
        log.toggles++;
      },
      say: (text) => said.push(text),
    },
    stop.signal,
  );
  const send = (type: 'keydown' | 'keyup', key: string, extra: object = {}) => {
    const event = Object.assign(new Event(type, { cancelable: true }), { key, ...extra });
    target.dispatchEvent(event);
    return event;
  };
  const run = (seconds: number) => {
    for (let i = 0; i < seconds / FRAME; i++) {
      keys.update(FRAME);
      world.update(FRAME, NOTHING);
    }
  };
  const hold = (key: string, seconds: number) => {
    send('keydown', key);
    run(seconds);
    send('keyup', key);
  };
  return { world, target, said, log, stop, send, run, hold };
}

describe('steering', () => {
  it('nudges on a tap and travels when held', () => {
    const { world, hold, run } = atTheKeys();
    hold('ArrowRight', 0.08);
    run(1);
    const nudged = world.star.goal.x - 400;
    expect(nudged).toBeGreaterThan(5);
    expect(nudged).toBeLessThan(25);
    hold('ArrowDown', 1);
    run(1);
    expect(world.star.goal.y - 400).toBeGreaterThan(200);
    expect(world.star.goal.x - 400 - nudged).toBeCloseTo(0, 1);
  });

  it('never leaves the case', () => {
    const { world, hold } = atTheKeys();
    hold('ArrowLeft', 3);
    expect(world.star.goal.x).toBe(0);
  });

  it('stops when the window loses the keyboard', () => {
    const { world, target, send, run } = atTheKeys();
    send('keydown', 'ArrowRight');
    run(0.5);
    target.dispatchEvent(new Event('blur'));
    run(1);
    const { x } = world.star.goal;
    run(1);
    expect(world.star.goal.x).toBeCloseTo(x, 0);
  });
});

describe('Space', () => {
  it('starts a line on one tap and ends it on the next', () => {
    const { world, log, said, hold, run } = atTheKeys();
    hold(' ', 0.08);
    expect(said).toEqual(['Drawing.']);
    hold('ArrowRight', 0.9);
    run(0.3);
    expect(world.trail).not.toBeNull();
    hold(' ', 0.08);
    expect(world.trail).toBeNull();
    expect(log.drawn).toBe(1);
    expect(world.creatures.map((c) => c.outline.form)).toEqual(['rod']);
  });

  it('is not ended by its own release when the star was already moving', () => {
    const { world, send, run } = atTheKeys();
    send('keydown', 'ArrowRight');
    run(0.5);
    send('keydown', ' ');
    run(0.1);
    send('keyup', ' ');
    run(0.5);
    expect(world.trail).not.toBeNull();
  });

  it('ends a line on release when it was held to draw it', () => {
    const { world, send, hold } = atTheKeys();
    send('keydown', ' ');
    hold('ArrowRight', 0.9);
    send('keyup', ' ');
    expect(world.creatures.map((c) => c.outline.form)).toEqual(['rod']);
  });

  it('makes a pearl of two taps, picks it up, and carries it out', () => {
    const { world, said, send, run, hold } = atTheKeys();
    hold(' ', 0.05);
    hold(' ', 0.05);
    const [pearl] = world.creatures;
    expect(pearl?.outline.form).toBe('pearl');
    run(3);
    send('keydown', 'n');
    run(1);
    hold(' ', 0.05);
    expect(said.at(-1)).toBe(`Holding ${pearl?.name}.`);
    hold('ArrowLeft', 3);
    hold(' ', 0.05);
    run(8);
    expect(world.creatures).toHaveLength(0);
  });

  it('starts afresh after something else has ended its line', () => {
    const { world, said, hold } = atTheKeys();
    hold(' ', 0.05);
    hold('ArrowRight', 0.6);
    // Turning a phone finishes a line where it is.
    world.resize({ width: 790, height: 1265 });
    const [rod] = world.creatures;
    hold(' ', 0.05);
    expect(said).toEqual(['Drawing.', `Holding ${rod?.name}.`]);
    // A click somewhere else puts down what is held, and makes its own pearl.
    world.press(700, 100);
    expect(world.lift()?.outline.form).toBe('pearl');
    expect(world.trail).toBeNull();
    world.pointTo(100, 1200);
    hold(' ', 0.05);
    expect(said).toHaveLength(3);
    expect(said.at(-1)).toBe('Drawing.');
  });

  it('belongs to a button that has the focus', () => {
    const { world, target, send } = atTheKeys();
    const button = Object.assign(new EventTarget(), { tagName: 'BUTTON' });
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key: ' ' });
    Object.defineProperty(event, 'target', { value: button });
    target.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(world.trail).toBeNull();
    send('keydown', ' ');
    expect(world.trail).not.toBeNull();
  });
});

describe('the other keys', () => {
  it('breaks the piece under the star, and says when there is none', () => {
    const { world, said, send, run, hold } = atTheKeys();
    send('keydown', 'b');
    expect(said).toEqual(['No glass here to break.']);
    hold(' ', 0.05);
    hold(' ', 0.05);
    run(2);
    send('keydown', 'n');
    run(0.5);
    send('keydown', 'B');
    expect(world.creatures[0]?.phase).toBe('broken');
  });

  it('narrows the light while plus is held, even if Shift is let go first', () => {
    const { world, send, run } = atTheKeys();
    send('keydown', '+');
    run(1);
    send('keyup', '=');
    run(1);
    const { focus } = world.star;
    expect(focus).toBeGreaterThan(50);
    run(1);
    expect(world.star.focus).toBeCloseTo(focus, 0);
  });

  it('switches the sound once per press, caps lock or not', () => {
    const { log, send } = atTheKeys();
    send('keydown', 'm');
    for (let i = 0; i < 20; i++) send('keydown', 'm', { repeat: true });
    send('keyup', 'm');
    expect(log.toggles).toBe(1);
    send('keydown', 'M');
    expect(log.toggles).toBe(2);
  });

  it('leaves browser shortcuts alone', () => {
    const { log, send } = atTheKeys();
    expect(send('keydown', 'm', { metaKey: true }).defaultPrevented).toBe(false);
    expect(log.toggles).toBe(0);
  });

  it('goes quiet when the case closes', () => {
    const { log, stop, send } = atTheKeys();
    stop.abort();
    send('keydown', 'm');
    expect(log.toggles).toBe(0);
  });
});
