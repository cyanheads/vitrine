import { describe, expect, it } from 'vitest';
import { Creature } from '../../src/world/creature.ts';
import { packCase, unpackCase } from '../../src/world/link.ts';
import { shapeStroke } from '../../src/world/stroke.ts';
import { heart, wave } from '../drawings.ts';

const DESK = { width: 1200, height: 800 };
const PHONE = { width: 500, height: 1080 };
const drawnAt = new Date('2026-12-22T20:32:00Z');
const kept = [
  { outline: shapeStroke(heart(500, 380, 90)), drawnAt },
  { outline: shapeStroke(wave(100, 200, 900, 60, 2), 0.5), drawnAt },
  { outline: shapeStroke([{ x: 900, y: 600 }]), drawnAt },
];

describe('a case in a link', () => {
  it('comes back as it was', () => {
    const back = unpackCase(packCase(kept, DESK), DESK);
    expect(back?.map((k) => k.outline.form)).toEqual(['lens', 'rod', 'pearl']);
    expect(back?.map((k) => k.outline.girth)).toEqual([1, 0.5, 1]);
    expect(back?.[0]?.drawnAt).toEqual(drawnAt);
    kept.forEach((k, i) => {
      k.outline.points.forEach((p, j) => {
        const q = back?.[i]?.outline.points[j];
        expect(Math.hypot((q?.x ?? 1e9) - p.x, (q?.y ?? 1e9) - p.y)).toBeLessThan(0.2);
      });
    });
  });

  it('delivers the same creatures: name, song and all', () => {
    const born = (k: (typeof kept)[number], i: number) =>
      new Creature(k.outline, { id: i + 1, phase: 'held', heatAt: () => 0 });
    const sent = kept.map(born);
    // Sent from where they have drifted to, not from where they were drawn.
    for (const c of sent) c.x += 37.41;
    const link = packCase(
      sent.map((c) => ({ outline: c.placedOutline(), drawnAt })),
      DESK,
    );
    const arrived = (unpackCase(link, PHONE) ?? []).map(born);
    expect(arrived.map((c) => c.name)).toEqual(sent.map((c) => c.name));
    expect(arrived.map((c) => c.voice)).toEqual(sent.map((c) => c.voice));
  });

  it('stays centred on a different screen', () => {
    const back = unpackCase(packCase(kept, DESK), PHONE);
    const from = kept[0]?.outline.points[0];
    const to = back?.[0]?.outline.points[0];
    expect((to?.x ?? 0) - PHONE.width / 2).toBeCloseTo((from?.x ?? 0) - DESK.width / 2, 0);
    expect((to?.y ?? 0) - PHONE.height / 2).toBeCloseTo((from?.y ?? 0) - DESK.height / 2, 0);
  });

  it('fits a full case in a URL', () => {
    const full = Array.from({ length: 24 }, () => kept[1] as (typeof kept)[number]);
    expect(packCase(full, DESK).length).toBeLessThan(4500);
  });

  it('refuses anything malformed', () => {
    const good = packCase(kept, DESK);
    const wrongVersion = `Zg${good.slice(2)}`;
    for (const bad of [
      '',
      '!!!',
      'AQ',
      good.slice(0, 40),
      wrongVersion,
      'AQEJ_____________________',
    ]) {
      expect(unpackCase(bad, DESK)).toBeNull();
    }
  });
});
