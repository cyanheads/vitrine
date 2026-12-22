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

struct Leg { a: vec2f, b: vec2f, color: vec3f, fade: f32 }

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
const BENT_GAIN = 3.4;
const LANTERN_GAIN = 0.8;
// Distance over which air swallows a ray, for the star and for molten glass.
const STAR_REACH = 640.0;
const HOT_REACH = 210.0;

fn surface(p: vec2f) -> vec4f {
  return textureSampleLevel(field, linearClamp, fieldUv(p), 0.0);
}

fn owner(p: vec2f) -> u32 {
  let size = vec2f(textureDimensions(field));
  return u32(textureLoad(field, vec2i(clamp(fieldUv(p) * size, vec2f(0.0), size - 1.0)), 0).w + 0.5);
}

struct March { t: f32, hit: bool }

fn march(p: vec2f, dir: vec2f, inside: bool) -> March {
  let side = select(1.0, -1.0, inside);
  var t = 0.0;
  for (var i = 0; i < STEPS; i++) {
    let q = p + dir * t;
    if (any(q < vec2f(-F.pad)) || any(q > F.view + F.pad)) { break; }
    let d = side * surface(q).x;
    if (d < 0.2) { return March(t, true); }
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

fn append(a: vec2f, b: vec2f, color: vec3f, fade: f32) {
  let i = atomicAdd(&tallyOut.vertexCount, 2u) / 2u;
  if (i < arrayLength(&legs)) { legs[i] = Leg(a, b, color, fade); }
}

@compute @workgroup_size(64)
fn trace(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  let starRays = u32(F.starRays);
  if (i >= starRays + u32(F.hotRays)) { return; }

  let fromStar = i < starRays;
  let path = select(i, i / BUNDLE, fromStar);
  var rng = path * 16u + u32(F.seed) * 7919u;
  // Golden-ratio stepping spreads wavelengths evenly over neighbouring paths.
  let strand = select(0.0, f32(i % BUNDLE) / f32(BUNDLE), fromStar);
  let lambda = fract(f32(path * 2654435769u) / 4294967296.0 + strand + F.seed * 0.7548776662);
  let li = lambda * (LAMBDAS - 1.0);
  let sample = mix(spectrum[u32(li)], spectrum[min(u32(li) + 1u, u32(LAMBDAS) - 1u)], fract(li));
  let index = sample.w;

  var p: vec2f;
  var dir: vec2f;
  var rgb: vec3f;
  var visible = false;
  var reach = STAR_REACH;

  if (fromStar) {
    let total = horizon[BINS].y;
    if (total <= 0.0) { return; }
    let u = (f32(path) + fract(F.seed * 0.5698402910)) * f32(BUNDLE) / F.starRays * total;
    var lo = 0u;
    var hi = BINS;
    while (hi - lo > 1u) {
      let mid = (lo + hi) / 2u;
      if (horizon[mid].y <= u) { lo = mid; } else { hi = mid; }
    }
    let width = horizon[lo + 1u].y - horizon[lo].y;
    let theta = (f32(lo) + clamp((u - horizon[lo].y) / max(width, 1e-6), 0.0, 1.0)) / f32(BINS) * TAU;
    dir = vec2f(cos(theta), sin(theta));
    p = F.star + vec2f(-dir.y, dir.x) * (hash1(rng + 1u) - 0.5) * F.starRadius;
    rgb = sample.rgb * F.flux * F.scale * total / (f32(BINS) * F.starRays);
    rgb *= select(BENT_GAIN, LANTERN_GAIN, surface(F.star).x < 0.0);
  } else {
    // Molten glass is its own lamp: leave a random point on it, cosine-weighted.
    let j = i - starRays;
    let pick = u32(hash1(rng) * F.emitters) % u32(max(F.emitters, 1.0));
    let e = emitters[pick * 2u];
    let h = emitters[pick * 2u + 1u];
    let side = select(-1.0, 1.0, (j & 1u) == 0u);
    let n = e.zw * side;
    let t = vec2f(-n.y, n.x);
    let s = 2.0 * fract(f32(j) * 0.754877666 + F.seed * 0.618034) - 1.0;
    dir = n * sqrt(max(1.0 - s * s, 0.0)) + t * s;
    p = e.xy + n * (h.y + 0.3) + t * (hash1(rng + 2u) - 0.5) * h.z;
    rgb = incandescence(h.x) * F.hotPower * F.scale / F.hotRays;
    visible = true;
    reach = HOT_REACH;
  }

  var inside = surface(p).x < 0.0;
  let floorEnergy = max(rgb.r, max(rgb.g, rgb.b)) * 0.004;
  for (var b = 0u; b < BOUNCES; b++) {
    let m = march(p, dir, inside);
    let end = p + dir * m.t;
    let fade = exp(-m.t / reach);
    if (b > 0u || visible) { append(p, end, rgb, fade); }
    if (!m.hit) { return; }
    rgb *= fade;

    let id = max(owner(end), 1u) - 1u;
    if (inside) { rgb *= exp(-shapes[id].tint * m.t); }
    else if (id < 64u) {
      let e = dot(rgb, vec3f(0.3, 0.5, 0.2)) / (F.flux * F.scale * BENT_GAIN);
      atomicAdd(&tallyOut.energy[id], u32(e * 4e6));
    }

    let normal = normalize(surface(end).yz + vec2f(1e-6, 0.0));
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
    if (hash1(rng + 3u + b) < chance) {
      dir = normalize(dir + 2.0 * cosI * toward);
      rgb *= fresnel / chance;
    } else {
      dir = normalize(eta * dir + (eta * cosI - cosT) * toward);
      rgb *= (1.0 - fresnel) / (1.0 - chance);
      inside = !inside;
    }
    p = end + normal * select(0.9, -0.9, inside);
    if (max(rgb.r, max(rgb.g, rgb.b)) < floorEnergy) { return; }
  }
}
