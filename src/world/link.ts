/**
 * @file world/link.ts
 * Packs a case of creatures into a URL fragment and back. Shapes are stored
 * relative to the centre of the view, so a case drawn on a desktop opens centred
 * on a phone. A fragment is untrusted input: anything malformed decodes to null.
 */

import type { View } from '../light/scene.ts';
import { type Form, GRID_STEPS, type Outline, type Point } from './stroke.ts';

export interface Kept {
  readonly outline: Outline;
  readonly drawnAt: Date;
}

const VERSION = 1;
const FORMS: readonly Form[] = ['rod', 'lens', 'pearl'];
const HEADER_BYTES = 7;
const GIRTH_STEPS = 100;
const FIRST_POINT_BYTES = 4;
const MAX_KEPT = 24;
const MIN_POINTS = 4;
const MAX_POINTS = 64;

const clampByte = (v: number) => Math.max(-127, Math.min(127, v));

export function packCase(kept: readonly Kept[], view: View): string {
  const items = kept.slice(-MAX_KEPT);
  const size = items.reduce(
    (sum, k) => sum + HEADER_BYTES + FIRST_POINT_BYTES + (k.outline.points.length - 1) * 2,
    2,
  );
  const data = new DataView(new ArrayBuffer(size));
  data.setUint8(0, VERSION);
  data.setUint8(1, items.length);
  let at = 2;
  for (const { outline, drawnAt } of items) {
    data.setUint8(at, FORMS.indexOf(outline.form));
    data.setUint8(at + 1, outline.points.length);
    data.setUint32(at + 2, Math.floor(drawnAt.getTime() / 60_000));
    data.setUint8(at + 6, Math.round(outline.girth * GIRTH_STEPS));
    at += HEADER_BYTES;
    let px = 0;
    let py = 0;
    outline.points.forEach((p, i) => {
      const x = Math.round((p.x - view.width / 2) * GRID_STEPS);
      const y = Math.round((p.y - view.height / 2) * GRID_STEPS);
      if (i === 0) {
        px = Math.max(-32768, Math.min(32767, x));
        py = Math.max(-32768, Math.min(32767, y));
        data.setInt16(at, px);
        data.setInt16(at + 2, py);
        at += FIRST_POINT_BYTES;
        return;
      }
      // Step from the decoded position, so rounding never accumulates.
      const dx = clampByte(x - px);
      const dy = clampByte(y - py);
      data.setInt8(at, dx);
      data.setInt8(at + 1, dy);
      px += dx;
      py += dy;
      at += 2;
    });
  }
  return new Uint8Array(data.buffer).toBase64({ alphabet: 'base64url', omitPadding: true });
}

export function unpackCase(text: string, view: View): Kept[] | null {
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.fromBase64(text, { alphabet: 'base64url' });
  } catch {
    return null;
  }
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (data.byteLength < 2 || data.getUint8(0) !== VERSION) return null;
  const count = data.getUint8(1);
  if (count === 0 || count > MAX_KEPT) return null;
  const out: Kept[] = [];
  let at = 2;
  for (let k = 0; k < count; k++) {
    if (at + HEADER_BYTES + FIRST_POINT_BYTES > data.byteLength) return null;
    const form = FORMS[data.getUint8(at)];
    const n = data.getUint8(at + 1);
    if (!form || n < MIN_POINTS || n > MAX_POINTS) return null;
    const drawnAt = new Date(data.getUint32(at + 2) * 60_000);
    const girth = data.getUint8(at + 6) / GIRTH_STEPS;
    if (girth < 0.2 || girth > 1) return null;
    at += HEADER_BYTES;
    if (at + FIRST_POINT_BYTES + (n - 1) * 2 > data.byteLength) return null;
    let x = data.getInt16(at);
    let y = data.getInt16(at + 2);
    at += FIRST_POINT_BYTES;
    const points: Point[] = [];
    for (let i = 0; i < n; i++) {
      if (i > 0) {
        x += data.getInt8(at);
        y += data.getInt8(at + 1);
        at += 2;
      }
      points.push({ x: x / GRID_STEPS + view.width / 2, y: y / GRID_STEPS + view.height / 2 });
    }
    out.push({ outline: { form, points, girth }, drawnAt });
  }
  return out;
}
