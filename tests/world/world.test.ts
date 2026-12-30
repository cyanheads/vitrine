import { describe, expect, it } from 'vitest';
import type { Received } from '../../src/light/scene.ts';
import type { Creature } from '../../src/world/creature.ts';
import { packCase, unpackCase } from '../../src/world/link.ts';
import type { Point } from '../../src/world/stroke.ts';
import { World, type WorldEvent } from '../../src/world/world.ts';
import { heart, line, ring, spiral, wave } from '../drawings.ts';

const VIEW = { width: 1265, height: 790 };
/** A phone held upright, and on its side. */
const TALL = { width: 500, height: 1082 };
const WIDE = { width: 1082, height: 500 };
const FINGER = { glass: 18, star: 34 };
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

const newCase = (view = VIEW) => new World(view, { calm: false });

/** Every node of every piece in the case. */
function nodesOf(world: World): { x: number; y: number }[] {
  return world.moment(FRAME).bodies.flatMap((b) =>
    Array.from({ length: b.count }, (_, i) => ({
      x: b.nodes[i * 4] as number,
      y: b.nodes[i * 4 + 1] as number,
    })),
  );
}

function extent(values: readonly number[]): { from: number; to: number; middle: number } {
  const from = Math.min(...values);
  const to = Math.max(...values);
  return { from, to, middle: (from + to) / 2 };
}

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
    const notes = run(world, 12, BRIGHT).filter((e) => e.type === 'note');
    expect(notes.length).toBeGreaterThan(3);
    expect(notes.some((e) => e.played)).toBe(false);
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
    // The blow lands between frames, and still has to be heard.
    expect(events[0]).toEqual({ type: 'shatter', creature: lens });
    expect(events.filter((e) => e.type === 'mend')).toHaveLength(1);
    expect(lens.phase).toBe('awake');
    expect(lens.bodies).toHaveLength(1);
  });

  it('is cut from its own glass even when the blow lands beside it', () => {
    const world = newCase();
    const pearl = draw(world, [{ x: 600, y: 400 }]);
    run(world, 3);
    expect(world.strike(pearl.x + 36, pearl.y, FINGER.glass)).toBe(true);
    // A pearl is 21 units from middle to edge.
    for (const { x, y } of nodesOf(world)) {
      expect(Math.hypot(x - pearl.x, y - pearl.y)).toBeLessThan(23);
    }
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

  it('keeps every letter itself when one is broken and the case is resized', () => {
    const world = newCase();
    world.writeTitle();
    run(world, 9);
    const names = world.creatures.map((c) => c.name);
    const { x, y } = (world.creatures[2] as Creature).perch;
    expect(world.strike(x, y)).toBe(true);
    world.resize({ width: VIEW.width * 0.8, height: VIEW.height * 1.1 });
    expect(world.creatures.map((c) => c.name)).toEqual(names);
  });
});

