// Shared by every pass. World units ("wu") are resolution independent; the
// view spans (0,0)..view and the distance field extends `pad` wu past each edge
// so glass entering the frame already bends light.
struct Frame {
  view: vec2f,
  pad: f32,
  time: f32,
  star: vec2f,
  starRadius: f32,
  flux: f32,
  aim: vec2f,
  focus: f32,
  focusGain: f32,
  light: vec2f,
  scale: f32,
  seed: f32,
  starRays: f32,
  hotRays: f32,
  hotPower: f32,
  blend: f32,
  canvas: vec2f,
  peak: f32,
  emitters: f32,
  dust: f32,
  reserved0: f32,
  reserved1: f32,
  reserved2: f32,
}

struct Shape {
  box: vec4f,
  tint: vec3f,
  bevel: f32,
  sung: vec3f,
  place: f32,
  first: u32,
  count: u32,
  kind: u32,
  reserved: u32,
}

const TAU = 6.28318530718;
const BINS = 8192u;

@group(0) @binding(0) var<uniform> F: Frame;

fn fieldUv(p: vec2f) -> vec2f {
  return (p + F.pad) / (F.view + 2.0 * F.pad);
}

// Angular profile of the star: an even lamp at focus 0, a tightening beam above.
fn beam(dir: vec2f) -> f32 {
  let miss = 1.0 - dot(dir, F.aim);
  return F.focusGain * (exp(-miss * F.focus) + 0.02 * min(F.focus, 1.0));
}

// Incandescence of glass at heat 0..1, dull red through orange to white-hot.
fn incandescence(heat: f32) -> vec3f {
  let h = clamp(heat, 0.0, 1.0);
  let c = mix(vec3f(1.0, 0.055, 0.004), vec3f(1.0, 0.27, 0.03), smoothstep(0.05, 0.7, h));
  return mix(c, vec3f(1.0, 0.60, 0.22), smoothstep(0.7, 1.0, h)) * h * h;
}

fn hash1(n: u32) -> f32 {
  let s = n * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return f32((w >> 22u) ^ w) / 4294967296.0;
}
