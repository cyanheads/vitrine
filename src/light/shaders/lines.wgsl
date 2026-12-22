// Draws the traced legs as one-pixel additive lines.
struct Leg { a: vec2f, b: vec2f, color: vec3f, depth: f32 }
@group(0) @binding(1) var<storage, read> legs: array<Leg>;

struct Vertex {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat) color: vec3f,
  @location(1) depth: f32,
}

@vertex
fn leg(@builtin(vertex_index) v: u32) -> Vertex {
  var out: Vertex;
  // The tracer counts legs it had no room to store; those go off the screen.
  out.position = vec4f(2.0, 2.0, 0.0, 1.0);
  if (v / 2u >= arrayLength(&legs)) { return out; }
  let s = legs[v / 2u];
  let p = select(s.a, s.b, (v & 1u) == 1u);
  // Shift the whole sheet of rays within a pixel each frame; settling averages it
  // into antialiasing. These steps and the one the tracer turns the star by belong to
  // one three-dimensional sequence: in step with each other they would leave a moire.
  let nudge = fract(F.seed * vec2f(0.8191725134, 0.6710436067)) - 0.5;
  let uv = p / F.view + nudge / F.light;
  // A diagonal line covers fewer pixels per unit length than an axis-aligned one.
  let d = abs(s.b - s.a);
  let slope = length(d) / max(max(d.x, d.y), 1e-4);
  out.position = vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);
  out.color = s.color * slope;
  out.depth = select(0.0, s.depth, (v & 1u) == 1u);
  return out;
}

@fragment
fn deposit(v: Vertex) -> @location(0) vec4f {
  let color = v.color * exp(-v.depth);
  let l = dot(color, LUMA);
  return vec4f(color, l * l * GRAIN);
}