describe('the star', () => {
  it('belongs to the visitor from their first move, and the title writes on without it', () => {
    const world = newCase();
    world.writeTitle();
    run(world, 1.5);
    world.pointTo(1100, 700);
    run(world, 1);
    expect(world.writing).toBe(true);
    expect(Math.hypot(world.star.x - 1100, world.star.y - 700)).toBeLessThan(5);
    // Glass is still being poured, but not out of the star, so it burns at full strength.
    expect(world.star.power).toBeGreaterThan(0.6);
    run(world, 6);
    expect(world.writing).toBe(false);
    expect(world.creatures).toHaveLength(10);
    expect(Math.hypot(world.star.x - 1100, world.star.y - 700)).toBeLessThan(5);
  });

  it('plays a piece in the order it was drawn when it is run along it', () => {
    const world = newCase();
    // Rising from left to right, so its tune rises too.
    const rod = draw(world, line(300, 500, 900, 200));
    run(world, 3);
    /** Send the star to a place along the rod, wherever it has swum to. */
    const follow = (u: number) => {
      const { nodes, count } = rod.bodies[0] as (typeof rod.bodies)[number];
      const i = Math.round(u * (count - 1)) * 4;
      world.pointTo(nodes[i] as number, nodes[i + 1] as number);
    };
    follow(0);
    run(world, 1, DARK);
    const heard: number[] = [];
    for (let i = 0; i <= 120; i++) {
      follow(i / 120);
      for (const e of world.update(FRAME, DARK)) {
        if (e.type !== 'note') continue;
        expect(e.played).toBe(true);
        heard.push(e.step);
      }
    }
    expect(heard.length).toBeGreaterThan(4);
    expect(heard).toEqual([...heard].sort((a, b) => a - b));
    expect(rod.glow).toBeGreaterThan(0);
  });

  it('leaves a piece to its own song while it rests on it', () => {
    const world = newCase();
    const rod = draw(world, line(300, 400, 900, 400));
    run(world, 3);
    world.pointTo(rod.x, rod.y);
    run(world, 1, DARK);
    expect(run(world, 5, DARK).filter((e) => e.type === 'note')).toHaveLength(0);
  });

  it('is picked up by a finger, and a tap on it is still a pearl', () => {
    const world = newCase();
    world.writeTitle();
    run(world, 9);
    world.star.place(632, 700);
    expect(world.press(640, 708, FINGER)).toBe('carry');
    for (let i = 1; i <= 30; i++) {
      world.drag(640 + i * 6, 708);
      world.update(FRAME, BRIGHT);
    }
    expect(world.lift()).toBeNull();
    expect(world.star.x).toBeGreaterThan(780);
    // Carrying the light past the title leaves it waiting to be read.
    expect(world.opening).toBe(true);
    expect(world.creatures).toHaveLength(10);

    world.press(world.star.x, world.star.y, FINGER);
    expect(world.lift()?.outline.form).toBe('pearl');
  });

  it('visits each piece in turn and stays with it until it is steered away', () => {
    const world = newCase();
    const rod = draw(world, wave(200, 300, 400, 60, 1.5));
    const disc = draw(world, ring(900, 500, 80));
    run(world, 3);
    expect(world.visitNext()).toBe(rod);
    run(world, 6);
    expect(world.creatureAt(world.star.x, world.star.y)).toBe(rod);
    expect(world.visitNext()).toBe(disc);
    run(world, 6);
    expect(world.creatureAt(world.star.x, world.star.y)).toBe(disc);
    expect(world.visitNext()).toBe(rod);
    world.steer(0, -40);
    const left = { ...world.star.goal };
    run(world, 3);
    expect(world.star.goal).toEqual(left);
  });

  it('stays behind when the piece it is visiting leaves', () => {
    const world = newCase();
    draw(world, ring(300, 300, 60));
    run(world, 3);
    world.visitNext();
    run(world, 1);
    world.empty();
    run(world, 12);
    expect(world.creatures).toHaveLength(0);
    expect(world.star.x).toBeGreaterThan(0);
    expect(world.star.y).toBeGreaterThan(0);
  });

  it('has nothing to visit in an empty case', () => {
    expect(newCase().visitNext()).toBeNull();
  });
});

describe('a case of another size', () => {
  it('sets a waiting title again, centred and whole', () => {
    const world = newCase(TALL);
    world.writeTitle();
    run(world, 9);
    for (const view of [WIDE, TALL, VIEW]) {
      world.resize(view);
      const x = extent(nodesOf(world).map((n) => n.x));
      const y = extent(nodesOf(world).map((n) => n.y));
      expect(x.from).toBeGreaterThan(0);
      expect(x.to).toBeLessThan(view.width);
      expect(Math.abs(x.middle - view.width / 2)).toBeLessThan(view.width * 0.03);
      expect(y.from).toBeGreaterThan(0);
      expect(y.to).toBeLessThan(view.height);
    }
    expect(world.creatures).toHaveLength(10);
    expect(world.opening).toBe(true);
  });

  it('goes on writing a title in the new place', () => {
    const turned = newCase(TALL);
    turned.writeTitle();
    run(turned, 1.6);
    expect(turned.trail).not.toBeNull();
    turned.resize(WIDE);
    run(turned, 9);
    const straight = newCase(WIDE);
    straight.writeTitle();
    run(straight, 10);
    const names = (world: World) => world.creatures.map((c) => c.name);
    expect(names(turned)).toEqual(names(straight));
    expect(extent(nodesOf(turned).map((n) => n.x)).middle).toBeCloseTo(
      extent(nodesOf(straight).map((n) => n.x)).middle,
      0,
    );
  });

  it('keeps every drawing, whole or broken, inside and itself', () => {
    const world = newCase(TALL);
    draw(world, ring(120, 90, 60));
    draw(world, wave(60, 980, 380, 30, 1.5));
    const disc = draw(world, ring(380, 520, 70));
    draw(world, [{ x: 480, y: 1060 }]);
    run(world, 3);
    world.strike(disc.x, disc.y);
    const before = world.creatures.map((c) => c.name);
    world.resize(WIDE);
    expect(world.creatures.map((c) => c.name)).toEqual(before);
    for (const c of world.creatures) {
      const room = Math.min(c.reach, WIDE.height / 2);
      expect(c.x).toBeGreaterThanOrEqual(room);
      expect(c.x).toBeLessThanOrEqual(WIDE.width - room);
      expect(c.y).toBeGreaterThanOrEqual(room);
      expect(c.y).toBeLessThanOrEqual(WIDE.height - room);
    }
    run(world, 9);
    expect(disc.phase).toBe('awake');
    expect(Math.hypot(disc.x, disc.y)).toBeLessThan(1200);
  });

  it('does not interrupt a line when only the quality has changed', () => {
    const world = newCase();
    world.press(300, 300);
    world.drag(400, 320);
    world.resize({ ...VIEW });
    expect(world.trail?.points).toHaveLength(2);
    world.drag(500, 300);
    expect(world.lift()?.outline.form).toBe('rod');
  });

  it('opens a link from a larger screen with nothing left outside', () => {
    const desk = newCase();
    draw(desk, ring(120, 400, 60));
    draw(desk, heart(1150, 160, 60));
    draw(desk, [{ x: 640, y: 740 }]);
    const link = packCase(desk.kept(), VIEW);
    const phone = newCase(TALL);
    phone.fill(unpackCase(link, TALL) ?? []);
    expect(phone.creatures.map((c) => c.name)).toEqual(desk.creatures.map((c) => c.name));
    for (const { x } of nodesOf(phone)) {
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(TALL.width);
    }
  });
});

