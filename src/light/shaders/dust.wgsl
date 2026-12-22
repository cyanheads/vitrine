// Motes adrift over the ground, visible only where light finds them.
@group(0) @binding(1) var light: texture_2d<f32>;
@group(0) @binding(2) var linearClamp: sampler;

struct Mote {
  @builtin(position) position: vec4f,
  @location(0) at: vec2f,
  @location(1) @interpolate(flat) color: vec3f,
}

@vertex
fn mote(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Mote {
  let corner = vec2f(f32((0x32u >> v) & 1u), f32((0x2cu >> v) & 1u)) * 2.0 - 1.0;
  let a = hash1(i * 5u);
  let b = hash1(i * 5u + 1u);
  let c = hash1(i * 5u + 2u);
  let d = hash1(i * 5u + 3u);
  let e = hash1(i * 5u + 4u);
  let speed = 1.5 + 5.0 * d;
  var p = vec2f(a, b) * (F.view + 40.0);
  p += vec2f(cos(c * TAU), sin(c * TAU)) * F.time * speed;
  p += vec2f(sin(F.time * (0.11 + 0.2 * d) + e * TAU), cos(F.time * (0.09 + 0.2 * e) + d * TAU)) * 14.0;
  let span = F.view + 40.0;
  p = p - floor(p / span) * span - 20.0;
  let twinkle = 0.45 + 0.55 * sin(F.time * (0.5 + 2.2 * c) + a * 40.0);
  let lit = textureSampleLevel(light, linearClamp, p / F.view, 0.0).rgb;
  // Motes answer to bright caustics far more than to the dim room.
  let level = dot(lit, vec3f(0.33));
  let bright = tone(lit * smoothstep(0.02, 0.5, level) * (0.25 + 1.6 * pow(e, 5.0)) * twinkle * twinkle);
  let size = (0.5 + 0.8 * pow(e, 4.0)) * max(F.canvas.x / F.view.x, 1.0) * 1.15;
  let uv = p / F.view;
  var out: Mote;
  out.position = vec4f(vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0) + corner * size * 2.0 / F.canvas, 0.0, 1.0);
  out.at = corner;
  out.color = encode(bright);
  return out;
}

@fragment
fn speck(m: Mote) -> @location(0) vec4f {
  let fall = max(1.0 - dot(m.at, m.at), 0.0);
  return vec4f(m.color * fall * fall, 0.0);
}
