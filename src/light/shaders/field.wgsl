// Rasterises each glass body's signed distance, outward normal, id, local
// thickness and heat. The nearest body wins through the depth test.
@group(0) @binding(1) var<storage, read> shapes: array<Shape>;
@group(0) @binding(2) var<storage, read> nodes: array<vec4f>;

const MARGIN = 72.0;

struct Quad {
  @builtin(position) position: vec4f,
  @location(0) p: vec2f,
  @location(1) @interpolate(flat) id: u32,
}

@vertex
fn quad(@builtin(vertex_index) v: u32, @builtin(instance_index) id: u32) -> Quad {
  let corner = vec2f(f32((0x32u >> v) & 1u), f32((0x2cu >> v) & 1u));
  let box = shapes[id].box;
  let p = mix(box.xy - MARGIN, box.zw + MARGIN, corner);
  let uv = fieldUv(p);
  var out: Quad;
  out.position = vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);
  out.p = p;
  out.id = id;
  return out;
}

struct Field {
  @location(0) surface: vec4f,
  @location(1) body: vec4f,
  @builtin(frag_depth) depth: f32,
}

fn node(s: Shape, i: i32) -> vec4f {
  let n = i32(s.count);
  if (s.kind == 0u) { return nodes[s.first + u32(clamp(i, 0, n - 1))]; }
  return nodes[s.first + u32((i + n) % n)];
}

fn tangent(s: Shape, i: i32) -> vec2f {
  return normalize(node(s, i + 1).xy - node(s, i - 1).xy + vec2f(1e-5, 0.0));
}

// Where p falls along segment i, measured between the bisecting planes at its
// two nodes. Unlike a plain projection this is continuous from one segment to
// the next, which is what keeps a polyline refracting like a smooth curve.
fn along(s: Shape, i: i32, p: vec2f) -> vec2f {
  let fa = dot(p - node(s, i).xy, tangent(s, i));
  let fb = dot(p - node(s, i + 1).xy, tangent(s, i + 1));
  return vec2f(fa, fb);
}

fn ribbon(s: Shape, p: vec2f) -> Field {
  var best = 1e9;
  var index = 0;
  let last = i32(s.count) - 2;
  for (var i = 0; i <= last; i++) {
    let a = nodes[s.first + u32(i)];
    let b = nodes[s.first + u32(i) + 1u];
    let ba = b.xy - a.xy;
    let h = clamp(dot(p - a.xy, ba) / max(dot(ba, ba), 1e-4), 0.0, 1.0);
    let d = length(p - a.xy - ba * h) - mix(a.z, b.z, h);
    if (d < best) { best = d; index = i; }
  }
  var f = along(s, index, p);
  if (f.x < 0.0 && index > 0) { index--; f = along(s, index, p); }
  else if (f.y > 0.0 && index < last) { index++; f = along(s, index, p); }
  var h = clamp(f.x / max(f.x - f.y, 1e-4), 0.0, 1.0);
  if (f.x < 0.0) { h = 0.0; } else if (f.y > 0.0) { h = 1.0; }
  let a = node(s, index);
  let b = node(s, index + 1);
  let c = mix(a, b, h);
  let q = p - c.xy;
  let l = length(q);
  let smoothD = l - c.z;
  let taper = (b.z - a.z) / max(length(b.xy - a.xy), 1e-3);
  var n = q / max(l, 1e-4);
  if (h > 0.0 && h < 1.0) { n = normalize(n - normalize(b.xy - a.xy) * taper); }
  let d = select(best, smoothD, best < 4.0 && abs(smoothD - best) < 3.0);
  var out: Field;
  out.surface = vec4f(d, n, f32(0));
  out.body = vec4f(c.z, c.w, (f32(index) + h) / f32(last + 1), 0.0);
  return out;
}

fn solid(s: Shape, p: vec2f) -> Field {
  let n = i32(s.count);
  var best = 1e18;
  var wind = 1.0;
  var index = 0;
  var heat = 0.0;
  for (var i = 0; i < n; i++) {
    let a = nodes[s.first + u32(i)];
    let b = nodes[s.first + u32((i + 1) % n)];
    let e = b.xy - a.xy;
    let w = p - a.xy;
    let h = clamp(dot(w, e) / max(dot(e, e), 1e-4), 0.0, 1.0);
    let q = w - e * h;
    let dd = dot(q, q);
    if (dd < best) { best = dd; index = i; heat = mix(a.w, b.w, h); }
    let above = (p.y >= a.y);
    let below = (p.y < b.y);
    let left = (e.x * w.y > e.y * w.x);
    if (above == below && below == left) { wind = -wind; }
  }
  let d = wind * sqrt(best);
  // Nodes are wound so that the left-hand perpendicular points out.
  var normal: vec2f;
  if (s.kind == 2u) {
    let e = normalize(node(s, index + 1).xy - node(s, index).xy);
    normal = vec2f(e.y, -e.x);
  } else {
    let f = along(s, index, p);
    let h = clamp(f.x / max(f.x - f.y, 1e-4), 0.0, 1.0);
    let t = normalize(mix(tangent(s, index), tangent(s, index + 1), h));
    normal = vec2f(t.y, -t.x);
  }
  var out: Field;
  out.surface = vec4f(d, normal, 0.0);
  out.body = vec4f(s.bevel, heat, 0.0, 0.0);
  return out;
}

@fragment
fn body(q: Quad) -> Field {
  let s = shapes[q.id];
  var out: Field;
  if (s.kind == 0u) { out = ribbon(s, q.p); } else { out = solid(s, q.p); }
  out.surface.w = f32(q.id + 1u);
  out.surface.x = min(out.surface.x, MARGIN);
  out.depth = clamp((out.surface.x + 128.0) / 256.0, 0.0, 1.0);
  return out;
}