it('treats a card that spans the case as its floor', () => {
  const world = newCase(TALL);
  world.keepOut = { x: 18, y: 860, width: 464, height: 200 };
  const disc = draw(world, ring(250, 780, 60));
  world.star.claimed = false;
  let lowestStar = 0;
  let lowestDisc = 0;
  // Long enough for the star, left alone, to wander the whole height of the case.
  for (let i = 0; i < 90; i++) {
    run(world, 1);
    lowestStar = Math.max(lowestStar, world.star.y);
    lowestDisc = Math.max(lowestDisc, disc.y);
  }
  expect(lowestStar).toBeGreaterThan(600);
  expect(lowestStar).toBeLessThan(860);
  expect(lowestDisc).toBeLessThan(860);
});

describe('a calm case', () => {
  it('has the title at once, hot, with nothing crossing the case', () => {
    const world = new World(VIEW, { calm: true });
    world.writeTitle();
    expect(world.writing).toBe(false);
    expect(world.creatures).toHaveLength(10);
    expect(Math.min(...world.creatures.map((c) => c.maxHeat))).toBeGreaterThan(0.6);
    const { x, y } = world.star;
    run(world, 3);
    expect(world.star).toMatchObject({ x, y });
    expect(world.star.power).toBeGreaterThan(0.9);
  });

  it('can be asked for while the title is being written, and undone', () => {
    const world = newCase();
    world.writeTitle();
    run(world, 2);
    world.setCalm(true);
    expect(world.writing).toBe(false);
    expect(world.creatures.every((c) => c.phase === 'held')).toBe(true);

    /** Distance a rod swims in ten seconds. */
    const swum = (calm: boolean) => {
      const other = newCase();
      other.setCalm(true);
      other.setCalm(calm);
      const rod = draw(other, wave(300, 380, 400, 40, 1.5));
      run(other, 3);
      let far = 0;
      for (let i = 0; i < 600; i++) {
        other.update(FRAME, BRIGHT);
        far += Math.hypot(rod.vx, rod.vy) * FRAME;
      }
      return far;
    };
    expect(swum(true)).toBeLessThan(swum(false) * 0.7);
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

  it('keeps it if it is caught on its way out, even from a full case', () => {
    const world = newCase();
    const first = draw(world, ring(600, 400, 40));
    for (let i = 0; i < 20; i++) draw(world, [{ x: 100 + i * 50, y: 120 + (i % 2) * 560 }]);
    expect(first.leaving).toBe(true);
    expect(world.press(first.x, first.y)).toBe('hold');
    world.lift();
    expect(first.leaving).toBe(false);
    expect(world.creatures.filter((c) => !c.leaving)).toHaveLength(20);
    run(world, 12);
    expect(world.creatures).toContain(first);
  });

  it('puts it out when it is let go at the very edge, however slowly it got there', () => {
    const world = newCase();
    const disc = draw(world, ring(1000, 400, 60));
    run(world, 3);
    world.press(disc.x, disc.y);
    for (let i = 0; i < 300; i++) {
      world.steer(2, 0);
      world.update(FRAME, BRIGHT);
    }
    run(world, 1);
    world.lift();
    run(world, 8);
    expect(world.creatures).toHaveLength(0);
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
