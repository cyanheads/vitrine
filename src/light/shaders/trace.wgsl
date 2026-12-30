// Light transport in the plane. `sweep` finds the first surface along each of
// BINS directions from the star (a 1D shadow map), `tally` turns the directions
// that found glass into a distribution, and `trace` spends every spectral ray on
// those directions alone, following it through refraction, reflection and
// absorption and appending each leg to a line buffer.
@group(0) @binding(1) var field: texture_2d<f32>;
@group(0) @binding(2) var linearClamp: sampler;
@group(0) @binding(3) var<storage, read_write> horizon: array<vec2f>;
@group(0) @binding(4) var<storage, read> shapes: array<Shape>;
@group(0) @binding(5) var<storage, read> emitters: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> legs: array<Leg>;
@group(0) @binding(7) var<storage, read_write> tallyOut: Tally;
@group(0) @binding(8) var<storage, read> spectrum: array<vec4f>;

// `depth` is the optical depth of the air the leg crosses, start to end.
struct Leg { a: vec2f, b: vec2f, color: vec3f, depth: f32 }

struct Tally {
  vertexCount: atomic<u32>,
  instanceCount: u32,
  firstVertex: u32,
  firstInstance: u32,
  energy: array<atomic<u32>, 64>,
}

const STEPS = 96;
const BOUNCES = 8u;
const LAMBDAS = 256.0;
// Rays from the star travel in bundles that share a path and differ only in
// wavelength, so light that glass has not split still adds up to white.
const BUNDLE = 6u;
// Bent light is shown brighter than the star's direct light: the caustics are
// the subject, the lamp is not. Less so when the star sits inside glass, where
// every ray it sheds is bent light.
const BENT_GAIN = 1.5;
const LANTERN_GAIN = 0.8;
// What a ray counts for when a piece is lit enough to sing, against how bright it is
// drawn: from the star in the open, from the star inside glass, from molten glass.
// The choir's balance rests on these; a change to a gain above changes its match here.
const STAR_HEARD = 1.0 / BENT_GAIN;
const LANTERN_HEARD = 0.235 / LANTERN_GAIN;
const HOT_HEARD = 0.44;
// Distance over which air swallows a ray: the star's, molten glass's, a note's.
const STAR_REACH = 640.0;
const HOT_REACH = 210.0;
const VOICE_REACH = 60.0;

fn surface(p: vec2f) -> vec4f {
  return textureSampleLevel(field, linearClamp, fieldUv(p), 0.0);
}

// The outward normal, through a cubic B-spline. Between texels a bilinear lookup
// turns at a steady rate and then changes rate abruptly; a curved surface magnifies
// each change into a band across the light it casts.
fn smoothNormal(p: vec2f) -> vec2f {
  let size = vec2f(textureDimensions(field));
  let at = fieldUv(p) * size - 0.5;
  let f = fract(at);
  let base = floor(at) + 0.5;
  let w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  let w1 = 2.0 / 3.0 - f * f * (2.0 - f) * 0.5;
  let w3 = f * f * f / 6.0;
  let w2 = 1.0 - w0 - w1 - w3;
  let low = (base - 1.0 + w1 / (w0 + w1)) / size;
  let high = (base + 1.0 + w3 / (w2 + w3)) / size;
  let share = w2 + w3;
  let top = mix(normalAt(low), normalAt(vec2f(high.x, low.y)), share.x);
  let bottom = mix(normalAt(vec2f(low.x, high.y)), normalAt(high), share.x);
  return normalize(mix(top, bottom, share.y) + vec2f(1e-6, 0.0));
}

fn normalAt(uv: vec2f) -> vec2f {
  return textureSampleLevel(field, linearClamp, uv, 0.0).yz;
}

fn owner(p: vec2f) -> u32 {
  let size = vec2f(textureDimensions(field));
  return u32(textureLoad(field, vec2i(clamp(fieldUv(p) * size, vec2f(0.0), size - 1.0)), 0).w + 0.5);
}

// The dice for ray `n`. Any run of neighbouring rays splits evenly between the
// outcomes, where independent random numbers would clump, and a clump of rays
// shows as a streak. One `choice` each for wavelength, place on the star, and the
// turn taken at every bounce. An Owen-scrambled van der Corput sequence, shuffled
// afresh for every choice and frame.
fn even(n: u32, choice: u32) -> f32 {
  let seed = u32(F.seed) * 64u + choice;
  let shuffled = reverseBits(scramble(reverseBits(n), seed * 0x9e3779b9u));
  return f32(reverseBits(scramble(shuffled, seed * 0x85ebca6bu + 1u)) >> 8u) / 16777216.0;
}

