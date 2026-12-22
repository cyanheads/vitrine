// The picture: the light as it lies on the dark ground, and the glass standing
// in it, seen from above with a rounded profile.
@group(0) @binding(1) var light: texture_2d<f32>;
@group(0) @binding(2) var bloom: texture_2d<f32>;
@group(0) @binding(3) var field: texture_2d<f32>;
@group(0) @binding(4) var body: texture_2d<f32>;
@group(0) @binding(5) var linearClamp: sampler;
@group(0) @binding(6) var<storage, read> shapes: array<Shape>;

fn at(p: vec2f, lod: f32) -> vec3f {
  return textureSampleLevel(light, linearClamp, p / F.view, lod).rgb;
}

fn grain(p: vec2f, t: f32) -> f32 {
  return fract(52.9829189 * fract(dot(p + 5.588238 * t, vec2f(0.06711056, 0.00583715))));
}

@fragment
fn compose(s: Screen) -> @location(0) vec4f {
  let p = s.uv * F.view;
  let halo = textureSampleLevel(bloom, linearClamp, s.uv, 0.0).rgb;
  let noise = grain(s.position.xy, f32(u32(F.seed) % 64u));

  // Ground: light catches a fine nap, strongest where it is brightest.
  let nap = hash1(u32(s.position.x) + u32(s.position.y) * 8192u);
  var color = at(p, 0.0) * (0.86 + 0.2 * nap) + halo * 0.16;

  let g = textureSampleLevel(field, linearClamp, fieldUv(p), 0.0);
  // Molten glass blooms past its own edge.
  let near = textureSampleLevel(body, linearClamp, fieldUv(p), 0.0);
  if (near.y > 0.01) {
    let out = max(g.x, 0.0);
    // Gone before the distance field ends, which would otherwise show as a box.
    let ends = 1.0 - smoothstep(30.0, 68.0, out);
    color += incandescence(near.y) * (0.9 * exp(-out / 7.0) + 0.22 * exp(-out / 26.0) * ends);
  }
  let px = F.view.x / F.canvas.x;
  let cover = 1.0 - smoothstep(-px, px, g.x);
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
      at(p - shove * 0.92, 0.0).r,
      at(p - shove, 0.0).g,
      at(p - shove * 1.10, 0.0).b,
    );
    through *= exp(-shape.tint * thick * 1.6 * N.z);
    // Near the edge the glass turns light away instead of letting it up.
    through *= 0.86 * mix(1.0, 0.4, smoothstep(0.35, 0.95, lean));

    // What it mirrors: the lit surroundings just past its edge.
    let fresnel = pow(1.0 - N.z, 3.6);
    let mirror = at(p + n2 * thick * (1.2 + 1.4 * depth), 2.0) + at(p + n2 * thick * 5.0, 2.0) * 0.35;
    // Light gathered at the far wall, the bright inner edge of real glass rod.
    let gathered = at(p - n2 * thick * 2.6, 2.0) * pow(lean, 5.0) * 0.55;

    // The star itself, as a hard glint riding the bevel.
    let to = vec3f(F.star - p, 90.0);
    let H = normalize(normalize(to) + vec3f(0.0, 0.0, 1.0));
    let reach = dot(at(p + n2 * thick * 1.8, 2.0), vec3f(0.33));
    let glint = pow(max(dot(N, H), 0.0), 420.0) * min(reach * 14.0, 3.2);

    var glass = through * (1.0 - fresnel) + mirror * fresnel * 1.5 + gathered + glint;
    // Dust and ground scatter a little of the star everywhere, and an edge gathers
    // it: glass in full shadow still has an outline, brighter on the star's side.
    let away = length(to.xy);
    let room = F.flux / 300.0 / (1.0 + away / 420.0);
    let facing = 0.55 + 0.45 * dot(n2, to.xy / max(away, 1.0));
    glass += vec3f(0.42, 0.86, 0.78) * (0.008 + 0.34 * room * facing * pow(lean, 3.0));
    glass += shape.sung * (0.02 + 0.14 * pow(lean, 3.0));
    // Heat: molten all the way through, hottest at the centre line.
    let heat = near.y;
    glass = mix(glass, glass * 0.25, clamp(heat * 1.4, 0.0, 1.0));
    glass += incandescence(heat) * (0.55 + 5.5 * pow(N.z, 3.0) * heat);
    color = mix(color, glass, cover);
  }

  // The dark is bottle green, never black.
  let shown = encode(tone(color) + vec3f(0.0006, 0.0025, 0.0026)) + (noise - 0.5) * (1.6 / 255.0 + 0.012 * sqrt(clamp(halo.g, 0.0, 0.2)));
  return vec4f(shown, 1.0);
}
