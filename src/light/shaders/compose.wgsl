// The picture: the light as it lies on the dark ground, and the glass standing
// in it, seen from above with a rounded profile.
@group(0) @binding(1) var light: texture_2d<f32>;
@group(0) @binding(2) var bloom: texture_2d<f32>;
@group(0) @binding(3) var ambient: texture_2d<f32>;
@group(0) @binding(4) var field: texture_2d<f32>;
@group(0) @binding(5) var body: texture_2d<f32>;
@group(0) @binding(6) var linearClamp: sampler;
@group(0) @binding(7) var<storage, read> shapes: array<Shape>;
@group(0) @binding(8) var soft: texture_2d<f32>;

fn at(t: texture_2d<f32>, p: vec2f) -> vec3f {
  return textureSampleLevel(t, linearClamp, p / F.view, 0.0).rgb;
}

const LUMA = vec3f(0.23, 0.69, 0.08);

// Overlapping spectral rays average toward grey. Saturate what has split, and
// hold back what has not, so white light never crowds out the spectrum. Hue is
// read from a slightly wider neighbourhood than brightness: single rays then
// show as light, never as coloured hairs.
fn vivid(sharp: vec3f, soft: vec3f) -> vec3f {
  let l = dot(sharp, LUMA);
  let sl = max(dot(soft, LUMA), 1e-5);
  let c = mix(soft * (l / sl), sharp, 0.2);
  let top = max(soft.r, max(soft.g, soft.b));
  let split = (top - min(soft.r, min(soft.g, soft.b))) / max(top, 1e-5);
  let keep = mix(0.44, 1.12, smoothstep(0.04, 0.5, split));
  return max(mix(vec3f(l), c, 1.45), vec3f(0.0)) * mix(keep, 1.0, smoothstep(0.5, 2.4, sl));
}

fn grain(p: vec2f, t: f32) -> f32 {
  return fract(52.9829189 * fract(dot(p + 5.588238 * t, vec2f(0.06711056, 0.00583715))));
}

@fragment
fn compose(s: Screen) -> @location(0) vec4f {
  let p = s.uv * F.view;
  let lit = vivid(at(light, p), at(soft, p));
  let halo = at(bloom, p);
  let noise = grain(s.position.xy, f32(u32(F.seed) % 64u));

  // Ground: light catches a fine nap, strongest where it is brightest.
  let nap = hash1(u32(s.position.x) + u32(s.position.y) * 8192u);
  var color = lit * (0.86 + 0.2 * nap) + halo * 0.16;
  color += vec3f(0.0008, 0.0022, 0.0023);

  let g = textureSampleLevel(field, linearClamp, fieldUv(p), 0.0);
  // Molten glass blooms past its own edge.
  let near = textureSampleLevel(body, linearClamp, fieldUv(p), 0.0);
  if (near.y > 0.01) {
    color += incandescence(near.y) * (0.9 * exp(-max(g.x, 0.0) / 7.0) + 0.22 * exp(-max(g.x, 0.0) / 26.0));
  }
  let px = F.view.x / F.canvas.x;
  let cover = smoothstep(px, -px, g.x);
  if (cover > 0.0) {
    let fieldSize = vec2f(textureDimensions(field));
    let id = u32(textureLoad(field, vec2i(fieldUv(p) * fieldSize), 0).w + 0.5);
    let shape = shapes[max(id, 1u) - 1u];
    let thick = max(near.x, 3.0);
    let depth = clamp(-g.x / thick, 0.0, 1.0);
    let lean = 1.0 - depth;
    let n2 = normalize(g.yz + vec2f(1e-6, 0.0));
    let N = vec3f(n2 * lean, sqrt(max(1.0 - lean * lean, 0.0)));

    // What shows through: the ground displaced by the curved body, split a little.
    let shove = n2 * thick * lean * lean * 1.15;
    var through = vec3f(
      at(light, p - shove * 0.92).r,
      at(light, p - shove).g,
      at(light, p - shove * 1.10).b,
    );
    through = vivid(through, at(soft, p - shove)) * 0.92 * exp(-shape.tint * thick * 1.6 * N.z);

    // What it mirrors: the lit surroundings just past its edge.
    let fresnel = 0.035 + 0.965 * pow(1.0 - N.z, 3.6);
    let mirror = at(ambient, p + n2 * thick * (1.2 + 1.4 * depth)) + at(ambient, p + n2 * thick * 5.0) * 0.35;
    // Light gathered at the far wall, the bright inner edge of real glass rod.
    let gathered = at(ambient, p - n2 * thick * 2.6) * pow(lean, 5.0) * 0.55;

    // The star itself, as a hard glint riding the bevel.
    let to = vec3f(F.star - p, 90.0);
    let H = normalize(normalize(to) + vec3f(0.0, 0.0, 1.0));
    let reach = dot(at(ambient, p + n2 * thick * 1.8), vec3f(0.33));
    let glint = pow(max(dot(N, H), 0.0), 420.0) * min(reach * 14.0, 3.2);

    var glass = through * (1.0 - fresnel) + mirror * fresnel * 1.5 + gathered + glint;
    glass += vec3f(0.0030, 0.0068, 0.0066) * (0.25 + 2.2 * pow(lean, 3.0));
    // A sung note runs a thread of colour through the glass: down the core of a
    // rod where the note sits, around the shoulder of a lens.
    let along = near.z - shape.place;
    let rod = pow(N.z, 7.0) * (0.10 + 0.90 * exp(-along * along * 26.0));
    let ring = (depth - 0.42) * 4.6;
    let thread = select(exp(-ring * ring) * 0.55, rod, shape.kind == 0u);
    glass += shape.sung * thread * 0.95;
    // Heat: molten all the way through, hottest at the centre line.
    let heat = near.y;
    glass = mix(glass, glass * 0.25, clamp(heat * 1.4, 0.0, 1.0));
    glass += incandescence(heat) * (0.55 + 5.5 * pow(N.z, 3.0) * heat);
    color = mix(color, glass, cover);
  }

  let shown = encode(tone(color)) + (noise - 0.5) * (1.6 / 255.0 + 0.012 * sqrt(clamp(halo.g, 0.0, 0.2)));
  return vec4f(shown, 1.0);
}
