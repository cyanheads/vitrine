import { describe, expect, it } from 'vitest';
import type { Received } from '../../src/light/scene.ts';
import type { Creature } from '../../src/world/creature.ts';
import type { Point } from '../../src/world/stroke.ts';
import { World, type WorldEvent } from '../../src/world/world.ts';
import { heart, line, ring, spiral, wave } from '../drawings.ts';

const VIEW = { width: 1265, height: 790 };
const BRIGHT: Received = { get: () => 0.08 };
const DARK: Received = new Map();
const FRAME = 1 / 60;

function draw(world: World, trail: readonly Point[]): Creature {
  const [first, ...rest] = trail;
  if (!first) throw new Error('Nothing to draw.');
  world.press(first.x, first.y);
  for (const p of rest) world.drag(p.x, p.y);
  const creature = world.lift();
  if (!creature) throw new Error('The line became nothing.');
  return creature;
}

function run(world: World, seconds: number, light: Received = BRIGHT): WorldEvent[] {
  const events: WorldEvent[] = [];
  for (let i = 0; i < seconds / FRAME; i++) events.push(...world.update(FRAME, light));
  return events;
}

const newCase = () => new World(VIEW, { calm: false });

describe('a drawn line', () => {
  it('is molten, then cools, then wakes', () => {
    const world = newCase();
    const creature = draw(world, wave(300, 300, 400, 50, 1.5));
    expect(creature.phase).toBe('cooling');
    expect(creature.maxHeat).toBeGreaterThan(0.6);
    const events = run(world, 3);
    expect(events.filter((e) => e.type === 'wake')).toHaveLength(1);
    expect(creature.phase).toBe('awake');
    expect(creature.maxHeat).toBeLessThan(0.1);
  });

  it('always becomes the same creature', () => {
    const a = draw(newCase(), heart(500, 400, 90));
    const b = draw(newCase(), heart(500, 400, 90));
    expect(b.name).toBe(a.name);
    expect(b.voice).toEqual(a.voice);
  });
});

describe('living in the case', () => {
  it('swims, and stays inside the glass', () => {
    const world = newCase();
    const all = [
      draw(world, wave(130, 280, 600, 55, 1.6)),
      draw(world, ring(950, 470, 90)),
      draw(world, spiral(350, 560, 110, 2)),
      draw(world, line(300, 120, 460, 150)),
    ];
    const starts = all.map((c) => ({ x: c.x, y: c.y }));
    run(world, 4);
    let outside = 0;
    let travelled = 0;
    for (let i = 0; i < 40; i++) {
      run(world, 1);
      for (const c of all) {
        if (c.x < -20 || c.y < -20 || c.x > VIEW.width + 20 || c.y > VIEW.height + 20) outside++;
      }
    }
    all.forEach((c, i) => {
      const from = starts[i] as { x: number; y: number };
      travelled += Math.hypot(c.x - from.x, c.y - from.y);
    });
    expect(outside).toBe(0);
    expect(travelled).toBeGreaterThan(120);
  });

  it('keeps the shape it was drawn with', () => {
    const world = newCase();
    const creature = draw(world, heart(600, 400, 100));
    run(world, 12);
    const { nodes, count } = creature.bodies[0] as (typeof creature.bodies)[number];
    let farthest = 0;
    for (let i = 0; i < count; i++) {
      const dx = (nodes[i * 4] as number) - creature.x;
      const dy = (nodes[i * 4 + 1] as number) - creature.y;
      farthest = Math.max(farthest, Math.hypot(dx, dy));
    }
    // The heart's tip sits about 105 units from its centre.
    expect(farthest).toBeGreaterThan(80);
    expect(farthest).toBeLessThan(140);
  });

  it('sings only while light is on it', () => {
    const world = newCase();
    draw(world, wave(300, 300, 400, 80, 1));
    expect(run(world, 12, DARK).filter((e) => e.type === 'note')).toHaveLength(0);
    expect(run(world, 12, BRIGHT).filter((e) => e.type === 'note').length).toBeGreaterThan(3);
  });

  it('keeps its own light when a piece before it breaks or leaves', () => {
    const world = newCase();
    const lens = draw(world, ring(400, 400, 80));
    const rod = draw(world, wave(700, 300, 300, 40, 1));
    const lit: Received = new Map([[rod.id, 0.3]]);
    run(world, 3, lit);
    const before = rod.light;
    expect(before).toBeGreaterThan(0.5);
    world.strike(lens.x, lens.y);
    run(world, 0.5, lit);
    expect(lens.light).toBeLessThan(0.01);
    expect(rod.light).toBeCloseTo(before, 2);
    // The rendered pieces all answer to the creature they came from.
    const owners = world.moment(FRAME).bodies.map((b) => b.owner);
    expect(new Set(owners)).toEqual(new Set([lens.id, rod.id]));
  });

  it('retires the oldest piece when the case is full', () => {
    const world = newCase();
    const first = draw(world, [{ x: 100, y: 100 }]);
    for (let i = 0; i < 20; i++) draw(world, [{ x: 150 + i * 50, y: 300 + (i % 5) * 80 }]);
    expect(first.leaving).toBe(true);
    expect(world.creatures.filter((c) => !c.leaving)).toHaveLength(20);
  });
});