fn scramble(n: u32, seed: u32) -> u32 {
  var x = n + seed;
  x ^= x * 0x6c50b47cu;
  x ^= x * 0xb82f1e52u;
  x ^= x * 0xc7afe638u;
  x ^= x * 0x8d22f6e6u;
  return x;
}

const WAVELENGTH = 0u;
const PLACE = 1u;
const TURN = 2u;

struct March { t: f32, hit: bool }

fn march(p: vec2f, dir: vec2f, inside: bool) -> March {
  let side = select(1.0, -1.0, inside);
  var t = 0.0;
  for (var i = 0; i < STEPS; i++) {
    let q = p + dir * t;
    if (any(q < vec2f(-F.pad)) || any(q > F.view + F.pad)) { break; }
    let s = surface(q);
    let d = side * s.x;
    if (d < 0.2) {
      // Land on the surface itself. Stopping wherever the last step fell scatters
      // neighbouring rays, which glass then magnifies into streaks. Never land behind
      // the start: a ray let into a splinter thinner than the step off its surface is
      // already out the far side, and a negative length would brighten it.
      return March(max(t + d / max(-side * dot(dir, s.yz), 0.2), 0.0), true);
    }
    t += max(d * 0.94, 0.4);
  }
  return March(t, false);
}

@compute @workgroup_size(64)
fn sweep(@builtin(global_invocation_id) id: vec3u) {
  let theta = (f32(id.x) + 0.5) / f32(BINS) * TAU;
  let dir = vec2f(cos(theta), sin(theta));
  let m = march(F.star, dir, surface(F.star).x < 0.0);
  horizon[id.x] = vec2f(select(1e6, m.t, m.hit), 0.0);
}

@compute @workgroup_size(1)
fn tally() {
  var sum = 0.0;
  for (var i = 0u; i < BINS; i++) {
    let theta = (f32(i) + 0.5) / f32(BINS) * TAU;
    let hit = horizon[i].x < 1e5;
    horizon[i].y = sum;
    sum += select(0.0, beam(vec2f(cos(theta), sin(theta))), hit);
  }
  horizon[BINS] = vec2f(1e6, sum);
}

fn append(a: vec2f, b: vec2f, color: vec3f, depth: f32) {
  let i = atomicAdd(&tallyOut.vertexCount, 2u) / 2u;
  if (i < arrayLength(&legs)) { legs[i] = Leg(a, b, color, depth); }
}

