/**
 * @file light/spectrum.ts
 * The visible spectrum as the tracer sees it: for each wavelength, the colour a
 * ray carries in linear Display P3 and the refractive index glass bends it by.
 */

export const LAMBDA_COUNT = 256;
const LAMBDA_MIN_NM = 405;
const LAMBDA_MAX_NM = 690;

/** Index at the red end, and how much more the violet end bends. Real flint
 * glass spreads about 0.03; seven times that is what makes a caustic read as a
 * rainbow at screen scale. */
const INDEX_RED = 1.42;
const INDEX_SPREAD = 0.2;

function lobe(x: number, mean: number, left: number, right: number): number {
  const t = (x - mean) / (x < mean ? left : right);
  return Math.exp(-0.5 * t * t);
}

/** CIE 1931 colour matching, Wyman et al. 2013 multi-lobe fit. */
function matchingXyz(nm: number): [number, number, number] {
  return [
    1.056 * lobe(nm, 599.8, 37.9, 31.0) +
      0.362 * lobe(nm, 442.0, 16.0, 26.7) -
      0.065 * lobe(nm, 501.1, 20.4, 26.2),
    0.821 * lobe(nm, 568.8, 46.9, 40.5) + 0.286 * lobe(nm, 530.9, 16.3, 31.1),
    1.217 * lobe(nm, 437.0, 11.8, 36.0) + 0.681 * lobe(nm, 459.0, 26.0, 13.8),
  ];
}

function xyzToP3([x, y, z]: [number, number, number]): [number, number, number] {
  return [
    2.4934969 * x - 0.9313836 * y - 0.4027108 * z,
    -0.829489 * x + 1.7626641 * y + 0.0236247 * z,
    0.0358458 * x - 0.0761724 * y + 0.9568845 * z,
  ];
}

/** Refractive index at a wavelength, by Cauchy's 1/λ² law. */
export function refractiveIndex(nm: number): number {
  const inv = (v: number) => 1 / (v * v);
  const t = (inv(nm) - inv(LAMBDA_MAX_NM)) / (inv(LAMBDA_MIN_NM) - inv(LAMBDA_MAX_NM));
  return INDEX_RED + INDEX_SPREAD * t;
}

/**
 * RGBA rows of (r, g, b, refractive index). The colours average to exactly
 * (1, 1, 1), so rays that have not dispersed yet add up to white.
 */
export function buildSpectrum(): Float32Array<ArrayBuffer> {
  const table = new Float32Array(LAMBDA_COUNT * 4);
  const sum = [0, 0, 0];
  for (let i = 0; i < LAMBDA_COUNT; i++) {
    const nm = LAMBDA_MIN_NM + ((LAMBDA_MAX_NM - LAMBDA_MIN_NM) * i) / (LAMBDA_COUNT - 1);
    const rgb = xyzToP3(matchingXyz(nm));
    // Spectral colours sit outside the display gamut; clip the negative lobes.
    for (let c = 0; c < 3; c++) {
      const v = Math.max(rgb[c] as number, 0);
      table[i * 4 + c] = v;
      sum[c] = (sum[c] as number) + v;
    }
    table[i * 4 + 3] = refractiveIndex(nm);
  }
  for (let i = 0; i < LAMBDA_COUNT; i++) {
    for (let c = 0; c < 3; c++) {
      table[i * 4 + c] = ((table[i * 4 + c] as number) * LAMBDA_COUNT) / (sum[c] as number);
    }
  }
  return table;
}

/** A saturated spectral colour for a height of 0 (red) to 1 (violet). */
export function noteColour(height: number): [number, number, number] {
  const h = Math.min(1, Math.max(0, height));
  const rgb = xyzToP3(matchingXyz(625 - 175 * h)).map((v) => Math.max(v, 0.02));
  const top = Math.max(...rgb);
  return rgb.map((v) => v / top) as [number, number, number];
}