describe('breaking', () => {
  it('goes to pieces and mends into the same creature', () => {
    const world = newCase();
    const lens = draw(world, ring(600, 400, 100));
    run(world, 3);
    expect(world.strike(lens.x, lens.y)).toBe(true);
    expect(lens.phase).toBe('broken');
    expect(lens.bodies.length).toBeGreaterThan(4);
    const events = run(world, 9);
    expect(events.filter((e) => e.type === 'mend')).toHaveLength(1);
    expect(lens.phase).toBe('awake');
    expect(lens.bodies).toHaveLength(1);
  });

  it('does nothing where there is no glass', () => {
    expect(newCase().strike(50, 50)).toBe(false);
  });
});

describe('the title', () => {
  it('is written, waits, and wakes when the case is touched', () => {
    const world = newCase();
    world.writeTitle();
    run(world, 9);
    expect(world.writing).toBe(false);
    // Seven letters, the crossbar of the t, and two dots.
    expect(world.creatures).toHaveLength(10);
    expect(world.creatures.every((c) => c.phase === 'held')).toBe(true);
    world.press(60, 60);
    world.lift();
    run(world, 6);
    expect(world.creatures.every((c) => c.phase === 'awake')).toBe(true);
  });

  it('is finished at once if someone starts drawing over it', () => {
    const world = newCase();
    world.writeTitle();
    run(world, 2);
    world.press(60, 700);
    expect(world.writing).toBe(false);
    expect(world.creatures).toHaveLength(10);
  });
});

describe('holding a piece', () => {
  /** Carry a disc right by `speed` units a second for 0.4 s, then let go. */
  const carry = (speed: number) => {
    const world = newCase();
    const disc = draw(world, ring(900, 400, 60));
    run(world, 3);
    const from = { x: disc.x, y: disc.y };
    expect(world.press(from.x, from.y)).toBe('hold');
    for (let i = 1; i <= 24; i++) {
      world.drag(from.x + speed * FRAME * i, from.y);
      world.update(FRAME, BRIGHT);
    }
    world.lift();
    run(world, 8);
    return { world, disc, from };
  };

  it('moves it, and it stays when set down', () => {
    const { world, disc } = carry(150);
    expect(disc.leaving).toBe(false);
    expect(world.creatures).toHaveLength(1);
  });

  it('throws it out of the case', () => {
    expect(carry(900).world.creatures).toHaveLength(0);
  });
});

it('empties', () => {
  const world = newCase();
  draw(world, ring(600, 400, 90));
  draw(world, wave(300, 300, 400, 50, 1.5));
  run(world, 3);
  world.empty();
  run(world, 30);
  expect(world.creatures).toHaveLength(0);
});
