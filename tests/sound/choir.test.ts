import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Choir } from '../../src/sound/choir.ts';
import type { Creature } from '../../src/world/creature.ts';
import { shapeStroke } from '../../src/world/stroke.ts';
import { World } from '../../src/world/world.ts';
import { ring, wave } from '../drawings.ts';
import { FakeDevice } from './device.ts';

const FRAME = 1 / 60;
const page = { target: new EventTarget(), session: { type: 'auto' } };

beforeEach(() => {
  vi.useFakeTimers();
  page.target = new EventTarget();
  page.session = { type: 'auto' };
  FakeDevice.opened = [];
  FakeDevice.allowed = true;
  vi.stubGlobal('AudioContext', FakeDevice);
  vi.stubGlobal('addEventListener', page.target.addEventListener.bind(page.target));
  vi.stubGlobal('navigator', { audioSession: page.session });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const settle = () => vi.runAllTimersAsync();

/** A choir on a page that has finished loading. */
async function loaded() {
  const choir = new Choir();
  await settle();
  const device = FakeDevice.opened[0];
  if (!device) throw new Error('Nothing opened the audio device.');
  return { choir, device };
}

function litCase() {
  const world = new World({ width: 1265, height: 790 }, { calm: false });
  const lay = (creature: Creature) => {
    creature.light = 0.8;
    return creature;
  };
  return {
    world,
    eel: lay(world.lay(shapeStroke(wave(300, 300, 500, 60, 1.5)), 'cooling', () => 0)),
    lens: lay(world.lay(shapeStroke(ring(800, 500, 60)), 'cooling', () => 0)),
  };
}

describe('the audio clock', () => {
  it('opens while the page loads, once, and waits to be touched', async () => {
    const { choir, device } = await loaded();
    expect(device.state).toBe('suspended');
    choir.start();
    await settle();
    expect(device.state).toBe('running');
    expect(FakeDevice.opened).toHaveLength(1);
  });

  it('stops while muted, and a press does not start it again', async () => {
    const { choir, device } = await loaded();
    choir.start();
    choir.setMuted(true);
    await settle();
    expect(device.state).toBe('suspended');
    choir.start();
    await settle();
    expect(device.state).toBe('suspended');
    choir.setMuted(false);
    await settle();
    expect(device.state).toBe('running');
  });

  it('stays stopped on a hidden page, whatever is pressed', async () => {
    const { choir, device } = await loaded();
    choir.start();
    choir.setHidden(true);
    await settle();
    choir.start();
    await settle();
    expect(device.state).toBe('suspended');
    choir.setHidden(false);
    await settle();
    expect(device.state).toBe('running');
  });

  it('does not start when a page nobody wants to hear is shown again', async () => {
    const { choir, device } = await loaded();
    choir.start();
    choir.setMuted(true);
    choir.setHidden(true);
    await settle();
    choir.setHidden(false);
    await settle();
    expect(device.state).toBe('suspended');
  });

  it('keeps running through a mute that is taken straight back', async () => {
    const { choir, device } = await loaded();
    choir.start();
    await settle();
    const stopped = vi.spyOn(device, 'suspend');
    choir.setMuted(true);
    choir.setMuted(false);
    await settle();
    expect(stopped).not.toHaveBeenCalled();
  });

  it('asks again when a finger lifts, if pressing down was not permission', async () => {
    const { choir, device } = await loaded();
    FakeDevice.allowed = false;
    choir.start();
    await settle();
    expect(device.state).toBe('suspended');
    FakeDevice.allowed = true;
    page.target.dispatchEvent(new Event('touchend'));
    await settle();
    expect(device.state).toBe('running');
  });

  it('comes back after a phone call', async () => {
    const { choir, device } = await loaded();
    choir.start();
    await settle();
    FakeDevice.allowed = false;
    device.become('interrupted');
    await settle();
    expect(device.state).toBe('interrupted');
    FakeDevice.allowed = true;
    page.target.dispatchEvent(new Event('pointerup'));
    await settle();
    expect(device.state).toBe('running');
  });

  it('leaves the silent switch and other apps’ music alone until sound is asked for', async () => {
    const { choir } = await loaded();
    choir.start();
    page.target.dispatchEvent(new Event('touchend'));
    await settle();
    expect(page.session.type).toBe('auto');
    choir.setMuted(true);
    choir.setMuted(false);
    await settle();
    expect(page.session.type).toBe('playback');
    choir.setHidden(true);
    await settle();
    expect(page.session.type).toBe('auto');
  });
});

describe('singing', () => {
  it('makes no sound at all while muted', async () => {
    const { choir, device } = await loaded();
    const { world, eel } = litCase();
    choir.start();
    await settle();
    choir.update(world, [{ type: 'note', creature: eel, step: 1, played: false }], FRAME);
    const made = device.sources.length;
    expect(made).toBeGreaterThan(0);
    choir.setMuted(true);
    choir.update(world, [{ type: 'note', creature: eel, step: 2, played: false }], FRAME);
    expect(device.sources).toHaveLength(made);
  });

  it('gives a piece of glass one voice: a new note ends its last, and nobody else’s', async () => {
    const { choir, device } = await loaded();
    const { world, eel, lens } = litCase();
    choir.start();
    await settle();
    const sources = (creature: Creature, step: number) => {
      const before = device.sources.length;
      choir.update(world, [{ type: 'note', creature, step, played: false }], FRAME);
      return device.sources.slice(before);
    };
    choir.update(world, [], FRAME);
    const first = sources(eel, 0);
    const other = sources(lens, 3);
    const lasts = (nodes: typeof first) => Math.max(...nodes.map((n) => n.endsAt));
    expect(lasts(first)).toBeGreaterThan(4);
    device.currentTime = 1;
    const second = sources(eel, 2);
    expect(lasts(first)).toBeLessThan(3);
    expect(lasts(second)).toBeGreaterThan(5);
    expect(lasts(other)).toBeGreaterThan(4);
  });

  it('breaks a big piece into more than a small one, and for longer', async () => {
    const { choir, device } = await loaded();
    const { world, eel } = litCase();
    const pearl = world.lay(shapeStroke([{ x: 200, y: 200 }]), 'cooling', () => 0);
    choir.start();
    await settle();
    choir.update(world, [], FRAME);
    const smash = (creature: Creature) => {
      const before = device.sources.length;
      choir.update(world, [{ type: 'shatter', creature }], FRAME);
      const made = device.sources.slice(before);
      return { pieces: made.length, last: Math.max(...made.map((n) => n.startedAt ?? 0)) };
    };
    vi.spyOn(Math, 'random').mockReturnValue(0.7);
    const big = smash(eel);
    const small = smash(pearl);
    vi.mocked(Math.random).mockRestore();
    expect(big.pieces).toBeGreaterThan(small.pieces * 1.5);
    expect(big.last).toBeGreaterThan(small.last + 0.2);
  });

  it('silences the note of a piece that breaks', async () => {
    const { choir, device } = await loaded();
    const { world, eel } = litCase();
    choir.start();
    await settle();
    choir.update(world, [], FRAME);
    const before = device.sources.length;
    choir.update(world, [{ type: 'note', creature: eel, step: 0, played: false }], FRAME);
    const note = device.sources.slice(before);
    choir.update(world, [{ type: 'shatter', creature: eel }], FRAME);
    for (const source of note) expect(source.endsAt).toBeLessThan(0.5);
  });
});
