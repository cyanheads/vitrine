// Draws the traced legs as one-pixel additive lines.
struct Leg { a: vec2f, b: vec2f, color: vec3f, fade: f32 }
@group(0) @binding(1) var<storage, read> legs: array<Leg>;

struct Vertex {
  @builtin(position) position: vec4f,
  @location(0) color: vec3f,
}

@vertex
fn leg(@builtin(vertex_index) v: u32) -> Vertex {
  let s = legs[v / 2u];
  let p = select(s.a, s.b, (v & 1u) == 1u);
  // Shift the whole sheet of rays within a pixel each frame; settling averages it
  // into antialiasing.
  let nudge = fract(F.seed * vec2f(0.7548776662, 0.5698402910)) - 0.5;
  let uv = p / F.view + nudge / F.light;
  // A diagonal line covers fewer pixels per unit length than an axis-aligned one.
  let d = abs(s.b - s.a);
  let slope = length(d) / max(max(d.x, d.y), 1e-4);
  var out: Vertex;
  out.position = vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);
  out.color = s.color * slope * select(1.0, s.fade, (v & 1u) == 1u);
  return out;
}

@fragment
fn deposit(v: Vertex) -> @location(0) vec4f {
  return vec4f(v.color, 1.0);
}
