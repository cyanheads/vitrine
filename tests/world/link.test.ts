import { describe, expect, it } from 'vitest';
import { Creature } from '../../src/world/creature.ts';
import { type Kept, packCase, unpackCase } from '../../src/world/link.ts';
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

const born = (k: Kept, i: number) =>
  new Creature(k.outline, { id: i + 1, phase: 'held', heatAt: () => 0 });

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

  /** Made by version 0.1.0. A link in someone's messages must go on opening as these six. */
  it('opens a link from the first release as the same creatures', () => {
    const link =
      'AQYBLAHJP3Bk_Nb_LxXwHNwm4C3sMfkxCC0WJSIaKgww_jLyMOct4CjcJtoj2SPZI9ok3ifjJOgQ6PDj3N7Z2tzZ3dnd2t3c2uDY59Py0P7ODNAa1iXeLeox-DEHLRQmIBwkADgByT9wZAPd_0zrN9knywzJ79fW7cgExBvKLdY56T78PA81ISkwGjkJPvk_6DrbM88pxxvBDcH_wvDH48_X2c7kxvDC_cAKwRfDIcos0DPaOuQ-7kD6QAY-ETocNSUuLSY0HDoTPghA_kHzQOo84DnYM9EsyyXHIAAnAck_cGT6zgPUJi8oLi0nMxs3BTXvMN4q1SfSJtAn0irVMN417zcFMxstJyguJi8mLyguLSczGzcFNe8w3irVJ9Im0CfSKtUw3jXvNwUzGy0nKC4mLwEdAck_cGQB-Pz0-jLwMOYs3STWHdETzwjN_c_y1OnZ3-HY69L1zgDOC84V0h_YJ98s6THyM_0xCC8TKh0jJBosEDAACgHJP3Bk9_77tD4bPho_Gz4bPho-Gz8bPho-GwIUAck_cGQFvgMwGgQXDBMTDBcEGvwa9BftE-kM5gTm_On07e306fzmBOYM6RPtF_Q';
    const arrived = (unpackCase(link, PHONE) ?? []).map(born);
    expect(
      arrived.map(({ name, voice }) => [name, voice.phrase.join(' ').trim(), voice.register]),
    ).toEqual([
      ['Thaosma undosa', '6 7 3 0 3 6 6', 0],
      ['Selaevia spiralis', '4 5 4 1 5 7 4 0', 0],
      ['Selissidia tortilis', '1 0 2 1 0 2 1', -1],
      ['Orura rotunda', '4 0 3 7 4', 0],
      ['Calenira brevis', '5 0', 0],
      ['Ilara guttata', '7 7', 1],
    ]);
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