@compute @workgroup_size(64)
fn trace(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  let starRays = u32(F.starRays);
  let lampRays = starRays + u32(F.hotRays);
  if (i >= lampRays + u32(F.voiceRays)) { return; }

  let fromStar = i < starRays;
  let path = select(i, i / BUNDLE, fromStar);
  let strand = select(0.0, f32(i % BUNDLE) / f32(BUNDLE), fromStar);
  let lambda = fract(even(path, WAVELENGTH) + strand);
  let li = lambda * (LAMBDAS - 1.0);
  let sample = mix(spectrum[u32(li)], spectrum[min(u32(li) + 1u, u32(LAMBDAS) - 1u)], fract(li));
  var index = sample.w;

  var p: vec2f;
  var dir: vec2f;
  var rgb: vec3f;
  var visible = false;
  var reach = STAR_REACH;
  // Notes stay at nothing: a piece must not be set singing by its own voice.
  var heard = 0.0;

  if (fromStar) {
    let total = horizon[BINS].y;
    if (total <= 0.0) { return; }
    let u = (f32(path) + fract(F.seed * 0.5497004779)) * f32(BUNDLE) / F.starRays * total;
    var lo = 0u;
    var hi = BINS;
    while (hi - lo > 1u) {
      let mid = (lo + hi) / 2u;
      if (horizon[mid].y <= u) { lo = mid; } else { hi = mid; }
    }
    let width = horizon[lo + 1u].y - horizon[lo].y;
    let theta = (f32(lo) + clamp((u - horizon[lo].y) / max(width, 1e-6), 0.0, 1.0)) / f32(BINS) * TAU;
    dir = vec2f(cos(theta), sin(theta));
    p = F.star + vec2f(-dir.y, dir.x) * (even(path, PLACE) - 0.5) * F.starRadius;
    rgb = sample.rgb * F.flux * F.scale * total / (f32(BINS) * F.starRays);
    let lantern = surface(F.star).x < 0.0;
    rgb *= select(BENT_GAIN, LANTERN_GAIN, lantern);
    heard = select(STAR_HEARD, LANTERN_HEARD, lantern);
  } else if (i >= lampRays) {
    // A note is a small lamp inside the glass that sings it: the body pipes its
    // light along, and lets it out where light can leave.
    let j = i - lampRays;
    let voice = F.emitters + f32(j % u32(F.voices));
    let at = emitters[u32(voice) * 2u];
    let theta = even(j, WAVELENGTH) * TAU;
    let phi = even(j, PLACE) * TAU;
    dir = vec2f(cos(theta), sin(theta));
    p = at.xy + vec2f(cos(phi), sin(phi)) * at.z * sqrt(-log(1.0 - 0.98 * even(j, TURN + 7u)));
    rgb = emitters[u32(voice) * 2u + 1u].rgb * F.scale * F.voices / F.voiceRays;
    index = 1.5;
    visible = true;
    reach = VOICE_REACH;
  } else {
    // Molten glass is its own lamp: leave a random point on it, cosine-weighted.
    let j = i - starRays;
    let pick = j % u32(max(F.emitters, 1.0));
    let e = emitters[pick * 2u];
    let h = emitters[pick * 2u + 1u];
    let side = select(-1.0, 1.0, even(j, TURN) < 0.5);
    let n = e.zw * side;
    let t = vec2f(-n.y, n.x);
    let s = 2.0 * even(j, WAVELENGTH) - 1.0;
    dir = n * sqrt(max(1.0 - s * s, 0.0)) + t * s;
    p = e.xy + n * (h.y + 0.3) + t * (even(j, PLACE) - 0.5) * h.z;
    // What it sheds is redder than it looks: its skin is cooler than its core.
    rgb = incandescence(h.x) * vec3f(1.0, 0.7, 0.5) * F.hotPower * F.scale / F.hotRays;
    visible = true;
    reach = HOT_REACH;
    heard = HOT_HEARD;
  }

  var inside = surface(p).x < 0.0;
  let floorEnergy = max(rgb.r, max(rgb.g, rgb.b)) * 0.01;
  for (var b = 0u; b < BOUNCES; b++) {
    let m = march(p, dir, inside);
    let end = p + dir * m.t;
    if (b > 0u || visible) { append(p, end, rgb, m.t / reach); }
    if (!m.hit) { return; }
    rgb *= exp(-m.t / reach);

    let id = max(owner(end), 1u) - 1u;
    if (inside) { rgb *= exp(-shapes[id].tint * m.t); }
    else if (id < 64u && heard > 0.0) {
      let e = heard * dot(rgb, vec3f(0.3, 0.5, 0.2)) / (max(F.flux, 1.0) * F.scale);
      atomicAdd(&tallyOut.energy[id], u32(e * 4e6));
    }

    let normal = smoothNormal(end);
    let toward = select(normal, -normal, dot(dir, normal) > 0.0);
    let cosI = clamp(-dot(dir, toward), 0.0, 1.0);
    let n1 = select(1.0, index, inside);
    let n2 = select(index, 1.0, inside);
    let eta = n1 / n2;
    let k = 1.0 - eta * eta * (1.0 - cosI * cosI);
    var fresnel = 1.0;
    var cosT = 0.0;
    if (k > 0.0) {
      cosT = sqrt(k);
      let rs = (n1 * cosI - n2 * cosT) / (n1 * cosI + n2 * cosT);
      let rp = (n1 * cosT - n2 * cosI) / (n1 * cosT + n2 * cosI);
      fresnel = 0.5 * (rs * rs + rp * rp);
    }
    // Oversample faint reflections and weight them back down: less noise.
    let chance = select(1.0, clamp(fresnel, 0.12, 0.88), k > 0.0);
    if (even(path, TURN + b) < chance) {
      dir = normalize(dir + 2.0 * cosI * toward);
      rgb *= fresnel / chance;
    } else {
      dir = normalize(eta * dir + (eta * cosI - cosT) * toward);
      rgb *= (1.0 - fresnel) / (1.0 - chance);
      inside = !inside;
    }
    p = end + normal * select(0.5, -0.5, inside);
    if (max(rgb.r, max(rgb.g, rgb.b)) < floorEnergy) { return; }
  }
}
