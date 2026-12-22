// Turns traced light into what the ground shows of it, once per light pixel, so
// that everything after this pass only has to look it up.
@group(0) @binding(1) var light: texture_2d<f32>;
@group(0) @binding(2) var linearClamp: sampler;

// How much brighter light sorted into colour is shown than white light.
const VIVID = 3.2;
// Graininess the eye forgives, as the inverse of a count of rays. Past it, light is
// read from a coarser level of its mip chain, down to `WIDEST` levels.
const FINE = 0.04;
const WIDEST = 2.1;

// Light around a pixel at a level of its mip chain. Four taps, because one shows
// the texels of a coarse level as squares.
fn around(uv: vec2f, lod: f32) -> vec4f {
  let h = 0.5 * (exp2(lod) - 1.0) / F.light;
  var c = textureSampleLevel(light, linearClamp, uv - h, lod);
  c += textureSampleLevel(light, linearClamp, uv + h, lod);
  c += textureSampleLevel(light, linearClamp, uv + vec2f(h.x, -h.y), lod);
  c += textureSampleLevel(light, linearClamp, uv + vec2f(-h.x, h.y), lod);
  return c * 0.25;
}

// What the ground gives back. It is a thick sheet of bottle glass: white light
// that is strong enough burns on its surface, and the rest sinks in and comes back
// sea green, then bottle green, then not at all.
fn ground(white: f32) -> vec3f {
  let deep = mix(vec3f(0.01, 0.24, 0.22), vec3f(0.17, 0.72, 0.62), smoothstep(0.01, 0.15, white));
  let pale = mix(vec3f(0.78, 1.0, 0.92), vec3f(1.0, 0.96, 0.86), smoothstep(0.7, 2.5, white));
  return white * mix(deep, pale, smoothstep(0.14, 1.0, white));
}

@fragment
fn lay(s: Screen) -> @location(0) vec4f {
  // A caustic is where rays crowd, so it stays sharp. Where few rays fall each one
  // would show as a drawn line; spreading them out gives back the smooth light
  // they are samples of.
  let near = around(s.uv, 3.0);
  let level = dot(near.rgb, LUMA);
  let grainy = near.a / (GRAIN * max(level * level, 1e-7));
  let lod = min(log2(max(grainy / FINE, 1.0)), WIDEST);

  // Hue is read from a wider neighbourhood than brightness, the more so the grainier
  // the light: single rays then show as light, never as coloured hairs.
  let sharp = around(s.uv, lod).rgb;
  let soft = around(s.uv, 0.8 + 1.8 * lod).rgb;
  let c = mix(soft * (dot(sharp, LUMA) / max(dot(soft, LUMA), 1e-5)), sharp, 0.2);

  // Overlapping spectral rays average toward grey, so grey is what gets taken out:
  // the part every channel shares is white light and goes to the ground, the rest
  // is colour and stays on top.
  let white = min(c.r, min(c.g, c.b));
  let most = max(max(c.r, max(c.g, c.b)), 1e-5);
  var hue = c - white;
  let pure = smoothstep(0.0, 0.62, 1.0 - white / most);
  // Yellow goes to mustard as it dims. Glass that deep would pass amber.
  let amber = clamp((hue.r - hue.b) / most, 0.0, 1.0) * (1.0 - smoothstep(0.05, 0.5, most));
  hue.g *= 1.0 - 0.5 * amber * pure;
  let lean = c / most;
  return vec4f(ground(white) * lean * lean * (1.0 - 0.5 * pure) + hue * VIVID * pure, 1.0);
}
